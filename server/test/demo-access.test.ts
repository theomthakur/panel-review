import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createDemoAccess } from '../src/demo-access';
import { listening } from './listening';

function hosted(passcode: string) {
  const app = express();
  app.use(createDemoAccess(passcode, '/unused'));
  app.get('/api/test', (_req, res) => res.json({ ok: true }));
  return listening(app);
}

it('remembers access for one hour across a restart and requires the passcode at expiry', async () => {
  const clock = vi.spyOn(Date, 'now');
  try {
    const start = Date.now();
    const app = await hosted('test-demo-passcode');
    await request(app).get('/api/test').expect(401);
    const response = await request(app).post('/demo-access').type('form').send({ passcode: 'test-demo-passcode' }).expect(303);
    const header = response.headers['set-cookie'][0];
    expect(header).toContain('Max-Age=3600');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).not.toContain('test-demo-passcode');
    const cookie = header.split(';')[0];
    const restarted = await hosted('test-demo-passcode');
    clock.mockReturnValue(start + 59 * 60_000);
    await request(restarted).get('/api/test').set('Cookie', cookie).expect(200);
    const rotated = await hosted('new-test-demo-passcode');
    await request(rotated).get('/api/test').set('Cookie', cookie).expect(401);
    clock.mockReturnValue(start + 60 * 60_000 + 1000);
    const expired = await request(restarted).get('/api/test').set('Cookie', cookie).expect(401);
    expect(expired.body.error.code).toBe('demo_access_required');
  } finally {
    clock.mockRestore();
  }
});
