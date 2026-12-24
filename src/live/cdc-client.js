/**
 * Zero-dependency ESM live CDC streaming client & graph delta applier for <prisma-canvas>.
 * Connects to morphe_cdc_relay (ZMQ_SUB -> HTTP SSE /api/cdc/stream) via native EventSource
 * with automatic Last-Event-ID resume, pause/buffer support, and deterministic mapping from
 * MorpheKVG / MorpheKV CDC deltas into PrismaGraph mutations.
 */

function extractNodeMeta(ev) {
  const payload = ev && typeof ev.payload === 'object' && ev.payload !== null ? ev.payload : {};
  const id = String(
    payload.id ??
      ev.node_hex ??
      (ev.node_id !== undefined ? `n_${ev.node_id}` : ev.key ?? `node_${ev.seq ?? Date.now()}`)
  );
  const title = String(payload.title ?? payload.name ?? id);
  const kind = String(payload.kind ?? 'module');
  const subtitle = String(
    payload.subtitle ??
      (payload.agent ? `agent: ${payload.agent}` : payload.status ? `state: ${payload.status}` : '')
  );
  const status = String(payload.status ?? (payload.verified === true ? 'verified' : ''));
  const badges = Array.isArray(payload.badges)
    ? payload.badges.map(String)
    : payload.verified === true
      ? ['Z3 Verified']
      : payload.agent
        ? [String(payload.agent)]
        : [];
  const parentId = payload.parentId ? String(payload.parentId) : null;
  const level = Number.isInteger(payload.level) ? payload.level : parentId ? 1 : 0;
  const inputs = Array.isArray(payload.inputs)
    ? payload.inputs
    : [{ id: 'in', label: 'in', dir: 'in', dataType: 'any' }];
  const outputs = Array.isArray(payload.outputs)
    ? payload.outputs
    : [{ id: 'out', label: 'out', dir: 'out', dataType: 'any' }];
  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];

  const width = Number.isFinite(payload.width)
    ? Number(payload.width)
    : kind === 'function' || kind === 'generic_fn'
      ? 268
      : kind === 'struct' || kind === 'enum'
        ? 224
        : 236;
  const maxPorts = Math.max(inputs.length, outputs.length);
  const height = Number.isFinite(payload.height)
    ? Number(payload.height)
    : Math.max(112, 62 + maxPorts * 18);

  return {
    id,
    parentId,
    level,
    kind,
    title,
    subtitle,
    status,
    badges,
    width,
    height,
    inputs,
    outputs,
    blocks,
    props: {
      ...payload,
      _cdc_seq: ev.seq ?? ev.relay_id ?? 0,
      _hlc_wall: ev.hlc?.wall ?? 0,
      _hlc_logical: ev.hlc?.logical ?? 0,
      _hlc_node: ev.hlc?.node ?? 0,
    },
  };
}

/**
 * Applies a single MorpheKV / MorpheKVG CDC event to a PrismaGraph instance.
 * Uses recordHistory=false so live background agent updates do not pollute user undo history.
 *
 * @param {import('../model/graph.js').PrismaGraph} graph
 * @param {object} ev Decoded CDC JSON event from morphe_cdc_relay
 * @param {object} [opts]
 * @param {boolean} [opts.autoLayoutNew=true] Re-layout affected scope when a new node is added
 * @returns {{ changed: boolean, touchedNodeId: string | null, touchedEdgeId: string | null, action: string }}
 */
export function applyCdcEventToGraph(graph, ev, { autoLayoutNew = true } = {}) {
  if (!graph || !ev || typeof ev !== 'object') {
    return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'noop' };
  }

  const op = String(ev.op ?? '');

  if (op === 'node_put') {
    const meta = extractNodeMeta(ev);
    // Ensure parent exists if specified; otherwise attach to root so live streams never throw
    if (meta.parentId && !graph.getNode(meta.parentId)) {
      meta.parentId = null;
      meta.level = 0;
    }
    const existing = graph.getNode(meta.id);
    if (existing) {
      graph.updateNode(
        meta.id,
        {
          title: meta.title,
          kind: meta.kind,
          subtitle: meta.subtitle || existing.subtitle,
          status: meta.status || existing.status,
          badges: meta.badges.length > 0 ? meta.badges : existing.badges,
          inputs: Array.isArray(ev.payload?.inputs) ? meta.inputs : existing.inputs,
          outputs: Array.isArray(ev.payload?.outputs) ? meta.outputs : existing.outputs,
          width: meta.width,
          height: meta.height,
          blocks: meta.blocks.length > 0 ? meta.blocks : existing.blocks,
          props: meta.props,
        },
        { recordHistory: false }
      );
      return { changed: true, touchedNodeId: meta.id, touchedEdgeId: null, action: 'updateNode' };
    }
    graph.addNode(meta, { recordHistory: false });
    if (autoLayoutNew) {
      graph.autoLayout(meta.parentId, { recordHistory: false });
    }
    return { changed: true, touchedNodeId: meta.id, touchedEdgeId: null, layoutScope: meta.parentId, action: 'addNode' };
  }

  if (op === 'node_del') {
    const id = String(
      ev.payload?.id ?? ev.node_hex ?? (ev.node_id !== undefined ? `n_${ev.node_id}` : ev.key ?? '')
    );
    if (!id || !graph.getNode(id)) {
      return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'noop' };
    }
    graph.removeNode(id, { recordHistory: false });
    return { changed: true, touchedNodeId: id, touchedEdgeId: null, action: 'removeNode' };
  }

  if (op === 'edge_put') {
    const payload = ev && typeof ev.payload === 'object' && ev.payload !== null ? ev.payload : {};
    const srcId = String(payload.source ?? ev.src_hex ?? (ev.src_id !== undefined ? `n_${ev.src_id}` : ''));
    const dstId = String(payload.target ?? ev.dst_hex ?? (ev.dst_id !== undefined ? `n_${ev.dst_id}` : ''));
    if (!srcId || !dstId || srcId === dstId) {
      return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'noop' };
    }
    let addedNode = false;
    if (!graph.getNode(srcId)) {
      graph.addNode(
        {
          id: srcId,
          title: payload.sourceTitle ?? srcId,
          kind: 'node',
          inputs: [{ id: 'in', label: 'in', dir: 'in', dataType: 'any' }],
          outputs: [{ id: 'out', label: 'out', dir: 'out', dataType: 'any' }],
        },
        { recordHistory: false }
      );
      addedNode = true;
    }
    if (!graph.getNode(dstId)) {
      graph.addNode(
        {
          id: dstId,
          title: payload.targetTitle ?? dstId,
          kind: 'node',
          inputs: [{ id: 'in', label: 'in', dir: 'in', dataType: 'any' }],
          outputs: [{ id: 'out', label: 'out', dir: 'out', dataType: 'any' }],
        },
        { recordHistory: false }
      );
      addedNode = true;
    }
    const label = String(ev.label ?? payload.label ?? 'FLOW');
    const edgeId = String(payload.id ?? `cdc_${srcId}_${label}_${dstId}`);
    if (graph.edges.has(edgeId)) {
      graph.removeEdge(edgeId, { recordHistory: false });
    }
    try {
      const srcNode = graph.getNode(srcId);
      const dstNode = graph.getNode(dstId);
      graph.addEdge(
        {
          id: edgeId,
          source: srcId,
          sourcePort: payload.sourcePort ?? srcNode?.outputs?.[0]?.id ?? 'out',
          target: dstId,
          targetPort: payload.targetPort ?? dstNode?.inputs?.[0]?.id ?? 'in',
          label,
          kind: String(payload.kind ?? (label === 'CALLS' ? 'call' : 'flow')),
          props: { weight: ev.weight ?? 1.0, ...payload },
        },
        { recordHistory: false }
      );
      const layoutScope =
        srcNode?.parentId !== undefined && srcNode?.parentId === dstNode?.parentId
          ? srcNode.parentId
          : null;
      if (autoLayoutNew) {
        graph.autoLayout(layoutScope, { recordHistory: false });
      }
      return { changed: true, touchedNodeId: dstId, touchedEdgeId: edgeId, layoutScope, action: 'addEdge' };
    } catch {
      return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'duplicateEdge' };
    }
  }

  if (op === 'edge_del') {
    const payload = ev && typeof ev.payload === 'object' && ev.payload !== null ? ev.payload : {};
    const srcId = String(payload.source ?? ev.src_hex ?? (ev.src_id !== undefined ? `n_${ev.src_id}` : ''));
    const dstId = String(payload.target ?? ev.dst_hex ?? (ev.dst_id !== undefined ? `n_${ev.dst_id}` : ''));
    const label = String(ev.label ?? payload.label ?? '');
    let removedId = null;
    for (const [eid, e] of graph.edges.entries()) {
      if (e.source === srcId && e.target === dstId && (!label || e.label === label)) {
        graph.removeEdge(eid, { recordHistory: false });
        removedId = eid;
        break;
      }
    }
    return {
      changed: removedId !== null,
      touchedNodeId: null,
      touchedEdgeId: removedId,
      action: removedId ? 'removeEdge' : 'noop',
    };
  }

  if (op === 'kv_put' || op === 'put') {
    const payload = ev && typeof ev.payload === 'object' && ev.payload !== null ? ev.payload : null;
    const key = String(ev.key ?? '');
    const topic = String(ev.topic ?? '');
    if (
      payload?.reset === true &&
      (key === 'telos:ws:session' || topic.includes('telos:ws:session'))
    ) {
      graph.nodes.clear();
      graph.edges.clear();
      if (payload.workspace) {
        graph.title = String(payload.workspace);
      }
      graph.meta = {
        ...(graph.meta && typeof graph.meta === 'object' ? graph.meta : {}),
        workspace: payload.workspace ? String(payload.workspace) : '',
        status: payload.status ? String(payload.status) : '',
      };
      return { changed: true, touchedNodeId: null, touchedEdgeId: null, action: 'resetSession' };
    }
    // Blackboard / Telos status KV updates can annotate an existing node if payload.nodeId is set
    const targetId = payload?.nodeId ? String(payload.nodeId) : null;
    if (targetId && graph.getNode(targetId)) {
      const cur = graph.getNode(targetId);
      const nextBadges = Array.isArray(payload.badges) ? payload.badges.map(String) : cur.badges;
      graph.updateNode(
        targetId,
        {
          status: payload.status ? String(payload.status) : cur.status,
          subtitle: payload.subtitle ? String(payload.subtitle) : cur.subtitle,
          badges: nextBadges,
          props: { ...cur.props, ...payload, _cdc_kv_key: ev.key ?? '' },
        },
        { recordHistory: false }
      );
      if (payload.propagateChildren === true && payload.status) {
        const nextStatus = String(payload.status);
        for (const child of graph.getChildren(targetId)) {
          graph.updateNode(child.id, { status: nextStatus }, { recordHistory: false });
        }
      }
      return { changed: true, touchedNodeId: targetId, touchedEdgeId: null, action: 'annotateNode' };
    }
    return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'kvEvent' };
  }

  return { changed: false, touchedNodeId: null, touchedEdgeId: null, action: 'noop' };
}

/**
 * Browser SSE client for morphe_cdc_relay (/api/cdc/stream).
 */
export class PrismaCdcClient {
  constructor({ url = '/api/cdc/stream', prefix = '', onEvent, onStatus } = {}) {
    this.url = url;
    this.prefix = prefix;
    this.onEvent = onEvent ?? (() => {});
    this.onStatus = onStatus ?? (() => {});
    this._es = null;
    this._paused = false;
    this._buffered = [];
    this.lastRelayId = 0;
    this.status = 'disconnected';
  }

  _setStatus(next, detail = '') {
    this.status = next;
    this.onStatus(next, detail);
  }

  connect(overrideUrl, overridePrefix) {
    this.disconnect();
    if (overrideUrl) this.url = overrideUrl;
    if (overridePrefix !== undefined) this.prefix = overridePrefix;

    if (typeof EventSource === 'undefined') {
      this._setStatus('error', 'EventSource unavailable in this environment');
      return;
    }

    const sep = this.url.includes('?') ? '&' : '?';
    const params = [];
    if (this.prefix) params.push(`prefix=${encodeURIComponent(this.prefix)}`);
    if (this.lastRelayId > 0) params.push(`after=${this.lastRelayId}`);
    const fullUrl = params.length > 0 ? `${this.url}${sep}${params.join('&')}` : this.url;

    this._setStatus('connecting', fullUrl);
    const es = new EventSource(fullUrl);
    this._es = es;

    const handleRaw = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (typeof data.relay_id === 'number' && data.relay_id > this.lastRelayId) {
          this.lastRelayId = data.relay_id;
        }
        if (this._paused) {
          if (this._buffered.length < 512) {
            this._buffered.push(data);
          }
          return;
        }
        this.onEvent(data);
      } catch {
        // Ignore malformed frame
      }
    };

    es.onopen = () => this._setStatus('connected', fullUrl);
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        this._setStatus('disconnected', 'Stream closed');
      } else {
        this._setStatus('reconnecting', 'Waiting for morphe_cdc_relay');
      }
    };

    for (const evtType of [
      'message',
      'node_put',
      'node_del',
      'edge_put',
      'edge_del',
      'kv_put',
      'kv_del',
      'put',
      'patch_i64',
      'patch_str',
      'del',
    ]) {
      es.addEventListener(evtType, handleRaw);
    }
  }

  setPaused(paused) {
    this._paused = Boolean(paused);
    if (!this._paused && this._buffered.length > 0) {
      const toFlush = this._buffered.splice(0, this._buffered.length);
      for (const ev of toFlush) {
        this.onEvent(ev);
      }
    }
    if (this._es) {
      this._setStatus(this._paused ? 'paused' : 'connected');
    }
  }

  disconnect() {
    if (this._es) {
      this._es.close();
      this._es = null;
    }
    this._buffered.length = 0;
    this._paused = false;
    this._setStatus('disconnected');
  }
}

/**
 * Built-in deterministic Telos + MorpheKVG agent swarm CDC script for offline preview and testing.
 * Mirrors the exact wire JSON emitted by morphe_cdc_relay.
 */
export function createSwarmReplayEvents() {
  const baseWall = Date.now();
  return [
    {
      relay_id: 101,
      seq: 101,
      op: 'kv_put',
      topic: 'graph.kv.put.telos:blackboard:lease:morphe_btree_fast',
      key: 'telos:blackboard:lease:morphe_btree_fast',
      hlc: { wall: baseWall + 10, logical: 0, node: 1 },
      payload: {
        agent: 'Architect',
        phase: 'lease',
        summary: 'Acquired lease on morphe_btree_fast (Wave 4 single-pass split)',
      },
    },
    {
      relay_id: 102,
      seq: 102,
      op: 'node_put',
      topic: 'graph.node.put.morphe_btree_fast',
      node_hex: 'morphe_btree_fast',
      hlc: { wall: baseWall + 25, logical: 1, node: 1 },
      payload: {
        id: 'mod_btree_fast',
        kind: 'module',
        title: 'morphe_btree_fast',
        subtitle: 'Proving 2-stage tail-call split...',
        status: 'proving',
        agent: 'Implementer',
        badges: ['Z3 Proving', 'LE Load/Store'],
        inputs: [
          { id: 'nl', label: 'node_layout', dir: 'in', dataType: 'module' },
          { id: 'nw', label: 'node_write', dir: 'in', dataType: 'module' },
        ],
        outputs: [{ id: 'api', label: 'set_*_fast', dir: 'out', dataType: 'c_abi' }],
      },
    },
    {
      relay_id: 103,
      seq: 103,
      op: 'edge_put',
      topic: 'graph.edge.put.IMPORTS.morphe_node_write',
      label: 'IMPORTS',
      weight: 1.0,
      hlc: { wall: baseWall + 40, logical: 2, node: 1 },
      payload: {
        id: 'e_nw_fast',
        source: 'mod:morphe_node_write',
        target: 'mod_btree_fast',
        label: 'align_pad_pow2',
      },
    },
    {
      relay_id: 104,
      seq: 104,
      op: 'node_put',
      topic: 'graph.node.put.fn_split_node_i64',
      node_hex: 'fn_split_node_i64',
      hlc: { wall: baseWall + 60, logical: 3, node: 1 },
      payload: {
        id: 'fn_split_node_i64',
        parentId: 'mod_btree_fast',
        level: 1,
        kind: 'function',
        title: 'split_node_i64',
        subtitle: 'Branchless 3-step BS + root gen order',
        status: 'proving',
        agent: 'Implementer',
        badges: ['QF_ABV', 'tail-call'],
        blocks: [
          { op: 'REQUIRES', args: ['used_size >= 96 && used_size <= buf.len'], color: '#38bdf8' },
          { op: 'SLICE_LOAD_U32_LE', args: ['buf', 'node_ofs + 16'], color: '#a855f7' },
          { op: 'ALIGN_PAD_POW2', args: ['used_size', '4'], color: '#f59e0b' },
          { op: 'TAIL_CALL', args: ['split_child_i64(buf, cur_used, ...)'], color: '#22c55e' },
        ],
      },
    },
    {
      relay_id: 105,
      seq: 105,
      op: 'kv_put',
      topic: 'graph.kv.put.telos:z3:result:morphe_btree_fast',
      key: 'telos:z3:result:morphe_btree_fast',
      hlc: { wall: baseWall + 95, logical: 4, node: 2 },
      payload: {
        nodeId: 'mod_btree_fast',
        agent: 'Verifier',
        status: 'verified',
        subtitle: '2,312 / 2,312 VCs proved (0 failed)',
        badges: ['Z3 Verified', '0.94x vs C++'],
        vcs_passed: 2312,
        vcs_failed: 0,
      },
    },
    {
      relay_id: 106,
      seq: 106,
      op: 'node_put',
      topic: 'graph.node.put.fn_split_node_i64',
      node_hex: 'fn_split_node_i64',
      hlc: { wall: baseWall + 120, logical: 5, node: 2 },
      payload: {
        id: 'fn_split_node_i64',
        parentId: 'mod_btree_fast',
        level: 1,
        kind: 'function',
        title: 'split_node_i64',
        subtitle: 'Proved 0 OOB · 5x fewer branch misses',
        status: 'verified',
        agent: 'Verifier',
        badges: ['Z3 Verified', 'LTO -O3'],
      },
    },
    {
      relay_id: 107,
      seq: 107,
      op: 'node_put',
      topic: 'graph.node.put.mod_cdc_bus',
      node_hex: 'mod_cdc_bus',
      hlc: { wall: baseWall + 145, logical: 6, node: 3 },
      payload: {
        id: 'mod_cdc_bus',
        kind: 'module',
        title: 'morphe_cdc_bus',
        subtitle: 'ZMQ_PUB lock-free HLC delta stream',
        status: 'verified',
        agent: 'Implementer',
        badges: ['ZMQ_PUB', 'Zero-Block'],
        inputs: [{ id: 'wal', label: 'wal_commit', dir: 'in', dataType: 'hlc_event' }],
        outputs: [{ id: 'pub', label: 'zmq_pub', dir: 'out', dataType: 'morphe_frame' }],
      },
    },
    {
      relay_id: 108,
      seq: 108,
      op: 'edge_put',
      topic: 'graph.edge.put.STREAMS.mod_btree_fast',
      label: 'STREAMS',
      weight: 1.0,
      hlc: { wall: baseWall + 165, logical: 7, node: 3 },
      payload: {
        id: 'e_fast_cdc',
        source: 'mod_btree_fast',
        target: 'mod_cdc_bus',
        label: 'HLC delta',
      },
    },
  ];
}
