import { afterAll, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kopi-auth-test-'));
process.env.DATA_DIR = tmpDir;

const { db } = await import('../db');
const { API_KEY_SCOPES, hasRequiredScope, requireApiKeyOrSession, sha256, verifyApiKey } = await import('./service');

afterAll(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function insertKey(scopes: string[], revoked = false): string {
  const raw = `lp_live_${crypto.randomBytes(12).toString('base64url')}`;
  const now = new Date().toISOString();
  db.query(
    `INSERT INTO api_keys (id, name, key_prefix, key_hash, scopes, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(crypto.randomUUID(), 'test-key', raw.slice(0, 14), sha256(raw), JSON.stringify(scopes), now, revoked ? now : null);
  return raw;
}

test('hasRequiredScope supports single scope, scope arrays, and wildcard', () => {
  expect(API_KEY_SCOPES).toContain('budget:read');
  expect(API_KEY_SCOPES).toContain('budget:write');
  expect(API_KEY_SCOPES).toContain('portfolio:write');
  expect(API_KEY_SCOPES).toContain('schedules:read');
  expect(API_KEY_SCOPES).toContain('inbox:read');
  expect(API_KEY_SCOPES).toContain('inbox:write');

  expect(hasRequiredScope(['budget:read'], ['budget:read', 'budget:write'])).toBe(true);
  expect(hasRequiredScope(['budget:write'], ['budget:read', 'budget:write'])).toBe(true);
  expect(hasRequiredScope(['budget:read'], 'budget:write')).toBe(false);
  expect(hasRequiredScope(['*'], 'inbox:write')).toBe(true);
});

test('requireApiKeyOrSession enforces read/write scopes and rejects revoked keys', async () => {
  const readKey = insertKey(['budget:read']);
  const writeKey = insertKey(['budget:write']);
  const revokedKey = insertKey(['*'], true);

  const app = new Hono();
  app.get('/read', requireApiKeyOrSession(['budget:read', 'budget:write']), (c) => c.json({ ok: true }));
  app.post('/write', requireApiKeyOrSession('budget:write'), (c) => c.json({ ok: true }));

  expect(verifyApiKey(revokedKey, 'budget:read')).toBeNull();

  const readWithReadKey = await app.request('/read', { headers: { Authorization: `Bearer ${readKey}` } });
  expect(readWithReadKey.status).toBe(200);

  const writeWithReadKey = await app.request('/write', { method: 'POST', headers: { 'X-API-Key': readKey } });
  expect(writeWithReadKey.status).toBe(401);

  const readWithWriteKey = await app.request('/read', { headers: { 'X-API-Key': writeKey } });
  expect(readWithWriteKey.status).toBe(200);

  const writeWithWriteKey = await app.request('/write', { method: 'POST', headers: { Authorization: `Bearer ${writeKey}` } });
  expect(writeWithWriteKey.status).toBe(200);

  const noAuth = await app.request('/read');
  expect(noAuth.status).toBe(401);
});
