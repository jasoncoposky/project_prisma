import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStudioBridgeServer } from '../server/studio-bridge.mjs';
import { PrismaGraph } from '../src/model/graph.js';
import { getLens } from '../src/lenses/index.js';
import { renderInspectorHtml } from '../src/components/inspector-panel.js';

const TELOS_BIN = process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos';
const LITHOS_TELOS_DIR = '/home/darkfell/dev/project_lithos/telos';
const DEV_ROOT = '/home/darkfell/dev';

async function jsonPost(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test(
  'POST /api/explain on project_lithos/telos (lithos_lease), LRU cache hit, and path traversal rejection',
  { skip: !fs.existsSync(TELOS_BIN) || !fs.existsSync(LITHOS_TELOS_DIR) },
  async () => {
    const server = createStudioBridgeServer({
      rootDir: DEV_ROOT,
      staticDir: path.resolve(new URL('..', import.meta.url).pathname),
      telosBin: TELOS_BIN,
      cdcRelayUrl: 'http://127.0.0.1:8090',
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Path traversal rejected (403) & missing workspace rejected (400)
      const escExplain = await jsonPost(baseUrl, '/api/explain', { workspaceDir: '/etc', module: 'lithos_lease' });
      assert.equal(escExplain.status, 403);
      assert.equal(escExplain.data.ok, false);

      const escPin = await jsonPost(baseUrl, '/api/pin-test', {
        workspaceDir: '/etc',
        module: 'lithos_lease',
        testSexpr: '(test "test:bad" (target "fn:x") (args) (expect (i32 0)))',
      });
      assert.equal(escPin.status, 403);
      assert.equal(escPin.data.ok, false);

      const missingDir = await jsonPost(baseUrl, '/api/explain', {});
      assert.equal(missingDir.status, 400);

      // 2. Real explain on lithos_lease
      const res1 = await jsonPost(baseUrl, '/api/explain', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
      });
      assert.equal(res1.status, 200);
      assert.equal(res1.data.ok, true);
      assert.equal(res1.data.cached, false);
      assert.ok(Array.isArray(res1.data.functions) && res1.data.functions.length >= 4);

      const conflictFn = res1.data.functions.find((f) => f.fn_name === 'lithos_lease_masks_conflict');
      assert.ok(conflictFn, 'expected lithos_lease_masks_conflict in explain functions');
      assert.ok(Array.isArray(conflictFn.requires_english));
      assert.ok(Array.isArray(conflictFn.ensures_english) && conflictFn.ensures_english.length >= 1);
      assert.ok(Array.isArray(conflictFn.valid_examples) && conflictFn.valid_examples.length >= 1);
      assert.ok(
        conflictFn.valid_examples.some((ex) => ex.evaluated_jit === true),
        'expected at least one JIT-evaluated valid example'
      );
      assert.ok(Array.isArray(conflictFn.rejected_examples));
      assert.equal(conflictFn.strength, 'strong');

      // 3. Second identical request hits LRU cache
      const res2 = await jsonPost(baseUrl, '/api/explain', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
      });
      assert.equal(res2.status, 200);
      assert.equal(res2.data.ok, true);
      assert.equal(res2.data.cached, true);
      assert.equal(res2.data.functions.length, res1.data.functions.length);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }
);

test(
  'POST /api/explain withMutations detects SpecAmbiguity, POST /api/pin-test resolves it to 0, and invalid pin rolls back atomically',
  { skip: !fs.existsSync(TELOS_BIN) },
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-explain-root-'));
    const wsDir = path.join(tmpRoot, 'under_spec_ws');
    fs.mkdirSync(wsDir, { recursive: true });

    const manifest = {
      schema_version: 1,
      workspace_name: 'under_spec_ws',
      default_format: 'sexpr',
      modules: [{ name: 'clamp_mod', path: 'clamp_mod.telos' }],
    };
    const modPath = path.join(wsDir, 'clamp_mod.telos');
    const initialSource = `(module "clamp_mod"
  (ir_version 10)
  ; Under-specified clamp function for Contract Audit mutation test
  (fn "fn:clamp_pos" (name "clamp_pos") (export_c false) (vis public)
    (params (x i64))
    (ret i64)
    (effects pure)
    (requires (gte (var x) (i64 -100)) (lte (var x) (i64 100)))
    (ensures (gte (var result) (i64 0)))
    (body
      (if (lt (var x) (i64 0))
        (then (ret (i64 0)))
        (else (ret (var x)))))))
`;
    fs.writeFileSync(path.join(wsDir, 'telos.workspace.json'), JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(modPath, initialSource);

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
      // 1. Mutation audit surfaces SpecAmbiguity + near-miss rejected inputs
      const mut1 = await jsonPost(baseUrl, '/api/explain', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        fn: 'fn:clamp_pos',
        includePrivate: true,
        withMutations: true,
      });
      assert.equal(mut1.status, 200);
      assert.equal(mut1.data.ok, true);
      assert.equal(mut1.data.functions.length, 1);

      const fnBefore = mut1.data.functions[0];
      assert.equal(fnBefore.mutations_audited, true);
      assert.equal(fnBefore.strength, 'partial');
      assert.ok(fnBefore.requires_english.length >= 2);
      assert.ok(fnBefore.ensures_english.length >= 1);
      assert.ok(fnBefore.valid_examples.some((ex) => ex.evaluated_jit === true));
      assert.ok(fnBefore.rejected_examples.length >= 1, 'expected near-miss rejected inputs');
      assert.ok(
        Array.isArray(fnBefore.ambiguity_questions) && fnBefore.ambiguity_questions.length >= 1,
        'expected at least one SpecAmbiguity question'
      );

      // 2. Invalid pin-test fails validation & leaves disk untouched (atomic safety)
      const contentBeforeBadPin = fs.readFileSync(modPath, 'utf8');
      const badSyntaxPin = await jsonPost(baseUrl, '/api/pin-test', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        testSexpr: '(fn "not_a_test")',
      });
      assert.equal(badSyntaxPin.status, 400);
      assert.equal(fs.readFileSync(modPath, 'utf8'), contentBeforeBadPin);

      const badTargetPin = await jsonPost(baseUrl, '/api/pin-test', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        testSexpr: '(test "test:bad_target" (target "fn:does_not_exist") (args (i64 1)) (expect (i64 1)))',
      });
      assert.equal(badTargetPin.status, 422);
      assert.equal(badTargetPin.data.ok, false);
      assert.equal(fs.readFileSync(modPath, 'utf8'), contentBeforeBadPin);

      // 3. Pin every suggested_test_sexpr via POST /api/pin-test
      for (const q of fnBefore.ambiguity_questions) {
        const pinRes = await jsonPost(baseUrl, '/api/pin-test', {
          workspaceDir: wsDir,
          module: 'clamp_mod',
          testSexpr: q.suggested_test_sexpr,
        });
        assert.equal(pinRes.status, 200, `pin failed: ${JSON.stringify(pinRes.data)}`);
        assert.equal(pinRes.data.ok, true);
        assert.ok(Array.isArray(pinRes.data.tests) && pinRes.data.tests.length >= 1);
      }

      // Comments preserved in .telos source
      const afterPinSource = fs.readFileSync(modPath, 'utf8');
      assert.ok(afterPinSource.includes('; Under-specified clamp function'), 'expected comments preserved');

      // 4. Explain cache was invalidated by pin-test, and surviving ambiguities drop to 0!
      const mut2 = await jsonPost(baseUrl, '/api/explain', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        fn: 'fn:clamp_pos',
        includePrivate: true,
        withMutations: true,
      });
      assert.equal(mut2.status, 200);
      assert.equal(mut2.data.ok, true);
      assert.equal(mut2.data.cached, false, 'explain cache must be invalidated after pin-test');

      const fnAfter = mut2.data.functions[0];
      assert.equal(fnAfter.mutations_audited, true);
      assert.equal(fnAfter.ambiguity_questions.length, 0, 'expected 0 surviving ambiguities after pinning');
      assert.equal(fnAfter.strength, 'strong');
      assert.ok(fnAfter.killed_by_test >= fnBefore.ambiguity_questions.length);

      // 5. POST /api/workspace/verify also invalidates explain cache
      const ver = await jsonPost(baseUrl, '/api/workspace/verify', { dir: wsDir });
      assert.equal(ver.status, 200);
      assert.equal(ver.data.ok, true);

      const mut3 = await jsonPost(baseUrl, '/api/explain', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        fn: 'fn:clamp_pos',
        includePrivate: true,
        withMutations: true,
      });
      assert.equal(mut3.status, 200);
      assert.equal(mut3.data.cached, false, 'explain cache must be invalidated after verify');
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);

test('renderInspectorHtml renders L2 Contract Audit tab with strength pill, contracts, examples, rejected callout, and SpecAmbiguity cards', () => {
  const graph = new PrismaGraph({ lens: 'telos-workspace', title: 'demo_ws' });
  graph.addNode({
    id: 'mod:demo',
    parentId: null,
    level: 0,
    kind: 'module',
    title: 'demo',
    subtitle: 'ir_v10 · 1 fn',
    status: 'LOADED',
    badges: ['ir_v10'],
  });
  graph.addNode({
    id: 'mod:demo::fn:clamp_pos',
    parentId: 'mod:demo',
    level: 1,
    kind: 'function',
    title: 'clamp_pos',
    subtitle: '(x: i64) -> i64',
    status: 'VERIFIED',
    badges: ['public', 'pure'],
    props: {
      symbolId: 'fn:clamp_pos',
      visibility: 'public',
      params: [{ name: 'x', type: 'i64' }],
      retType: 'i64',
      effects: [],
      requires: ['(gte (var x) (i64 -100))'],
      ensures: ['(gte (var result) (i64 0))'],
    },
    blocks: [],
  });

  const lens = getLens('telos-workspace');
  const htmlPartial = renderInspectorHtml({
    graph,
    lens,
    scopeId: 'mod:demo::fn:clamp_pos',
    selectedNodeIds: new Set(),
    contractAudit: {
      canAudit: true,
      status: 'ready',
      auditingMutations: false,
      pinningMutantId: null,
      error: '',
      data: {
        fn_id: 'fn:clamp_pos',
        fn_name: 'clamp_pos',
        signature_display: 'fn clamp_pos(x: i64) -> i64',
        strength: 'partial',
        strength_reason: '1 contract-valid mutant(s) survived verification and tests (SpecAmbiguity)',
        requires_english: ['x >= -100'],
        requires_sexpr: ['(gte (var x) (i64 -100))'],
        ensures_english: ['return value >= 0'],
        ensures_sexpr: ['(gte (var result) (i64 0))'],
        allowed_effects: ['Pure (no side effects)'],
        forbidden_effects: ['No heap allocation', 'No I/O', 'No C FFI', 'No memory mutation'],
        loop_summaries: ['Bounded loop over 0..n'],
        security_notes: ['No secret taint flows'],
        valid_examples: [
          { args: [{ name: 'x', value: '7' }], evaluated_jit: true, kind: 'typical', observed_output: '7' },
          { args: [{ name: 'x', value: '0' }], evaluated_jit: false, kind: 'zero_boundary', observed_output: '' },
        ],
        rejected_examples: [
          { args: [{ name: 'x', value: '-101' }], violated_clause: 'x >= -100', kind: 'near_miss_rejected' },
        ],
        mutations_audited: true,
        total_mutants: 4,
        killed_by_contract: 2,
        killed_by_test: 1,
        ambiguity_questions: [
          {
            mutant_id: 'mut:fn:clamp_pos:3',
            operator_name: 'const_nudge',
            question_text: 'On input x = -26, current code returns 0, mutant returns 1. Should x = -26 return 0?',
            current_output: '0',
            mutant_output: '1',
            original_sexpr: '(i64 0)',
            mutated_sexpr: '(i64 1)',
            suggested_test_sexpr: '(test "test:pin_1" (target "fn:clamp_pos") (args (i64 -26)) (expect (i64 0)))',
          },
        ],
      },
    },
  });

  assert.ok(htmlPartial.includes('PARTIAL · 1'));
  assert.ok(htmlPartial.includes('Audit Spec Strength'));
  assert.ok(htmlPartial.includes('fn clamp_pos(x: i64) -&gt; i64'));
  assert.ok(htmlPartial.includes('x &gt;= -100'));
  assert.ok(htmlPartial.includes('(gte (var x) (i64 -100))'));
  assert.ok(htmlPartial.includes('No heap allocation'));
  assert.ok(htmlPartial.includes('verified (non-scalar)'));
  assert.ok(htmlPartial.includes('Near-Miss Rejected Inputs'));
  assert.ok(htmlPartial.includes('violates x &gt;= -100'));
  assert.ok(htmlPartial.includes('Mutant (const_nudge) returns'));
  assert.ok(htmlPartial.includes('Pin Current Behavior'));
  assert.ok(htmlPartial.includes('Bounded loop over 0..n'));
  assert.ok(htmlPartial.includes('No secret taint flows'));

  const htmlZero = renderInspectorHtml({
    graph,
    lens,
    scopeId: 'mod:demo::fn:clamp_pos',
    selectedNodeIds: new Set(),
    contractAudit: {
      canAudit: true,
      status: 'ready',
      data: {
        signature_display: 'fn clamp_pos(x: i64) -> i64',
        strength: 'strong',
        strength_reason: 'All non-equivalent mutants killed',
        requires_english: [],
        requires_sexpr: [],
        ensures_english: [],
        ensures_sexpr: [],
        allowed_effects: ['Pure (no side effects)'],
        forbidden_effects: [],
        valid_examples: [],
        rejected_examples: [],
        mutations_audited: true,
        total_mutants: 4,
        killed_by_contract: 2,
        killed_by_test: 2,
        ambiguity_questions: [],
      },
    },
  });
  assert.ok(htmlZero.includes('STRONG'));
  assert.ok(htmlZero.includes('No behavioral postcondition declared'));
  assert.ok(htmlZero.includes('Zero SpecAmbiguity'));
});
