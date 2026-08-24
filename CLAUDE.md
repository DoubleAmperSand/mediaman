# DevDock Project Container

## Storage — CRITICAL

This container has two persistent locations. **Everything else is lost on container recreation.**

| Path | What goes here |
|------|----------------|
| `/workspace` | **ALL project code, configs, data, logs, and recordings** |
| `/home/dev` | **DevDock system files only — DO NOT write project files here** |

**Always work in `/workspace`.** This is a hard rule, not a suggestion.

### Why this matters — /home/dev is SHARED

`/home/dev` is a single Docker volume mounted into **every** DevDock container on this server.
Any file you write there is immediately visible in all other projects' containers.

**This will happen if you put project files in /home/dev:**
- Your server/process will start inside other projects' containers
- Your `cc` wrapper, supervisor configs, or startup scripts will run in the wrong container
- Other Claude agents will be confused by your files and may act on them

### NEVER do any of the following

```
# WRONG — these paths are shared across ALL containers
/home/dev/iptv-dvr/          ← project code in shared volume
/home/dev/myapp/             ← project code in shared volume
/home/dev/.supervisor/*.conf ← only DevDock manages these
/home/dev/.bashrc            ← NEVER modify this; it runs in every container
/home/dev/bin/cc             ← NEVER modify this; it is managed by DevDock
/home/dev/bin/git-credential-vault ← NEVER modify; breaks git push in EVERY container
/home/dev/.config/devdock-git/ ← NEVER modify; holds the git credential key
/usr/local/bin/cc            ← NEVER modify this; it is managed by DevDock
/etc/supervisor/supervisord.conf ← NEVER modify this; it is managed by DevDock
```

**Never write a script that modifies supervisord.conf, /usr/local/bin/cc, or .bashrc.**
**Never create an install-supervisor.sh or similar system-patching script.**

### Correct paths for this container

```
/workspace/                  ← your project root
/workspace/server/           ← backend code
/workspace/client/           ← frontend code
/workspace/data/             ← databases, recordings, uploads
/workspace/logs/             ← log files
/workspace/.env              ← secrets (gitignored)
```

### Identifying this container

`DEVDOCK_PROJECT_SLUG` holds this container's unique project slug — but it is **unset on
containers created before that variable was added**, so always check it is non-empty and
fall back to deriving it from the `/workspace` mount:

```bash
slug="${DEVDOCK_PROJECT_SLUG:-}"
[ -n "$slug" ] || slug=$(awk '$5=="/workspace"{print $4}' /proc/self/mountinfo \
                          | head -1 | awk -F/ '{print $(NF-1)}')
echo "$slug"
```

### Supervisor config for background services

If your project needs a background service (e.g. a Node server), add it to
`/home/dev/.supervisor/<slug>.conf` using the `$slug` resolved above. DevDock loads
**only that file** for this container — not any other project's conf.

**Never write `/home/dev/.supervisor/.conf`.** If the slug resolves empty, stop and report
it — that directory is shared with every other container, and a stray `.conf` there
affects all of them. Reference `/workspace/` paths only:

```ini
[program:my-server]
command=node /workspace/server/index.js
directory=/workspace
user=dev
autostart=true
autorestart=true
```

## Git & GitHub — you can push directly

`/workspace` is a git repo with a private GitHub remote, and **authentication is already
set up. A plain `git push` works — you never need a token.**

```bash
cd /workspace
git add -A
git commit -m "describe what changed"
git push
```

Credentials come from a git credential helper that fetches the token from DevDock
at push time, so no token is stored in this container. You do not need to find, supply,
or configure one.

### Rules

- **Push every time you commit.** DevDock also auto-commits and pushes daily as a safety
  net, but do not rely on it — a commit that is never pushed is not backed up anywhere.
- **Never put a token in a remote URL.** The remote must stay
  `https://github.com/<owner>/<repo>.git` — never `https://user:token@github.com/...`.
- **Never run `git config credential.helper store`** and never create `~/.git-credentials`.
  That would write a token to disk, which this setup deliberately avoids.
- **Never modify `/home/dev/bin/git-credential-vault` or `/home/dev/.config/devdock-git/`** —
  these are shared across every container and managed by DevDock.
- If a push fails with an authentication error, **report it rather than working around it**.
  Do not embed a token to get past it.

## Security — do not commit secrets

A `.gitignore` is in place, but you must still follow these rules:

- Never put API keys, tokens, or passwords in tracked files
- Use `.env` for secrets locally (it is gitignored) — never `.env.production` or similar
- If you accidentally stage a secret, remove it before the next commit
- Never override or delete `.gitignore` entries for secret file patterns

## Working directory

Start every session from `/workspace`:

```bash
cd /workspace
```