"""Restore the optional local corpus from checksum-pinned public downloads."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import tarfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
dest = root / "examples"

def materialize(raw, selector):
    if not selector:
        return raw
    if selector.startswith("tar:"):
        member = selector[4:]
        if member:
            with ZipFile(BytesIO(raw)) as source:
                raw = source.read(member)
        # Legacy ODB jobs compress individual records with UNIX compress.
        buf = BytesIO()
        with tarfile.open(fileobj=BytesIO(raw)) as archive, ZipFile(buf, "w") as output:
            for entry in archive:
                if not entry.isfile():
                    continue
                name = entry.name
                contents = archive.extractfile(entry).read()
                if name.endswith(".Z"):
                    contents = subprocess.check_output(["gzip", "-dc"], input=contents)
                    name = name[:-2]
                output.writestr(ZipInfo(name), contents, compress_type=ZIP_DEFLATED)
        return buf.getvalue()
    with ZipFile(BytesIO(raw)) as source:
        if selector not in ("gerber", "odb"):
            return source.read(selector)
        buf = BytesIO()
        with ZipFile(buf, "w") as output:
            for name in sorted(source.namelist()):
                if selector == "odb":
                    if "/ODB/" not in name or name.endswith("/"):
                        continue
                    target = name.split("/ODB/")[1]
                else:
                    if not name.endswith((".art", ".drl", ".ipc", ".drd", ".phd")) or name.endswith("Drill-All.drl"):
                        continue
                    target = Path(name).name.replace(".phd", ".gbr")
                output.writestr(ZipInfo(target), source.read(name), compress_type=ZIP_DEFLATED)
        return buf.getvalue()

for item in json.loads((root / "scripts/examples.json").read_text()):
    paths = item["files"]
    if all((dest / p).is_file() for p in paths):
        continue
    print("Fetching", *paths, flush=True)
    if len(sys.argv)>1:
        data = (Path(sys.argv[1]) / item["source"]).read_bytes()
    else:
        data = subprocess.check_output(["curl","-fsSL","--retry","2","--max-filesize","60000000",item["url"]])
    if sha256(data).hexdigest() != item["sha256"]:
        raise ValueError("Source checksum mismatch for " + item["source"])
    for path, selector in paths.items():
        file = dest / path
        if not file.exists():
            result = materialize(data, selector)
            file.parent.mkdir(parents=True,exist_ok=True)
            with file.open("xb") as stream:
                stream.write(result)
