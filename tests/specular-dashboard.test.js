import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStudioBridgeServer } from '../server/studio-bridge.mjs';
import { WorkspaceSession } from '../src/model/workspace-io.js';
import {
  renderSpecularProtocolsSection,
  renderWorkspaceAuditPanelHtml,
} from '../src/components/workspace-audit-panel.js';

const STATIC_DIR = path.resolve(new URL('..', import.meta.url).pathname);
const DEV_ROOT = path.resolve(STATIC_DIR, '..');
const DENDRON_DIR = process.env.DENDRON_ROOT || path.join(DEV_ROOT, 'project_dendron');
const SPECULAR_SCRIPT = path.join(DENDRON_DIR, 'tools', 'specular', 'specular_run.py');
const LITHOS_DIR = path.join(DEV_ROOT, 'project_lithos');
const LITHOS_TELOS_DIR = path.join(LITHOS_DIR, 'telos');
const TELOS_BIN = process.env.TELOS_BIN || path.join(DEV_ROOT, 'project_telos', 'build', 'telos');

async function jsonPost(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test('renderSpecularProtocolsSection renders empty, loading, unavailable, ready, running, verified, violation, timeout, error, ARIA labels, semantic list, and escapes HTML', () => {
  // 1. Empty state + proper h2 heading
  const emptyHtml = renderSpecularProtocolsSection({ protocols: [] });
  assert.ok(emptyHtml.includes('<section class="audit-specular"'), 'expected semantic <section class="audit-specular">');
  assert.ok(
    emptyHtml.includes('<h2 class="audit-specular-heading">Horizontal Model Checking (Specular TLA+/TLC)</h2>'),
    'expected h2 heading to avoid heading level skip'
  );
  assert.ok(
    emptyHtml.includes('aria-label="Horizontal Specular Model Checking"'),
    'expected section ARIA label'
  );
  assert.ok(emptyHtml.includes('0 protocols'), 'expected 0 protocols pill');
  assert.ok(emptyHtml.includes('No TLA+ protocol specifications found'), 'expected empty message');

  // 2. Loading state & unavailable inline note
  const loadingHtml = renderSpecularProtocolsSection({ loading: true, available: false, protocols: [] });
  assert.ok(loadingHtml.includes('role="status"'), 'expected live status role while loading');
  assert.ok(loadingHtml.includes('role="note"'), 'expected visible inline note when runner unavailable');
  assert.ok(loadingHtml.includes('Specular TLC runner unavailable'), 'expected unavailable message');
  assert.ok(loadingHtml.includes('Loading…'), 'expected loading pill');

  // 3. Mixed states: VERIFIED, RUNNING, READY, VIOLATION, TIMEOUT, ERROR + TRACE badge + XSS escaping
  const xssName = 'Bad<script>alert(1)</script>';
  const html = renderSpecularProtocolsSection({
    available: true,
    runningSpecPath: '/repo/specs/tla/ZoneFederation.tla',
    protocols: [
      {
        name: 'LeaseManager',
        specPath: '/repo/specs/tla/LeaseManager.tla',
        cfgPath: '/repo/specs/tla/LeaseManager.cfg',
        hasTraceSpec: true,
        traceSpecPath: '/repo/specs/tla/LeaseManagerTrace.tla',
        lastResult: {
          ok: true,
          verdict: 'PASS',
          states_generated: 489,
          distinct_states: 103,
          depth: 9,
          elapsed_ms: 612,
          violated_invariant: '',
          error: '',
        },
      },
      {
        name: 'ZoneFederation',
        specPath: '/repo/specs/tla/ZoneFederation.tla',
        cfgPath: '/repo/specs/tla/ZoneFederation.cfg',
        hasTraceSpec: true,
        traceSpecPath: '/repo/specs/tla/ZoneFederationTrace.tla',
        lastResult: null,
      },
      {
        name: 'CatalogConcurrency',
        specPath: '/repo/specs/tla/CatalogConcurrency.tla',
        cfgPath: '/repo/specs/tla/CatalogConcurrency.cfg',
        hasTraceSpec: false,
        traceSpecPath: null,
        lastResult: null,
      },
      {
        name: xssName,
        specPath: '/repo/specs/tla/Broken"Spec.tla',
        cfgPath: '/repo/specs/tla/Broken"Spec.cfg',
        hasTraceSpec: false,
        traceSpecPath: null,
        lastResult: {
          ok: false,
          verdict: 'VIOLATION',
          states_generated: 12,
          distinct_states: 5,
          depth: 3,
          elapsed_ms: 145,
          violated_invariant: 'Inv<img src=x onerror=alert(1)>',
          error: 'Counterexample <found>',
        },
      },
      {
        name: 'SlowProtocol',
        specPath: '/repo/specs/tla/SlowProtocol.tla',
        cfgPath: '/repo/specs/tla/SlowProtocol.cfg',
        hasTraceSpec: false,
        traceSpecPath: null,
        lastResult: {
          ok: false,
          verdict: 'TIMEOUT',
          states_generated: 0,
          distinct_states: 0,
          depth: 0,
          elapsed_ms: 30000,
          violated_invariant: '',
          error: 'TLC timed out after 30s',
        },
      },
      {
        name: 'SyntaxBroken',
        specPath: '/repo/specs/tla/SyntaxBroken.tla',
        cfgPath: '/repo/specs/tla/SyntaxBroken.cfg',
        hasTraceSpec: false,
        traceSpecPath: null,
        lastResult: {
          ok: false,
          verdict: 'ERROR',
          states_generated: 0,
          distinct_states: 0,
          depth: 0,
          elapsed_ms: 88,
          violated_invariant: '',
          error: 'SANY parse error',
        },
      },
    ],
  });

  // Semantic list structure
  assert.ok(html.includes('<ul class="audit-specular-list"'), 'expected semantic <ul class="audit-specular-list">');
  assert.ok(html.includes('<li class="audit-specular-item">'), 'expected semantic <li class="audit-specular-item">');
  assert.ok(html.includes('1/6 verified'), 'expected 1/6 verified summary pill');

  // Badges: VERIFIED, RUNNING, READY, VIOLATION, TIMEOUT, ERROR, TRACE
  assert.ok(html.includes('audit-specular-status--verified">VERIFIED</span>'));
  assert.ok(html.includes('audit-specular-status--running">RUNNING</span>'));
  assert.ok(html.includes('audit-specular-status--ready">READY</span>'));
  assert.ok(html.includes('audit-specular-status--violation">VIOLATION</span>'));
  assert.ok(html.includes('audit-specular-status--timeout">TIMEOUT</span>'));
  assert.ok(html.includes('audit-specular-status--error">ERROR</span>'));
  const traceCount = (html.match(/audit-specular-trace-badge/g) || []).length;
  assert.equal(traceCount, 2, 'TRACE badge should only render when hasTraceSpec === true');

  // Verified metrics
  assert.ok(html.includes('103 distinct · 489 generated · depth 9 · 612 ms'));

  // Violation / timeout / error details escaped
  assert.ok(html.includes('Violated invariant: <code>Inv&lt;img src=x onerror=alert(1)&gt;</code>'));
  assert.ok(html.includes('Counterexample &lt;found&gt;'));
  assert.ok(html.includes('TLC timed out after 30s'));
  assert.ok(html.includes('SANY parse error'));

  // Accessible Run TLC buttons
  assert.ok(html.includes('data-wa-specular-run="/repo/specs/tla/LeaseManager.tla"'));
  assert.ok(html.includes('data-wa-specular-cfg="/repo/specs/tla/LeaseManager.cfg"'));
  assert.ok(html.includes('aria-label="Run TLC model check for LeaseManager"'));
  assert.ok(html.includes('aria-label="Run TLC model check for ZoneFederation"'));
  assert.ok(html.includes('disabled aria-busy="true"'), 'running button must be disabled with aria-busy="true"');

  // No unescaped XSS
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
  assert.ok(html.includes('Bad&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('data-wa-specular-run="/repo/specs/tla/Broken&quot;Spec.tla"'));

  // 4. renderWorkspaceAuditPanelHtml backward compatibility & integration
  const withoutSpecular = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    workspaceName: 'demo',
    hasScanned: true,
    functions: [],
  });
  assert.ok(!withoutSpecular.includes('audit-specular'), 'omitting specular must not render specular section');

  const withSpecular = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    workspaceName: 'project_lithos',
    hasScanned: true,
    functions: [{ module_name: 'lithos_lease', fn_id: 'fn:a', fn_name: 'a', strength: 'strong' }],
    specular: {
      available: true,
      protocols: [
        {
          name: 'LeaseManager',
          specPath: '/repo/specs/tla/LeaseManager.tla',
          cfgPath: '/repo/specs/tla/LeaseManager.cfg',
          hasTraceSpec: true,
          lastResult: null,
        },
      ],
    },
  });
  assert.ok(withSpecular.includes('audit-specular'), 'supplying specular renders specular section inside audit panel');
  assert.ok(withSpecular.includes('1 protocol</span>'), 'expected 1 protocol summary pill when unchecked');
  assert.ok(withSpecular.includes('LeaseManager'));
});

test('studio bridge Specular endpoints: health, discovery (including parent repo walk-up), path traversal/mismatch rejection, verification summary, and live TLC check + caching', async () => {
  assert.ok(fs.existsSync(SPECULAR_SCRIPT), `expected real specular_run.py at ${SPECULAR_SCRIPT}`);
  assert.ok(fs.existsSync(LITHOS_TELOS_DIR), `expected real project_lithos/telos at ${LITHOS_TELOS_DIR}`);

  const server = createStudioBridgeServer({
    rootDir: DEV_ROOT,
    staticDir: STATIC_DIR,
    telosBin: TELOS_BIN,
    dendronDir: DENDRON_DIR,
    cdcRelayUrl: 'http://127.0.0.1:8090',
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. GET /api/health & GET /api/studio/health include specularAvailable === true
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.specularAvailable, true);

    const studioHealthRes = await fetch(`${baseUrl}/api/studio/health`);
    assert.equal(studioHealthRes.status, 200);
    const studioHealth = await studioHealthRes.json();
    assert.equal(studioHealth.specularAvailable, true);

    // 2. GET /api/workspace/specular rejects path traversal (403) and null bytes (400)
    const escGet = await fetch(`${baseUrl}/api/workspace/specular?dir=/etc`);
    assert.equal(escGet.status, 403);
    assert.equal((await escGet.json()).ok, false);

    const nullGet = await fetch(`${baseUrl}/api/workspace/specular?dir=${encodeURIComponent(LITHOS_TELOS_DIR + '\0bad')}`);
    assert.equal(nullGet.status, 400);
    assert.equal((await nullGet.json()).ok, false);

    // 3. GET /api/workspace/specular?dir=<repo>/telos walks up 1 level safely to <repo>/specs/tla
    const specRes = await fetch(
      `${baseUrl}/api/workspace/specular?dir=${encodeURIComponent(LITHOS_TELOS_DIR)}`
    );
    assert.equal(specRes.status, 200);
    const specData = await specRes.json();
    assert.equal(specData.ok, true);
    assert.equal(specData.repoDir, fs.realpathSync(LITHOS_DIR));
    assert.equal(specData.specsDir, fs.realpathSync(path.join(LITHOS_DIR, 'specs', 'tla')));
    assert.equal(specData.specularAvailable, true);
    assert.ok(Array.isArray(specData.protocols) && specData.protocols.length >= 2);

    // Excludes *Trace.tla and *TraceData.tla
    assert.ok(
      specData.protocols.every((p) => !p.name.endsWith('Trace') && !p.name.endsWith('TraceData')),
      'must exclude Trace/TraceData specs from top-level protocol list'
    );

    const leaseProto = specData.protocols.find((p) => p.name === 'LeaseManager');
    const zoneProto = specData.protocols.find((p) => p.name === 'ZoneFederation');
    assert.ok(leaseProto, 'expected LeaseManager protocol');
    assert.ok(zoneProto, 'expected ZoneFederation protocol');
    assert.equal(leaseProto.hasTraceSpec, true);
    assert.ok(leaseProto.traceSpecPath && leaseProto.traceSpecPath.endsWith('LeaseManagerTrace.tla'));
    assert.equal(leaseProto.lastResult, null);

    // 4. POST /api/workspace/specular/check rejects traversal (403), null byte (400), bad extensions (400), and .tla/.cfg stem mismatch (400)
    const escPost1 = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: '/etc/passwd',
      cfgPath: leaseProto.cfgPath,
    });
    assert.equal(escPost1.status, 403);
    assert.equal(escPost1.data.ok, false);

    const escPost2 = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: path.join(DEV_ROOT, '..', 'outside.tla'),
      cfgPath: leaseProto.cfgPath,
    });
    assert.equal(escPost2.status, 403);
    assert.equal(escPost2.data.ok, false);

    const nullPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: `${leaseProto.specPath}\0.tla`,
      cfgPath: leaseProto.cfgPath,
    });
    assert.equal(nullPost.status, 400);
    assert.equal(nullPost.data.ok, false);

    const badExtPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: path.join(LITHOS_TELOS_DIR, 'telos.workspace.json'),
      cfgPath: leaseProto.cfgPath,
    });
    assert.equal(badExtPost.status, 400);
    assert.equal(badExtPost.data.ok, false);

    const mismatchPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: leaseProto.specPath,
      cfgPath: zoneProto.cfgPath,
    });
    assert.equal(mismatchPost.status, 400);
    assert.equal(mismatchPost.data.ok, false);

    const missingPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {});
    assert.equal(missingPost.status, 400);
    assert.equal(missingPost.data.ok, false);

    // 5. Real end-to-end POST /api/workspace/specular/check on LeaseManager.tla
    const checkRes = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: leaseProto.specPath,
      cfgPath: leaseProto.cfgPath,
      workers: 2,
      timeoutSec: 30,
    });
    assert.equal(checkRes.status, 200);
    assert.equal(checkRes.data.ok, true);
    assert.equal(checkRes.data.protocol, 'LeaseManager');
    assert.equal(checkRes.data.result.ok, true);
    assert.ok(checkRes.data.result.states_generated > 0, 'expected states_generated > 0');
    assert.ok(checkRes.data.result.distinct_states > 0, 'expected distinct_states > 0');
    assert.ok(checkRes.data.result.depth > 0, 'expected depth > 0');
    assert.equal(typeof checkRes.data.result.elapsed_ms, 'number');
    assert.equal(checkRes.data.result.violated_invariant, '');
    assert.equal(checkRes.data.result.error, '');

    // 6. Caching: subsequent GET /api/workspace/specular returns cached lastResult
    const specRes2 = await fetch(
      `${baseUrl}/api/workspace/specular?dir=${encodeURIComponent(LITHOS_TELOS_DIR)}`
    );
    const specData2 = await specRes2.json();
    const leaseProto2 = specData2.protocols.find((p) => p.name === 'LeaseManager');
    assert.ok(leaseProto2.lastResult, 'expected cached lastResult after POST check');
    assert.equal(leaseProto2.lastResult.ok, true);
    assert.equal(leaseProto2.lastResult.distinct_states, checkRes.data.result.distinct_states);

    // 7. GET /api/verification/summary returns combined Vertical + Horizontal inventory with cached TLC result
    const summaryRes = await fetch(`${baseUrl}/api/verification/summary?maxDepth=2`);
    assert.equal(summaryRes.status, 200);
    const summary = await summaryRes.json();
    assert.equal(summary.ok, true);
    assert.equal(summary.specularAvailable, true);
    assert.ok(summary.vertical.workspaceCount >= 1, 'expected at least 1 discovered Telos workspace');
    assert.ok(summary.horizontal.repoCount >= 1, 'expected at least 1 discovered Specular repo');
    assert.ok(summary.horizontal.protocolCount >= 2, 'expected discovered Specular protocols');
    assert.ok(summary.horizontal.verifiedCount >= 1, 'expected cached LeaseManager verified count >= 1');
    const summaryLease = summary.horizontal.protocols.find((p) => p.name === 'LeaseManager');
    assert.ok(summaryLease && summaryLease.lastResult?.ok === true);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /api/workspace/specular/check reports violation, invalidates stale cache on disk edit, rejects symlink escapes, enforces Trace .tla+.cfg pairing, and returns 503 when unavailable', async () => {
  assert.ok(fs.existsSync(SPECULAR_SCRIPT), `expected real specular_run.py at ${SPECULAR_SCRIPT}`);

  const tmpOuter = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-specular-outer-'));
  const tmpRoot = path.join(tmpOuter, 'root');
  const outsideDir = path.join(tmpOuter, 'outside');
  const repoDir = path.join(tmpRoot, 'demo_repo');
  const telosDir = path.join(repoDir, 'telos');
  const specsDir = path.join(repoDir, 'specs', 'tla');
  const otherSpecsDir = path.join(tmpRoot, 'other_repo', 'specs', 'tla');
  fs.mkdirSync(telosDir, { recursive: true });
  fs.mkdirSync(specsDir, { recursive: true });
  fs.mkdirSync(otherSpecsDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // Outside files for symlink escape test
  const outsideTla = path.join(outsideDir, 'Secret.tla');
  const outsideCfg = path.join(outsideDir, 'Secret.cfg');
  fs.writeFileSync(outsideTla, '---- MODULE Secret ----\n====\n');
  fs.writeFileSync(outsideCfg, 'SPECIFICATION Spec\n');
  const symTla = path.join(specsDir, 'Escaped.tla');
  const symCfg = path.join(specsDir, 'Escaped.cfg');
  fs.symlinkSync(outsideTla, symTla);
  fs.symlinkSync(outsideCfg, symCfg);

  // Minimal Telos workspace
  fs.writeFileSync(
    path.join(telosDir, 'telos.workspace.json'),
    JSON.stringify(
      {
        schema_version: 1,
        workspace_name: 'demo_repo_ws',
        default_format: 'sexpr',
        modules: [{ name: 'core', path: 'core.telos' }],
      },
      null,
      2
    ) + '\n'
  );
  fs.writeFileSync(
    path.join(telosDir, 'core.telos'),
    `(module "core"\n  (ir_version 10)\n  (fn "fn:id" (name "id") (export_c false) (vis public)\n    (params (x i64))\n    (ret i64)\n    (effects pure)\n    (requires)\n    (ensures (eq (var result) (var x)))\n    (body (ret (var x)))))\n`
  );

  // Tiny synthetic TLA+ spec with Trace.tla ONLY (missing Trace.cfg -> hasTraceSpec must be false!)
  const specPath = path.join(specsDir, 'TinyCounter.tla');
  const cfgPath = path.join(specsDir, 'TinyCounter.cfg');
  const otherCfgPath = path.join(otherSpecsDir, 'TinyCounter.cfg');
  fs.writeFileSync(
    specPath,
    [
      '---- MODULE TinyCounter ----',
      'EXTENDS Integers',
      'VARIABLE x',
      'Init == x = 0',
      'Next == x < 3 /\\ x\' = x + 1',
      'Spec == Init /\\ [][Next]_x',
      'InvSmall == x <= 1',
      '====',
      '',
    ].join('\n')
  );
  fs.writeFileSync(
    cfgPath,
    ['SPECIFICATION Spec', 'INVARIANT InvSmall', 'CHECK_DEADLOCK FALSE', ''].join('\n')
  );
  fs.writeFileSync(
    otherCfgPath,
    ['SPECIFICATION Spec', 'INVARIANT InvSmall', 'CHECK_DEADLOCK FALSE', ''].join('\n')
  );
  fs.writeFileSync(path.join(specsDir, 'TinyCounterTrace.tla'), '---- MODULE TinyCounterTrace ----\n====\n');

  // Fake script without cache/tla2tools.jar to verify isSpecularAvailable() requires jar too -> 503
  const noJarDir = path.join(tmpOuter, 'no_jar_tools');
  fs.mkdirSync(noJarDir, { recursive: true });
  const noJarScript = path.join(noJarDir, 'specular_run.py');
  fs.writeFileSync(noJarScript, '#!/usr/bin/env python3\nprint("{}")\n');

  const server = createStudioBridgeServer({
    rootDir: tmpRoot,
    staticDir: STATIC_DIR,
    telosBin: TELOS_BIN,
    dendronDir: DENDRON_DIR,
    cdcRelayUrl: 'http://127.0.0.1:8090',
  });
  const noJarServer = createStudioBridgeServer({
    rootDir: tmpRoot,
    staticDir: STATIC_DIR,
    telosBin: TELOS_BIN,
    specularScript: noJarScript,
    cdcRelayUrl: 'http://127.0.0.1:8090',
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => noJarServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const noJarBaseUrl = `http://127.0.0.1:${noJarServer.address().port}`;

  try {
    // 1. Missing tla2tools.jar -> specularAvailable === false & POST /check returns 503
    const noJarHealth = await (await fetch(`${noJarBaseUrl}/api/health`)).json();
    assert.equal(noJarHealth.ok, true);
    assert.equal(noJarHealth.specularAvailable, false);
    const unavailablePost = await jsonPost(noJarBaseUrl, '/api/workspace/specular/check', {
      specPath,
      cfgPath,
    });
    assert.equal(unavailablePost.status, 503);
    assert.equal(unavailablePost.data.ok, false);

    // 2. Symlink escape rejected with 403; cross-directory same-stem .cfg rejected with 400
    const symPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath: symTla,
      cfgPath: symCfg,
    });
    assert.equal(symPost.status, 403);
    assert.equal(symPost.data.ok, false);

    const crossDirPost = await jsonPost(baseUrl, '/api/workspace/specular/check', {
      specPath,
      cfgPath: otherCfgPath,
    });
    assert.equal(crossDirPost.status, 400);
    assert.equal(crossDirPost.data.ok, false);

    // 3. WorkspaceSession integration & Trace .tla+.cfg pairing check
    const session = new WorkspaceSession({ apiBase: baseUrl });
    const info = await session.detectBridge();
    assert.equal(info.specularAvailable, true);
    await session.openLocalWorkspace(telosDir);

    const disc1 = await session.getWorkspaceSpecular();
    assert.equal(disc1.ok, true);
    assert.equal(disc1.protocols.length, 1);
    assert.equal(disc1.protocols[0].name, 'TinyCounter');
    assert.equal(disc1.protocols[0].hasTraceSpec, false, 'hasTraceSpec requires both Trace.tla and Trace.cfg');

    // Add TinyCounterTrace.cfg -> hasTraceSpec becomes true
    fs.writeFileSync(path.join(specsDir, 'TinyCounterTrace.cfg'), 'SPECIFICATION TraceSpec\n');
    const discWithTrace = await session.getWorkspaceSpecular();
    assert.equal(discWithTrace.protocols[0].hasTraceSpec, true);

    // 4. Run TLC -> violation cached
    const run1 = await session.runSpecularCheck({
      specPath: disc1.protocols[0].specPath,
      cfgPath: disc1.protocols[0].cfgPath,
      workers: 1,
      timeoutSec: 20,
    });
    assert.equal(run1.ok, false);
    assert.equal(run1.protocol, 'TinyCounter');
    assert.equal(run1.result.ok, false);
    assert.equal(run1.result.verdict, 'VIOLATION');
    assert.equal(run1.result.violated_invariant, 'InvSmall');
    assert.ok(run1.result.states_generated >= 2);
    assert.equal(typeof run1.result.elapsed_ms, 'number');

    const summary = await (await fetch(`${baseUrl}/api/verification/summary`)).json();
    assert.equal(summary.ok, true);
    assert.equal(summary.vertical.workspaceCount, 1);
    assert.equal(summary.horizontal.repoCount, 1);
    assert.equal(summary.horizontal.protocolCount, 1);
    assert.equal(summary.horizontal.verifiedCount, 0);
    assert.equal(summary.horizontal.failedCount, 1);
    assert.equal(summary.horizontal.protocols[0].lastResult.violated_invariant, 'InvSmall');

    // 5. Stale cache invalidation: edit TinyCounter.tla on disk -> cached lastResult evicted to null!
    fs.writeFileSync(
      specPath,
      [
        '---- MODULE TinyCounter ----',
        'EXTENDS Integers',
        'VARIABLE x',
        'Init == x = 0',
        'Next == x < 3 /\\ x\' = x + 1',
        'Spec == Init /\\ [][Next]_x',
        'InvSmall == x <= 3',
        '====',
        '',
      ].join('\n')
    );
    const discAfterEdit = await session.getWorkspaceSpecular();
    assert.equal(discAfterEdit.protocols[0].lastResult, null, 'editing .tla must invalidate stale cached TLC result');

    // Re-run TLC -> now PASSES and caches!
    const run2 = await session.runSpecularCheck({
      specPath: disc1.protocols[0].specPath,
      cfgPath: disc1.protocols[0].cfgPath,
      workers: 1,
      timeoutSec: 20,
    });
    assert.equal(run2.ok, true);
    assert.equal(run2.result.ok, true);
    assert.equal(run2.result.verdict, 'PASS');

    // Edit .cfg on disk -> stale cache invalidated again!
    fs.appendFileSync(cfgPath, '\\* comment tweak\n');
    const discAfterCfgEdit = await session.getWorkspaceSpecular();
    assert.equal(discAfterCfgEdit.protocols[0].lastResult, null, 'editing .cfg must invalidate stale cached TLC result');
  } finally {
    server.closeAllConnections?.();
    noJarServer.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => noJarServer.close(resolve));
    fs.rmSync(tmpOuter, { recursive: true, force: true });
  }
});

test('POST /api/workspace/specular/check enforces per-spec 409 conflict and max-2 concurrent 429 cap', async () => {
  const tmpOuter = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-specular-conc-'));
  const tmpRoot = path.join(tmpOuter, 'root');
  const specsDir = path.join(tmpRoot, 'repo', 'specs', 'tla');
  const toolsDir = path.join(tmpOuter, 'mock_specular');
  const cacheDir = path.join(toolsDir, 'cache');
  fs.mkdirSync(specsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  // Dummy jar + mock runner that sleeps 350ms before emitting PASS JSON
  fs.writeFileSync(path.join(cacheDir, 'tla2tools.jar'), 'dummy');
  const mockScript = path.join(toolsDir, 'specular_run.py');
  fs.writeFileSync(
    mockScript,
    [
      '#!/usr/bin/env python3',
      'import json, time',
      'time.sleep(0.35)',
      'print(json.dumps({"verdict": "PASS", "states_generated": 10, "distinct_states": 5, "depth": 2, "violated_invariant": ""}))',
      '',
    ].join('\n')
  );

  for (const name of ['ProtoA', 'ProtoB', 'ProtoC']) {
    fs.writeFileSync(path.join(specsDir, `${name}.tla`), `---- MODULE ${name} ----\n====\n`);
    fs.writeFileSync(path.join(specsDir, `${name}.cfg`), 'SPECIFICATION Spec\n');
  }

  const server = createStudioBridgeServer({
    rootDir: tmpRoot,
    staticDir: STATIC_DIR,
    telosBin: TELOS_BIN,
    specularScript: mockScript,
    cdcRelayUrl: 'http://127.0.0.1:8090',
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const reqFor = (name) =>
      jsonPost(baseUrl, '/api/workspace/specular/check', {
        specPath: path.join(specsDir, `${name}.tla`),
        cfgPath: path.join(specsDir, `${name}.cfg`),
      });

    // Launch ProtoA and ProtoB concurrently (fills MAX_CONCURRENT_SPECULAR_CHECKS = 2)
    const pA = reqFor('ProtoA');
    const pB = reqFor('ProtoB');
    // Small stagger so pA and pB are guaranteed registered in-flight before duplicate & 3rd request
    await new Promise((r) => setTimeout(r, 40));

    const dupA = await reqFor('ProtoA');
    assert.equal(dupA.status, 409, 'duplicate in-flight spec must return 409 Conflict');
    assert.equal(dupA.data.ok, false);

    const thirdC = await reqFor('ProtoC');
    assert.equal(thirdC.status, 429, 'exceeding MAX_CONCURRENT_SPECULAR_CHECKS must return 429 Too Many Requests');
    assert.equal(thirdC.data.ok, false);

    const [resA, resB] = await Promise.all([pA, pB]);
    assert.equal(resA.status, 200);
    assert.equal(resA.data.ok, true);
    assert.equal(resB.status, 200);
    assert.equal(resB.data.ok, true);

    // After in-flight checks finish, ProtoC succeeds
    const retryC = await reqFor('ProtoC');
    assert.equal(retryC.status, 200);
    assert.equal(retryC.data.ok, true);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpOuter, { recursive: true, force: true });
  }
});
