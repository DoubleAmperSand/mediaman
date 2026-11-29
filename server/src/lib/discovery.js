import { createSocket } from 'dgram';
import { networkInterfaces } from 'os';
import { broadcastRedisUrl } from './redis-url.js';

const MULTICAST_ADDR = '239.255.42.42';
const DISCOVERY_PORT = 7654;

function getLocalIp() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

export function startDiscoveryBroadcast(port = 3001) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true });

  socket.bind(() => {
    socket.setMulticastTTL(4);
    try { socket.addMembership(MULTICAST_ADDR); } catch (_) {}
  });

  // No password ever goes out on multicast. A worker on a password-protected Redis (the
  // bundled one) gets the full address when it pairs instead.
  const host = getLocalIp();
  const payload = Buffer.from(JSON.stringify({
    type:    'mediaman-server',
    name:    'MediaMan',
    host,
    port,
    redisUrl: broadcastRedisUrl(host)
  }));

  function broadcast() {
    socket.send(payload, 0, payload.length, DISCOVERY_PORT, MULTICAST_ADDR, () => {});
  }

  broadcast();
  const interval = setInterval(broadcast, 30000);

  socket.on('error', () => {});
  console.log(`Discovery broadcast active (multicast ${MULTICAST_ADDR}:${DISCOVERY_PORT})`);

  return () => { clearInterval(interval); socket.close(); };
}
