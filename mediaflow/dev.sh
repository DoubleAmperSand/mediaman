#!/bin/bash
# Start MediaFlow dev servers
# Redis must be running separately (Unraid Docker container)

echo "Starting MediaFlow dev servers..."

# Server (Express + Socket.io)
cd /workspace/mediaflow/server
node src/index.js > /tmp/mediaflow-server.log 2>&1 &
SERVER_PID=$!
echo "Server PID $SERVER_PID — logs: /tmp/mediaflow-server.log"

# Client (Vite)
cd /workspace/mediaflow/client
npm run dev > /tmp/mediaflow-vite.log 2>&1 &
VITE_PID=$!
echo "Vite   PID $VITE_PID  — logs: /tmp/mediaflow-vite.log"

echo ""
echo "App ready at http://localhost:5173"
echo "To stop: kill $SERVER_PID $VITE_PID"
