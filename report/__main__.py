import argparse
import os
from pathlib import Path

from .findings import findings
from .handover import build

parser = argparse.ArgumentParser(prog="report")
parser.add_argument("command", choices=["findings", "build"])
command = parser.parse_args().command
state = Path(os.environ.get("DAWNPROOF_STATE", Path.home() / "state"))
shared = Path(os.environ.get("DAWNPROOF_SHARED", "/srv/dawnproof"))
if command == "findings":
    findings(shared, state)
else:
    build(shared, state)
