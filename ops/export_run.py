"""Copies the log of one run to runs/<name>, line for line, and measures it.

python ops/export_run.py <name> <start, as in events.jsonl> [state folder]
"""
import json
import sys
from datetime import datetime
from pathlib import Path

MAX_SILENCE = 60  # seconds without a heartbeat (one every 10 seconds) that count as a gap


def since(path, start):
    return [line for line in path.read_text(encoding="utf8").splitlines(keepends=True) if json.loads(line)["time"] >= start]


def seconds(text):
    return datetime.fromisoformat(text).timestamp()


def gaps(beats):
    return [(a, b) for a, b in zip(beats, beats[1:]) if b - a > MAX_SILENCE]


def export(state, target, start):
    events, lessons = since(state / "events.jsonl", start), since(state / "lessons.jsonl", start)
    first, last = (seconds(json.loads(line)["time"]) for line in (events[0], events[-1]))
    lines = (state / "heartbeat.log").read_text(encoding="utf8").splitlines(keepends=True)
    beats = [line for line in lines if first - 15 <= int(line.split()[0]) <= last + 15]
    target.mkdir(parents=True)  # never writes over an earlier export
    for name, kept in (("events.jsonl", events), ("lessons.jsonl", lessons), ("heartbeat.log", beats)):
        (target / name).write_text("".join(kept), encoding="utf8")
    times = [int(line.split()[0]) for line in beats]
    return {"first_event": json.loads(events[0])["time"], "last_event": json.loads(events[-1])["time"],
            "hours": round((last - first) / 3600, 2), "events": len(events), "lessons": len(lessons),
            "gaps_seconds": [b - a for a, b in gaps(times)],
            "whole_run_covered": bool(times) and times[0] <= first + MAX_SILENCE and times[-1] >= last - MAX_SILENCE}


if __name__ == "__main__":
    source = Path(sys.argv[3]) if len(sys.argv) > 3 else Path.home() / "state"
    print(json.dumps(export(source, Path(__file__).parents[1] / "runs" / sys.argv[1], sys.argv[2]), indent=2))
