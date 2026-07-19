#!/bin/bash
# Start MediaMan dev servers
# Redis must be running separately (Unraid Docker container)

echo "Starting MediaMan dev servers..."

# Server (Express + Socket.io)
cd /workspace/mediaflow/server
node src/index.js > /tmp/mediaman-server.log 2>&1 &
SERVER_PID=$!
echo "Server PID $SERVER_PID — logs: /tmp/mediaman-server.log"

# Client (Vite)
cd /workspace/mediaflow/client
npm run dev > /tmp/mediaman-vite.log 2>&1 &
VITE_PID=$!
echo "Vite   PID $VITE_PID  — logs: /tmp/mediaman-vite.log"

echo ""
echo "App ready at http://localhost:5173"
echo "To stop: kill $SERVER_PID $VITE_PID"
