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
import {
  renderWorkspaceAuditPanelHtml,
  filterWorkspaceAuditFunctions,
} from '../src/components/workspace-audit-panel.js';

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
    tcb_functions: 0,
    tcb_total_assumptions: 0,
    tcb_contracted_assumptions: 0,
    tcb_uncontracted_assumptions: 0,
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
      assert.equal(lithos1.data.summary.tcb_functions, 0);
      assert.equal(lithos1.data.summary.tcb_total_assumptions, 0);
      assert.equal(lithos1.data.summary.tcb_contracted_assumptions, 0);
      assert.equal(lithos1.data.summary.tcb_uncontracted_assumptions, 0);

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

test('filterWorkspaceAuditFunctions filters by strength tier, module, and case-insensitive query', () => {
  const fns = [
    { module_name: 'auth', fn_id: 'fn:check_tok', fn_name: 'check_token', strength: 'strong' },
    { module_name: 'auth', fn_id: 'fn:parse_hdr', fn_name: 'parse_header', strength: 'partial', ambiguity_questions: [{}] },
    { module_name: 'lease', fn_id: 'fn:acquire', fn_name: 'lease_acquire', strength: 'vacuous' },
    { module_name: 'lease', fn_id: 'fn:release', fn_name: 'lease_release', strength: 'tautological' },
    { module_name: 'math', fn_id: 'fn:clamp_99', fn_name: 'clamp_pos', strength: 'unconstrained' },
  ];

  assert.equal(filterWorkspaceAuditFunctions(fns, { filter: 'all' }).length, 5);
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'needs-audit' }).map((f) => f.fn_name),
    ['parse_header', 'lease_acquire', 'lease_release']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'strong' }).map((f) => f.fn_name),
    ['check_token']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'unconstrained' }).map((f) => f.fn_name),
    ['clamp_pos']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { moduleFilter: 'lease' }).map((f) => f.fn_name),
    ['lease_acquire', 'lease_release']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { query: 'CLAMP_99' }).map((f) => f.fn_name),
    ['clamp_pos']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { query: 'TOKEN' }).map((f) => f.fn_name),
    ['check_token']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { query: 'AuTh' }).map((f) => f.fn_name),
    ['check_token', 'parse_header']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'needs-audit', moduleFilter: 'lease', query: 'acq' }).map((f) => f.fn_name),
    ['lease_acquire']
  );
});

test('renderWorkspaceAuditPanelHtml renders KPI tiles, stacked kill-rate bar, severity-sorted rows, filters, standalone state, and escapes XSS', () => {
  const sampleFns = [
    {
      module_name: 'zeta',
      fn_id: 'fn:ok',
      fn_name: 'ok_strong',
      strength: 'strong',
      mutations_audited: true,
      total_mutants: 2,
      killed_by_contract: 2,
      killed_by_test: 0,
      ambiguity_questions: [],
      requires_english: ['x > 0'],
      ensures_english: ['result >= 0'],
    },
    {
      module_name: 'alpha',
      fn_id: 'fn:part',
      fn_name: 'partial_clamp',
      strength: 'partial',
      mutations_audited: true,
      total_mutants: 4,
      killed_by_contract: 1,
      killed_by_test: 1,
      ambiguity_questions: [{ mutant_id: 'm1' }, { mutant_id: 'm2' }],
      requires_english: ['x >= -100'],
      ensures_english: ['result >= 0'],
    },
    {
      module_name: 'alpha',
      fn_id: 'fn:vac',
      fn_name: 'vacuous_fn',
      strength: 'vacuous',
      mutations_audited: false,
      total_mutants: 0,
      requires_english: ['x > 10', 'x < 0'],
      ensures_english: ['result == 0'],
    },
    {
      module_name: 'beta',
      fn_id: 'fn:uncon',
      fn_name: 'unconstrained_fn',
      strength: 'unconstrained',
      mutations_audited: false,
      total_mutants: 0,
      requires_english: [],
      ensures_english: [],
    },
  ];

  // 1. Full populated dashboard render
  const html = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    workspaceName: 'demo_ws',
    hasScanned: true,
    functions: sampleFns,
    filter: 'all',
    moduleFilter: '',
    query: '',
    includePrivate: true,
  });

  // 4 KPI tiles
  assert.ok(html.includes('data-wa-kpi-strip="1"'));
  assert.ok(html.includes('Strong'));
  assert.ok(html.includes('Partial / Open'));
  assert.ok(html.includes('Unconstrained'));
  assert.ok(html.includes('Kill Rate'));
  assert.ok(html.includes('25%')); // 1 of 4 strong
  assert.ok(html.includes('2 open')); // 2 surviving ambiguities
  assert.ok(html.includes('66.7%')); // (2+1+1)/6 = 66.7%
  assert.ok(html.includes('1 vacuous/tautological'));

  // 3-segment stacked kill bar summing <= 100%
  assert.ok(html.includes('data-kill-bar="1"'));
  const widthMatches = [...html.matchAll(/data-kill-seg="(contract|test|surviving)"[^>]*style="width:([0-9.]+)%"/g)];
  assert.equal(widthMatches.length, 3, 'expected 3 stacked progress segments');
  const totalPct = widthMatches.reduce((acc, m) => acc + Number(m[2]), 0);
  assert.ok(totalPct > 95 && totalPct <= 100, `expected stacked widths to sum to <= 100%, got ${totalPct}`);

  // Severity order in rendered triage list: vacuous -> partial -> unconstrained -> strong
  assert.ok(html.includes('data-wa-list="1" role="region"'), 'triage list host should use role="region"');
  assert.ok(html.includes('<ul class="wa-fn-items"'), 'populated triage rows should be wrapped in <ul class="wa-fn-items">');
  assert.ok(html.includes('<li class="wa-fn-item"><button'), 'each triage row button should be inside <li class="wa-fn-item">');
  assert.ok(!html.includes('role="listitem"'), 'buttons must not override native button role with role="listitem"');
  const idxVac = html.indexOf('data-wa-jump-fn="fn:vac"');
  const idxPart = html.indexOf('data-wa-jump-fn="fn:part"');
  const idxUncon = html.indexOf('data-wa-jump-fn="fn:uncon"');
  const idxStrong = html.indexOf('data-wa-jump-fn="fn:ok"');
  assert.ok(idxVac > 0 && idxVac < idxPart && idxPart < idxUncon && idxUncon < idxStrong, 'rows must be sorted by severity');

  // Filter chips, module select (sorted distinct), search input, checkbox
  assert.ok(html.includes('data-wa-filter="all"'));
  assert.ok(html.includes('data-wa-filter="needs-audit"'));
  assert.ok(html.includes('data-wa-filter="strong"'));
  assert.ok(html.includes('data-wa-filter="unconstrained"'));
  assert.ok(html.includes('data-wa-module="1"'));
  assert.ok(html.includes('All modules'));
  const optAlpha = html.indexOf('<option value="alpha"');
  const optBeta = html.indexOf('<option value="beta"');
  const optZeta = html.indexOf('<option value="zeta"');
  assert.ok(optAlpha > 0 && optAlpha < optBeta && optBeta < optZeta, 'module options must be sorted');
  assert.ok(html.includes('data-wa-query="1"'));
  assert.ok(html.includes('data-wa-toggle="include-private"') && html.includes('checked'));

  // Mutation ratio on audited rows & req/ens count on non-mutation rows
  assert.ok(html.includes('2/4'));
  assert.ok(html.includes('2/2'));
  assert.ok(html.includes('2 req'));

  // 2. Filtered view & empty filter match
  const needsAuditHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    functions: sampleFns,
    filter: 'needs-audit',
  });
  assert.ok(needsAuditHtml.includes('vacuous_fn'));
  assert.ok(needsAuditHtml.includes('partial_clamp'));
  assert.ok(!needsAuditHtml.includes('ok_strong'));
  assert.ok(!needsAuditHtml.includes('unconstrained_fn'));

  const noMatchHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    functions: sampleFns,
    query: 'definitely_missing_xyz',
  });
  assert.ok(noMatchHtml.includes('No functions match the current filter.'));

  // 3. Pre-scan state & null kill rate
  const preScanHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: false,
    functions: [],
  });
  assert.ok(preScanHtml.includes('Click Scan Workspace to audit contracts across this workspace.'));
  assert.ok(preScanHtml.includes('—'));

  // 4. Standalone / offline disabled state
  const offlineHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: false,
    hasScanned: false,
    functions: [],
  });
  assert.ok(offlineHtml.includes('Open a local Telos workspace to run Z3 Contract Audit.'));
  assert.match(offlineHtml, /data-wa-act="scan"[^>]*disabled/);
  assert.match(offlineHtml, /data-wa-act="scan-mutations"[^>]*disabled/);

  // 5. Mutating spinner & Error banner with Retry + XSS escaping
  const xssHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    workspaceName: '<img src=x onerror=alert(1)>',
    hasScanned: true,
    mutating: true,
    error: '<script>alert("err")</script>',
    functions: [
      {
        module_name: 'mod" onclick="evil()',
        fn_id: 'fn:<bad>',
        fn_name: '<script>alert("fn")</script>',
        strength: 'partial',
        mutations_audited: false,
      },
    ],
  });
  assert.ok(!xssHtml.includes('<script>'), 'script tags must be HTML-escaped');
  assert.ok(!xssHtml.includes('<img src=x'), 'img tags must be HTML-escaped');
  assert.ok(!xssHtml.includes('" onclick="evil()'), 'attribute quotes must be HTML-escaped');
  assert.ok(xssHtml.includes('&lt;script&gt;alert(&quot;err&quot;)&lt;/script&gt;'));
  assert.ok(xssHtml.includes('&lt;script&gt;alert(&quot;fn&quot;)&lt;/script&gt;'));
  assert.ok(xssHtml.includes('data-wa-act="retry"'));
  assert.ok(xssHtml.includes('ca-spinner'), 'mutating state should show spinner');
});

test('summarizeWorkspaceAudit aggregates TCB assumptions, preserves legacy defaults, and handles malformed payloads safely', () => {
  // 1. Legacy payload without any tcb_* fields defaults all 4 counters to 0
  const legacySummary = summarizeWorkspaceAudit([
    { module_name: 'pure_mod', fn_name: 'add_u32', strength: 'strong' },
    { module_name: 'pure_mod', fn_name: 'clamp_pos', strength: 'partial' },
  ]);
  assert.equal(legacySummary.tcb_functions, 0);
  assert.equal(legacySummary.tcb_total_assumptions, 0);
  assert.equal(legacySummary.tcb_contracted_assumptions, 0);
  assert.equal(legacySummary.tcb_uncontracted_assumptions, 0);

  // 2. Mixed G2 TCB payloads: pure, contracted-only, mixed contracted+opaque, count-only fallback, and malformed
  const mixed = summarizeWorkspaceAudit([
    {
      module_name: 'pure_mod',
      fn_id: 'fn:pure_helper',
      fn_name: 'pure_helper',
      strength: 'strong',
      tcb_direct_count: 0,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [],
    },
    {
      module_name: 'hipaa_ffi',
      fn_id: 'fn:redact_wrapper',
      fn_name: 'redact_wrapper',
      strength: 'strong',
      tcb_direct_count: 1,
      tcb_transitive_count: 1,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:redact_c',
          c_name: 'c_redact_range',
          module_name: 'hipaa_ffi',
          via_fn: 'fn:redact_wrapper',
          is_direct: true,
          has_contract: true,
          ensures_english: ['result == 0'],
          ensures_sexpr: ['(eq (var result) (i32 0))'],
        },
        {
          kind: 'fn_ptr',
          symbol: 'audit_cb',
          c_name: '',
          module_name: 'hipaa_ffi',
          via_fn: 'fn:audit_helper',
          is_direct: false,
          has_contract: true,
          ensures_english: ['result >= 0'],
          ensures_sexpr: ['(gte (var result) (i64 0))'],
        },
      ],
    },
    {
      module_name: 'codec_ffi',
      fn_id: 'fn:hash_and_sign',
      fn_name: 'hash_and_sign',
      strength: 'unconstrained',
      tcb_direct_count: 1,
      tcb_transitive_count: 1,
      tcb_uncontracted_count: 1,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:blake3',
          c_name: 'c_blake3_hash',
          module_name: 'codec_ffi',
          via_fn: 'fn:hash_and_sign',
          is_direct: true,
          has_contract: false,
          ensures_english: [],
          ensures_sexpr: [],
        },
        {
          kind: 'extern',
          symbol: 'ext:sign_c',
          c_name: 'c_ed25519_sign',
          module_name: 'codec_ffi',
          via_fn: 'fn:sign_helper',
          is_direct: false,
          has_contract: true,
          ensures_english: ['result == 0'],
          ensures_sexpr: ['(eq (var result) (i32 0))'],
        },
      ],
    },
    {
      // Count-only payload without tcb_assumptions array
      module_name: 'legacy_counts',
      fn_id: 'fn:count_only',
      fn_name: 'count_only',
      strength: 'strong',
      tcb_direct_count: 1,
      tcb_transitive_count: 2,
      tcb_uncontracted_count: 1,
    },
    {
      // Malformed tcb_assumptions (non-array and mixed garbage entries) must not throw
      module_name: 'malformed_a',
      fn_id: 'fn:bad_non_array',
      fn_name: 'bad_non_array',
      strength: 'unconstrained',
      tcb_assumptions: 'not-an-array',
    },
    {
      module_name: 'malformed_b',
      fn_id: 'fn:bad_entries',
      fn_name: 'bad_entries',
      strength: 'unconstrained',
      tcb_assumptions: [null, 42, 'oops', ['nested'], { kind: 'extern', symbol: 'ext:raw', has_contract: false }],
    },
  ]);

  assert.equal(mixed.total_functions, 6);
  assert.equal(mixed.tcb_functions, 4);
  assert.equal(mixed.tcb_total_assumptions, 8);
  assert.equal(mixed.tcb_contracted_assumptions, 5);
  assert.equal(mixed.tcb_uncontracted_assumptions, 3);
});

test('filterWorkspaceAuditFunctions supports filter="tcb" combined with moduleFilter and query (including TCB symbol/c_name)', () => {
  const fns = [
    {
      module_name: 'pure_mod',
      fn_id: 'fn:pure_add',
      fn_name: 'pure_add',
      strength: 'strong',
      tcb_direct_count: 0,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [],
    },
    {
      module_name: 'hipaa_ffi',
      fn_id: 'fn:redact_wrapper',
      fn_name: 'redact_wrapper',
      strength: 'strong',
      tcb_direct_count: 1,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:redact_c',
          c_name: 'c_redact_range',
          module_name: 'hipaa_ffi',
          via_fn: 'fn:redact_wrapper',
          is_direct: true,
          has_contract: true,
          ensures_english: ['result == 0'],
          ensures_sexpr: ['(eq (var result) (i32 0))'],
        },
      ],
    },
    {
      module_name: 'codec_ffi',
      fn_id: 'fn:digest_blake3',
      fn_name: 'digest_blake3',
      strength: 'unconstrained',
      tcb_direct_count: 1,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 1,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:blake3_hash',
          c_name: 'lithos_ffi_blake3_hash',
          module_name: 'codec_ffi',
          via_fn: 'fn:digest_blake3',
          is_direct: true,
          has_contract: false,
          ensures_english: [],
          ensures_sexpr: [],
        },
      ],
    },
    {
      // Legacy payload with omitted tcb_assumptions
      module_name: 'codec_ffi',
      fn_id: 'fn:legacy_pure',
      fn_name: 'legacy_pure',
      strength: 'strong',
    },
  ];

  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'tcb' }).map((f) => f.fn_name),
    ['redact_wrapper', 'digest_blake3']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'tcb', moduleFilter: 'hipaa_ffi' }).map((f) => f.fn_name),
    ['redact_wrapper']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'tcb', query: 'c_redact_range' }).map((f) => f.fn_name),
    ['redact_wrapper']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'tcb', query: 'EXT:BLAKE3' }).map((f) => f.fn_name),
    ['digest_blake3']
  );
  assert.deepEqual(
    filterWorkspaceAuditFunctions(fns, { filter: 'tcb', moduleFilter: 'codec_ffi', query: 'digest' }).map((f) => f.fn_name),
    ['digest_blake3']
  );
});

test('renderWorkspaceAuditPanelHtml renders TCB Footprint pill, TCB filter chip, opaque vs contracted badges, expanded assumptions, and escapes XSS', () => {
  const fnsWithTcb = [
    {
      module_name: 'pure_mod',
      fn_id: 'fn:pure_calc',
      fn_name: 'pure_calc',
      strength: 'strong',
      tcb_direct_count: 0,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [],
    },
    {
      module_name: 'hipaa_ffi',
      fn_id: 'fn:redact_entry',
      fn_name: 'redact_entry',
      strength: 'strong',
      tcb_direct_count: 1,
      tcb_transitive_count: 1,
      tcb_uncontracted_count: 0,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:redact_c',
          c_name: 'c_redact_range',
          module_name: 'hipaa_ffi',
          via_fn: 'fn:redact_wrapper',
          is_direct: false,
          has_contract: true,
          ensures_english: ['result == 0', 'for all i in [off, (off + n)): buf[i] == 0'],
          ensures_sexpr: ['(eq (var result) (i32 0))'],
        },
        {
          kind: 'fn_ptr',
          symbol: 'audit_cb',
          c_name: '',
          module_name: 'hipaa_ffi',
          via_fn: 'fn:redact_entry',
          is_direct: true,
          has_contract: true,
          ensures_english: [],
          ensures_sexpr: ['(gte (var result) (i64 0))'],
        },
      ],
    },
    {
      module_name: 'codec_ffi',
      fn_id: 'fn:digest_blake3',
      fn_name: 'digest_blake3',
      strength: 'unconstrained',
      tcb_direct_count: 1,
      tcb_transitive_count: 0,
      tcb_uncontracted_count: 1,
      tcb_assumptions: [
        {
          kind: 'extern',
          symbol: 'ext:blake3_raw',
          c_name: 'c_blake3_raw',
          module_name: 'codec_ffi',
          via_fn: 'fn:digest_blake3',
          is_direct: true,
          has_contract: false,
          ensures_english: [],
          ensures_sexpr: [],
        },
      ],
    },
  ];

  // 1. Header TCB Footprint pill, TCB filter chip, and per-row badges
  const html = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    workspaceName: 'tcb_ws',
    hasScanned: true,
    functions: fnsWithTcb,
    filter: 'all',
    expandedKey: 'hipaa_ffi::fn:redact_entry',
  });

  // TCB Footprint summary pill (2 contracted · 1 opaque) without noisy live region
  assert.ok(html.includes('audit-tcb-pill'), 'expected .audit-tcb-pill in header');
  assert.ok(html.includes('TCB Footprint'), 'expected TCB Footprint label');
  assert.ok(html.includes('2 contracted · 1 opaque'), 'expected contracted/opaque counts in summary pill');
  assert.ok(!html.includes('data-wa-tcb-summary="1"\n        role="status"'), 'TCB pill should not use role="status"');
  assert.ok(!/data-wa-tcb-summary="1"[^>]*role="status"/.test(html), 'TCB pill should not announce on every filter click');

  // TCB filter chip with exact function count (2)
  assert.ok(html.includes('data-audit-filter="tcb"'), 'expected data-audit-filter="tcb" chip');
  assert.ok(html.includes('data-wa-filter="tcb"'), 'expected data-wa-filter="tcb" chip');
  assert.match(html, /data-audit-filter="tcb"[\s\S]*?>\s*<span>TCB<\/span>\s*<span class="wa-chip-count">2<\/span>/);

  // Per-row TCB badges: contracted (info) on redact_entry, opaque (amber) on digest_blake3, omitted on pure_calc
  assert.ok(html.includes('audit-tcb-badge audit-tcb-badge--contracted'), 'expected contracted badge class');
  assert.ok(html.includes('TCB: 2'), 'expected TCB: 2 badge on redact_entry');
  assert.ok(html.includes('audit-tcb-badge audit-tcb-badge--opaque'), 'expected opaque badge class');
  assert.ok(html.includes('TCB: 1'), 'expected TCB: 1 badge on digest_blake3');

  // Accessible expand/collapse toggle buttons with aria-expanded and function-specific aria-label
  assert.ok(
    html.includes('data-wa-expand="hipaa_ffi::fn:redact_entry"') &&
      html.includes('aria-expanded="true"') &&
      html.includes('aria-label="Collapse 2 TCB assumptions for redact_entry"'),
    'expanded TCB toggle must expose aria-expanded="true" and function-specific Collapse aria-label'
  );
  assert.ok(
    html.includes('data-wa-expand="codec_ffi::fn:digest_blake3"') &&
      html.includes('aria-expanded="false"') &&
      html.includes('aria-label="Expand 1 TCB assumption for digest_blake3"'),
    'collapsed TCB toggle must expose aria-expanded="false" and function-specific Expand aria-label'
  );

  // Pure function row must NOT contain a TCB badge
  const pureRowStart = html.indexOf('data-wa-jump-fn="fn:pure_calc"');
  const pureRowEnd = html.indexOf('</button>', pureRowStart);
  assert.ok(pureRowStart > 0 && pureRowEnd > pureRowStart);
  const pureRowHtml = html.slice(pureRowStart, pureRowEnd);
  assert.ok(!pureRowHtml.includes('audit-tcb-badge'), 'pure Telos function must not show TCB badge');

  // Expanded row detail for hipaa_ffi::fn:redact_entry
  assert.ok(html.includes('Trusted Computing Base Assumptions'), 'expected expanded TCB section heading');
  assert.ok(html.includes('audit-tcb-list'), 'expected semantic .audit-tcb-list');
  assert.ok(html.includes('<code class="audit-tcb-symbol" title="ext:redact_c">ext:redact_c</code>'), 'expected extern symbol with full title tooltip');
  assert.ok(html.includes('extern (c_redact_range)'), 'expected extern with c_name');
  assert.ok(html.includes('via fn:redact_wrapper'), 'expected transitive via_fn label');
  assert.ok(html.includes('CONTRACTED'), 'expected CONTRACTED status badge');
  assert.ok(html.includes('for all i in [off, (off + n)): buf[i] == 0'), 'expected English ensures clause');
  assert.ok(html.includes('audit_cb'), 'expected fn_ptr symbol');
  assert.ok(html.includes('fn_ptr'), 'expected fn_ptr kind');
  assert.ok(html.includes('direct'), 'expected direct label');
  assert.ok(html.includes('(gte (var result) (i64 0))'), 'expected sexpr fallback when ensures_english is empty');

  // 2. Expanded opaque row shows OPAQUE badge
  const opaqueExpandedHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    functions: fnsWithTcb,
    expandedKey: 'codec_ffi::fn:digest_blake3',
  });
  assert.ok(opaqueExpandedHtml.includes('OPAQUE'), 'expected OPAQUE status badge on uncontracted extern');
  assert.ok(opaqueExpandedHtml.includes('ext:blake3_raw'));
  assert.ok(opaqueExpandedHtml.includes('extern (c_blake3_raw)'));

  // 3. Pure workspace shows "0 external assumptions" and stale expandedKey on a pure function does not render an un-collapsible card
  const pureWorkspaceHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    functions: [fnsWithTcb[0]],
    expandedKey: 'pure_mod::fn:pure_calc',
  });
  assert.ok(pureWorkspaceHtml.includes('0 external assumptions'), 'expected 0 external assumptions on pure workspace');
  assert.ok(!pureWorkspaceHtml.includes('audit-tcb-badge'), 'no TCB badges in pure workspace');
  assert.ok(!pureWorkspaceHtml.includes('data-wa-tcb-detail="1"'), 'stale expandedKey on pure function must not render detail card');

  // 4. Filter="tcb" only displays functions with TCB assumptions
  const tcbFilteredHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    functions: fnsWithTcb,
    filter: 'tcb',
  });
  assert.ok(tcbFilteredHtml.includes('redact_entry'));
  assert.ok(tcbFilteredHtml.includes('digest_blake3'));
  assert.ok(!tcbFilteredHtml.includes('pure_calc'));

  // 5. XSS escaping in symbol, c_name, via_fn, and ensures_english
  const xssTcbHtml = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: true,
    hasScanned: true,
    expandedKey: 'evil_mod::fn:evil_tcb',
    functions: [
      {
        module_name: 'evil_mod',
        fn_id: 'fn:evil_tcb',
        fn_name: 'evil_tcb',
        strength: 'strong',
        tcb_direct_count: 0,
        tcb_transitive_count: 1,
        tcb_uncontracted_count: 0,
        tcb_assumptions: [
          {
            kind: 'extern',
            symbol: '<script>alert("sym")</script>',
            c_name: '<script>alert("cname")</script>',
            module_name: 'evil_mod',
            via_fn: '<img src=x onerror=alert("via")>',
            is_direct: false,
            has_contract: true,
            ensures_english: ['<script>alert("ens")</script>'],
            ensures_sexpr: [],
          },
        ],
      },
    ],
  });
  assert.ok(!xssTcbHtml.includes('<script>'), 'script tags in TCB fields must be HTML-escaped');
  assert.ok(!xssTcbHtml.includes('<img src=x'), 'img tags in via_fn must be HTML-escaped');
  assert.ok(xssTcbHtml.includes('&lt;script&gt;alert(&quot;sym&quot;)&lt;/script&gt;'));
  assert.ok(xssTcbHtml.includes('&lt;script&gt;alert(&quot;cname&quot;)&lt;/script&gt;'));
  assert.ok(xssTcbHtml.includes('&lt;script&gt;alert(&quot;ens&quot;)&lt;/script&gt;'));
  assert.ok(xssTcbHtml.includes('&lt;img src=x onerror=alert(&quot;via&quot;)&gt;'));
});
