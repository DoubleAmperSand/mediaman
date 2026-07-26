import { io } from 'socket.io-client';

const socket = io({
  path: '/socket.io',
  auth: (cb) => cb({ token: localStorage.getItem('mm_token') }),
});

export default socket;
