import { expect, test } from 'bun:test';
import path from 'node:path';

test('miles pool, check-in, transfer, redemption, and experimental flag checks', async () => {
  const child = Bun.spawn([process.execPath, 'test', path.join(import.meta.dir, 'miles/routeChecks.ts')], {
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
