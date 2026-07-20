FROM nvidia/cuda:12.4.1-base-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive

# Install Node.js 20 + FFmpeg with NVENC/NVDEC support
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y --no-install-recommends \
        nodejs ffmpeg python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY worker/package.json .
RUN npm install --production

# Worker shares processors and libs from the server source tree
COPY server/src/processors ./server/src/processors
COPY server/src/lib ./server/src/lib
COPY server/src/db ./server/src/db
COPY worker/src ./src

ENV NODE_ENV=production
ENV NVIDIA_DRIVER_CAPABILITIES=video,compute,utility
ENV NVIDIA_VISIBLE_DEVICES=all

EXPOSE 4000

CMD ["node", "src/index.js"]
