# Stage 1 — Build the React client
FROM node:20-alpine AS client-build
WORKDIR /client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2 — Production server
# nvidia/cuda base ensures the NVIDIA encode/decode libraries are accessible
# at runtime when the container is started with --gpus (NVENC for FFmpeg).
FROM nvidia/cuda:12.4.1-base-ubuntu22.04

# Suppress interactive apt prompts
ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js 20 + build tools (ffmpeg installed separately below as a static NVENC build)
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates xz-utils && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y --no-install-recommends \
        nodejs python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

# Bundled Redis 7 for the job queue, from Redis's own repository (Ubuntu 22.04 ships 6.0,
# older than BullMQ wants). Only started when no external REDIS_URL is given.
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends gnupg lsb-release; \
    curl -fsSL https://packages.redis.io/gpg | gpg --dearmor -o /usr/share/keyrings/redis-archive-keyring.gpg; \
    echo "deb [signed-by=/usr/share/keyrings/redis-archive-keyring.gpg] https://packages.redis.io/deb $(lsb_release -cs) main" > /etc/apt/sources.list.d/redis.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends redis-server; \
    rm -rf /var/lib/apt/lists/*

# FFmpeg with NVENC/NVDEC. Use the BtbN static "gpl" build rather than Ubuntu's apt ffmpeg:
# it is current (matches the dev binary at /workspace/bin), reliably ships the *_nvenc
# encoders, and dlopen's the host's libnvidia-encode at runtime — which the NVIDIA container
# runtime provides, so the container must be started with --gpus all / --runtime=nvidia.
# Two FFmpeg builds, because NVENC's minimum driver moves with the SDK. Master (current) is
# the default; builds from 2026-06 onward need SDK 13.1 / driver >= 610 and refuse to open the
# encoder on anything older. The pinned May-2026 build still speaks SDK 13.0, so it covers
# drivers below that. The app probes both at startup and uses whichever this host's driver can
# actually drive, falling back to CPU only if neither works.
ARG FFMPEG_COMPAT_TAG=autobuild-2026-05-31-13-22
ARG FFMPEG_COMPAT_ASSET=ffmpeg-N-124714-g49a77d37be-linux64-gpl.tar.xz
RUN set -eux; \
    curl -fsSL https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz -o /tmp/ffmpeg.tar.xz; \
    mkdir -p /tmp/ffmpeg; tar -xJf /tmp/ffmpeg.tar.xz -C /tmp/ffmpeg --strip-components=1; \
    cp /tmp/ffmpeg/bin/ffmpeg /tmp/ffmpeg/bin/ffprobe /usr/local/bin/; \
    curl -fsSL "https://github.com/BtbN/FFmpeg-Builds/releases/download/${FFMPEG_COMPAT_TAG}/${FFMPEG_COMPAT_ASSET}" -o /tmp/ffmpeg-compat.tar.xz; \
    mkdir -p /tmp/ffmpeg-compat; tar -xJf /tmp/ffmpeg-compat.tar.xz -C /tmp/ffmpeg-compat --strip-components=1; \
    cp /tmp/ffmpeg-compat/bin/ffmpeg /usr/local/bin/ffmpeg-compat; \
    chmod +x /usr/local/bin/ffmpeg /usr/local/bin/ffprobe /usr/local/bin/ffmpeg-compat; \
    rm -rf /tmp/ffmpeg /tmp/ffmpeg.tar.xz /tmp/ffmpeg-compat /tmp/ffmpeg-compat.tar.xz

WORKDIR /app
COPY server/package*.json ./
RUN npm install --production
COPY server/src ./src

# Copy the built client so Express serves it as a SPA
COPY --from=client-build /client/dist ./public

ENV NODE_ENV=production
# Listen on 8080 and keep the database in /app/data (mount a host folder there) unless the
# deployment says otherwise. Without DATA_DIR the database landed in /data, outside any mount.
ENV PORT=8080
ENV DATA_DIR=/app/data
# Encode scratch lives in the app-data folder so it's on a real disk, not the docker image.
ENV MEDIAMAN_WORK_DIR=/app/data/work
# Tell the NVIDIA runtime which driver capabilities to expose
ENV NVIDIA_DRIVER_CAPABILITIES=video,compute,utility
ENV NVIDIA_VISIBLE_DEVICES=all

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# 8080 = web UI and API; 6390 = the bundled Redis (not 6379, so it never clashes with a Redis
# already on the host), which remote workers connect to.
EXPOSE 8080 6390
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${PORT}/api/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
