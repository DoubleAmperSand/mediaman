# MediaMan Worker

A lightweight worker node for [MediaMan](../README.md) that processes encoding, verification, and media analysis jobs distributed via Redis.

Deploy one or more workers on any machine — your main server, a dedicated NAS, a gaming PC, or a cloud VM — to scale processing capacity horizontally.

---

## Quick Start

### GPU Worker (NVIDIA)

```bash
docker run -d \
  --name mediaman-worker \
  --restart unless-stopped \
  --gpus all \
  --network host \
  -e WORKER_NAME=my-gpu-worker \
  -e HAS_GPU=true \
  -e MAX_CONCURRENT=2 \
  -v worker-config:/workspace \
  ghcr.io/doubleampersand/mediaman-worker:latest
```

### CPU Worker

```bash
docker run -d \
  --name mediaman-worker \
  --restart unless-stopped \
  --network host \
  -e WORKER_NAME=my-cpu-worker \
  -e HAS_GPU=false \
  -e MAX_CONCURRENT=4 \
  -v worker-config:/workspace \
  ghcr.io/doubleampersand/mediaman-worker:cpu
```

Then open `http://localhost:4000` and enter your server URL, Redis URL, and worker secret.

---

## Docker Compose

### GPU (NVIDIA)

```yaml
services:
  mediaman-worker:
    image: ghcr.io/doubleampersand/mediaman-worker:latest
    container_name: mediaman-worker
    restart: unless-stopped
    network_mode: host
    volumes:
      - worker-config:/workspace
      - /mnt/user:/mnt/user:rw        # must match server's media path
      - /tmp/mediaman-work:/tmp/mediaman-work
    environment:
      WORKER_NAME: my-worker
      HAS_GPU: "true"
      MAX_CONCURRENT: "2"
      WORKER_TEMP_DIR: /tmp/mediaman-work
      # Leave SERVER_URL and REDIS_URL blank for LAN auto-discovery
      # or set them explicitly:
      # SERVER_URL: http://192.168.1.100:9052
      # REDIS_URL: redis://192.168.1.100:6379
      # WORKER_SECRET: your-secret-here
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu, video, compute, utility]

volumes:
  worker-config:
```

### CPU

```yaml
services:
  mediaman-worker:
    image: ghcr.io/doubleampersand/mediaman-worker:cpu
    container_name: mediaman-worker
    restart: unless-stopped
    network_mode: host
    volumes:
      - worker-config:/workspace
      - /mnt/user:/mnt/user:rw
    environment:
      WORKER_NAME: my-cpu-worker
      HAS_GPU: "false"
      MAX_CONCURRENT: "4"

volumes:
  worker-config:
```

---

## Configuration

All settings can be changed live through the browser UI at `http://worker-ip:4000` — no restart required.

| Variable | Default | Description |
|---|---|---|
| `WORKER_NAME` | `worker` | Display name shown in the MediaMan UI |
| `HAS_GPU` | `false` | Set `true` to enable NVIDIA NVENC hardware encoding |
| `MAX_CONCURRENT` | `2` | Maximum simultaneous jobs |
| `SERVER_URL` | *(auto-discover)* | MediaMan server — e.g. `http://192.168.1.100:9052` |
| `REDIS_URL` | *(auto-discover)* | Redis — e.g. `redis://192.168.1.100:6379` |
| `WORKER_SECRET` | *(empty)* | Must match the secret set in MediaMan → Settings → Security |
| `WORKER_TEMP_DIR` | `/tmp/mediaman-work` | Scratch space for encode intermediates |
| `ENCODE_MODE` | `auto` | `auto`, `localcopy`, or `inplace` — see below. Also settable in the Config UI. |
| `CONTROL_PORT` | `4000` | Port for the Config UI |

### Encode mode

A worker normally copies the source to local scratch, encodes it there, and copies the result
back. That is the right choice when the media is reached over the network: streaming a whole
encode over SMB keeps a mechanical array seeking for the entire job.

Set `ENCODE_MODE=inplace` when the worker runs **on the same machine as the storage**. Copying
a file to scratch on that box means reading and writing the same disks twice for no gain —
in-place lets FFmpeg read and write the array directly, at the rate it actually encodes.

Transfers in `localcopy` mode are throttled by the server's
**Settings → Performance → Concurrent NAS Transfers** limit, which is shared across every
worker.

### Auto-discovery

If `SERVER_URL` and `REDIS_URL` are left blank, the worker listens for UDP multicast broadcasts from the server on the LAN and configures itself automatically. This requires `network_mode: host` in Docker Compose.

---

## Media Paths

The worker must be able to access media files at the **same paths** as the server. On a home network the recommended approach is an NFS share:

**Unraid** — mount the Unraid array share:
```bash
sudo mount -t nfs 192.168.1.x:/mnt/user /mnt/user
```

**Synology / QNAP** — mount a shared folder:
```bash
sudo mount -t nfs 192.168.1.x:/volume1/Media /mnt/user/Media
```

Then mount it into the worker container:
```yaml
volumes:
  - /mnt/user:/mnt/user:rw
```

---

## Prerequisites

### NVIDIA GPU Workers

Install the NVIDIA Container Toolkit on the host before starting the container:

**Ubuntu / Debian:**
```bash
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
curl -s -L https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | \
  sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' | \
  sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list
sudo apt-get update && sudo apt-get install -y nvidia-container-toolkit
sudo systemctl restart docker
```

**Unraid** — GPU passthrough is configured in the container settings UI (enable GPU passthrough, set runtime to `nvidia`).

**Synology** — install the Container Manager package and enable the NVIDIA runtime.

---

## Updating

```bash
docker compose -f docker-compose.worker.yml pull
docker compose -f docker-compose.worker.yml up -d
```

Or with `docker run`:
```bash
docker pull ghcr.io/doubleampersand/mediaman-worker:latest
docker stop mediaman-worker && docker rm mediaman-worker
# re-run the original docker run command
```

---

## Available Images

| Tag | Description |
|---|---|
| `latest` | NVIDIA CUDA base — for GPU workers |
| `cpu` | Slim image without CUDA — for CPU-only workers |

---

## What Jobs Does the Worker Process?

- **Encode** — transcode video to H.265, AV1, or H.264 with optional NVENC acceleration
- **Verify** — quick integrity check or deep playback analysis
- **Audio patch** — language tagging, codec conversion, stereo downmix
- **Audio sync** — detect and fix audio/video offset
- **Audio remove** — strip unwanted audio tracks
- **Subtitle extract** — pull subtitle tracks to `.srt` files
- **Subtitle burn** — burn Whisper-generated subtitles into the video
- **Subtitle remove** — strip all subtitle tracks
- **Foreign scan** — Whisper + Ollama language detection
- **Track remove** — remove arbitrary tracks by stream index
- **Scan** — FFprobe media metadata indexing

---

## Troubleshooting

**Worker shows "Server unreachable" in the Config UI**
- Check that `SERVER_URL` points to the correct host and port
- Ensure the Worker Secret matches the one in MediaMan → Settings → Security
- If using auto-discovery, make sure `network_mode: host` is set

**Worker is not appearing in MediaMan → Workers**
- Confirm Redis is reachable from the worker (`REDIS_URL` is correct)
- Check worker logs: `docker logs mediaman-worker`

**GPU not detected**
- Verify the NVIDIA Container Toolkit is installed: `nvidia-smi` should work inside the container
- Ensure `runtime: nvidia` or `--gpus all` is set and `HAS_GPU=true`
- Check the System Health panel in MediaMan — it will show whether NVENC is available
