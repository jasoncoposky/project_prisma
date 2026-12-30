import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createStudioBridgeServer } from '../server/studio-bridge.mjs';
import { PrismaGraph } from '../src/model/graph.js';
import { WorkspaceSession } from '../src/model/workspace-io.js';
import {
  normalizeStrength,
  summarizeWorkspaceAudit,
  sortWorkspaceAuditFunctions,
  countOpenAuditIssues,
} from '../src/model/audit-summary.js';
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

test('audit-summary normalizes strengths, summarizes workspace metrics, counts open issues, and sorts deterministically', () => {
  // 1. normalizeStrength
  assert.equal(normalizeStrength('vacuous'), 'vacuous');
  assert.equal(normalizeStrength('tautological'), 'tautological');
  assert.equal(normalizeStrength('partial'), 'partial');
  assert.equal(normalizeStrength('unconstrained'), 'unconstrained');
  assert.equal(normalizeStrength('strong'), 'strong');
  assert.equal(normalizeStrength(' STRONG '), 'strong');
  assert.equal(normalizeStrength('Partial'), 'partial');
  assert.equal(normalizeStrength(''), 'unconstrained');
  assert.equal(normalizeStrength('mystery'), 'unconstrained');
  assert.equal(normalizeStrength(null), 'unconstrained');
  assert.equal(normalizeStrength(undefined), 'unconstrained');
  assert.equal(normalizeStrength(Object.create(null)), 'unconstrained');

  // 2. Empty list & null
  const emptySummary = summarizeWorkspaceAudit([]);
  assert.deepEqual(emptySummary, {
    total_functions: 0,
    counts: { strong: 0, partial: 0, unconstrained: 0, vacuous: 0, tautological: 0 },
    mutations_audited: false,
    total_mutants: 0,
    killed_by_contract: 0,
    killed_by_test: 0,
    surviving_ambiguities: 0,
    kill_rate_pct: null,
  });
  assert.deepEqual(summarizeWorkspaceAudit(null), emptySummary);
  assert.equal(countOpenAuditIssues(emptySummary), 0);
  assert.equal(countOpenAuditIssues(null), 0);

  // 3. total_mutants === 0 -> kill_rate_pct === null
  const noMutSummary = summarizeWorkspaceAudit([
    { module_name: 'm', fn_name: 'f1', strength: 'strong', mutations_audited: false, total_mutants: 0 },
    { module_name: 'm', fn_name: 'f2', strength: 'unconstrained', mutations_audited: false, total_mutants: 0 },
  ]);
  assert.equal(noMutSummary.total_functions, 2);
  assert.equal(noMutSummary.counts.strong, 1);
  assert.equal(noMutSummary.counts.unconstrained, 1);
  assert.equal(noMutSummary.mutations_audited, false);
  assert.equal(noMutSummary.kill_rate_pct, null);

  // 4. Mixed strengths, non-object elements skipped consistently, and 1-decimal kill_rate_pct rounding (2/3 -> 66.7)
  const mixedSummary = summarizeWorkspaceAudit([
    null,
    undefined,
    'not-an-object',
    42,
    ['array-not-fn'],
    {
      module_name: 'a',
      fn_name: 'f_strong',
      strength: 'strong',
      mutations_audited: true,
      total_mutants: 1,
      killed_by_contract: 1,
      killed_by_test: 0,
      ambiguity_questions: [],
    },
    {
      module_name: 'a',
      fn_name: 'f_partial_1',
      strength: 'partial',
      mutations_audited: true,
      total_mutants: 2,
      killed_by_contract: 0,
      killed_by_test: 1,
      ambiguity_questions: [{ mutant_id: 'm1' }, { mutant_id: 'm2' }],
    },
    {
      module_name: 'b',
      fn_name: 'f_partial_2',
      strength: 'partial',
      mutations_audited: false,
      total_mutants: 0,
      killed_by_contract: 0,
      killed_by_test: 0,
      ambiguity_questions: [{ mutant_id: 'm3' }],
    },
    { module_name: 'b', fn_name: 'f_uncon', strength: 'unknown_val' },
    { module_name: 'c', fn_name: 'f_vac', strength: 'vacuous' },
    { module_name: 'c', fn_name: 'f_taut', strength: 'tautological' },
  ]);
  const countsSum = Object.values(mixedSummary.counts).reduce((acc, n) => acc + n, 0);
  assert.equal(mixedSummary.total_functions, 6);
  assert.equal(mixedSummary.total_functions, countsSum);
  assert.deepEqual(mixedSummary.counts, {
    strong: 1,
    partial: 2,
    unconstrained: 1,
    vacuous: 1,
    tautological: 1,
  });
  assert.equal(mixedSummary.mutations_audited, true);
  assert.equal(mixedSummary.total_mutants, 3);
  assert.equal(mixedSummary.killed_by_contract, 1);
  assert.equal(mixedSummary.killed_by_test, 1);
  assert.equal(mixedSummary.surviving_ambiguities, 3);
  assert.equal(mixedSummary.kill_rate_pct, 66.7);
  assert.equal(countOpenAuditIssues(mixedSummary), 4);

  // 5. sortWorkspaceAuditFunctions: severity -> partial ambiguity_questions.length desc -> module_name asc -> fn_name asc
  const unsorted = [
    { module_name: 'mod_b', fn_name: 's_a', strength: 'strong' },
    { module_name: 'mod_a', fn_name: 'u_fn', strength: 'unconstrained' },
    { module_name: 'mod_a', fn_name: 'p_one', strength: 'partial', ambiguity_questions: [{}] },
    { module_name: 'mod_b', fn_name: 'p_three_b', strength: 'partial', ambiguity_questions: [{}, {}, {}] },
    { module_name: 'mod_a', fn_name: 'p_three_beta', strength: 'partial', ambiguity_questions: [{}, {}, {}] },
    { module_name: 'mod_a', fn_name: 'p_three_alpha', strength: 'partial', ambiguity_questions: [{}, {}, {}] },
    { module_name: 'mod_b', fn_name: 't_fn', strength: 'tautological' },
    { module_name: 'mod_a', fn_name: 'v_fn', strength: 'vacuous' },
    { module_name: 'mod_a', fn_name: 's_a', strength: 'strong' },
    null,
  ];
  const snapshotBefore = unsorted.slice();
  const sorted = sortWorkspaceAuditFunctions(unsorted);
  assert.deepEqual(unsorted, snapshotBefore, 'sortWorkspaceAuditFunctions must not mutate input');
  assert.deepEqual(
    sorted.map((f) => `${f.module_name}::${f.fn_name}`),
    [
      'mod_a::v_fn',
      'mod_b::t_fn',
      'mod_a::p_three_alpha',
      'mod_a::p_three_beta',
      'mod_b::p_three_b',
      'mod_a::p_one',
      'mod_a::u_fn',
      'mod_a::s_a',
      'mod_b::s_a',
    ]
  );
});

test(
  'POST /api/explain/workspace enforces sandbox, caches summary, integrates WorkspaceSession, and invalidates on pin-test',
  { skip: !fs.existsSync(TELOS_BIN) || !fs.existsSync(LITHOS_TELOS_DIR) },
  async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-ws-explain-root-'));
    const noManifestDir = path.join(tmpRoot, 'empty_dir');
    const wsDir = path.join(tmpRoot, 'under_spec_ws');
    fs.mkdirSync(noManifestDir, { recursive: true });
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

    const staticDir = path.resolve(new URL('..', import.meta.url).pathname);
    const devServer = createStudioBridgeServer({
      rootDir: DEV_ROOT,
      staticDir,
      telosBin: TELOS_BIN,
      cdcRelayUrl: 'http://127.0.0.1:8090',
    });
    const tmpServer = createStudioBridgeServer({
      rootDir: tmpRoot,
      staticDir,
      telosBin: TELOS_BIN,
      cdcRelayUrl: 'http://127.0.0.1:8090',
    });

    await new Promise((resolve) => devServer.listen(0, '127.0.0.1', resolve));
    await new Promise((resolve) => tmpServer.listen(0, '127.0.0.1', resolve));
    const devBaseUrl = `http://127.0.0.1:${devServer.address().port}`;
    const tmpBaseUrl = `http://127.0.0.1:${tmpServer.address().port}`;

    try {
      // 1. Sandbox & validation checks (403 traversal, 400 missing dir, 404 missing manifest)
      const escRes = await jsonPost(devBaseUrl, '/api/explain/workspace', { workspaceDir: '/etc' });
      assert.equal(escRes.status, 403);
      assert.equal(escRes.data.ok, false);

      const missingDirRes = await jsonPost(devBaseUrl, '/api/explain/workspace', {});
      assert.equal(missingDirRes.status, 400);
      assert.equal(missingDirRes.data.ok, false);

      const missingManifestRes = await jsonPost(tmpBaseUrl, '/api/explain/workspace', {
        workspaceDir: noManifestDir,
      });
      assert.equal(missingManifestRes.status, 404);
      assert.equal(missingManifestRes.data.ok, false);

      // 2. Real workspace explain on project_lithos/telos (lithos_lease)
      const lithos1 = await jsonPost(devBaseUrl, '/api/explain/workspace', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
      });
      assert.equal(lithos1.status, 200);
      assert.equal(lithos1.data.ok, true);
      assert.equal(lithos1.data.cached, false);
      assert.ok(Array.isArray(lithos1.data.functions) && lithos1.data.functions.length >= 1);
      assert.equal(lithos1.data.summary.total_functions, lithos1.data.functions.length);
      assert.ok(lithos1.data.summary.counts.strong >= 1);
      assert.equal(lithos1.data.summary.mutations_audited, false);
      assert.equal(lithos1.data.summary.kill_rate_pct, null);

      // 3. Second identical call hits LRU cache with identical summary
      const lithos2 = await jsonPost(devBaseUrl, '/api/explain/workspace', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
      });
      assert.equal(lithos2.status, 200);
      assert.equal(lithos2.data.ok, true);
      assert.equal(lithos2.data.cached, true);
      assert.deepEqual(lithos2.data.summary, lithos1.data.summary);

      // 3b. forceRefresh: true bypasses warm cache
      const lithosForced = await jsonPost(devBaseUrl, '/api/explain/workspace', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
        forceRefresh: true,
      });
      assert.equal(lithosForced.status, 200);
      assert.equal(lithosForced.data.ok, true);
      assert.equal(lithosForced.data.cached, false);
      assert.deepEqual(lithosForced.data.summary, lithos1.data.summary);

      // 4. Cache keys between /api/explain and /api/explain/workspace do not collide
      const fnExplain = await jsonPost(devBaseUrl, '/api/explain', {
        workspaceDir: LITHOS_TELOS_DIR,
        module: 'lithos_lease',
        includePrivate: true,
        withMutations: false,
      });
      assert.equal(fnExplain.status, 200);
      assert.equal(fnExplain.data.cached, false);
      assert.equal('summary' in fnExplain.data, false);

      // 5. Temp workspace with clamp_pos + withMutations via WorkspaceSession.explainWorkspaceSummary
      const offlineSession = new WorkspaceSession({ apiBase: tmpBaseUrl });
      const offlineRes = await offlineSession.explainWorkspaceSummary();
      assert.equal(offlineRes.ok, false);
      assert.match(offlineRes.error, /Studio Bridge/i);

      const session = new WorkspaceSession({ apiBase: tmpBaseUrl });
      await session.detectBridge();
      await session.openLocalWorkspace(wsDir);

      const wsMut1 = await session.explainWorkspaceSummary({
        module: 'clamp_mod',
        includePrivate: true,
        withMutations: true,
      });
      assert.equal(wsMut1.ok, true);
      assert.equal(wsMut1.cached, false);
      assert.equal(wsMut1.summary.total_functions, 1);
      assert.equal(wsMut1.summary.mutations_audited, true);
      assert.ok(wsMut1.summary.surviving_ambiguities >= 1);
      assert.equal(wsMut1.summary.counts.partial, 1);
      assert.equal(typeof wsMut1.summary.kill_rate_pct, 'number');
      assert.ok(wsMut1.summary.kill_rate_pct >= 0 && wsMut1.summary.kill_rate_pct < 100);

      // Pin every ambiguity via POST /api/pin-test
      const fnBefore = wsMut1.functions[0];
      assert.ok(Array.isArray(fnBefore.ambiguity_questions) && fnBefore.ambiguity_questions.length >= 1);
      for (const q of fnBefore.ambiguity_questions) {
        const pinRes = await jsonPost(tmpBaseUrl, '/api/pin-test', {
          workspaceDir: wsDir,
          module: 'clamp_mod',
          testSexpr: q.suggested_test_sexpr,
        });
        assert.equal(pinRes.status, 200, `pin failed: ${JSON.stringify(pinRes.data)}`);
        assert.equal(pinRes.data.ok, true);
      }

      // 6. Cache was invalidated by pin-test; surviving ambiguities drop to 0, strong === 1, kill_rate_pct === 100
      const wsMut2 = await jsonPost(tmpBaseUrl, '/api/explain/workspace', {
        workspaceDir: wsDir,
        module: 'clamp_mod',
        includePrivate: true,
        withMutations: true,
      });
      assert.equal(wsMut2.status, 200);
      assert.equal(wsMut2.data.ok, true);
      assert.equal(wsMut2.data.cached, false, 'workspace explain cache must be invalidated after pin-test');
      assert.equal(wsMut2.data.summary.mutations_audited, true);
      assert.equal(wsMut2.data.summary.surviving_ambiguities, 0);
      assert.equal(wsMut2.data.summary.counts.strong, 1);
      assert.equal(wsMut2.data.summary.counts.partial, 0);
      assert.equal(wsMut2.data.summary.kill_rate_pct, 100);
    } finally {
      devServer.closeAllConnections?.();
      tmpServer.closeAllConnections?.();
      await new Promise((resolve) => devServer.close(resolve));
      await new Promise((resolve) => tmpServer.close(resolve));
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }
);
