#!/bin/sh
# MediaMan server start-up. Makes a fresh install work with nothing but a media folder and an
# app-data folder mapped in:
#   - creates the folders it needs under DATA_DIR (database, encode scratch, Redis)
#   - with no REDIS_URL given, runs the bundled Redis (password-protected, data kept in
#     DATA_DIR/redis) and points MediaMan at it; workers are handed the address when they pair
#   - with REDIS_URL given, uses that Redis and starts nothing extra
set -e

DATA_DIR="${DATA_DIR:-/app/data}"
export DATA_DIR
mkdir -p "$DATA_DIR" "${MEDIAMAN_WORK_DIR:-$DATA_DIR/work}"

if [ -z "$REDIS_URL" ]; then
  # 6390, not Redis's usual 6379: Unraid boxes and NASes often already run a Redis there,
  # and with host networking (or a 6379:6379 mapping) the two would clash.
  REDIS_PORT="${REDIS_PORT:-6390}"
  REDIS_DIR="$DATA_DIR/redis"
  mkdir -p "$REDIS_DIR"
  PASS_FILE="$REDIS_DIR/.password"
  if [ ! -s "$PASS_FILE" ]; then
    ( umask 077; head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$PASS_FILE" )
  fi
  PASS="$(cat "$PASS_FILE")"
  CONF="$REDIS_DIR/redis.conf"
  ( umask 077; cat > "$CONF" <<CONF
bind 0.0.0.0
port $REDIS_PORT
protected-mode no
requirepass $PASS
dir $REDIS_DIR
appendonly yes
appendfsync everysec
save 900 1
maxclients 10000
logfile $REDIS_DIR/redis.log
CONF
  )
  # Keep Redis running for as long as the container is: restart it if it ever exits.
  ( while true; do redis-server "$CONF" || true; echo "[redis] exited — restarting in 2s" >&2; sleep 2; done ) &
  export REDIS_URL="redis://:$PASS@127.0.0.1:$REDIS_PORT"
  echo "[start] Using the bundled Redis (data in $REDIS_DIR)"
else
  echo "[start] Using external Redis from REDIS_URL"
fi

exec node src/index.js
