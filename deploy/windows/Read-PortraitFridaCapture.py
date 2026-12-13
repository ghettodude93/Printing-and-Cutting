"""Verify and decode a saved Portrait 4 Frida trace without opening the cutter."""

import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re


ETX = b"\x03"
PIPE_DIRECTION = {"PIPE00": "out", "PIPE01": "in"}
ESCAPE_QUERIES = {b"\x1b\x05", b"\x1b\x11", b"\x1b\x15", b"\x1b\x16"}
COORDINATE_WIDTH = {b"BE1": 2, b"BE2": 3}
DEVICE_ID = re.compile(r"^\\\\\?\\usb#vid_0b4d&pid_113f#", re.I)


def read_capture(directory):
    raw = (directory / "portrait-io.bin").read_bytes()
    index = (directory / "portrait-io.jsonl").read_bytes()
    events = [json.loads(line) for line in index.splitlines()]
    if not events or events[0]["kind"] != "hooks-ready":
        raise ValueError("The trace is missing its hook initialization record.")

    process = events[0]["pid"]
    handles, opened, transfers, completed = {}, set(), {}, set()
    offset = 0
    for sequence, event in enumerate(events, 1):
        if event["sequence"] != sequence or event["pid"] != process:
            raise ValueError("The trace has nonconsecutive records or mixed processes.")
        match event["kind"]:
            case "device-open":
                interface = event["interface"]
                pipe = interface.rsplit("\\", 1)[-1].upper()
                if not DEVICE_ID.match(interface) or pipe not in PIPE_DIRECTION:
                    raise ValueError("Unexpected Portrait 4 interface in the capture.")
                handles[event["handle"]] = pipe
                opened.add(pipe)
            case "device-close":
                del handles[event["handle"]]
            case "agent-error" | "incomplete" | "io-error":
                raise ValueError(f"The trace recorded {event['kind']} at event {sequence}.")
            case "payload":
                length = event["length"]
                data = raw[offset:offset + length]
                pipe = handles.get(event["handle"])
                if pipe is None or PIPE_DIRECTION[pipe] != event["direction"]:
                    raise ValueError(f"Event {sequence} does not match a verified Portrait endpoint.")
                if (event["captureOffset"] != offset or length <= 0 or len(data) != length
                        or data != bytes.fromhex(event["hex"])):
                    raise ValueError(f"Event {sequence} does not match its raw byte range.")
                operation = event["id"]
                if operation in transfers:
                    raise ValueError(f"Operation {operation} has multiple payloads.")
                transfers[operation] = event, data
                offset += length
            case "completion":
                operation = event["id"]
                payload = transfers.get(operation)
                if event["transferred"] == 0 and payload is None:
                    continue
                if (payload is None or operation in completed or
                        payload[0]["length"] != event["transferred"] or
                        payload[0]["handle"] != event["handle"] or
                        payload[0]["api"] != event["api"]):
                    raise ValueError(f"Operation {operation} has an inconsistent completion.")
                completed.add(operation)
    if offset != len(raw) or completed != transfers.keys():
        raise ValueError("The raw payload or completion records are incomplete.")
    if opened != set(PIPE_DIRECTION):
        raise ValueError("The capture is missing a verified input or output endpoint.")
    hashes = {name: hashlib.sha256(data).hexdigest()
              for name, data in (("portrait-io.bin", raw), ("portrait-io.jsonl", index))}
    return hashes, list(transfers.values())


def outbound_commands(transfers):
    pending = bytearray()
    for event, block in transfers:
        if event["direction"] != "out":
            continue
        if not pending and block in ESCAPE_QUERIES:
            continue
        pending.extend(block)
        while (end := pending.find(ETX)) != -1:
            command = bytes(pending[:end])
            del pending[:end + 1]
            if not command or min(command) < 32:
                raise ValueError("Observed an empty or malformed outbound command.")
            yield event["sequence"], command
    if pending:
        raise ValueError("Observed a partial outbound command at the end of the trace.")


def relative_moves(command):
    """Decode to feed and carriage deltas, the order used by absolute M commands."""
    width = COORDINATE_WIDTH[command[:3]]
    payload = command[3:]
    if not payload or len(payload) % width or min(payload) < 32:
        raise ValueError("Invalid relative draw payload.")
    for index in range(0, len(payload), width):
        digits = payload[index:index + width]
        if width == 2:
            yield digits[0] - 144, digits[1] - 144
        else:
            # The two axes are packed in base 224, least significant digit first.
            packed = sum((digit - 32) * 224**place for place, digit in enumerate(digits))
            carriage, feed = divmod(packed, 3352)
            if carriage >= 3352:
                raise ValueError("Packed draw delta exceeds its coordinate range.")
            yield feed - 1676, carriage - 1676


def summarize(transfers):
    replies = Counter(data.hex(" ") for event, data in transfers if event["direction"] == "in")
    commands = list(outbound_commands(transfers))
    setup_and_teardown, paths = [], []
    counts = Counter()
    setting = None
    path_start_sequence = None
    points = []
    runs = []

    def finish_path():
        if len(points) > 1:
            bounds = [[min(axis), max(axis)] for axis in zip(*points)]
            paths.append({"start_sequence": path_start_sequence, "start": points[0],
                          "end": points[-1], "bounds": bounds,
                          "delta_count": len(points) - 1,
                          "runs": [{**run, "units": round(run["units"], 2)} for run in runs]})

    for sequence, command in commands:
        if command[:3] in COORDINATE_WIDTH:
            if not points or setting is None:
                raise ValueError("Relative draw is missing a move origin or ZF setting.")
            counts[command[:3].decode("ascii")] += 1
            for feed, carriage in relative_moves(command):
                last_feed, last_carriage = points[-1]
                if not runs or runs[-1]["zf"] != setting:
                    runs.append({"zf": setting, "start": points[-1],
                                 "first_sequence": sequence, "units": 0.0})
                points.append((last_feed + feed, last_carriage + carriage))
                runs[-1]["end"] = points[-1]
                runs[-1]["last_sequence"] = sequence
                runs[-1]["units"] += math.hypot(feed, carriage)
        elif match := re.fullmatch(rb"ZF(\d+),1", command):
            setting = int(match[1])
            counts[command.decode("ascii")] += 1
        else:
            representation = command.decode("ascii")
            setup_and_teardown.append({"sequence": sequence, "command": representation})
            if match := re.fullmatch(rb"M(\d+),(\d+)", command):
                finish_path()
                path_start_sequence = sequence
                points = [(int(match[1]), int(match[2]))]
                runs = []
    finish_path()
    return {"transfers": dict(Counter(event["direction"] for event, _ in transfers)),
            "reply_hex": dict(replies), "commands": setup_and_teardown,
            "draw_command_counts": dict(counts), "paths": paths}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path, help="Directory containing the saved raw and indexed trace")
    arguments = parser.parse_args()
    try:
        hashes, transfers = read_capture(arguments.capture)
        print(json.dumps({"sha256": hashes, **summarize(transfers)}, indent=2))
    except (ValueError, OSError, KeyError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
