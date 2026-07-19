#!/bin/sh
# MediaMan Worker — one-line installer
# Usage: curl -fsSL https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/mediaflow/deploy/install.sh | sh
# Or with GPU: HAS_GPU=true curl -fsSL ... | sh

set -e

IMAGE_CPU="ghcr.io/doubleampersand/mediaman-worker:cpu"
IMAGE_GPU="ghcr.io/doubleampersand/mediaman-worker:latest"
CONTROL_PORT="${CONTROL_PORT:-4000}"
WORKER_NAME="${WORKER_NAME:-$(hostname)-worker}"
HAS_GPU="${HAS_GPU:-false}"
MAX_CONCURRENT="${MAX_CONCURRENT:-2}"

if [ "$HAS_GPU" = "true" ]; then
  IMAGE="$IMAGE_GPU"
  GPU_FLAGS="--gpus all --runtime=nvidia"
  echo "Using GPU image with NVIDIA support"
else
  IMAGE="$IMAGE_CPU"
  GPU_FLAGS=""
  echo "Using CPU image"
fi

echo "Pulling $IMAGE ..."
docker pull "$IMAGE"

# Stop and remove existing container if present
docker rm -f mediaman-worker 2>/dev/null || true

echo "Starting MediaMan Worker..."
docker run -d \
  --name mediaman-worker \
  --restart unless-stopped \
  --network host \
  -v mediaman-worker-config:/workspace \
  -e WORKER_NAME="$WORKER_NAME" \
  -e SERVER_URL="${SERVER_URL:-}" \
  -e REDIS_URL="${REDIS_URL:-}" \
  -e HAS_GPU="$HAS_GPU" \
  -e MAX_CONCURRENT="$MAX_CONCURRENT" \
  -e CONTROL_PORT="$CONTROL_PORT" \
  $GPU_FLAGS \
  "$IMAGE"

echo ""
echo "✓ Worker started"
echo "  Config UI:  http://$(hostname -I | awk '{print $1}'):${CONTROL_PORT}"
echo "  Logs:       docker logs -f mediaman-worker"
echo ""
echo "The worker will auto-discover your MediaMan server on the local network."
echo "If it doesn't connect within 60 seconds, open the Config UI to set the server URL manually."
