import express, { type NextFunction, type Request, type Response } from 'express';
import { buildRouter } from './routes';
import { SourcesNotReadyError } from './sources/ingest';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  // Harmless for local dev; the Vite dev server proxies /api anyway.
  app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', 'http://localhost:5173');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Demo-User');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    next();
  });
  app.options('*', (_req, res) => {
    res.status(204).end();
  });
  app.use('/api', buildRouter());
  app.use((req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'not_found', message: `No route: ${req.method} ${req.path}` } });
  });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SourcesNotReadyError) {
      res.status(503).json({ error: { code: 'sources_not_ready', message: err.message } });
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.parse.failed' || e?.status === 400) {
      res.status(400).json({ error: { code: 'bad_request', message: 'Body must be valid JSON.' } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: 'internal', message: 'Internal error.' } });
  });
  return app;
}
