# MediaMan Worker — Deployment Guide

> Installing the **server** itself on Unraid? See [SERVER-UNRAID.md](SERVER-UNRAID.md).

Workers are lightweight containers that connect to your MediaMan server and process jobs
(encoding, verification, audio sync, etc.) in parallel. Each machine you add becomes a
processing node — the server distributes work automatically via the shared job queue.

## Images

| Tag | Base | GPU | Size | Use when |
|-----|------|-----|------|----------|
| `ghcr.io/doubleampersand/mediaman-worker:latest` | CUDA 12 / Ubuntu 22 | NVENC/NVDEC | ~3 GB | You have an NVIDIA GPU |
| `ghcr.io/doubleampersand/mediaman-worker:cpu` | Alpine | None | ~200 MB | CPU-only, NAS, any machine |

Both images are published automatically via GitHub Actions on every push to `main`.

---

## Auto-Discovery

Workers find your server automatically using UDP multicast — **no manual URL config needed**
as long as the worker and server are on the same LAN subnet.

All deployment templates use `--network=host` (or `network_mode: host`) so the worker
container can send and receive multicast packets directly on the LAN. Without host networking,
Docker's bridge network blocks multicast and auto-discovery won't work.

If auto-discovery doesn't work (VLANs, strict firewall, different subnet), open the worker's
Config UI at `http://worker-ip:4000` and enter the server and Redis URLs manually.

---

## Unraid

**Method 1 — Community Applications (recommended)**

1. In Unraid, go to **Apps** → **Settings** → **Template Repositories**
2. Add: `https://github.com/DoubleAmperSand/mediaman`
3. Search for **MediaMan Worker** and click Install
4. Configure port (default 4000), set `WORKER_NAME`, and optionally `SERVER_URL`/`REDIS_URL`
5. Click **Apply**

**Method 2 — Manual XML import**

1. Go to **Docker** → **Add Container** → switch to **Advanced View**
2. Paste the contents of `unraid/mediaman-worker.xml` into the XML field
3. Click **Apply**

**GPU on Unraid** — after installing, click **Edit** on the container and add to Extra Parameters:
```
--runtime=nvidia
```
Then set `HAS_GPU=true` in the environment variables.

---

## Synology NAS

1. Open **Container Manager** → **Project** → **Create**
2. Give it a name (e.g. `mediaman-worker`)
3. Upload or paste the contents of `synology/docker-compose.yml`
4. Click **Next** → **Done**
5. The worker starts automatically. Open `http://synology-ip:4000` to verify.

**Note:** Synology uses the CPU image — hardware encoding is not available on NAS hardware.

---

## Any Linux Machine (one-liner)

```bash
# CPU
curl -fsSL https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/deploy/install.sh | sh

# GPU (NVIDIA)
HAS_GPU=true curl -fsSL https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/deploy/install.sh | sh

# With explicit server URL (skip auto-discovery)
SERVER_URL=http://192.168.1.116:3001 REDIS_URL=redis://192.168.1.116:6379 HAS_GPU=true \
  curl -fsSL .../install.sh | sh
```

---

## docker-compose (generic)

```bash
# Download
curl -fsSL https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/deploy/generic/docker-compose.yml -o docker-compose.yml

# CPU worker
docker compose up -d

# GPU worker
docker compose --profile gpu up -d
```

You can set variables in a `.env` file next to the compose file:
```
WORKER_NAME=living-room-pc
MAX_CONCURRENT=4
HAS_GPU=true
```

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `SERVER_URL` | *(auto-discover)* | MediaMan server URL, e.g. `http://192.168.1.116:3001` |
| `REDIS_URL` | *(auto-discover)* | Redis URL, e.g. `redis://192.168.1.116:6379` |
| `WORKER_NAME` | `worker-<id>` | Display name in the Workers page |
| `HAS_GPU` | `false` | Enable NVENC hardware encoding (`true`/`false`) |
| `MAX_CONCURRENT` | `2` | Max simultaneous jobs |
| `CONTROL_PORT` | `4000` | Port for the Config UI |

---

## Config UI

Every worker exposes a web UI at `http://worker-ip:4000`:

- Live connection status (server + Redis)
- Edit all settings without restarting the container
- "Discover Server" button — rescans the network for multicast broadcasts
- Queue stats: waiting / active jobs per queue
- Uptime and current state (running / paused)

Changes saved via the UI take effect immediately — no container restart needed.

---

## Managing Workers

From the MediaMan **Workers** page you can:

- **Pause** — worker finishes its current job then stops accepting new ones
- **Resume** — resume a paused worker
- **Stop** — graceful shutdown (finishes current job, exits)
- **± concurrency** — adjust max concurrent jobs live
- **Config** — open the worker's Config UI in a new tab
- **Remove** — remove an offline worker from the list

---

## Building Locally

```bash
# From repo root — GPU image
docker build -f worker/Dockerfile -t mediaman-worker .

# CPU image
docker build -f worker/Dockerfile.cpu -t mediaman-worker:cpu .
```
