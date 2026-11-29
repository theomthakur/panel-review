// Listen, retrying briefly if the port is still held. Under `tsx watch` a restart can
// start the new process before the old one has released its port; without a retry the
// new process dies with EADDRINUSE and the app stays down until someone restarts it.
import type { Express } from 'express';

export function listenWithRetry(app: Express, port: number, onListening: () => void, attempts = 20, delayMs = 500): void {
  const server = app.listen(port, onListening);
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && attempts > 1) {
      setTimeout(() => listenWithRetry(app, port, onListening, attempts - 1, delayMs), delayMs);
      return;
    }
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is still in use after ${Math.round((20 * delayMs) / 1000)} s. Stop the other process using it, then restart.`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });
}
