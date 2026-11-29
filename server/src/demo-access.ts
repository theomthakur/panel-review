import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import express from 'express';

const SESSION_COOKIE = '__Host-panel-review';
const SESSION_MS = 60 * 60 * 1000;
const ATTEMPT_WINDOW_MS = 60_000;
const MAX_FAILED_ATTEMPTS = 30;

function accessScreen(message: string) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Demo access · Panel Review</title>
  <link rel="icon" href="/panel-review-mark.svg" type="image/svg+xml">
  <script src="/theme-init.js"></script>
  <link rel="stylesheet" href="/demo-access.css">
</head>
<body>
  <main class="access-card">
    <header class="brand">
      <img src="/panel-review-mark.svg" alt="" width="32" height="36">
      <div><strong>Panel Review</strong><span>Quality workspace</span></div>
    </header>
    <h1>Open the demo</h1>
    <p>Enter the passcode to open Panel Review for 60 minutes in this browser.</p>
    <form method="post" action="/demo-access">
      <label for="passcode">Demo passcode</label>
      <input id="passcode" name="passcode" type="password" autocomplete="current-password" required maxlength="512"${message ? ' aria-describedby="access-error"' : ''}>
      ${message ? `<p id="access-error" class="error" role="alert">${message}</p>` : ''}
      <button type="submit">Open workspace</button>
    </form>
  </main>
</body>
</html>`;
}

export function createDemoAccess(passcode: string, webRoot: string) {
  const access = express.Router();
  // Keep cookies valid when the demo sleeps or restarts. Changing the passcode
  // changes the signing key and invalidates outstanding cookies.
  const sessionKey = scryptSync(passcode, 'theomthakur/panel-review:demo-session:v1', 32);
  const digest = (text: string) => createHash('sha256').update(text).digest();
  const expectedPasscode = digest(passcode);
  const signature = (expires: string) => createHmac('sha256', sessionKey).update(expires).digest();
  let windowEnds = 0;
  let failedAttempts = 0;

  access.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Robots-Tag', 'noindex');
    next();
  });
  for (const asset of ['panel-review-mark.svg', 'demo-access.css', 'theme-init.js']) {
    access.get('/' + asset, (_req, res) => res.sendFile(asset, { root: webRoot }));
  }

  access.post('/demo-access', express.urlencoded({ extended: false, limit: '2kb', parameterLimit: 1 }), (req, res) => {
    if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).send('Open the demo directly to sign in.');
    const now = Date.now();
    if (now >= windowEnds) {
      windowEnds = now + ATTEMPT_WINDOW_MS;
      failedAttempts = 0;
    }
    if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
      res.set('Retry-After', String(Math.ceil((windowEnds - now) / 1000)));
      return res.status(429).send(accessScreen('Too many attempts. Wait a minute and try again.'));
    }
    const entered = req.body?.passcode;
    if (typeof entered !== 'string' || !timingSafeEqual(expectedPasscode, digest(entered))) {
      failedAttempts++;
      return res.status(401).send(accessScreen('That passcode didn’t match. Try again.'));
    }
    const expires = String(now + SESSION_MS);
    res.cookie(SESSION_COOKIE, `${expires}.${signature(expires).toString('hex')}`, {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: SESSION_MS,
    });
    return res.redirect(303, '/');
  });

  access.use((req, res, next) => {
    const match = /(?:^|;\s*)__Host-panel-review=(\d{13})\.([a-f0-9]{64})(?:;|$)/.exec(req.get('cookie') ?? '');
    if (match && Number(match[1]) > Date.now() && timingSafeEqual(signature(match[1]), Buffer.from(match[2], 'hex'))) {
      return next();
    }
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return res.status(401).json({ error: { code: 'demo_access_required', message: 'Enter the demo passcode to continue.' } });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return res.status(401).send(accessScreen(''));
    return res.sendStatus(401);
  });

  return access;
}
