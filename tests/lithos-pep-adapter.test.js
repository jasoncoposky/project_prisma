import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lithosToPrismaGraph,
  prismaGraphToLithosPayloads,
  appendCatalogBundleToGraph,
  rebuildLithosEffectiveViews,
  ensureOperationPepInPolicySet,
  reconcileRulePepAttachment,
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

  // L0: 2 policy sets + 2 groups + 1 default local server
  const l0 = graph.getChildren(null);
  assert.equal(l0.filter((n) => n.kind === 'policy_set').length, 2);
  assert.equal(l0.filter((n) => n.kind === 'policy_group').length, 2);
  assert.equal(l0.filter((n) => n.kind === 'server').length, 1);

  const hipaaSet = l0.find((n) => n.props.name === 'hipaa');
  assert.ok(hipaaSet);
  assert.equal(graph.canDrillInto(hipaaSet.id), true);

  // L1A: 1 Open Operation PEP + 2 rules inside hipaa
  const hipaaChildren = graph.getChildren(hipaaSet.id);
  const hipaaPeps = hipaaChildren.filter((n) => n.kind === 'operation_pep');
  const hipaaRules = hipaaChildren.filter((n) => n.kind === 'rule' || n.kind === 'obligation');
  assert.equal(hipaaPeps.length, 1);
  assert.equal(hipaaPeps[0].props.op, 'Open');
  assert.equal(hipaaPeps[0].outputs.length, 4);
  assert.equal(hipaaRules.length, 2);
  assert.equal(hipaaRules[0].props.ruleId, 'hipaa-open');
  assert.equal(hipaaRules[1].kind, 'obligation');

  // L1B: Server effective view composes rules from hipaa_phi (hipaa) + regulated (gdpr)
  const srv = l0.find((n) => n.kind === 'server');
  assert.ok(srv);
  const srvEffRules = graph.getChildren(srv.id).filter((n) => n.kind === 'effective_rule');
  assert.equal(srvEffRules.length, 3);
  assert.ok(srvEffRules.some((r) => r.props.policySetName === 'hipaa' && r.props.ruleId === 'hipaa-open'));
  assert.ok(srvEffRules.some((r) => r.props.policySetName === 'gdpr' && r.props.ruleId === 'gdpr-residency'));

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
  const childRules = graph.getChildren(setId).filter((n) => n.kind === 'rule' || n.kind === 'obligation');
  assert.equal(childRules.length, 2);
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
  const ruleNode = graph.getChildren(setNode.id).find((n) => n.kind === 'rule');

  const blkHtml = renderBlocklyEditorHtml({ scopeNode: ruleNode, lens, selectedBlockId: ruleNode.blocks[0].id });
  assert.match(blkHtml, /rule hipaa-open/);
  assert.match(blkHtml, /Back to PolicySet/);
  assert.match(blkHtml, /PEP_IF/);

  const psInsp = renderInspectorHtml({ graph, lens, selectedNodeIds: new Set([setNode.id]) });
  assert.match(psInsp, /PolicySet Name/);
  assert.match(psInsp, /lithos-bump-version/);

  const srvNode = graph.getChildren(null).find((n) => n.kind === 'server');
  const srvInsp = renderInspectorHtml({ graph, lens, selectedNodeIds: new Set([srvNode.id]) });
  assert.match(srvInsp, /LITHOS SERVER/);
  assert.match(srvInsp, /Inspect Server PEPs/);

  const pepNode = graph.getChildren(setNode.id).find((n) => n.kind === 'operation_pep');
  const pepInsp = renderInspectorHtml({ graph, lens, selectedNodeIds: new Set([pepNode.id]) });
  assert.match(pepInsp, /OPERATION PEP/);
  assert.match(pepInsp, /\+ Pre/);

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

test('Operation PEP re-attachment and server effective view recomputation stay consistent', () => {
  const graph = lithosToPrismaGraph({
    zone: 'genomics',
    serverGroups: ['default', 'hipaa_phi'],
    servers: [
      { id: 'lithos-node-1', node_id: 1, host: '10.0.1.11', port: 8080, local: true, status: 'healthy', policy_groups: ['default', 'hipaa_phi'] },
    ],
    policySets: [{ name: 'hipaa', version: '2026.1', status: 'published', rules: HIPAA_RULES }],
    bindings: [{ group: 'hipaa_phi', name: 'hipaa', version: '2026.1', mode: 'enforcing' }],
  });

  const setNode = graph.getChildren(null).find((n) => n.kind === 'policy_set');
  const ruleNode = graph.getChildren(setNode.id).find((n) => n.props?.ruleId === 'hipaa-open');

  // Re-attach hipaa-open from Open.Pre to Delete.Post
  graph.updateNode(ruleNode.id, { props: { op: 'Delete', phase: 'Post', priority: 250 } });
  reconcileRulePepAttachment(graph, ruleNode.id);
  rebuildLithosEffectiveViews(graph);

  const delPep = ensureOperationPepInPolicySet(graph, setNode.id, 'Delete');
  assert.ok(delPep);
  const delEdge = Array.from(graph.edges.values()).find((e) => e.source === delPep.id && e.target === ruleNode.id);
  assert.ok(delEdge);
  assert.equal(delEdge.sourcePort, 'Post');
  assert.equal(delEdge.kind, 'pep-post');

  // Effective server view now shows Delete PEP carrying hipaa-open!
  const srv = graph.getChildren(null).find((n) => n.kind === 'server');
  const srvDelPep = graph.getChildren(srv.id).find((n) => n.kind === 'operation_pep' && n.props?.op === 'Delete');
  assert.ok(srvDelPep);
});
