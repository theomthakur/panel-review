import './env'; // must come first: loads app/.env
import { createApp } from './app';
import { listenWithRetry } from './listen';
import { httpTransport, initialSync, useTransport } from './sources/ingest';

// The running app pulls its synthetic source data over HTTP from the mock source server.
const sourcesUrl = process.env.SOURCES_URL ?? 'http://localhost:3002';
useTransport(httpTransport(sourcesUrl));

const port = Number(process.env.PORT ?? 3001);
listenWithRetry(createApp(), port, () => {
  console.log(`Veev leak-investigation API (synthetic data) on http://localhost:${port}/api, sources from ${sourcesUrl}`);
  void initialSync();
});
