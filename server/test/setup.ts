// Every test file starts from a synced snapshot, pulled through the same ingestion
// pipeline the running app uses (in-process transport instead of HTTP).
import { beforeAll } from 'vitest';
import { inProcessTransport, syncAll, useTransport } from '../src/sources/ingest';
import { resetMock } from '../src/sources/fixture-sources';

beforeAll(async () => {
  resetMock();
  useTransport(inProcessTransport());
  await syncAll();
});
