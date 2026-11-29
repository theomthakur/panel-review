import './env';
import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app';
import { createMockSourcesApp } from './mock-sources';
import { httpTransport, initialSync, isReady, useTransport } from './sources/ingest';

const passcode = process.env.DEMO_PASSCODE;
if (!passcode?.trim()) throw new Error('Set DEMO_PASSCODE before starting the hosted demo.');

const webRoot = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const indexPage = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url));
const authorization = 'Basic ' + Buffer.from(`reviewer:${passcode}`).toString('base64');
const digest = (text: string) => createHash('sha256').update(text).digest();
const expected = digest(authorization);

const mockServer = createMockSourcesApp().listen(0, '127.0.0.1');
await once(mockServer, 'listening');
const address = mockServer.address();
if (!address || typeof address === 'string') throw new Error('Could not start the mock source server.');
useTransport(httpTransport(`http://127.0.0.1:${address.port}`));

const app = express();
app.disable('x-powered-by');
app.get('/healthz', (_req, res) => {
  const ready = isReady();
  res.status(ready ? 200 : 503).json({ ready });
});
app.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Robots-Tag', 'noindex');
  if (!timingSafeEqual(expected, digest(req.get('authorization') ?? ''))) {
    res.set('WWW-Authenticate', 'Basic realm="Panel Review", charset="UTF-8"');
    res.status(401).send('Enter the Panel Review demo credentials.');
    return;
  }
  next();
});

const api = createApp();
app.use((req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) api(req, res, next);
  else next();
});
app.use(express.static(webRoot));
app.get('/', (_req, res) => res.sendFile(indexPage));

const port = Number(process.env.PORT ?? 3001);
app.listen(port, '0.0.0.0', () => {
  console.log(`Panel Review hosted demo listening on port ${port}`);
  void initialSync();
});
