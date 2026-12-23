import json

import pytest

from ops.export_run import export


def test_export_keeps_lines_and_finds_the_gap(tmp_path):
    state = tmp_path / "state"
    state.mkdir()
    rows = [json.dumps({"time": f"2026-01-01T0{h}:00:00.000Z", "n": h}) + "\n" for h in range(4)]
    (state / "events.jsonl").write_text("".join(rows))
    (state / "lessons.jsonl").write_text(rows[2])
    start = 1767225600  # 2026-01-01T00:00:00Z
    beats = [t for t in range(start, start + 3 * 3600 + 1, 10) if not start + 5000 < t < start + 6000]
    (state / "heartbeat.log").write_text("".join(f"{t} boot\n" for t in beats))
    found = export(state, tmp_path / "out", "2026-01-01T01:00:00.000Z")
    assert (tmp_path / "out/events.jsonl").read_text() == "".join(rows[1:])
    assert (found["hours"], found["events"], found["lessons"], found["gaps_seconds"]) == (2.0, 3, 1, [1000])
    assert found["whole_run_covered"]
    with pytest.raises(FileExistsError):
        export(state, tmp_path / "out", "2026-01-01T01:00:00.000Z")
