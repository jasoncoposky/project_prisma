/**
 * Canonical hierarchical graph model for <prisma-canvas>.
 * Zero external dependencies. Supports multi-level drill-down (parentId / children),
 * typed input/output ports, structured Level-2 AST blocks (Blockly style),
 * layered DAG auto-layout, cycle checks, and transactional undo/redo history.
 */

export const PRISMA_SCHEMA_VERSION = 1;

function deepClone(obj) {
  if (typeof structuredClone === 'function') {
    return structuredClone(obj);
  }
  return JSON.parse(JSON.stringify(obj));
}

function normalizePort(p, defaultDir, idx) {
  if (typeof p === 'string') {
    return { id: p, label: p, dir: defaultDir, dataType: 'any' };
  }
  return {
    id: String(p?.id ?? `${defaultDir}_${idx}`),
    label: String(p?.label ?? p?.id ?? `${defaultDir}_${idx}`),
    dir: p?.dir === 'in' || p?.dir === 'out' ? p.dir : defaultDir,
    dataType: String(p?.dataType ?? 'any'),
  };
}

function normalizeNode(raw, index = 0) {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid node at index ${index}`);
  }
  const id = String(raw.id ?? '').trim();
  if (!id) {
    throw new Error(`Node at index ${index} is missing a non-empty 'id'`);
  }
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs.map((p, i) => normalizePort(p, 'in', i))
    : [];
  const outputs = Array.isArray(raw.outputs)
    ? raw.outputs.map((p, i) => normalizePort(p, 'out', i))
    : [];

  return {
    id,
    parentId: raw.parentId ? String(raw.parentId) : null,
    level: Number.isInteger(raw.level) ? raw.level : 0,
    kind: String(raw.kind ?? 'node'),
    title: String(raw.title ?? id),
    subtitle: raw.subtitle ? String(raw.subtitle) : '',
    status: raw.status ? String(raw.status) : '',
    badges: Array.isArray(raw.badges) ? raw.badges.map(String) : [],
    x: Number.isFinite(raw.x) ? Number(raw.x) : 0,
    y: Number.isFinite(raw.y) ? Number(raw.y) : 0,
    width: Number.isFinite(raw.width) ? Number(raw.width) : 236,
    height: Number.isFinite(raw.height) ? Number(raw.height) : 112,
    inputs,
    outputs,
    props: raw.props && typeof raw.props === 'object' ? deepClone(raw.props) : {},
    blocks: Array.isArray(raw.blocks) ? deepClone(raw.blocks) : [],
  };
}

function normalizeEdge(raw, index = 0) {
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid edge at index ${index}`);
  }
  const source = String(raw.source ?? '').trim();
  const target = String(raw.target ?? '').trim();
  if (!source || !target) {
    throw new Error(`Edge at index ${index} requires non-empty 'source' and 'target'`);
  }
  const id = String(raw.id ?? `${source}->${target}#${index}`);
  return {
    id,
    source,
    sourcePort: raw.sourcePort ? String(raw.sourcePort) : '',
    target,
    targetPort: raw.targetPort ? String(raw.targetPort) : '',
    label: raw.label ? String(raw.label) : '',
    kind: raw.kind ? String(raw.kind) : 'flow',
    props: raw.props && typeof raw.props === 'object' ? deepClone(raw.props) : {},
  };
}

export class PrismaGraph {
  constructor(initial = {}) {
    this.schemaVersion = PRISMA_SCHEMA_VERSION;
    this.lens = String(initial.lens ?? 'lithos-pep');
    this.title = String(initial.title ?? 'Untitled Graph');
    this.meta = initial.meta && typeof initial.meta === 'object' ? deepClone(initial.meta) : {};
    /** @type {Map<string, any>} */
    this.nodes = new Map();
    /** @type {Map<string, any>} */
    this.edges = new Map();
    this._undoStack = [];
    this._redoStack = [];
    this._maxHistory = 64;

    if (Array.isArray(initial.nodes)) {
      initial.nodes.forEach((n, idx) => {
        const norm = normalizeNode(n, idx);
        if (this.nodes.has(norm.id)) {
          throw new Error(`Duplicate node id '${norm.id}'`);
        }
        this.nodes.set(norm.id, norm);
      });
    }
    if (Array.isArray(initial.edges)) {
      initial.edges.forEach((e, idx) => {
        const norm = normalizeEdge(e, idx);
        if (this.edges.has(norm.id)) {
          throw new Error(`Duplicate edge id '${norm.id}'`);
        }
        if (!this.nodes.has(norm.source) || !this.nodes.has(norm.target)) {
          throw new Error(
            `Edge '${norm.id}' references unknown endpoint (${norm.source} -> ${norm.target})`
          );
        }
        this.edges.set(norm.id, norm);
      });
    }

    // Validate parent references and prevent parent cycles
    for (const node of this.nodes.values()) {
      if (node.parentId !== null && !this.nodes.has(node.parentId)) {
        throw new Error(`Node '${node.id}' references unknown parentId '${node.parentId}'`);
      }
      if (this._hasParentCycle(node.id)) {
        throw new Error(`Parent hierarchy cycle detected involving '${node.id}'`);
      }
    }
  }

  _hasParentCycle(startId) {
    const seen = new Set();
    let cur = this.nodes.get(startId);
    while (cur && cur.parentId !== null) {
      if (seen.has(cur.id)) return true;
      seen.add(cur.id);
      cur = this.nodes.get(cur.parentId);
    }
    return false;
  }

  _snapshot() {
    return {
      lens: this.lens,
      title: this.title,
      meta: deepClone(this.meta),
      nodes: Array.from(this.nodes.values()).map(deepClone),
      edges: Array.from(this.edges.values()).map(deepClone),
    };
  }

  _restore(snap) {
    this.lens = snap.lens;
    this.title = snap.title;
    this.meta = deepClone(snap.meta);
    this.nodes = new Map(snap.nodes.map((n) => [n.id, deepClone(n)]));
    this.edges = new Map(snap.edges.map((e) => [e.id, deepClone(e)]));
  }

  _recordHistory() {
    this._undoStack.push(this._snapshot());
    if (this._undoStack.length > this._maxHistory) {
      this._undoStack.shift();
    }
    this._redoStack.length = 0;
  }

  canUndo() {
    return this._undoStack.length > 0;
  }

  canRedo() {
    return this._redoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    this._redoStack.push(this._snapshot());
    this._restore(this._undoStack.pop());
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    this._undoStack.push(this._snapshot());
    this._restore(this._redoStack.pop());
    return true;
  }

  getNode(id) {
    return this.nodes.get(id) ?? null;
  }

  getChildren(parentId = null) {
    const target = parentId ?? null;
    const out = [];
    for (const n of this.nodes.values()) {
      if (n.parentId === target) out.push(n);
    }
    return out;
  }

  hasChildren(nodeId) {
    for (const n of this.nodes.values()) {
      if (n.parentId === nodeId) return true;
    }
    return false;
  }

  canDrillInto(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    return this.hasChildren(nodeId) || (Array.isArray(node.blocks) && node.blocks.length > 0);
  }

  getBreadcrumbs(scopeId = null) {
    const trail = [{ id: null, title: this.title, level: 0 }];
    if (!scopeId) return trail;
    const chain = [];
    let cur = this.nodes.get(scopeId);
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      chain.push({ id: cur.id, title: cur.title, level: cur.level + 1 });
      cur = cur.parentId ? this.nodes.get(cur.parentId) : null;
    }
    chain.reverse();
    return trail.concat(chain);
  }

  getScopeLevel(scopeId = null) {
    if (!scopeId) return 0;
    const crumbs = this.getBreadcrumbs(scopeId);
    return Math.max(0, crumbs.length - 1);
  }

  getEdgesForScope(parentId = null) {
    const visible = new Set(this.getChildren(parentId).map((n) => n.id));
    const out = [];
    for (const e of this.edges.values()) {
      if (visible.has(e.source) && visible.has(e.target)) {
        out.push(e);
      }
    }
    return out;
  }

  /**
   * Returns cross-scope edges entering or leaving a drilled scope (`parentId !== null`),
   * pairing each boundary edge with its external endpoint node and local endpoint node.
   */
  getBoundaryConnections(parentId = null) {
    if (parentId === null) {
      return { incoming: [], outgoing: [] };
    }
    const visible = new Set(this.getChildren(parentId).map((n) => n.id));
    const incoming = [];
    const outgoing = [];
    for (const e of this.edges.values()) {
      const srcLocal = visible.has(e.source);
      const dstLocal = visible.has(e.target);
      if (!srcLocal && dstLocal) {
        const externalNode = this.nodes.get(e.source);
        const localNode = this.nodes.get(e.target);
        if (externalNode && localNode && externalNode.parentId !== parentId) {
          incoming.push({ edge: e, externalNode, localNode });
        }
      } else if (srcLocal && !dstLocal) {
        const localNode = this.nodes.get(e.source);
        const externalNode = this.nodes.get(e.target);
        if (localNode && externalNode && externalNode.parentId !== parentId) {
          outgoing.push({ edge: e, localNode, externalNode });
        }
      }
    }
    return { incoming, outgoing };
  }

  addNode(raw, { recordHistory = true } = {}) {
    const norm = normalizeNode(raw, this.nodes.size);
    if (this.nodes.has(norm.id)) {
      throw new Error(`Duplicate node id '${norm.id}'`);
    }
    if (norm.parentId !== null && !this.nodes.has(norm.parentId)) {
      throw new Error(`Unknown parentId '${norm.parentId}'`);
    }
    if (recordHistory) this._recordHistory();
    this.nodes.set(norm.id, norm);
    return norm;
  }

  updateNode(id, patch, { recordHistory = true } = {}) {
    const cur = this.nodes.get(id);
    if (!cur) throw new Error(`Unknown node '${id}'`);
    if (recordHistory) this._recordHistory();
    const next = {
      ...cur,
      ...patch,
      id: cur.id,
      props: patch.props ? { ...cur.props, ...deepClone(patch.props) } : cur.props,
      blocks: Array.isArray(patch.blocks) ? deepClone(patch.blocks) : cur.blocks,
      badges: Array.isArray(patch.badges) ? patch.badges.map(String) : cur.badges,
    };
    this.nodes.set(id, next);
    return next;
  }

  moveNode(id, x, y, { recordHistory = false } = {}) {
    const cur = this.nodes.get(id);
    if (!cur) return null;
    if (recordHistory) this._recordHistory();
    cur.x = Math.round(x);
    cur.y = Math.round(y);
    return cur;
  }

  removeNode(id, { recordHistory = true } = {}) {
    if (!this.nodes.has(id)) return false;
    if (recordHistory) this._recordHistory();

    // Cascade delete descendants
    const toDelete = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of this.nodes.values()) {
        if (n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
          toDelete.add(n.id);
          changed = true;
        }
      }
    }

    for (const nid of toDelete) {
      this.nodes.delete(nid);
    }
    for (const [eid, e] of this.edges.entries()) {
      if (toDelete.has(e.source) || toDelete.has(e.target)) {
        this.edges.delete(eid);
      }
    }
    return true;
  }

  addEdge(raw, { recordHistory = true } = {}) {
    const norm = normalizeEdge(raw, this.edges.size);
    if (this.edges.has(norm.id)) {
      throw new Error(`Duplicate edge id '${norm.id}'`);
    }
    if (!this.nodes.has(norm.source) || !this.nodes.has(norm.target)) {
      throw new Error(`Edge endpoint missing (${norm.source} -> ${norm.target})`);
    }
    if (norm.source === norm.target) {
      throw new Error(`Self-loop edge rejected on '${norm.source}'`);
    }
    // Reject exact duplicate (source, sourcePort, target, targetPort)
    for (const existing of this.edges.values()) {
      if (
        existing.source === norm.source &&
        existing.target === norm.target &&
        existing.sourcePort === norm.sourcePort &&
        existing.targetPort === norm.targetPort
      ) {
        throw new Error(`Duplicate connection between '${norm.source}' and '${norm.target}'`);
      }
    }
    if (recordHistory) this._recordHistory();
    this.edges.set(norm.id, norm);
    return norm;
  }

  removeEdge(id, { recordHistory = true } = {}) {
    if (!this.edges.has(id)) return false;
    if (recordHistory) this._recordHistory();
    this.edges.delete(id);
    return true;
  }

  /**
   * Layered topological layout for a single scope (left-to-right DAG layers).
   * Handles cycles gracefully by breaking back-edges during rank assignment.
   */
  autoLayout(parentId = null, { startX = 64, startY = 72, colGap = 110, rowGap = 44, recordHistory = true } = {}) {
    const scopeNodes = this.getChildren(parentId);
    if (scopeNodes.length === 0) return [];
    const scopeEdges = this.getEdgesForScope(parentId);
    if (recordHistory) this._recordHistory();

    const inDeg = new Map(scopeNodes.map((n) => [n.id, 0]));
    const adj = new Map(scopeNodes.map((n) => [n.id, []]));
    for (const e of scopeEdges) {
      adj.get(e.source)?.push(e.target);
      inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
    }

    const rank = new Map(scopeNodes.map((n) => [n.id, 0]));
    const queue = [];
    for (const [nid, deg] of inDeg.entries()) {
      if (deg === 0) queue.push(nid);
    }

    const visited = new Set();
    while (queue.length > 0) {
      const u = queue.shift();
      visited.add(u);
      const uRank = rank.get(u) ?? 0;
      for (const v of adj.get(u) ?? []) {
        if ((rank.get(v) ?? 0) < uRank + 1) {
          rank.set(v, uRank + 1);
        }
        const nextDeg = (inDeg.get(v) ?? 1) - 1;
        inDeg.set(v, nextDeg);
        if (nextDeg === 0) queue.push(v);
      }
    }

    // Any remaining cyclic nodes get placed after their predecessors or rank 0
    for (const n of scopeNodes) {
      if (!visited.has(n.id)) {
        rank.set(n.id, rank.get(n.id) ?? 0);
      }
    }

    const columns = new Map();
    if (scopeEdges.length === 0 && scopeNodes.length >= 4) {
      const colCount = scopeNodes.length >= 9 ? 3 : 2;
      scopeNodes.forEach((n, idx) => {
        const col = idx % colCount;
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col).push(n);
      });
    } else {
      for (const n of scopeNodes) {
        const col = rank.get(n.id) ?? 0;
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col).push(n);
      }
    }

    const sortedCols = Array.from(columns.keys()).sort((a, b) => a - b);
    let curX = startX;
    for (const col of sortedCols) {
      const colNodes = columns.get(col);
      let maxW = 236;
      let curY = startY;
      for (const n of colNodes) {
        n.x = Math.round(curX);
        n.y = Math.round(curY);
        maxW = Math.max(maxW, n.width);
        curY += n.height + rowGap;
      }
      curX += maxW + colGap;
    }
    return scopeNodes;
  }

  toJSON() {
    return {
      schemaVersion: this.schemaVersion,
      lens: this.lens,
      title: this.title,
      meta: deepClone(this.meta),
      nodes: Array.from(this.nodes.values()).map(deepClone),
      edges: Array.from(this.edges.values()).map(deepClone),
    };
  }

  static fromJSON(data) {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    return new PrismaGraph(parsed);
  }
}
