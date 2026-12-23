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
