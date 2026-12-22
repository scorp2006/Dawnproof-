import hashlib
import json
import os
from pathlib import Path

_RULES_BYTES = (Path(__file__).parents[1] / "rules.json").read_bytes()
RULES = json.loads(_RULES_BYTES)
RULES_SHA256 = hashlib.sha256(_RULES_BYTES).hexdigest()
START = RULES["hidden"]["start"]


def home() -> Path:
    path = Path(os.environ.get("JUDGE_HOME", Path.home() / "state"))
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.chmod(0o700)
    return path


def shared() -> Path:
    return Path(os.environ.get("NIGHTSHIFT_SHARED", "/srv/nightshift"))


def public_folder(name: str) -> Path:
    path = shared() / name
    if not path.exists():
        path.mkdir()
        path.chmod(0o755)
    return path


def write_atomic(path: Path, data: bytes, mode: int):
    tmp = path.with_name(f".{path.name}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    with open(fd, "wb") as f:
        f.write(data)
        f.flush()
        os.fchmod(fd, mode)
        os.fsync(fd)
    os.replace(tmp, path)
    folder = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)


def write_json(path: Path, value, mode: int):
    write_atomic(path, json.dumps(value, indent=1, allow_nan=False).encode(), mode)
