import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lithosToPrismaGraph,
  prismaGraphToLithosPayloads,
  appendCatalogBundleToGraph,
  mapLithosVerifyDiagnostics,
  lithosRuleToBlocks,
  blocksToLithosRule,
} from '../src/adapters/lithos-pep.js';
import { getLens } from '../src/lenses/index.js';
import { getBlockPaletteForLens, renderBlocklyEditorHtml } from '../src/components/blockly-editor.js';
import { renderInspectorHtml } from '../src/components/inspector-panel.js';

const HIPAA_RULES = [
  {
    id: 'hipaa-open',
    op: 'Open',
    phase: 'Pre',
    priority: 150,
    when: { eq: [{ 'branch.avu': 'phi' }, 'true'] },
    body: {
      if: {
        all: [
          { call: 'csv_contains', args: [{ 'principal.avu': 'groups' }, 'hipaa_clinicians'] },
          { eq: [{ 'principal.avu': 'baa_active' }, 'true'] },
          { eq: [{ 'vault.avu': 'encrypted_at_rest' }, 'true'] },
          { eq: [{ 'req.bool': 'transport_tls' }, true] },
          { in: [{ 'req.str': 'purpose_of_use' }, ['treatment', 'payment', 'healthcare_operations']] },
        ],
      },
      then: { allow: true },
      else: { deny: 'HIPAA violation: PHI access requires clinician role' },
    },
  },
  {
    id: 'hipaa-audit',
    op: 'Open',
    phase: 'Finally',
    priority: 900,
    body: { call: 'msi_emit_audit', args: ['NORMAL', 'hipaa_access'] },
  },
];

const GDPR_RULES = [
  {
    id: 'gdpr-residency',
    op: 'Open',
    phase: 'Pre',
    priority: 140,
    when: {
      all: [
        { exists: { 'branch.avu': 'jurisdiction' } },
        { neq: [{ 'vault.avu': 'jurisdiction' }, { 'branch.avu': 'jurisdiction' }] },
      ],
    },
    body: { deny: 'Cross-border residency violation' },
  },
];

test('LithOS PolicySets + Bindings round-trip cleanly through 3-level PrismaGraph', () => {
  const graph = lithosToPrismaGraph({
    zone: 'genomics',
    serverGroups: ['default', 'hipaa_phi'],
    policySets: [
      { name: 'hipaa', version: '2026.1', status: 'published', author: 'admin', rules: HIPAA_RULES },
      { name: 'gdpr', version: '2026.1', status: 'published', author: 'admin', rules: GDPR_RULES },
    ],
    bindings: [
      { group: 'hipaa_phi', name: 'hipaa', version: '2026.1', mode: 'enforcing' },
      { group: 'regulated', name: 'gdpr', version: '2026.1', mode: 'shadow' },
    ],
  });

  // L0: 2 policy sets + 2 groups
  const l0 = graph.getChildren(null);
  assert.equal(l0.filter((n) => n.kind === 'policy_set').length, 2);
  assert.equal(l0.filter((n) => n.kind === 'policy_group').length, 2);

  const hipaaSet = l0.find((n) => n.props.name === 'hipaa');
  assert.ok(hipaaSet);
  assert.equal(graph.canDrillInto(hipaaSet.id), true);

  // L1: 2 rules inside hipaa
  const hipaaRules = graph.getChildren(hipaaSet.id);
  assert.equal(hipaaRules.length, 2);
  assert.equal(hipaaRules[0].props.ruleId, 'hipaa-open');
  assert.equal(hipaaRules[1].kind, 'obligation');

  // L2: nested WHEN + PEP_IF C-blocks on hipaa-open
  const openBlocks = hipaaRules[0].blocks;
  assert.equal(openBlocks[0].op, 'WHEN');
  assert.equal(openBlocks[0].slots.body[0].op, 'COMPARE');
  assert.equal(openBlocks[1].op, 'PEP_IF');
  assert.equal(openBlocks[1].slots.then[0].op, 'ALLOW');
  assert.equal(openBlocks[1].slots.else[0].op, 'DENY');

  // Round-trip back to LithOS API payloads
  const out = prismaGraphToLithosPayloads(graph);
  assert.equal(out.policySets.length, 2);
  assert.equal(out.bindings.length, 2);

  const rtHipaa = out.policySets.find((s) => s.name === 'hipaa');
  assert.deepEqual(rtHipaa.rules, HIPAA_RULES);

  const rtGdpr = out.policySets.find((s) => s.name === 'gdpr');
  assert.deepEqual(rtGdpr.rules, GDPR_RULES);

  const hipaaBind = out.bindings.find((b) => b.name === 'hipaa');
  assert.equal(hipaaBind.group, 'hipaa_phi');
  assert.equal(hipaaBind.mode, 'enforcing');

  const gdprBind = out.bindings.find((b) => b.name === 'gdpr');
  assert.equal(gdprBind.group, 'regulated');
  assert.equal(gdprBind.mode, 'shadow');
});

test('appendCatalogBundleToGraph instantiates catalog & published drafts with version bump', () => {
  const graph = lithosToPrismaGraph({ zone: 'default' });
  const setId = appendCatalogBundleToGraph(graph, {
    name: 'hipaa',
    version: '2026.1',
    rules: HIPAA_RULES,
    targetGroup: 'hipaa_phi',
    isPublished: true,
    serverGroups: ['default', 'hipaa_phi'],
  });

  const sn = graph.getNode(setId);
  assert.equal(sn.props.version, '2026.2');
  assert.equal(sn.props.parent_version, '2026.1');
  assert.equal(sn.props.published, false);
  assert.equal(graph.getChildren(setId).length, 2);
});

test('LithOS Blockly editor, palette, inspector, and Z3 diagnostic mapping work together', () => {
  const lens = getLens('lithos-pep');
  const palette = getBlockPaletteForLens('lithos-pep');
  assert.ok(palette.some((g) => g.items.some((i) => i.op === 'CALL_MSI')));
  assert.ok(palette.some((g) => g.items.some((i) => i.op === 'PEP_IF')));

  const graph = lithosToPrismaGraph({
    zone: 'default',
    policySets: [{ name: 'hipaa', version: '2026.1', status: 'published', rules: HIPAA_RULES }],
    bindings: [{ group: 'hipaa_phi', name: 'hipaa', version: '2026.1', mode: 'enforcing' }],
  });

  const setNode = graph.getChildren(null).find((n) => n.kind === 'policy_set');
  const ruleNode = graph.getChildren(setNode.id)[0];

  const blkHtml = renderBlocklyEditorHtml({ scopeNode: ruleNode, lens, selectedBlockId: ruleNode.blocks[0].id });
  assert.match(blkHtml, /rule hipaa-open/);
  assert.match(blkHtml, /Back to PolicySet/);
  assert.match(blkHtml, /PEP_IF/);

  const psInsp = renderInspectorHtml({ graph, lens, selectedNodeIds: new Set([setNode.id]) });
  assert.match(psInsp, /PolicySet Name/);
  assert.match(psInsp, /lithos-bump-version/);

  const diags = mapLithosVerifyDiagnostics(
    {
      verified: false,
      findings: [{ kind: 'shadowed_rule', rule_id: 'hipaa-open', shadowed_by: 'part2-strict-consent', message: 'Rule shadowed' }],
      monotonic_tightening: { checked: true, status: 'refuted', message: 'Relaxes baseline' },
    },
    setNode.id,
    graph
  );
  assert.equal(diags.length, 2);
  assert.equal(diags[0].nodeId, ruleNode.id);
  assert.equal(diags[1].code, 'MONOTONIC_REGRESSION');
});

test('Rule AST conversion handles seq statements and inline edits cleanly', () => {
  const seqRule = {
    id: 'quota-hard-limit',
    op: 'Open',
    phase: 'Pre',
    priority: 40,
    body: {
      seq: [
        { call: 'msi_check_quota', args: ['principal', 10737418240, 100000, 'hard_deny'] },
        { call: 'msi_rate_limit', args: ['principal', 200, 0] },
      ],
    },
  };
  const blocks = lithosRuleToBlocks(seqRule);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].op, 'CALL_MSI');
  const roundTripped = blocksToLithosRule({
    title: 'quota-hard-limit',
    props: { ruleId: 'quota-hard-limit', op: 'Open', phase: 'Pre', priority: 40 },
    blocks,
  });
  assert.deepEqual(roundTripped, seqRule);
});
