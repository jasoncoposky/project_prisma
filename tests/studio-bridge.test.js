import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStudioBridgeServer } from '../server/studio-bridge.mjs';

const TELOS_BIN = process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos';

async function jsonPost(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test('studio bridge health, security boundary, new/discover/open/save/verify lifecycle', {
  skip: !fs.existsSync(TELOS_BIN),
}, async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-bridge-root-'));
  const server = createStudioBridgeServer({
    rootDir: tmpRoot,
    staticDir: path.resolve(new URL('..', import.meta.url).pathname),
    telosBin: TELOS_BIN,
    cdcRelayUrl: 'http://127.0.0.1:8090',
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health
    const healthRes = await fetch(`${baseUrl}/api/studio/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.rootDir, fs.realpathSync(tmpRoot));

    // 2. Path traversal rejected with 403
    const esc1 = await jsonPost(baseUrl, '/api/workspace/open', { dir: '/etc' });
    assert.equal(esc1.status, 403);
    const esc2 = await jsonPost(baseUrl, '/api/workspace/open', { dir: path.join(tmpRoot, '..', 'outside') });
    assert.equal(esc2.status, 403);

    // 3. New workspace
    const wsDir = path.join(tmpRoot, 'my_app');
    const created = await jsonPost(baseUrl, '/api/workspace/new', {
      dir: wsDir,
      name: 'my_app',
      starterModule: 'core',
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.ok, true);
    assert.equal(created.data.workspace.modules.length, 1);
    assert.equal(created.data.workspace.modules[0].name, 'core');

    // 4. Discover finds the new workspace
    const discRes = await fetch(`${baseUrl}/api/workspaces/discover`);
    const disc = await discRes.json();
    assert.equal(disc.ok, true);
    assert.ok(disc.workspaces.some((w) => w.name === 'my_app' && w.dir === fs.realpathSync(wsDir)));

    // 5. Open reads back structured IR JSON
    const opened = await jsonPost(baseUrl, '/api/workspace/open', { dir: wsDir });
    assert.equal(opened.status, 200);
    assert.equal(opened.data.ok, true);
    assert.equal(opened.data.workspace.modules[0].irJson.module_name, 'core');

    // 6. Verify succeeds with Z3
    const verified = await jsonPost(baseUrl, '/api/workspace/verify', { dir: wsDir });
    assert.equal(verified.status, 200);
    assert.equal(verified.data.ok, true);
    assert.equal(verified.data.diagnostics.length, 0);

    // 7. Non-destructive save: invalid IR fails without touching valid file on disk!
    const origContent = fs.readFileSync(path.join(wsDir, 'core.telos'), 'utf8');
    const badSave = await jsonPost(baseUrl, '/api/workspace/save', {
      dir: wsDir,
      manifest: opened.data.workspace.manifest,
      modules: [
        {
          name: 'core',
          relPath: 'core.telos',
          irJson: { ir_version: 999, module_name: 'core', functions: [] },
        },
      ],
    });
    assert.equal(badSave.data.ok, false);
    assert.equal(fs.readFileSync(path.join(wsDir, 'core.telos'), 'utf8'), origContent);

    // 8. Valid save updates file atomically
    const modIr = opened.data.workspace.modules[0].irJson;
    modIr.functions.push({
      id: 'fn:double_x',
      name: 'double_x',
      export_c: false,
      visibility: 'public',
      params: [{ name: 'x', type: 'i64' }],
      ret_type: 'i64',
      effects: [],
      requires: [
        { kind: 'binary', op: 'gte', lhs: { kind: 'var', name: 'x' }, rhs: { kind: 'lit_i64', value: -1000 } },
        { kind: 'binary', op: 'lte', lhs: { kind: 'var', name: 'x' }, rhs: { kind: 'lit_i64', value: 1000 } },
      ],
      ensures: [],
      body: [
        {
          kind: 'return',
          value: { kind: 'binary', op: 'add', lhs: { kind: 'var', name: 'x' }, rhs: { kind: 'var', name: 'x' } },
        },
      ],
    });
    const goodSave = await jsonPost(baseUrl, '/api/workspace/save', {
      dir: wsDir,
      manifest: opened.data.workspace.manifest,
      modules: [{ name: 'core', relPath: 'core.telos', irJson: modIr }],
    });
    assert.equal(goodSave.status, 200);
    assert.equal(goodSave.data.ok, true);
    assert.ok(fs.readFileSync(path.join(wsDir, 'core.telos'), 'utf8').includes('fn:double_x'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
