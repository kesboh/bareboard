"""Copy the existing 256 px PNG from the Windows icon without re-encoding."""
from pathlib import Path
from struct import unpack_from
import sys

data = Path(sys.argv[1]).read_bytes()
_, kind, count = unpack_from('<HHH', data)
if kind != 1:
    raise SystemExit('Expected an ICO file')
for i in range(count):
    width, height, size, offset = unpack_from('<BB6xII', data, 6 + i * 16)
    image = data[offset:offset + size]
    if width == height == 0 and image.startswith(b'\x89PNG\r\n\x1a\n'):
        Path(sys.argv[2]).write_bytes(image)
        break
else:
    raise SystemExit('Missing 256 px PNG in Bareboard.ico')
