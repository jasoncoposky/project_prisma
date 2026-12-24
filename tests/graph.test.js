import test from 'node:test';
import assert from 'node:assert/strict';

import { PrismaGraph, PRISMA_SCHEMA_VERSION } from '../src/model/graph.js';
import { BUILTIN_LENSES, getLens, listLenses, registerLens } from '../src/lenses/index.js';
import { SAMPLE_DATASETS } from '../src/samples/datasets.js';

test('all 4 sample datasets load, validate, and round-trip losslessly via JSON', () => {
  const expectedLenses = ['lithos-pep', 'telos-workspace', 'dendron-active', 'morphe-kvg'];
  for (const lensId of expectedLenses) {
    assert.ok(BUILTIN_LENSES[lensId], `missing builtin lens ${lensId}`);
    assert.ok(SAMPLE_DATASETS[lensId], `missing sample dataset ${lensId}`);
    const g = PrismaGraph.fromJSON(SAMPLE_DATASETS[lensId]);
    assert.equal(g.schemaVersion, PRISMA_SCHEMA_VERSION);
    assert.equal(g.lens, lensId);
    assert.ok(g.getChildren(null).length >= 3, `${lensId} should have >= 3 root nodes`);

    const serialized = JSON.stringify(g.toJSON());
    const roundTripped = PrismaGraph.fromJSON(serialized);
    assert.deepEqual(roundTripped.toJSON(), g.toJSON());
  }
});

test('hierarchical drill-down, breadcrumbs, and Blockly AST scope detection', () => {
  const g = PrismaGraph.fromJSON(SAMPLE_DATASETS['lithos-pep']);

  assert.equal(g.canDrillInto('pg:pii-guard'), true);
  assert.equal(g.getChildren('pg:pii-guard').length, 3);
  assert.equal(g.getEdgesForScope('pg:pii-guard').length, 2);

  // Level 2 rule has structured Blockly AST blocks
  assert.equal(g.canDrillInto('rule:deny-public-pii'), true);
  assert.equal(g.getChildren('rule:deny-public-pii').length, 0);
  const crumbs = g.getBreadcrumbs('rule:deny-public-pii');
  assert.equal(crumbs.length, 3);
  assert.equal(crumbs[0].id, null);
  assert.equal(crumbs[1].id, 'pg:pii-guard');
  assert.equal(crumbs[2].id, 'rule:deny-public-pii');
  assert.equal(g.getScopeLevel('rule:deny-public-pii'), 2);
});

test('graph mutations, cascade delete, undo/redo, and fail-closed validation', () => {
  const g = new PrismaGraph({ lens: 'telos-workspace', title: 'Test WS' });

  g.addNode({ id: 'a', title: 'Mod A', outputs: ['out'] });
  g.addNode({ id: 'b', title: 'Mod B', inputs: ['in'] });
  g.addNode({ id: 'a_child', parentId: 'a', level: 1, title: 'Fn A1' });
  g.addEdge({ id: 'e1', source: 'a', sourcePort: 'out', target: 'b', targetPort: 'in', label: 'dep' });

  // Fail-closed checks
  assert.throws(() => g.addNode({ id: 'a', title: 'Dup' }), /Duplicate node/);
  assert.throws(() => g.addEdge({ source: 'a', target: 'a' }), /Self-loop/);
  assert.throws(
    () => g.addEdge({ id: 'e_dup', source: 'a', sourcePort: 'out', target: 'b', targetPort: 'in' }),
    /Duplicate connection/
  );
  assert.throws(() => g.addNode({ id: 'orphan', parentId: 'missing' }), /Unknown parentId/);

  // Cascade delete removes 'a', its child 'a_child', and edge 'e1'
  assert.equal(g.removeNode('a'), true);
  assert.equal(g.getNode('a'), null);
  assert.equal(g.getNode('a_child'), null);
  assert.equal(g.edges.size, 0);

  // Undo restores everything cleanly; Redo re-applies delete
  assert.equal(g.canUndo(), true);
  assert.equal(g.undo(), true);
  assert.ok(g.getNode('a'));
  assert.ok(g.getNode('a_child'));
  assert.equal(g.edges.size, 1);

  assert.equal(g.canRedo(), true);
  assert.equal(g.redo(), true);
  assert.equal(g.getNode('a'), null);
});

test('layered auto-layout orders DAG dependencies strictly left-to-right', () => {
  const g = PrismaGraph.fromJSON(SAMPLE_DATASETS['telos-workspace']);
  g.autoLayout(null);

  const hashNode = g.getNode('mod:morphe_hash');
  const readNode = g.getNode('mod:morphe_btree_read');
  const writeNode = g.getNode('mod:morphe_btree_write');

  assert.ok(hashNode.x < readNode.x, 'morphe_hash must sit left of morphe_btree_read');
  assert.ok(readNode.x < writeNode.x, 'morphe_btree_read must sit left of morphe_btree_write');
});

test('custom lenses can be registered without modifying core code', () => {
  const beforeCount = listLenses().length;
  registerLens({
    id: 'custom-pipeline',
    name: 'Custom Pipeline',
    tagline: 'User-defined DAG lens',
    accent: '#ef4444',
    levels: [{ depth: 0, label: 'Stages', vplStyle: 'boxes-and-lines' }],
    nodeKinds: { stage: { label: 'Stage', color: '#ef4444', icon: '▶', canCreate: true } },
    defaultNewNode: (parentId, level) => ({ kind: 'stage', title: 'Stage', parentId, level }),
    inspectorFields: [],
  });

  assert.equal(listLenses().length, beforeCount + 1);
  assert.equal(getLens('custom-pipeline').name, 'Custom Pipeline');
});

test('revision tracking, cycle detection, and multi-select batch operations', () => {
  const g = new PrismaGraph({ lens: 'telos-workspace', title: 'Batch Test' });
  const r0 = g.revision;
  g.addNode({ id: 'm1', kind: 'module', title: 'mod_a', x: 10, y: 20, outputs: ['out'], inputs: ['in'] });
  g.addNode({ id: 'm2', kind: 'module', title: 'mod_b', x: 100, y: 20, outputs: ['out'], inputs: ['in'] });
  g.addNode({ id: 'm3', kind: 'module', title: 'mod_c', x: 200, y: 20, outputs: ['out'], inputs: ['in'] });
  g.addEdge({ id: 'e1', source: 'm1', target: 'm2', label: 'imports' });
  g.addEdge({ id: 'e2', source: 'm2', target: 'm3', label: 'imports' });
  assert.ok(g.revision > r0);

  // Transitive cycle check
  assert.equal(g.wouldCreateCycle('m3', 'm1'), true);
  assert.equal(g.wouldCreateCycle('m1', 'm3'), false);

  // Group move commits single undo frame
  const revBeforeMove = g.revision;
  g.moveNodes([
    { id: 'm1', x: 40, y: 60 },
    { id: 'm2', x: 130, y: 60 },
  ]);
  assert.equal(g.getNode('m1').x, 40);
  assert.equal(g.getNode('m2').y, 60);
  assert.ok(g.revision > revBeforeMove);
  assert.equal(g.undo(), true);
  assert.equal(g.getNode('m1').x, 10);
  assert.equal(g.getNode('m2').y, 20);

  // Duplicate preserves internal edge m1->m2
  const dup = g.duplicateNodes(['m1', 'm2'], { offsetX: 32, offsetY: 48 });
  assert.equal(dup.nodes.length, 2);
  assert.equal(dup.edges.length, 1);
  assert.equal(dup.nodes[0].x, 42);
  assert.equal(dup.nodes[0].y, 68);

  // Update edge & disconnectNode
  const updEdge = g.updateEdge('e1', { label: 'uses', kind: 'call' });
  assert.equal(updEdge.label, 'uses');
  assert.equal(updEdge.kind, 'call');
  const disconnected = g.disconnectNode('m2');
  assert.equal(disconnected, 2);
  assert.equal(g.edges.has('e1'), false);
  assert.equal(g.edges.has('e2'), false);

  // Remove batch removes both duplicated nodes in one undo step
  const removed = g.removeNodes(dup.nodes.map((n) => n.id));
  assert.equal(removed, 2);
  assert.equal(g.undo(), true);
  assert.ok(g.getNode(dup.nodes[0].id));
});

test('nested L2 block tree mutations, cycle guard, wrap, and flat-block auto-upgrade', () => {
  const g = new PrismaGraph({ lens: 'telos-workspace', title: 'Blockly Test' });
  g.addNode({ id: 'mod:a', kind: 'module', level: 0, title: 'a' });
  g.addNode({ id: 'fn:calc', parentId: 'mod:a', kind: 'function', level: 1, title: 'calc', blocks: [] });

  const bLet = g.insertBlock('fn:calc', {
    id: 'b_let',
    op: 'LET',
    color: '#38bdf8',
    fields: { name: 'x', type: 'i64', init: '(i64 10)' },
    args: ['x : i64 = (i64 10)'],
  });
  const bIf = g.insertBlock('fn:calc', {
    id: 'b_if',
    op: 'IF',
    color: '#6366f1',
    fields: { cond: '(gt (var x) (i64 0))' },
    args: ['(gt (var x) (i64 0))'],
    slots: { then: [], else: [] },
  });
  const bRet = g.insertBlock(
    'fn:calc',
    {
      id: 'b_ret',
      op: 'RETURN',
      color: '#10b981',
      fields: { value: '(var x)' },
      args: ['(var x)'],
    },
    { parentBlockId: bIf.id, slot: 'then', index: 0 }
  );

  let tree = g.getBlockTree('fn:calc');
  assert.equal(tree.length, 2);
  assert.equal(tree[1].slots.then.length, 1);
  assert.equal(tree[1].slots.then[0].id, bRet.id);

  // Prevent moving IF into its own THEN slot (descendant cycle guard)
  assert.equal(g.moveBlock('fn:calc', bIf.id, { parentBlockId: bIf.id, slot: 'then', index: 0 }), false);

  // Move LET into IF.else slot
  assert.equal(g.moveBlock('fn:calc', bLet.id, { parentBlockId: bIf.id, slot: 'else', index: 0 }), true);
  tree = g.getBlockTree('fn:calc');
  assert.equal(tree.length, 1);
  assert.equal(tree[0].slots.else[0].id, bLet.id);

  // Wrap bRet in a WHILE block
  const wrapped = g.wrapBlock('fn:calc', bRet.id, 'WHILE');
  assert.equal(wrapped.op, 'WHILE');
  assert.equal(wrapped.slots.body[0].id, bRet.id);

  // Duplicate and remove block
  const dupRet = g.duplicateBlock('fn:calc', bRet.id);
  assert.ok(dupRet && dupRet.id !== bRet.id);
  assert.equal(g.removeBlock('fn:calc', dupRet.id), true);

  // Undo restores duplicated block
  assert.equal(g.undo(), true);
  assert.ok(g.findBlock('fn:calc', dupRet.id));

  // Legacy flat blocks with depth auto-upgrade to nested tree
  g.addNode({
    id: 'fn:legacy',
    parentId: 'mod:a',
    kind: 'function',
    level: 1,
    title: 'legacy',
    blocks: [
      { id: 'f1', op: 'WHILE', depth: 0, args: ['i < n'] },
      { id: 'f2', op: 'IF', depth: 1, args: ['x > 0'] },
      { id: 'f3', op: 'SET', depth: 2, args: ['x = 1'] },
      { id: 'f4', op: 'RETURN', depth: 0, args: ['x'] },
    ],
  });
  const upgraded = g.getBlockTree('fn:legacy');
  assert.equal(upgraded.length, 2);
  assert.equal(upgraded[0].op, 'WHILE');
  assert.equal(upgraded[0].slots.body.length, 1);
  assert.equal(upgraded[0].slots.body[0].op, 'IF');
  assert.equal(upgraded[0].slots.body[0].slots.then.length, 1);
  assert.equal(upgraded[0].slots.body[0].slots.then[0].op, 'SET');
});

test('telos-workspace lens createNodeForKind builds valid typed L0/L1 nodes', () => {
  const lens = getLens('telos-workspace');
  assert.equal(typeof lens.createNodeForKind, 'function');
  const mod = lens.createNodeForKind('module', null, 0);
  assert.equal(mod.kind, 'module');
  const fn = lens.createNodeForKind('function', 'mod:a', 1);
  assert.equal(fn.kind, 'function');
  assert.ok(Array.isArray(fn.blocks) && fn.blocks.length >= 1);
  const st = lens.createNodeForKind('struct', 'mod:a', 1);
  assert.equal(st.kind, 'struct');
  assert.ok(Array.isArray(st.props.fields));
  const en = lens.createNodeForKind('enum', 'mod:a', 1);
  assert.equal(en.kind, 'enum');
  assert.ok(Array.isArray(en.props.variants));
  const ex = lens.createNodeForKind('extern', 'mod:a', 1);
  assert.equal(ex.kind, 'extern');
});
