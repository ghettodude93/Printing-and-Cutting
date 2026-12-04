"""Extract Portrait bulk payloads from a device-filtered USBPcap classic PCAP."""

import argparse
import hashlib
import json
import struct
from pathlib import Path


MAGIC = {
    b'\xd4\xc3\xb2\xa1': ('<', 1_000_000),
    b'\xa1\xb2\xc3\xd4': ('>', 1_000_000),
    b'\x4d\x3c\xb2\xa1': ('<', 1_000_000_000),
    b'\xa1\xb2\x3c\x4d': ('>', 1_000_000_000),
}
USB_HEADER = struct.Struct('<HQIHBHHBBI')


def capture_records(source):
    header = source.read(24)
    if len(header) != 24 or header[:4] not in MAGIC:
        raise ValueError('Use a classic USBPcap .pcap file. Convert .pcapng with editcap -F pcap if needed.')
    endian, ticks = MAGIC[header[:4]]
    major, minor, _, _, limit, link = struct.unpack(endian + 'HHIIII', header[4:])
    if (major, minor) != (2, 4) or link & 0xffff != 249 or limit < USB_HEADER.size:
        raise ValueError('The capture is not a USBPcap capture.')
    while record := source.read(16):
        if len(record) != 16:
            raise ValueError('The capture ended in a partial packet header.')
        secs, fraction, captured, original = struct.unpack(endian + 'IIII', record)
        if fraction >= ticks or not USB_HEADER.size <= captured <= min(limit, original, 16 * 1024 * 1024):
            raise ValueError('Invalid captured packet length or timestamp.')
        frame = source.read(captured)
        if len(frame) != captured:
            raise ValueError('The capture ended in a partial frame.')
        yield secs * ticks + fraction, ticks, frame


def bulk_payloads(source, address, bus=None):
    first = None
    observed_bus = bus
    for stamp, ticks, packet in capture_records(source):
        start, irp, status, function, info, packet_bus, device, endpoint, transfer, length = USB_HEADER.unpack_from(packet)
        if transfer != 3 or device != address or (bus is not None and bus != packet_bus):
            continue
        incoming = bool(endpoint & 0x80)
        # Windows records transfer submission and completion. Retain the
        # payload from its source and avoid counting the same transfer twice.
        if bool(info & 1) != incoming:
            continue
        if start < USB_HEADER.size or start + length > len(packet):
            raise ValueError('A Portrait bulk payload was truncated. Repeat the capture at full snapshot length.')
        if not length:
            continue
        if observed_bus is None:
            observed_bus = packet_bus
        if packet_bus != observed_bus:
            raise ValueError('The address appears on multiple USB buses. Specify the Portrait bus explicitly.')
        if first is None:
            first = stamp
        payload = packet[start:start + length]
        yield dict(seconds=(stamp - first) / ticks, direction='in' if incoming else 'out',
                   bus=packet_bus, device=device, endpoint=endpoint, irp=f'{irp:016x}',
                   function=f'{function:04x}', status=f'{status:08x}',
                   hex=payload.hex(), bytes=payload.decode('latin-1'))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('capture', type=Path)
    cli.add_argument('--address', type=int, required=True, choices=range(1, 128), metavar='1–127')
    cli.add_argument('--bus', type=int)
    args = cli.parse_args()
    with args.capture.open('rb') as source:
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
        source.seek(0)
        packets = bulk_payloads(source, args.address, args.bus)
        first = next(packets, None)
        if first is None:
            cli.error('No matching Portrait bulk payloads. Check the device address and capture interval.')
        print(json.dumps({'sha256': digest, 'format': 'USBPcap bulk transfer payloads'}))
        print(json.dumps(first))
        for packet in packets:
            print(json.dumps(packet))


if __name__ == '__main__':
    main()
