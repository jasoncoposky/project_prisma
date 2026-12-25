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

let blockSeq = 1;
export function genBlockId(prefix = 'blk') {
  return `${prefix}_${Date.now().toString(36)}_${(blockSeq++).toString(36)}`;
}

const CONTAINER_DEFAULT_SLOTS = {
  IF: () => ({ then: [], else: [] }),
  PEP_IF: () => ({ then: [], else: [] }),
  WHILE: () => ({ body: [] }),
  MATCH: () => ({ arms: [{ id: genBlockId('arm'), tag: 'Ok', binding: 'v', body: [] }] }),
  WITH_LOCK: () => ({ body: [] }),
  WITH_READ_LOCK: () => ({ body: [] }),
  WITH_WRITE_LOCK: () => ({ body: [] }),
  WHEN: () => ({ body: [] }),
  ALL_OF: () => ({ body: [] }),
  ANY_OF: () => ({ body: [] }),
  NOT: () => ({ body: [] }),
};

export function isContainerBlockOp(op) {
  return Object.prototype.hasOwnProperty.call(CONTAINER_DEFAULT_SLOTS, String(op || '').toUpperCase());
}

export function normalizeBlockNode(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      id: genBlockId(),
      op: 'RAW',
      color: '#64748b',
      args: [],
      fields: {},
      collapsed: false,
      slots: null,
      jsonPath: '',
      rawIr: null,
    };
  }
  const op = String(raw.op ?? 'RAW');
  const opUp = op.toUpperCase();
  let slots = null;
  if (raw.slots && typeof raw.slots === 'object') {
    slots = {};
    if (Array.isArray(raw.slots.then)) slots.then = raw.slots.then.map(normalizeBlockNode);
    if (Array.isArray(raw.slots.else)) slots.else = raw.slots.else.map(normalizeBlockNode);
    if (Array.isArray(raw.slots.body)) slots.body = raw.slots.body.map(normalizeBlockNode);
    if (Array.isArray(raw.slots.arms)) {
      slots.arms = raw.slots.arms.map((a, idx) => ({
        id: String(a?.id ?? genBlockId(`arm${idx}`)),
        tag: String(a?.tag ?? 'Ok'),
        binding: String(a?.binding ?? '_'),
        body: Array.isArray(a?.body) ? a.body.map(normalizeBlockNode) : [],
      }));
    }
  } else if (isContainerBlockOp(opUp) && raw.depth === undefined) {
    slots = CONTAINER_DEFAULT_SLOTS[opUp]();
  }

  const out = {
    id: String(raw.id ?? genBlockId()),
    op,
    color: String(raw.color ?? '#38bdf8'),
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    fields: raw.fields && typeof raw.fields === 'object' ? deepClone(raw.fields) : {},
    collapsed: Boolean(raw.collapsed),
    slots,
    jsonPath: raw.jsonPath ? String(raw.jsonPath) : '',
    rawIr: raw.rawIr ? deepClone(raw.rawIr) : null,
  };
  if (raw._dirty) out._dirty = true;
  if (Number.isInteger(raw.depth)) out.depth = raw.depth;
  return out;
}

/**
 * Auto-upgrades a legacy flat block array (with numeric `depth` properties)
 * into a recursive nested C-block tree while leaving already-nested trees untouched.
 */
export function upgradeFlatBlocksToTree(rawBlocks) {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) return [];
  const hasNestedSlots = rawBlocks.some((b) => b && typeof b === 'object' && b.slots && typeof b.slots === 'object');
  const hasFlatDepth = rawBlocks.some((b) => b && typeof b === 'object' && Number.isInteger(b.depth) && b.depth > 0);
  if (hasNestedSlots || !hasFlatDepth) {
    return rawBlocks.map((b) => normalizeBlockNode(b));
  }

  const root = [];
  /** @type {Array<{ depth: number, block: any, activeSlot: string }>} */
  const stack = [];

  for (const raw of rawBlocks) {
    const depth = Number.isInteger(raw?.depth) ? Math.max(0, raw.depth) : 0;
    const opUp = String(raw?.op ?? '').toUpperCase();

    // Handle flat ELSE marker emitted by legacy CDC stream
    if (opUp === 'ELSE') {
      while (stack.length > 0 && stack[stack.length - 1].depth > depth) {
        stack.pop();
      }
      const top = stack[stack.length - 1];
      if (top && top.block.slots && Array.isArray(top.block.slots.else)) {
        top.activeSlot = 'else';
        continue;
      }
    }

    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
      stack.pop();
    }

    const node = normalizeBlockNode({ ...raw, depth: undefined });
    if (isContainerBlockOp(opUp) && !node.slots) {
      node.slots = CONTAINER_DEFAULT_SLOTS[opUp]();
    }

    if (stack.length === 0) {
      root.push(node);
    } else {
      const parent = stack[stack.length - 1];
      if (!parent.block.slots) {
        parent.block.slots = { body: [] };
        parent.activeSlot = 'body';
      }
      const targetArr =
        parent.activeSlot === 'else' && Array.isArray(parent.block.slots.else)
          ? parent.block.slots.else
          : Array.isArray(parent.block.slots.then)
            ? parent.block.slots.then
            : Array.isArray(parent.block.slots.body)
              ? parent.block.slots.body
              : parent.block.slots.arms?.[0]?.body;
      if (targetArr) targetArr.push(node);
      else root.push(node);
    }

    if (isContainerBlockOp(opUp)) {
      const defaultSlot = opUp === 'IF' ? 'then' : opUp === 'MATCH' ? 'arms' : 'body';
      stack.push({ depth, block: node, activeSlot: defaultSlot });
    }
  }
  return root;
}

function getSlotArray(block, slotName) {
  if (!block || !block.slots) return null;
  if (slotName === 'then' && Array.isArray(block.slots.then)) return block.slots.then;
  if (slotName === 'else' && Array.isArray(block.slots.else)) return block.slots.else;
  if (slotName === 'body' && Array.isArray(block.slots.body)) return block.slots.body;
  if (typeof slotName === 'string' && slotName.startsWith('arm:') && Array.isArray(block.slots.arms)) {
    const armId = slotName.slice(4);
    const arm = block.slots.arms.find((a) => a.id === armId);
    return arm ? arm.body : null;
  }
  if (Array.isArray(block.slots.body)) return block.slots.body;
  if (Array.isArray(block.slots.then)) return block.slots.then;
  return null;
}

function getAllChildArrays(block) {
  const arrays = [];
  if (!block || !block.slots) return arrays;
  if (Array.isArray(block.slots.then)) arrays.push({ slot: 'then', arr: block.slots.then });
  if (Array.isArray(block.slots.else)) arrays.push({ slot: 'else', arr: block.slots.else });
  if (Array.isArray(block.slots.body)) arrays.push({ slot: 'body', arr: block.slots.body });
  if (Array.isArray(block.slots.arms)) {
    for (const arm of block.slots.arms) {
      if (Array.isArray(arm.body)) arrays.push({ slot: `arm:${arm.id}`, arr: arm.body });
    }
  }
  return arrays;
}

function findBlockLocation(list, blockId, parentBlock = null, slot = 'root') {
  if (!Array.isArray(list)) return null;
  for (let i = 0; i < list.length; ++i) {
    const b = list[i];
    if (b.id === blockId) {
      return { list, index: i, block: b, parentBlock, slot };
    }
    for (const child of getAllChildArrays(b)) {
      const found = findBlockLocation(child.arr, blockId, b, child.slot);
      if (found) return found;
    }
  }
  return null;
}

function blockContainsId(block, targetId) {
  if (!block) return false;
  if (block.id === targetId) return true;
  for (const child of getAllChildArrays(block)) {
    for (const b of child.arr) {
      if (blockContainsId(b, targetId)) return true;
    }
  }
  return false;
}

function cloneBlockWithFreshIds(block) {
  const copy = deepClone(block);
  const reId = (b) => {
    b.id = genBlockId();
    b._dirty = true;
    delete b.rawIr;
    for (const child of getAllChildArrays(b)) {
      if (b.slots?.arms) {
        for (const arm of b.slots.arms) {
          arm.id = genBlockId('arm');
        }
      }
      for (const sub of child.arr) reId(sub);
    }
  };
  reId(copy);
  return copy;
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
    this.revision = 0;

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
    ++this.revision;
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    this._undoStack.push(this._snapshot());
    this._restore(this._redoStack.pop());
    ++this.revision;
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
    if (this.hasChildren(nodeId) || (Array.isArray(node.blocks) && node.blocks.length > 0)) {
      return true;
    }
    return ['module', 'function', 'policy_set', 'policy_group', 'server', 'rule', 'obligation', 'effective_rule', 'active_object', 'handler'].includes(node.kind);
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
    ++this.revision;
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
    ++this.revision;
    return next;
  }

  moveNode(id, x, y, { recordHistory = false } = {}) {
    const cur = this.nodes.get(id);
    if (!cur) return null;
    if (recordHistory) this._recordHistory();
    cur.x = Math.round(x);
    cur.y = Math.round(y);
    ++this.revision;
    return cur;
  }

  moveNodes(moves, { recordHistory = true } = {}) {
    if (!Array.isArray(moves) || moves.length === 0) return;
    if (recordHistory) this._recordHistory();
    for (const m of moves) {
      const cur = this.nodes.get(m.id);
      if (cur) {
        cur.x = Math.round(m.x);
        cur.y = Math.round(m.y);
      }
    }
    ++this.revision;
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
    ++this.revision;
    return true;
  }

  removeNodes(ids, { recordHistory = true } = {}) {
    const valid = (Array.isArray(ids) ? ids : Array.from(ids || [])).filter((id) => this.nodes.has(id));
    if (valid.length === 0) return 0;
    if (recordHistory) this._recordHistory();
    let count = 0;
    for (const id of valid) {
      if (this.removeNode(id, { recordHistory: false })) ++count;
    }
    return count;
  }

  duplicateNodes(ids, { offsetX = 32, offsetY = 32, recordHistory = true } = {}) {
    const srcIds = (Array.isArray(ids) ? ids : Array.from(ids || [])).filter((id) => this.nodes.has(id));
    if (srcIds.length === 0) return { nodes: [], edges: [] };
    if (recordHistory) this._recordHistory();

    const idMap = new Map();
    const createdNodes = [];
    const createdEdges = [];

    const cloneSubtree = (oldId, newParentId, isRoot) => {
      const orig = this.nodes.get(oldId);
      if (!orig) return;
      let candidate = `${orig.id}_copy`;
      let suffix = 2;
      while (this.nodes.has(candidate)) {
        candidate = `${orig.id}_copy${suffix++}`;
      }
      idMap.set(oldId, candidate);
      const copy = deepClone(orig);
      copy.id = candidate;
      copy.parentId = newParentId;
      if (isRoot) {
        copy.x = Math.round(orig.x + offsetX);
        copy.y = Math.round(orig.y + offsetY);
        copy.title = `${orig.title}_copy`;
      }
      this.nodes.set(candidate, copy);
      if (isRoot) createdNodes.push(copy);

      for (const child of this.getChildren(oldId)) {
        cloneSubtree(child.id, candidate, false);
      }
    };

    for (const id of srcIds) {
      const orig = this.nodes.get(id);
      cloneSubtree(id, orig.parentId, true);
    }

    for (const edge of Array.from(this.edges.values())) {
      if (idMap.has(edge.source) && idMap.has(edge.target)) {
        const newSrc = idMap.get(edge.source);
        const newDst = idMap.get(edge.target);
        const newEdge = normalizeEdge(
          {
            ...deepClone(edge),
            id: `e:${newSrc}->${newDst}:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            source: newSrc,
            target: newDst,
          },
          this.edges.size
        );
        this.edges.set(newEdge.id, newEdge);
        createdEdges.push(newEdge);
      }
    }

    ++this.revision;
    return { nodes: createdNodes, edges: createdEdges };
  }

  disconnectNode(id, { recordHistory = true } = {}) {
    if (!this.nodes.has(id)) return 0;
    const toRemove = [];
    for (const [eid, e] of this.edges.entries()) {
      if (e.source === id || e.target === id) toRemove.push(eid);
    }
    if (toRemove.length === 0) return 0;
    if (recordHistory) this._recordHistory();
    for (const eid of toRemove) this.edges.delete(eid);
    ++this.revision;
    return toRemove.length;
  }

  wouldCreateCycle(sourceId, targetId) {
    if (sourceId === targetId) return true;
    const visited = new Set([targetId]);
    const queue = [targetId];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const e of this.edges.values()) {
        if (e.source === cur) {
          if (e.target === sourceId) return true;
          if (!visited.has(e.target)) {
            visited.add(e.target);
            queue.push(e.target);
          }
        }
      }
    }
    return false;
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
    ++this.revision;
    return norm;
  }

  updateEdge(id, patch, { recordHistory = true } = {}) {
    const cur = this.edges.get(id);
    if (!cur) throw new Error(`Unknown edge '${id}'`);
    if (recordHistory) this._recordHistory();
    const next = {
      ...cur,
      ...patch,
      id: cur.id,
      source: cur.source,
      target: cur.target,
      props: patch.props ? { ...cur.props, ...deepClone(patch.props) } : cur.props,
    };
    this.edges.set(id, next);
    ++this.revision;
    return next;
  }

  removeEdge(id, { recordHistory = true } = {}) {
    if (!this.edges.has(id)) return false;
    if (recordHistory) this._recordHistory();
    this.edges.delete(id);
    ++this.revision;
    return true;
  }

  // =========================================================================
  // Nested Level-2 Blockly Statement Tree API
  // =========================================================================

  getBlockTree(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return [];
    return upgradeFlatBlocksToTree(node.blocks || []);
  }

  _ensureTreeBlocks(node) {
    node.blocks = upgradeFlatBlocksToTree(node.blocks || []);
    return node.blocks;
  }

  findBlock(nodeId, blockId) {
    const tree = this.getBlockTree(nodeId);
    const loc = findBlockLocation(tree, blockId);
    return loc ? loc.block : null;
  }

  insertBlock(
    nodeId,
    rawBlock,
    target = { parentBlockId: null, slot: 'body', index: -1 },
    { recordHistory = true } = {}
  ) {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Unknown node '${nodeId}'`);
    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const blk = normalizeBlockNode({ ...rawBlock, _dirty: true });

    let destArr = tree;
    if (target && target.parentBlockId) {
      const parentLoc = findBlockLocation(tree, target.parentBlockId);
      if (!parentLoc) throw new Error(`Unknown parent block '${target.parentBlockId}'`);
      if (!parentLoc.block.slots) {
        parentLoc.block.slots = { body: [] };
      }
      const arr = getSlotArray(parentLoc.block, target.slot || 'body');
      if (!arr) throw new Error(`Unknown slot '${target.slot}' on block '${target.parentBlockId}'`);
      destArr = arr;
    }

    const idx =
      target && Number.isInteger(target.index) && target.index >= 0 && target.index <= destArr.length
        ? target.index
        : destArr.length;
    destArr.splice(idx, 0, blk);
    ++this.revision;
    return blk;
  }

  updateBlock(nodeId, blockId, patch, { recordHistory = true } = {}) {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Unknown node '${nodeId}'`);
    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) throw new Error(`Unknown block '${blockId}'`);
    const cur = loc.block;
    const next = normalizeBlockNode({
      ...cur,
      ...patch,
      id: cur.id,
      fields: patch.fields ? { ...cur.fields, ...deepClone(patch.fields) } : cur.fields,
      slots: patch.slots !== undefined ? patch.slots : cur.slots,
      _dirty: patch._dirty !== undefined ? patch._dirty : true,
    });
    if (next._dirty && !patch.rawIr) {
      next.rawIr = null;
    }
    loc.list[loc.index] = next;
    ++this.revision;
    return next;
  }

  toggleBlockCollapsed(nodeId, blockId) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) return false;
    loc.block.collapsed = !loc.block.collapsed;
    return true;
  }

  moveBlock(
    nodeId,
    blockId,
    target = { parentBlockId: null, slot: 'body', index: -1 },
    { recordHistory = true } = {}
  ) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    const previewTree = upgradeFlatBlocksToTree(node.blocks || []);
    const srcLoc = findBlockLocation(previewTree, blockId);
    if (!srcLoc) return false;
    if (target?.parentBlockId && blockContainsId(srcLoc.block, target.parentBlockId)) {
      return false; // Prevent cycle: cannot move a block into itself or its descendant
    }

    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) return false;

    let destArr = tree;
    if (target && target.parentBlockId) {
      const parentLoc = findBlockLocation(tree, target.parentBlockId);
      if (!parentLoc) return false;
      const arr = getSlotArray(parentLoc.block, target.slot || 'body');
      if (!arr) return false;
      destArr = arr;
    }

    const [moved] = loc.list.splice(loc.index, 1);
    let destIndex =
      target && Number.isInteger(target.index) && target.index >= 0 ? target.index : destArr.length;
    if (destArr === loc.list && loc.index < destIndex) {
      destIndex = Math.max(0, destIndex - 1);
    }
    destIndex = Math.min(destIndex, destArr.length);
    destArr.splice(destIndex, 0, moved);
    ++this.revision;
    return true;
  }

  wrapBlock(nodeId, blockId, wrapperKind = 'IF', { recordHistory = true } = {}) {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Unknown node '${nodeId}'`);
    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) throw new Error(`Unknown block '${blockId}'`);

    const opUp = String(wrapperKind || 'IF').toUpperCase();
    const existing = loc.block;
    let wrapper;
    if (opUp === 'WHILE') {
      wrapper = normalizeBlockNode({
        id: genBlockId('while'),
        op: 'WHILE',
        color: '#06b6d4',
        args: ['(lt (var i) (var n))'],
        fields: { cond: '(lt (var i) (var n))', invariants: ['(gte (var i) (i64 0))'], decreases: '(sub (var n) (var i))' },
        slots: { body: [existing] },
        _dirty: true,
      });
    } else {
      wrapper = normalizeBlockNode({
        id: genBlockId('if'),
        op: 'IF',
        color: '#6366f1',
        args: ['(bool true)'],
        fields: { cond: '(bool true)' },
        slots: { then: [existing], else: [] },
        _dirty: true,
      });
    }
    loc.list[loc.index] = wrapper;
    ++this.revision;
    return wrapper;
  }

  duplicateBlock(nodeId, blockId, { recordHistory = true } = {}) {
    const node = this.nodes.get(nodeId);
    if (!node) return null;
    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) return null;
    const copy = cloneBlockWithFreshIds(loc.block);
    loc.list.splice(loc.index + 1, 0, copy);
    ++this.revision;
    return copy;
  }

  removeBlock(nodeId, blockId, { recordHistory = true } = {}) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    const previewTree = upgradeFlatBlocksToTree(node.blocks || []);
    if (!findBlockLocation(previewTree, blockId)) return false;
    if (recordHistory) this._recordHistory();
    const tree = this._ensureTreeBlocks(node);
    const loc = findBlockLocation(tree, blockId);
    if (!loc) return false;
    loc.list.splice(loc.index, 1);
    ++this.revision;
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
    ++this.revision;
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
