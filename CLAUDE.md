# DevDock Project Container

## Storage — IMPORTANT

This container has two persistent locations. Everything else is lost on recreation.

| Path | What goes here |
|------|----------------|
| `/workspace` | **All project code, configs, and data** |
| `/home/dev` | Shared across all DevDock containers — Claude auth only, no project files |

**Always work in `/workspace`.** Any files written outside it will not survive a container restart.

## Security — do not commit secrets

This project auto-commits to a private GitHub repo daily. A `.gitignore` is in place,
but you must still follow these rules:

- Never put API keys, tokens, or passwords in tracked files
- Use `.env` for secrets locally (it is gitignored) — never `.env.production` or similar
- If you accidentally stage a secret, remove it before the next commit
- Never override or delete `.gitignore` entries for secret file patterns

## Working directory

Start every session from `/workspace`:

```bash
cd /workspace
```
