import argparse
import sys
from pathlib import Path

from .check import RULES, check
from .compare import compare
from .run import run
from .split import split

parser = argparse.ArgumentParser(prog="runner")
commands = parser.add_subparsers(dest="command", required=True)
for name in ("check", "run"):
    command = commands.add_parser(name)
    command.add_argument("experiment", type=Path)
command.add_argument("--out", type=Path, required=True)
command.add_argument("--windows", nargs="+", required=True, choices=[*RULES["validation_windows"], "hidden"])
command.add_argument("--seeds", nargs="+", required=True, type=int)
command.add_argument("--cell-timeout", type=float, default=1800)
command.add_argument("--cpu", action="store_true")
pair = commands.add_parser("compare")
pair.add_argument("first", type=Path)
pair.add_argument("second", type=Path)
commands.add_parser("split").add_argument("run_dir", type=Path)
args = parser.parse_args()

if args.command == "run":
    sys.exit(run(args.experiment.resolve(), args.out.resolve(), args.windows, args.seeds, args.cell_timeout, args.cpu))
if args.command == "compare":
    sys.exit(compare(args.first, args.second))
if args.command == "split":
    sys.exit(split(args.run_dir))
problems = check(args.experiment)
for p in problems:
    print(f"{p['rule']} (line {p['line']}): {p['detail']}")
sys.exit(3 if problems else 0)
