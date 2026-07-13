# DevDock Project Container

## Storage — CRITICAL

This container has two persistent locations. **Everything else is lost on container recreation.**

| Path | What goes here |
|------|----------------|
| \`/workspace\` | **ALL project code, configs, data, logs, and recordings** |
| \`/home/dev\` | **DevDock system files only — DO NOT write project files here** |

**Always work in \`/workspace\`.** This is a hard rule, not a suggestion.

### Why this matters — /home/dev is SHARED

\`/home/dev\` is a single Docker volume mounted into **every** DevDock container on this server.
Any file you write there is immediately visible in all other projects' containers.

**This will happen if you put project files in /home/dev:**
- Your server/process will start inside other projects' containers
- Your \`cc\` wrapper, supervisor configs, or startup scripts will run in the wrong container
- Other Claude agents will be confused by your files and may act on them

### NEVER do any of the following

\`\`\`
# WRONG — these paths are shared across ALL containers
/home/dev/iptv-dvr/          ← project code in shared volume
/home/dev/myapp/             ← project code in shared volume
/home/dev/.supervisor/*.conf ← only DevDock manages these
/home/dev/.bashrc            ← NEVER modify this; it runs in every container
/home/dev/bin/cc             ← NEVER modify this; it is managed by DevDock
/usr/local/bin/cc            ← NEVER modify this; it is managed by DevDock
/etc/supervisor/supervisord.conf ← NEVER modify this; it is managed by DevDock
\`\`\`

**Never write a script that modifies supervisord.conf, /usr/local/bin/cc, or .bashrc.**
**Never create an install-supervisor.sh or similar system-patching script.**

### Correct paths for this container

\`\`\`
/workspace/                  ← your project root
/workspace/server/           ← backend code
/workspace/client/           ← frontend code
/workspace/data/             ← databases, recordings, uploads
/workspace/logs/             ← log files
/workspace/.env              ← secrets (gitignored)
\`\`\`

### Identifying this container

The environment variable \`DEVDOCK_PROJECT_SLUG\` contains this container's unique project slug.
Use it if you ever need to confirm which container you are in:

\`\`\`bash
echo $DEVDOCK_PROJECT_SLUG
\`\`\`

### Supervisor config for background services

If your project needs a background service (e.g. a Node server), add it to
\`/home/dev/.supervisor/$DEVDOCK_PROJECT_SLUG.conf\`. DevDock loads **only that file**
for this container — not any other project's conf. Reference \`/workspace/\` paths only:

\`\`\`ini
[program:my-server]
command=node /workspace/server/index.js
directory=/workspace
user=dev
autostart=true
autorestart=true
\`\`\`

## Security — do not commit secrets

This project auto-commits to a private GitHub repo daily. A \`.gitignore\` is in place,
but you must still follow these rules:

- Never put API keys, tokens, or passwords in tracked files
- Use \`.env\` for secrets locally (it is gitignored) — never \`.env.production\` or similar
- If you accidentally stage a secret, remove it before the next commit
- Never override or delete \`.gitignore\` entries for secret file patterns

## Working directory

Start every session from \`/workspace\`:

\`\`\`bash
cd /workspace
\`\`\`
