import test from 'node:test';
import assert from 'node:assert/strict';

import { PrismaGraph } from '../src/model/graph.js';
import { SAMPLE_DATASETS } from '../src/samples/datasets.js';
import { applyCdcEventToGraph, createSwarmReplayEvents } from '../src/live/cdc-client.js';

test('applyCdcEventToGraph applies node_put, edge_put, kv_put annotation, edge_del, and node_del cleanly', () => {
  const graph = PrismaGraph.fromJSON(SAMPLE_DATASETS['telos-workspace']);
  const initialNodes = graph.nodes.size;
  const initialEdges = graph.edges.size;

  // Apply full swarm replay script without polluting user undo history
  const script = createSwarmReplayEvents();
  for (const ev of script) {
    applyCdcEventToGraph(graph, ev, { autoLayoutNew: true });
  }

  assert.equal(graph.canUndo(), false, 'Live CDC updates must not pollute user undo history');
  assert.ok(graph.nodes.size > initialNodes, 'Swarm replay should insert new modules/functions');
  assert.ok(graph.edges.size > initialEdges, 'Swarm replay should insert new dependency edges');

  const fastMod = graph.getNode('mod_btree_fast');
  assert.ok(fastMod, 'morphe_btree_fast node should exist');
  assert.equal(fastMod.status, 'verified', 'kv_put verifier event should annotate node status to verified');
  assert.equal(fastMod.props.vcs_passed, 2312);

  const splitFn = graph.getNode('fn_split_node_i64');
  assert.ok(splitFn, 'Child function node should exist under mod_btree_fast');
  assert.equal(splitFn.parentId, 'mod_btree_fast');
  assert.equal(splitFn.blocks.length, 4, 'Blockly AST blocks should survive updateNode');

  // Test edge_del and node_del
  const delEdgeRes = applyCdcEventToGraph(graph, {
    op: 'edge_del',
    label: 'STREAMS',
    payload: { source: 'mod_btree_fast', target: 'mod_cdc_bus' },
  });
  assert.equal(delEdgeRes.changed, true);
  assert.equal(delEdgeRes.action, 'removeEdge');

  const delNodeRes = applyCdcEventToGraph(graph, {
    op: 'node_del',
    payload: { id: 'mod_cdc_bus' },
  });
  assert.equal(delNodeRes.changed, true);
  assert.equal(graph.getNode('mod_cdc_bus'), null);
});
