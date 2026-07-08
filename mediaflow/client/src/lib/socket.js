import { io } from 'socket.io-client';

// Single shared connection for the entire app
const socket = io({ path: '/socket.io' });
export default socket;
