import { createPassengerHost } from './passengerHost.js';
const turn = new MessageChannel();
let next = null;
turn.port1.onmessage = () => next();
const host = createPassengerHost(
(message, buffers = []) => self.postMessage(message, buffers),
(fn) => {
next = fn;
turn.port2.postMessage(0);
},
);
self.addEventListener('message', ({ data }) => host.take(data));
