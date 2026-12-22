import argparse
import sys
from pathlib import Path

from .prepare import prepare, verify
from .serve import serve

parser = argparse.ArgumentParser(prog="judge")
commands = parser.add_subparsers(dest="command", required=True)
commands.add_parser("prepare").add_argument("--raw", type=Path, required=True)
commands.add_parser("serve").add_argument("--once", action="store_true")
commands.add_parser("verify")
args = parser.parse_args()

if args.command == "prepare":
    prepare(args.raw)
elif args.command == "serve":
    serve(args.once)
elif problems := verify():
    sys.exit("\n".join(problems))
else:
    print("visible files hold no hidden rows")
