# MediaMan

**Self-hosted media management and encoding pipeline for your home server.**

MediaMan gives you a single dashboard to scan your media library, transcode to modern codecs, analyse quality, fix audio/subtitle issues, and automate everything with a visual workflow builder — all backed by distributed GPU workers that scale across machines.

> Screenshots coming soon.

---

## Features

### Library Management
- Scan libraries and index metadata (codec, resolution, bitrate, HDR, audio tracks, subtitles) via FFprobe
- Support for Movies, TV, and custom library categories
- In-app directory browser for adding library paths
- Real-time file counts, total size, and last-scan timestamps

### Smart Encoding
- Transcode to **H.265 / HEVC**, **AV1**, or **H.264**
- **NVIDIA NVENC** hardware acceleration with automatic CPU fallback
- Quality presets (High / Balanced / Compressed) mapped to per-codec CRF values
- **Safe encode flow** — encodes to a temporary file, runs an FFmpeg integrity check, then atomically replaces the original only if the check passes
- Batch encode multiple files in one operation
- Size savings estimate before committing (typical 40–55% reduction vs H.264)
- Read-rate limiting to protect NAS drives during in-place encodes

### Quality Analysis
- Identify encode candidates and estimate space savings across your entire library
- Quality grade distribution, codec breakdown by size
- Detect audio sync issues (>250 ms offset)
- Flag undefined/missing language tags on audio and subtitle tracks

### File Verification
- **Quick mode** — FFmpeg integrity decode pass
- **Deep mode** — playback analysis for artifacts, framerate drops, stutter, and bitrate anomalies
- Per-file or bulk verification queued in the background

### Audio & Subtitle Tools
- Tag audio track languages
- Convert codecs, adjust bitrate, add stereo downmix
- Extract subtitle tracks to `.srt` files by language
- Fix audio/video sync offset
- Burn subtitles into the video stream with Whisper-generated English subtitles for foreign content
- Remove unwanted audio or subtitle tracks

### Foreign Language Detection
- Sample-based (6 × 30s clips) or full-file audio extraction
- Transcription via **Whisper large-v3-turbo**
- Language classification via **Ollama**
- Automatic subtitle burn queuing for flagged files

### Automation
- Visual workflow builder (drag-and-drop nodes via React Flow)
- Triggers: **Sonarr import**, **Radarr import**, **file added**, **manual / API**
- Actions: encode, verify, audio patch, subtitle extraction, foreign scan, and more
- Manual run with a media ID for testing
- Full run history with per-step status

### File Naming
- Rename files using token-based patterns: `{Title}`, `{Year}`, `{Season}`, `{Episode}`, `{Resolution}`, `{Codec}`
- Preview all changes before applying
- Selective apply — choose which files to rename
- Full undo history

### Distributed Workers
- Deploy additional worker nodes on any machine (GPU or CPU)
- Workers connect via Redis (BullMQ) — no direct server-to-worker networking required
- NVIDIA GPU passthrough for NVENC hardware encoding
- Per-worker concurrency control, pause/resume, and live status
- Browser-based Config UI on each worker (port 4000) — no restart needed to change settings
- UDP multicast auto-discovery on the LAN — zero-config setup

### Integrations
- **Sonarr** / **Radarr** webhook receiver — trigger workflows on new imports
- **Plex** library refresh after encode completes
- **Telegram** notifications — per-event toggles (encode complete/failed, verify failed, scan complete)

### Security
- Username/password authentication with JWT
- Per-session tokens stored in the browser
- Worker secret — shared key that all worker nodes must present to register
- Authentication can be disabled for trusted private networks

---

## Architecture

```
┌─────────────────────────────────────────┐
│              MediaMan Server            │
│  Express + Socket.io   (port 8080)      │
│  SQLite database                        │
│  BullMQ job dispatcher                  │
│  FFmpeg / FFprobe                       │
└──────────┬──────────────────────────────┘
           │  Redis (BullMQ queues)
    ┌──────┴──────┐
    │             │
┌───▼───┐   ┌────▼────┐
│Worker │   │ Worker  │   ...additional workers
│ GPU   │   │  CPU    │
│Node.js│   │ Node.js │
│FFmpeg │   │ FFmpeg  │
└───────┘   └─────────┘
```

- The **server** handles the web UI, REST API, database, and job scheduling
- **Workers** consume jobs from Redis queues and do the actual encoding/processing
- The server can also process jobs locally (acts as its own worker when no external workers are registered)
- All media files must be accessible at the same path from both the server and any workers (NFS share recommended)

---

## Requirements

- **Docker** (or Unraid). Everything else is inside the image: FFmpeg with NVENC, the job queue (Redis), the database.
- *(Optional)* **NVIDIA GPU** for hardware encoding: on Unraid the Nvidia Driver plugin, elsewhere the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html). Without one, MediaMan encodes on the CPU.
- *(Optional)* **Whisper** / **Ollama** endpoints for foreign language detection.

---

## Installation

### Unraid

1. *(GPU only)* Install the **Nvidia Driver** plugin from Apps.
2. Add the template: **Docker → Add Container → Template repositories**, or save
   [`deploy/unraid/mediaman.xml`](deploy/unraid/mediaman.xml) as
   `/boot/config/plugins/dockerMan/templates-user/my-MediaMan.xml` and pick **MediaMan** from the template list.
3. Set **Media** to your media folder. *(GPU: switch to Advanced View and add `--runtime=nvidia` to Extra Parameters.)*
4. **Apply**, then open the Web UI. MediaMan asks you to create your admin account, then a
   Getting started checklist on the Dashboard walks you through adding and scanning a library.

Unraid creates the folders; MediaMan creates its database, secrets and job queue on first start.
Full details, including moving an existing install: [deploy/SERVER-UNRAID.md](deploy/SERVER-UNRAID.md).

### Docker Compose

```bash
curl -fsSLO https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/docker-compose.yml
MEDIA_DIR=/path/to/your/media docker compose up -d
```

Open `http://your-server-ip:9052` and create your admin account. Remove the `deploy:` block in
the compose file if the machine has no NVIDIA GPU.

### docker run

```bash
docker run -d --name mediaman --restart unless-stopped \
  -p 9052:8080 -p 6390:6390 \
  -v /path/to/your/media:/Media \
  -v mediaman-data:/app/data \
  --gpus all \
  ghcr.io/doubleampersand/mediaman:latest
```

(Drop `--gpus all` without an NVIDIA GPU; drop `-p 6390:6390` if you won't add workers.)

---

### Worker Nodes

Deploy a worker on any additional machine that you want to use for encoding.

#### GPU Worker (NVIDIA)

```bash
# Create docker-compose.worker.yml
curl -O https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/docker-compose.worker.yml

# Edit the file to set your server/Redis IPs, then:
docker compose -f docker-compose.worker.yml up -d
```

#### CPU Worker

```yaml
services:
  mediaman-worker:
    image: ghcr.io/doubleampersand/mediaman-worker:cpu
    container_name: mediaman-worker
    restart: unless-stopped
    network_mode: host
    volumes:
      - worker-config:/workspace
    environment:
      WORKER_NAME: my-worker
      SERVER_URL: ""          # blank = auto-discover on LAN
      REDIS_URL: ""           # blank = auto-discover on LAN
      HAS_GPU: "false"
      MAX_CONCURRENT: "2"
      CONTROL_PORT: "4000"

volumes:
  worker-config:
```

#### Platform-specific guides

**Synology NAS**
Deploy using `/deploy/synology/docker-compose.yml` from the repository. Mount your Synology shared folders at `/mnt/user`.

**Generic Linux / Windows / Mac**
Use `/deploy/generic/docker-compose.yml`. Pass `--profile gpu` for GPU workers.

#### Configuring a worker

Once the container is running, open `http://worker-ip:4000` in a browser. Fill in:

| Field | Value |
|---|---|
| Server URL | `http://your-mediaman-server:9052` |
| Redis URL | `redis://your-redis-host:6379` |
| Worker Name | Any display name |
| Max Concurrent Jobs | Recommended: 1–2 per GPU, 2–4 for CPU |
| GPU / NVENC | Enable if the machine has an NVIDIA GPU |
| Worker Secret | Copy from Settings → Security → Worker Secret in the main app |

Click **Save & Apply**. The worker will appear online in the main app under **Workers** within a few seconds.

#### Updating workers

```bash
docker compose -f docker-compose.worker.yml pull
docker compose -f docker-compose.worker.yml up -d
```

---

## Configuration

### Server environment variables

All optional: a default install sets none of them.

| Variable | Default | Description |
|---|---|---|
| `TZ` | UTC | Time zone for quiet hours and scheduled scans |
| `REDIS_URL` | *(built-in)* | Use your own Redis instead of the bundled one |
| `REDIS_PUBLIC_PORT` | `6390` | Host port the built-in Redis is published on, handed to workers when they pair. Only set it if you map a different host port |
| `JWT_SECRET` | *(generated, kept in the database)* | Session signing key |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | *(none)* | Create an admin without the browser setup (must change password on first login) |
| `PORT` | `8080` | Port inside the container |
| `DATA_DIR` | `/app/data` | Database, settings, built-in Redis data |
| `MEDIAMAN_WORK_DIR` | `/app/data/work` | Encode scratch space |

### Worker environment variables

| Variable | Default | Description |
|---|---|---|
| `SERVER_URL` | *(auto-discover)* | MediaMan server URL |
| `REDIS_URL` | *(auto-discover)* | Redis connection string |
| `WORKER_NAME` | `worker` | Display name shown in the Workers page |
| `HAS_GPU` | `false` | Set `true` to enable NVENC hardware encoding |
| `MAX_CONCURRENT` | `2` | Maximum simultaneous jobs |
| `WORKER_TEMP_DIR` | `/tmp/mediaman-work` | Scratch space for encode intermediates |
| `ENCODE_MODE` | `auto` | `auto`, `localcopy`, or `inplace`. Use `inplace` when the worker runs on the same machine as the media storage — copying to local scratch there doubles disk I/O for no benefit. Also settable in the worker Config UI. |
| `CONTROL_PORT` | `4000` | Port for the worker Config UI |
| `WORKER_SECRET` | *(empty)* | Must match the secret set in Settings → Security |

---

## First-time Setup

1. **Create your admin account**: the first time you open the web UI it asks for one.
2. **Follow Getting started** on the Dashboard: add a library (under `/Media`), scan it, and check
   the GPU. Each step ticks itself off.
3. *(Optional)* **Connect Radarr / Sonarr / Plex**: Settings → Services.
4. *(Optional)* **Add workers**: install the worker on another machine, open its Config UI
   (`http://worker-ip:4000`), enter this server's URL, and pair it with a code from the Workers page.
   It picks up the job queue address and media path from the server.
5. *(Optional)* **Telegram alerts**: Settings → Alerts. **Automation**: Automation → New.

---

## Usage

### Encoding a file

1. Open **Library**, find a file, click **Encode**.
2. Choose codec, quality preset, and whether to use GPU.
3. Review the size estimate, click **Queue Encode**.
4. Monitor progress in **Jobs**.

### Batch encoding

Select multiple files in Library using the checkboxes, then click **Encode Selected** in the toolbar.

### Running the Quality Analyser

Open **Analyze** to see which files would benefit most from re-encoding and the estimated space savings across your library.

### Automating new imports

1. In Sonarr/Radarr, add a webhook pointing to `http://your-mediaman-server:9052/api/webhooks/sonarr` (or `/radarr`).
2. In MediaMan, go to **Automation → New**, add a **Sonarr Import** trigger and an **Encode** action, save and enable the workflow.
3. New imports will be automatically encoded using your default settings.

---

## Data & Backups

All persistent data lives in the `./data` directory (mapped to `/app/data` in the container):

```
data/
  mediaflow.db       SQLite database (library index, jobs, settings)
```

To back up, copy the `data/` folder. Docker image updates and `docker compose down` never touch this directory — only `docker compose down -v` combined with `rm -rf ./data` would wipe it.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Node.js, Express, Socket.io |
| Database | SQLite (via better-sqlite3) |
| Job queue | BullMQ + Redis |
| Frontend | React, Vite, Tailwind CSS |
| Charts | Recharts |
| Workflow builder | React Flow |
| Media processing | FFmpeg, FFprobe |
| AI / transcription | Whisper, Ollama |
| Notifications | Telegram Bot API |
| Container | Docker, NVIDIA Container Toolkit |

---

## Contributing

Pull requests are welcome. For large changes please open an issue first.

```bash
# Clone and install
git clone https://github.com/DoubleAmperSand/mediaman.git
cd mediaman/mediaflow

# Server
cd server && npm install && npm run dev

# Client (separate terminal)
cd client && npm install && npm run dev
```

The client dev server proxies API requests to `localhost:8080` by default.

---

## License

MIT
