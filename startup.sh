#!/bin/bash
# Recreate symlinks that supervisor needs to find server/client via old mediaflow/ paths.
# supervisord.conf (managed by DevDock) points to /workspace/mediaflow/server and
# /workspace/mediaflow/client — these symlinks bridge to the real locations at workspace root.
mkdir -p /workspace/mediaflow
ln -sfn /workspace/server /workspace/mediaflow/server
ln -sfn /workspace/client /workspace/mediaflow/client
