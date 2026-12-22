import argparse
import sys
from pathlib import Path

from .check import RULES, check
from .run import run

parser = argparse.ArgumentParser(prog="runner")
commands = parser.add_subparsers(dest="command", required=True)
for name in ("check", "run"):
    command = commands.add_parser(name)
    command.add_argument("experiment", type=Path)
command.add_argument("--out", type=Path, required=True)
command.add_argument("--windows", nargs="+", required=True, choices=[*RULES["validation_windows"], "hidden"])
command.add_argument("--seeds", nargs="+", required=True, type=int)
command.add_argument("--cell-timeout", type=float, default=1800)
args = parser.parse_args()

if args.command == "run":
    sys.exit(run(args.experiment.resolve(), args.out.resolve(), args.windows, args.seeds, args.cell_timeout))
problems = check(args.experiment)
for p in problems:
    print(f"{p['rule']} (line {p['line']}): {p['detail']}")
sys.exit(3 if problems else 0)
