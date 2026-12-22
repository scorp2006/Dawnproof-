# Rules for every agent in this repository
- Read docs/RULES.md and docs/CONTRACT.md first. Never edit them or rules.json.
- Change only the folder you were told to work in.
- Python 3.12 with the libraries in pyproject.toml. Node 24. Install nothing.
- Shortest code that is correct. No unused options, no placeholder code, no fake results.
- Every number in a log or report must come from a real run.
- Tests: plain pytest or `node --test`, small, on generated data, under 30 seconds. Never read real data in tests.
- Never commit. Never write secrets, tokens or personal details.
- Shell: no rm, rmdir, kill, pkill, git clean, git reset or other destructive commands, and nothing that needs approval. A blocked command ends the whole job. Use a new `mktemp -d` folder each time and leave it; overwrite files with your edit tools. Test code may stop its own child processes and clean its own temp folders from inside Python or Node.
