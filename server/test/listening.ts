// One listening HTTP server per test file. Passing an unstarted app to supertest makes it
// start and stop a fresh server for every request, which occasionally resets mid-request
// (ECONNRESET, or a stalled request that times out) on recent Node versions.
import { afterAll } from 'vitest';
import type { Express } from 'express';
import type { Server } from 'node:http';

export async function listening(app: Express): Promise<Server> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return server;
}
