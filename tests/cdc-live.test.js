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

test('telos:ws:session reset clears stale sample nodes and wires Level-1 CALLS edges cleanly', () => {
  const graph = PrismaGraph.fromJSON(SAMPLE_DATASETS['telos-workspace']);
  assert.ok(graph.nodes.size > 0, 'Sample graph starts non-empty');

  const resetRes = applyCdcEventToGraph(graph, {
    op: 'kv_put',
    topic: 'graph.kv.put.telos:ws:session',
    key: 'telos:ws:session',
    payload: {
      workspace: 'libconveyor',
      status: 'proving',
      agent: 'Verifier',
      reset: true,
      modules: ['conveyor_pipeline'],
    },
  });
  assert.equal(resetRes.changed, true);
  assert.equal(resetRes.action, 'resetSession');
  assert.equal(graph.nodes.size, 0, 'Session reset must clear prior sample modules');
  assert.equal(graph.edges.size, 0, 'Session reset must clear prior sample edges');
  assert.equal(graph.title, 'libconveyor');

  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: { id: 'mod:conveyor_pipeline', level: 0, kind: 'module', title: 'conveyor_pipeline' },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: {
      id: 'fn:conveyor_pipeline:fn:submit',
      parentId: 'mod:conveyor_pipeline',
      level: 1,
      kind: 'function',
      title: 'submit',
    },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: {
      id: 'fn:conveyor_pipeline:fn:flush',
      parentId: 'mod:conveyor_pipeline',
      level: 1,
      kind: 'function',
      title: 'flush',
    },
  });
  const callRes = applyCdcEventToGraph(graph, {
    op: 'edge_put',
    label: 'CALLS',
    payload: {
      id: 'call:fn:conveyor_pipeline:fn:submit->fn:conveyor_pipeline:fn:flush',
      source: 'fn:conveyor_pipeline:fn:submit',
      target: 'fn:conveyor_pipeline:fn:flush',
      label: 'CALLS',
    },
  });
  assert.equal(callRes.changed, true);
  assert.equal(callRes.action, 'addEdge');

  const l1Edges = graph.getEdgesForScope('mod:conveyor_pipeline');
  assert.equal(l1Edges.length, 1, 'Drilling into module must surface Level-1 CALLS edge');
  assert.equal(l1Edges[0].label, 'CALLS');
  assert.equal(l1Edges[0].kind, 'call');
});

test('boundary connections, struct nodes, typed ports, indented AST blocks, and child status propagation', () => {
  const graph = new PrismaGraph({ lens: 'telos-workspace', title: 'conveyor_telos', nodes: [], edges: [] });

  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: { id: 'mod:conveyor_pool', level: 0, kind: 'module', title: 'conveyor_pool', status: 'proving' },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: { id: 'mod:conveyor_pipeline', level: 0, kind: 'module', title: 'conveyor_pipeline', status: 'proving' },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: {
      id: 'type:conveyor_pool:LinearReadView',
      parentId: 'mod:conveyor_pool',
      level: 1,
      kind: 'struct',
      title: 'LinearReadView',
      status: 'proving',
      badges: ['LINEAR STRUCT', 'PUBLIC'],
      blocks: [
        { op: 'FIELD', color: '#06b6d4', args: ['size', 'i64'] },
        { op: 'FIELD', color: '#06b6d4', args: ['pin', 'linear_handle<ConveyorPinHandle>'] },
      ],
    },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: {
      id: 'fn:conveyor_pool:fn:pool_slab_align',
      parentId: 'mod:conveyor_pool',
      level: 1,
      kind: 'function',
      title: 'conveyor_pool_slab_align',
      status: 'proving',
      inputs: [{ id: 'size', label: 'size', dir: 'in', dataType: 'u64' }],
      outputs: [{ id: 'ret', label: 'ret', dir: 'out', dataType: 'u64' }],
      blocks: [
        { op: 'IF', color: '#8b5cf6', args: ['size >= 4096'], depth: 0 },
        { op: 'RET', color: '#10b981', args: ['4096'], depth: 1 },
        { op: 'ELSE', color: '#8b5cf6', args: [], depth: 0 },
        { op: 'RET', color: '#10b981', args: ['8'], depth: 1 },
      ],
    },
  });
  applyCdcEventToGraph(graph, {
    op: 'node_put',
    payload: {
      id: 'fn:conveyor_pipeline:fn:plan_config',
      parentId: 'mod:conveyor_pipeline',
      level: 1,
      kind: 'function',
      title: 'conveyor_pipeline_plan_config',
      status: 'proving',
    },
  });
  applyCdcEventToGraph(graph, {
    op: 'edge_put',
    label: 'CALLS',
    payload: {
      id: 'call:plan->align',
      source: 'fn:conveyor_pipeline:fn:plan_config',
      target: 'fn:conveyor_pool:fn:pool_slab_align',
      label: 'CALLS',
      kind: 'call',
    },
  });

  // Cross-module boundary detection in both directions
  const poolBoundary = graph.getBoundaryConnections('mod:conveyor_pool');
  assert.equal(poolBoundary.incoming.length, 1);
  assert.equal(poolBoundary.incoming[0].externalNode.id, 'fn:conveyor_pipeline:fn:plan_config');
  assert.equal(poolBoundary.incoming[0].localNode.id, 'fn:conveyor_pool:fn:pool_slab_align');
  assert.equal(poolBoundary.outgoing.length, 0);

  const pipeBoundary = graph.getBoundaryConnections('mod:conveyor_pipeline');
  assert.equal(pipeBoundary.outgoing.length, 1);
  assert.equal(pipeBoundary.outgoing[0].externalNode.id, 'fn:conveyor_pool:fn:pool_slab_align');

  // Typed ports & indented AST depth preserved
  const alignFn = graph.getNode('fn:conveyor_pool:fn:pool_slab_align');
  assert.equal(alignFn.inputs[0].label, 'size');
  assert.equal(alignFn.inputs[0].dataType, 'u64');
  assert.equal(alignFn.blocks[1].depth, 1);

  // Propagate verified status to children
  applyCdcEventToGraph(graph, {
    op: 'kv_put',
    key: 'telos:z3:result:conveyor_pool',
    payload: {
      nodeId: 'mod:conveyor_pool',
      status: 'verified',
      propagateChildren: true,
    },
  });
  assert.equal(graph.getNode('mod:conveyor_pool').status, 'verified');
  assert.equal(graph.getNode('fn:conveyor_pool:fn:pool_slab_align').status, 'verified');
  assert.equal(graph.getNode('type:conveyor_pool:LinearReadView').status, 'verified');
});
