import { createSocket } from 'dgram';

const MULTICAST_ADDR = '239.255.42.42';
const DISCOVERY_PORT = 7654;

export function startDiscoveryListener(onServerFound) {
  const socket = createSocket({ type: 'udp4', reuseAddr: true });

  socket.on('message', (msg, rinfo) => {
    try {
      const data = JSON.parse(msg.toString());
      if (data.type === 'mediaflow-server') {
        onServerFound({
          serverUrl: `http://${rinfo.address}:${data.port}`,
          redisUrl:  data.redisUrl || null,
          name:      data.name || 'MediaFlow',
          address:   rinfo.address,
          port:      data.port
        });
      }
    } catch (_) {}
  });

  socket.on('error', () => {});

  socket.bind(DISCOVERY_PORT, () => {
    try {
      socket.addMembership(MULTICAST_ADDR);
      socket.setMulticastTTL(4);
    } catch (_) {}
  });

  return socket;
}

export function getLocalIp() {
  const { networkInterfaces } = await import('os');
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}
