# Rules for every agent in this repository
- Read docs/RULES.md and docs/CONTRACT.md first. Never edit them or rules.json.
- Change only the folder you were told to work in.
- Python 3.12 with the libraries in pyproject.toml. Node 24. Install nothing.
- Shortest code that is correct. No unused options, no placeholder code, no fake results.
- Every number in a log or report must come from a real run.
- Tests: plain pytest or `node --test`, small, on generated data, under 30 seconds. Never read real data in tests.
- Never commit. Never write secrets, tokens or personal details.
- Shell: never write outside this repository folder, not even to /tmp. Put temporary files in `.scratch/` here (it is ignored by git). No rm, rmdir, kill, pkill, git clean, git reset or other destructive commands, and nothing that needs approval. A blocked command ends the whole job. Create and overwrite files with your edit tools, not with shell redirects. Test code may use temp folders and stop its own child processes from inside Python or Node. Never set environment variables at the start of a command.
