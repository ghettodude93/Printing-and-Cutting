import json
from pathlib import Path
import runpy
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
READER = runpy.run_path(str(ROOT / "deploy/windows/Read-PortraitFridaCapture.py"))
FIXTURE = json.loads((ROOT / "tests/fixtures/portrait4-popout-frida.json").read_text(encoding="utf-8"))


class PortraitFridaCaptureTests(unittest.TestCase):
    def test_official_job_decodes_seven_paths_with_retaining_intervals(self):
        packets = [(row, bytes.fromhex(row["hex"])) for row in FIXTURE["transfers"]]
        summary = READER["summarize"](packets)
        self.assertEqual([path["bounds"] for path in summary["paths"]], FIXTURE["path_bounds"])
        self.assertEqual(summary["draw_command_counts"], FIXTURE["draw_command_counts"])
        for path in summary["paths"]:
            retaining = [run["units"] for run in path["runs"] if run["zf"] == 95]
            self.assertEqual(len(retaining), 10)
            self.assertTrue(all(39 <= length <= 41 for length in retaining))
            self.assertLessEqual(sum(abs(a - b) for a, b in zip(path["start"], path["end"])), 8)

        top_left = summary["paths"][0]
        intervals = [run for run in top_left["runs"] if run["zf"] == 95]
        self.assertEqual(top_left["start_sequence"], 1246)
        self.assertEqual(top_left["start"], (93, 585))
        self.assertEqual(top_left["end"], (95, 579))
        self.assertEqual([(run["start"], run["end"]) for run in intervals], [
            ((433, 481), (473, 481)), ((873, 481), (913, 481)),
            ((1313, 481), (1353, 481)), ((1483, 794), (1483, 834)),
            ((1483, 1234), (1483, 1274)), ((1215, 1449), (1175, 1449)),
            ((775, 1449), (735, 1449)), ((335, 1449), (295, 1449)),
            ((95, 1206), (95, 1166)), ((95, 766), (95, 726)),
        ])
        self.assertTrue(all(run["units"] == 40 for run in intervals))

    def test_registration_whitespace_and_cleanup_are_retained(self):
        packets = [(row, bytes.fromhex(row["hex"])) for row in FIXTURE["transfers"]]
        summary = READER["summarize"](packets)
        commands = [entry["command"] for entry in summary["commands"]]
        self.assertLess(commands.index("TG0"), commands.index("TB123,4770,3683,118,118"))
        self.assertEqual(commands[-5:], ["\\0,0", "M0,0", "TR0,0", "FN0", "TB50,0"])
        self.assertIn("20 20 20 20 30 03", summary["reply_hex"])
        self.assertIn("30 03", summary["reply_hex"])

    def test_outbound_command_may_span_transfers(self):
        packets = [({"sequence": 1, "direction": "out"}, b"T"),
                   ({"sequence": 2, "direction": "in"}, b"0\x03"),
                   ({"sequence": 3, "direction": "out"}, b"G0\x03FN0\x03")]
        self.assertEqual(list(READER["outbound_commands"](packets)), [(3, b"TG0"), (3, b"FN0")])
        with self.assertRaisesRegex(ValueError, "partial outbound command"):
            list(READER["outbound_commands"](packets[:1]))

    def test_rejects_invalid_relative_draw_and_mismatched_raw_payload(self):
        with self.assertRaisesRegex(ValueError, "Invalid relative draw"):
            list(READER["relative_moves"](b"BE2\x90\x20"))

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            events = [
                {"kind": "hooks-ready"},
                {"kind": "device-open", "handle": 1, "interface":
                 r"\\?\usb#vid_0b4d&pid_113f#fixture\PIPE00"},
                {"kind": "payload", "handle": 1, "direction": "out", "captureOffset": 0,
                 "length": 3, "hex": "46 47 03"},
            ]
            (path / "portrait-io.bin").write_bytes(b"FX\x03")
            (path / "portrait-io.jsonl").write_text("\n".join(
                json.dumps(dict(event, pid=1, sequence=index))
                for index, event in enumerate(events, 1)), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "does not match its raw byte range"):
                READER["read_capture"](path)


if __name__ == "__main__":
    unittest.main()
