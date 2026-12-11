import { expect, test } from 'bun:test';
import path from 'node:path';

test('startup bootstrap, coalescing, and quote SWR checks', async () => {
  const child = Bun.spawn([process.execPath, 'test', path.join(import.meta.dir, 'overview/bootstrapChecks.ts')], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${stdout}\n${stderr}`);
  expect(code).toBe(0);
}, 20_000);
