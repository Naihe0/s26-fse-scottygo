import { createServer } from 'node:http';
import { Server } from 'socket.io';

/** The browser uses its normal Socket.IO handshake and room subscriptions. */
export async function socketFixture() {
  const http = createServer();
  const socket = new Server(http, { serveClient: false });
  const roomWatchers = new Set();
  const checkRooms = () => roomWatchers.forEach((check) => check());
  let resume;
  socket.on('connection', (client) => {
    client.on('subscribeRoute', async ({ routeId }, joined) => {
      if (typeof joined === 'function' && resume?.routeId === routeId) {
        const { duringJoin } = resume;
        resume = undefined;
        await duringJoin();
      }
      await client.join(routeId);
      if (typeof joined === 'function') joined();
      checkRooms();
    });
    client.on('unsubscribeRoute', ({ routeId }) => {
      client.leave(routeId);
      checkRooms();
    });
    client.on('disconnect', checkRooms);
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + http.address().port;
  return {
    origin: base,
    beforeNextResume(routeId, duringJoin) {
      resume = { routeId, duringJoin };
    },
    waitForSubscribers(routeId, count) {
      return new Promise((resolve, reject) => {
        const check = () => {
          const members = socket.sockets.adapter.rooms.get(routeId)?.size ?? 0;
          if (count === 0 ? members !== 0 : members < count) return;
          clearTimeout(timer);
          roomWatchers.delete(check);
          resolve();
        };
        const timer = setTimeout(() => {
          roomWatchers.delete(check);
          reject(
            new Error(`Expected ${count} socket subscribers for ${routeId}`)
          );
        }, 6500);
        roomWatchers.add(check);
        check();
      });
    },
    interrupt() {
      // Break Engine.IO without explicitly signing the rider out.
      for (const client of socket.sockets.sockets.values()) client.conn.close();
    },
    notify(id = 'fixture-alert') {
      const notice = {
        _id: id,
        routeId: '61C',
        vid: '4100',
        reportId: 'r1',
        message: 'Bus 4100 has standing room.',
        changedFields: ['crowdedness'],
        createdAt: new Date().toISOString()
      };
      socket.to('61C').emit('liveNotification', notice);
      return notice;
    },
    serviceChange() {
      socket.emit('alertUpdate', []);
    },
    close: () => new Promise((resolve) => socket.close(resolve))
  };
}
