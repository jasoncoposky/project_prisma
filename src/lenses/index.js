/**
 * Pluggable Multi-Lens Registry for <prisma-canvas>.
 * Each lens defines:
 *  - Semantic hierarchy levels (Level 0 Overview -> Level 1 Mid-Level -> Level 2 Low-Level AST/Blockly)
 *  - VPL style per level ('boxes-and-lines' | 'flow-cards' | 'blockly-ast')
 *  - Node kind color accents, icons, default ports, and editable inspector schema
 */

export const BUILTIN_LENSES = {
  'lithos-pep': {
    id: 'lithos-pep',
    name: 'Lithos PEP',
    tagline: 'Policy Sets → Policy Groups → Blockly Rule Predicates',
    accent: '#f59e0b',
    levels: [
      { depth: 0, label: 'Policy Sets & Groups', vplStyle: 'boxes-and-lines' },
      { depth: 1, label: 'Rule Evaluation Pipeline', vplStyle: 'flow-cards' },
      { depth: 2, label: 'Rule Predicate AST (Blockly)', vplStyle: 'blockly-ast' },
    ],
    nodeKinds: {
      policy_set: { label: 'Policy Set', color: '#f59e0b', icon: '◆', canCreate: true },
      policy_group: { label: 'Policy Group', color: '#38bdf8', icon: '▣', canCreate: true },
      rule: { label: 'Policy Rule', color: '#a855f7', icon: '⚡', canCreate: true },
      obligation: { label: 'Obligation', color: '#10b981', icon: '✓', canCreate: true },
      decision: { label: 'PEP Decision', color: '#ef4444', icon: '⬣', canCreate: false },
    },
    defaultNewNode: (parentId, level) => ({
      kind: level === 0 ? 'policy_group' : 'rule',
      title: level === 0 ? 'New Policy Group' : 'New Access Rule',
      subtitle: level === 0 ? 'deny-overrides' : 'PERMIT on match',
      status: 'DRAFT',
      badges: level === 0 ? ['COMBINING: deny-overrides'] : ['EFFECT: PERMIT'],
      inputs: [{ id: 'in', label: 'trigger', dataType: 'RequestCtx' }],
      outputs: [{ id: 'out', label: 'decision', dataType: 'Effect' }],
      props:
        level === 0
          ? { combiningAlg: 'deny-overrides', priority: 50, scope: 'dataset/*' }
          : { effect: 'PERMIT', targetOp: 'READ', audit: true },
      blocks:
        level >= 1
          ? [
              { id: 'b1', op: 'ALL_OF', color: '#8b5cf6', args: [] },
              { id: 'b2', op: 'MATCH_ATTR', color: '#0ea5e9', args: ['subject.role', '==', 'researcher'] },
              { id: 'b3', op: 'RETURN_EFFECT', color: '#10b981', args: ['PERMIT'] },
            ]
          : [],
      parentId,
      level,
    }),
    inspectorFields: [
      { key: 'combiningAlg', label: 'Combining Algorithm', type: 'select', options: ['deny-overrides', 'permit-overrides', 'first-applicable'] },
      { key: 'effect', label: 'Rule Effect', type: 'select', options: ['PERMIT', 'DENY', 'AUDIT_ONLY'] },
      { key: 'targetOp', label: 'Target Operation', type: 'text' },
      { key: 'priority', label: 'Priority', type: 'number' },
      { key: 'scope', label: 'Resource Scope', type: 'text' },
    ],
  },

  'telos-workspace': {
    id: 'telos-workspace',
    name: 'Telos Workspace',
    tagline: 'Module DAG → Contracts & Functions → Verified CFG/DFG',
    accent: '#6366f1',
    levels: [
      { depth: 0, label: 'Workspace Module DAG', vplStyle: 'boxes-and-lines' },
      { depth: 1, label: 'Module Contracts & Functions', vplStyle: 'flow-cards' },
      { depth: 2, label: 'Verified CFG + DFG Blocks', vplStyle: 'blockly-ast' },
    ],
    nodeKinds: {
      module: { label: 'Telos Module', color: '#6366f1', icon: '⬡', canCreate: true, level: 0 },
      function: { label: 'Verified Function', color: '#10b981', icon: 'ƒ', canCreate: true, level: 1 },
      struct: { label: 'Struct Type', color: '#06b6d4', icon: '◇', canCreate: true, level: 1 },
      enum: { label: 'Enum Type', color: '#a855f7', icon: '◈', canCreate: true, level: 1 },
      extern: { label: 'Extern C Decl', color: '#f59e0b', icon: '⇇', canCreate: true, level: 1 },
      generic_fn: { label: 'Generic Template <T>', color: '#ec4899', icon: '⟨T⟩', canCreate: false, level: 1 },
      contract: { label: 'Z3 Contract', color: '#f59e0b', icon: '⊢', canCreate: false, level: 1 },
      cfg_block: { label: 'CFG Basic Block', color: '#38bdf8', icon: '▤', canCreate: false, level: 2 },
      external_ref: { label: 'Cross-Module Ref', color: '#94a3b8', icon: '↗', canCreate: false },
      c_abi_boundary: { label: 'C-ABI Host Entry', color: '#f59e0b', icon: '⇇', canCreate: false },
    },
    createNodeForKind: (kind, parentId, level) => {
      if (kind === 'module' || (level === 0 && !kind)) {
        return {
          kind: 'module',
          title: 'new_module',
          subtitle: 'ir_version 10 · 0 fns',
          status: 'DRAFT',
          badges: ['ir_v10'],
          inputs: [{ id: 'in', label: 'imports', dataType: 'TelosIR' }],
          outputs: [{ id: 'out', label: 'exports', dataType: 'TelosIR' }],
          props: { irVersion: 10, format: 'sexpr', imports: [] },
          blocks: [],
          parentId: null,
          level: 0,
        };
      }
      if (kind === 'struct') {
        return {
          kind: 'struct',
          title: 'NewStruct',
          subtitle: 'struct · 1 field',
          status: 'DRAFT',
          badges: ['public', 'struct'],
          inputs: [{ id: 'in', label: 'type_in', dataType: 'Type' }],
          outputs: [{ id: 'out', label: 'type_out', dataType: 'Struct' }],
          props: {
            visibility: 'public',
            fields: [{ name: 'value', type: 'i64' }],
          },
          blocks: [],
          parentId,
          level: 1,
        };
      }
      if (kind === 'enum') {
        return {
          kind: 'enum',
          title: 'NewEnum',
          subtitle: 'enum · 2 variants',
          status: 'DRAFT',
          badges: ['public', 'enum'],
          inputs: [{ id: 'in', label: 'type_in', dataType: 'Type' }],
          outputs: [{ id: 'out', label: 'type_out', dataType: 'Enum' }],
          props: {
            visibility: 'public',
            variants: [
              { name: 'None', payload: '' },
              { name: 'Some', payload: 'i64' },
            ],
          },
          blocks: [],
          parentId,
          level: 1,
        };
      }
      if (kind === 'extern') {
        return {
          kind: 'extern',
          title: 'c_extern_fn',
          subtitle: 'extern C · ffi',
          status: 'FFI',
          badges: ['extern', 'ffi'],
          inputs: [{ id: 'in', label: 'args', dataType: 'i64' }],
          outputs: [{ id: 'out', label: 'ret', dataType: 'i64' }],
          props: {
            symbolId: 'ext:c_extern_fn',
            params: [{ name: 'x', type: 'i64' }],
            retType: 'i64',
            effects: ['ffi'],
          },
          blocks: [],
          parentId,
          level: 1,
        };
      }
      // Default: Verified Function
      return {
        kind: 'function',
        title: 'new_fn',
        subtitle: '(x: i64) -> i64 · pure',
        status: 'DRAFT',
        badges: ['public', 'pure'],
        inputs: [{ id: 'in', label: 'callers', dataType: 'Call' }],
        outputs: [{ id: 'out', label: 'callees', dataType: 'Call' }],
        props: {
          symbolId: 'fn:new_fn',
          visibility: 'public',
          exportC: false,
          params: [{ name: 'x', type: 'i64' }],
          retType: 'i64',
          effects: [],
          requires: [],
          ensures: [],
          decreases: '',
        },
        blocks: [
          {
            id: `blk_${Date.now().toString(36)}_ret`,
            op: 'RETURN',
            color: '#10b981',
            args: ['(var x)'],
            fields: { value: '(var x)' },
            slots: null,
          },
        ],
        parentId,
        level: 1,
      };
    },
    defaultNewNode: (parentId, level) =>
      BUILTIN_LENSES['telos-workspace'].createNodeForKind(
        level === 0 ? 'module' : 'function',
        parentId,
        level
      ),
    inspectorFields: [
      { key: 'signature', label: 'Signature', type: 'text' },
      { key: 'irVersion', label: 'IR Version', type: 'number' },
      { key: 'effects', label: 'Effects', type: 'text' },
      { key: 'requires', label: 'Requires (Z3)', type: 'text' },
      { key: 'ensures', label: 'Ensures (Z3)', type: 'text' },
      { key: 'vcCount', label: 'Z3 VCs Proved', type: 'number' },
    ],
  },

  'dendron-active': {
    id: 'dendron-active',
    name: 'Dendron Active Objects',
    tagline: 'Active Object Mesh → Ports & Lenses → Handler State Machine',
    accent: '#10b981',
    levels: [
      { depth: 0, label: 'Active Object Mesh', vplStyle: 'boxes-and-lines' },
      { depth: 1, label: 'Mailbox Ports & Zero-Copy Lenses', vplStyle: 'flow-cards' },
      { depth: 2, label: 'Handler Transition AST', vplStyle: 'blockly-ast' },
    ],
    nodeKinds: {
      active_object: { label: 'Active Object', color: '#10b981', icon: '◎', canCreate: true },
      lens: { label: 'Zero-Copy Lens', color: '#38bdf8', icon: '◈', canCreate: true },
      mailbox: { label: 'Ring Mailbox', color: '#f59e0b', icon: '⇥', canCreate: true },
      handler: { label: 'Message Handler', color: '#a855f7', icon: '⚙', canCreate: true },
    },
    defaultNewNode: (parentId, level) => ({
      kind: level === 0 ? 'active_object' : 'handler',
      title: level === 0 ? 'WorkerActor' : 'on_message',
      subtitle: level === 0 ? 'zero-alloc · lock-free' : 'latency < 200ns',
      status: 'RUNNING',
      badges: ['ZERO-COPY', 'RING-64K'],
      inputs: [{ id: 'rx', label: 'rx_ring', dataType: 'MorpheSlice' }],
      outputs: [{ id: 'tx', label: 'tx_ring', dataType: 'MorpheSlice' }],
      props: { ringCapacity: 65536, arenaBytes: 4096, scheduler: 'work-stealing' },
      blocks:
        level >= 1
          ? [
              { id: 'h1', op: 'RECV_SLICE', color: '#38bdf8', args: ['msg: &[u8]'] },
              { id: 'h2', op: 'LENS_PROJECT', color: '#10b981', args: ['header.tag'] },
              { id: 'h3', op: 'EMIT_FRAME', color: '#a855f7', args: ['tx_ring'] },
            ]
          : [],
      parentId,
      level,
    }),
    inspectorFields: [
      { key: 'ringCapacity', label: 'Ring Capacity', type: 'number' },
      { key: 'arenaBytes', label: 'Arena Bytes', type: 'number' },
      { key: 'scheduler', label: 'Scheduler', type: 'select', options: ['work-stealing', 'pinned-core', 'inline'] },
    ],
  },

  'morphe-kvg': {
    id: 'morphe-kvg',
    name: 'MorpheKVG Property Graph',
    tagline: 'Sharded Vertices & Edges → 1-Hop Neighborhood → Morphe B-Tree Layout',
    accent: '#06b6d4',
    levels: [
      { depth: 0, label: 'Federated Property Graph', vplStyle: 'boxes-and-lines' },
      { depth: 1, label: 'Vertex Neighborhood', vplStyle: 'flow-cards' },
      { depth: 2, label: 'Morphe Binary Schema', vplStyle: 'blockly-ast' },
    ],
    nodeKinds: {
      dataset: { label: 'Dataset Vertex', color: '#06b6d4', icon: '⬟', canCreate: true },
      principal: { label: 'Principal Vertex', color: '#f59e0b', icon: '●', canCreate: true },
      artifact: { label: 'Artifact Vertex', color: '#10b981', icon: '◆', canCreate: true },
      shard: { label: 'LSM Shard', color: '#8b5cf6', icon: '▦', canCreate: true },
    },
    defaultNewNode: (parentId, level) => ({
      kind: 'dataset',
      title: 'Vertex_' + Math.floor(Math.random() * 900 + 100),
      subtitle: 'shard-0 · WAL-backed',
      status: 'SYNCED',
      badges: ['SHARD:0', 'MORPHE'],
      inputs: [{ id: 'in', label: 'in_edge', dataType: 'Edge' }],
      outputs: [{ id: 'out', label: 'out_edge', dataType: 'Edge' }],
      props: { shardId: 0, label: 'Dataset', merkleRoot: 'sha256:9f82a1...' },
      blocks:
        level >= 1
          ? [
              { id: 'm1', op: 'BTREE_KEY', color: '#06b6d4', args: ['id: u64', 'offset=0x00'] },
              { id: 'm2', op: 'BTREE_STR', color: '#10b981', args: ['uri: str_z', 'offset=0x18'] },
            ]
          : [],
      parentId,
      level,
    }),
    inspectorFields: [
      { key: 'shardId', label: 'Shard ID', type: 'number' },
      { key: 'label', label: 'Vertex Label', type: 'text' },
      { key: 'merkleRoot', label: 'Merkle Root', type: 'text' },
    ],
  },
};

const customLenses = new Map();

export function registerLens(lens) {
  if (!lens || typeof lens.id !== 'string' || !lens.id.trim()) {
    throw new Error('Lens must have a non-empty string id');
  }
  customLenses.set(lens.id, lens);
  return lens;
}

export function getLens(id) {
  const lens = customLenses.get(id) ?? BUILTIN_LENSES[id] ?? BUILTIN_LENSES['lithos-pep'];
  if (typeof lens.createNodeForKind !== 'function') {
    lens.createNodeForKind = (kind, parentId, level) => {
      const base = lens.defaultNewNode(parentId, level);
      if (kind && lens.nodeKinds?.[kind]) {
        base.kind = kind;
        base.title = `New ${lens.nodeKinds[kind].label}`;
      }
      return base;
    };
  }
  return lens;
}

export function listLenses() {
  const all = new Map(Object.entries(BUILTIN_LENSES));
  for (const [id, lens] of customLenses.entries()) {
    all.set(id, lens);
  }
  return Array.from(all.values());
}
