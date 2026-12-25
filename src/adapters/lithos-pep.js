/**
 * Bidirectional LithOS PolicySet / PolicyGroup / Rule AST <-> PrismaGraph Codec.
 *
 * Maps LithOS PEP JSON rules (when + body: seq / if / all / any / not / eq..in /
 * exists / call / allow / deny / break_glass) cleanly to and from Prisma's
 * 3-level semantic graph:
 *   - Level 0: PolicySets wired to PolicyGroups (ENFORCING / SHADOW edges)
 *   - Level 1: Rules & Obligations inside each PolicySet (ordered by priority)
 *   - Level 2: Nested C-block Blockly Rule AST (WHEN, ALL_OF, ANY_OF, NOT,
 *              COMPARE, EXISTS, EXPR_CALL, PEP_IF, CALL_MSI, ALLOW, DENY, BREAK_GLASS)
 */

import { PrismaGraph, genBlockId } from '../model/graph.js';

const CMP_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'prefix', 'in'];
const CONTEXT_FIELDS = [
  'principal.uid',
  'principal.role',
  'principal.avu',
  'vault.avu',
  'branch.avu',
  'inode.avu',
  'req.str',
  'req.i64',
  'req.bool',
];

export function bumpPolicyVersion(ver) {
  const s = String(ver || '2026.1');
  const m = s.match(/^(.*?)(\d+)$/);
  return m ? `${m[1]}${Number(m[2]) + 1}` : `${s}.1`;
}

function parseOperand(opVal) {
  if (opVal && typeof opVal === 'object' && !Array.isArray(opVal)) {
    const k = Object.keys(opVal)[0];
    return { isField: true, field: k, key: String(opVal[k] ?? '') };
  }
  return {
    isField: false,
    field: 'literal',
    key: Array.isArray(opVal) ? opVal.join(', ') : String(opVal ?? ''),
  };
}

const STRING_FIELDS = new Set([
  'principal.uid',
  'principal.role',
  'principal.avu',
  'vault.avu',
  'branch.avu',
  'inode.avu',
  'req.str',
]);

function parseLiteral(str, cmpOp = 'eq', lhsField = '') {
  const s = String(str ?? '').trim();
  if (cmpOp === 'in') {
    return s.split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (STRING_FIELDS.has(lhsField)) {
    return s;
  }
  if (lhsField === 'req.bool') {
    return s === 'true';
  }
  if (lhsField === 'req.i64') {
    return Number(s || 0);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s !== '' && !Number.isNaN(Number(s))) return Number(s);
  return s;
}

function parseRhsValue(str, cmpOp = 'eq', lhsField = '') {
  const t = String(str ?? '').trim();
  const fieldMatch = CONTEXT_FIELDS.find((f) => t.startsWith(`${f}:`));
  if (fieldMatch) {
    return { [fieldMatch]: t.slice(fieldMatch.length + 1) };
  }
  return parseLiteral(t, cmpOp, lhsField);
}

export function formatLithosExpr(expr) {
  if (!expr || typeof expr !== 'object') return String(expr ?? '');
  if (Array.isArray(expr.all)) {
    return `ALL(${expr.all.map(formatLithosExpr).join(' && ')})`;
  }
  if (Array.isArray(expr.any)) {
    return `ANY(${expr.any.map(formatLithosExpr).join(' || ')})`;
  }
  if (expr.not) {
    return `NOT(${formatLithosExpr(expr.not)})`;
  }
  if (expr.call) {
    const args = (expr.args || []).map((a) => {
      const p = parseOperand(a);
      return p.isField ? `${p.field}:${p.key}` : p.key;
    });
    return `${expr.call}(${args.join(', ')})`;
  }
  if (expr.exists) {
    const p = parseOperand(expr.exists);
    return `exists(${p.isField ? `${p.field}:${p.key}` : p.key})`;
  }
  for (const op of CMP_OPS) {
    if (Array.isArray(expr[op])) {
      const l = parseOperand(expr[op][0]);
      const r = parseOperand(expr[op][1]);
      const ls = l.isField ? `${l.field}:${l.key}` : l.key;
      const rs = r.isField ? `${r.field}:${r.key}` : r.key;
      return `${ls} ${op} ${rs}`;
    }
  }
  return JSON.stringify(expr);
}

export function parseInlineLithosExpr(str) {
  const t = String(str ?? '').trim();
  if (!t) return { eq: [{ 'req.bool': 'transport_tls' }, true] };
  if (t.startsWith('{')) {
    try {
      return JSON.parse(t);
    } catch {
      // fall through
    }
  }
  // Support ALL(...) and ANY(...)
  if (/^ALL\((.*)\)$/i.test(t)) {
    const inner = t.slice(4, -1);
    const parts = inner.split(/\s*&&\s*/).map((p) => parseInlineLithosExpr(p)).filter(Boolean);
    return { all: parts.length ? parts : [{ eq: [{ 'req.bool': 'transport_tls' }, true] }] };
  }
  if (/^ANY\((.*)\)$/i.test(t)) {
    const inner = t.slice(4, -1);
    const parts = inner.split(/\s*\|\|\s*/).map((p) => parseInlineLithosExpr(p)).filter(Boolean);
    return { any: parts.length ? parts : [{ eq: [{ 'req.bool': 'transport_tls' }, true] }] };
  }
  if (/^NOT\((.*)\)$/i.test(t)) {
    return { not: parseInlineLithosExpr(t.slice(4, -1)) };
  }
  const exMatch = t.match(/^exists\(([^:]+):([^)]*)\)$/i);
  if (exMatch) {
    return { exists: { [exMatch[1].trim()]: exMatch[2].trim() } };
  }
  const callMatch = t.match(/^([a-zA-Z0-9_]+)\((.*)\)$/);
  if (callMatch && !['ALL', 'ANY', 'NOT'].includes(callMatch[1].toUpperCase())) {
    const rawArgs = callMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
    const args = rawArgs.map((a) => parseRhsValue(a, 'eq'));
    return { call: callMatch[1], args };
  }
  const cmpRe = new RegExp(`^(.+?)\\s+(${CMP_OPS.join('|')})\\s+(.+)$`);
  const cm = t.match(cmpRe);
  if (cm) {
    const lhsRaw = cm[1].trim();
    const op = cm[2].trim();
    const rhsRaw = cm[3].trim();
    const lhs = parseRhsValue(lhsRaw, 'eq');
    const lhsField = lhs && typeof lhs === 'object' ? Object.keys(lhs)[0] || '' : '';
    const rhs = parseRhsValue(rhsRaw, op, lhsField);
    return { [op]: [lhs, rhs] };
  }
  return { eq: [{ 'req.str': t }, 'true'] };
}

export function summarizeLithosRule(rule) {
  if (!rule || typeof rule !== 'object') return 'empty rule';
  const whenPart = rule.when ? `IF ${formatLithosExpr(rule.when)}` : 'ALWAYS';
  const body = rule.body;
  let bodyPart = '(noop)';
  if (body && typeof body === 'object') {
    if (Array.isArray(body.seq)) bodyPart = `SEQ(${body.seq.length} steps)`;
    else if (body.if) bodyPart = 'IF / THEN / ELSE';
    else if (body.call) bodyPart = `${body.call}(${(body.args || []).join(', ')})`;
    else if (body.deny !== undefined) bodyPart = `DENY "${String(body.deny).slice(0, 26)}"`;
    else if (body.allow !== undefined) bodyPart = 'ALLOW';
    else if (body.break_glass !== undefined) bodyPart = 'BREAK-GLASS';
  }
  const full = `${whenPart} → ${bodyPart}`;
  return full.length > 74 ? `${full.slice(0, 71)}…` : full;
}

export function lithosExprToBlock(expr) {
  if (!expr || typeof expr !== 'object') return null;
  if (Array.isArray(expr.all)) {
    return {
      id: genBlockId('all'),
      op: 'ALL_OF',
      color: '#7c3aed',
      fields: { label: 'AND' },
      args: ['AND'],
      slots: { body: expr.all.map(lithosExprToBlock).filter(Boolean) },
    };
  }
  if (Array.isArray(expr.any)) {
    return {
      id: genBlockId('any'),
      op: 'ANY_OF',
      color: '#6366f1',
      fields: { label: 'OR' },
      args: ['OR'],
      slots: { body: expr.any.map(lithosExprToBlock).filter(Boolean) },
    };
  }
  if (expr.not) {
    const inner = lithosExprToBlock(expr.not);
    return {
      id: genBlockId('not'),
      op: 'NOT',
      color: '#ec4899',
      fields: { label: 'NOT' },
      args: ['NOT'],
      slots: { body: inner ? [inner] : [] },
    };
  }
  if (expr.exists) {
    const p = parseOperand(expr.exists);
    return {
      id: genBlockId('ex'),
      op: 'EXISTS',
      color: '#06b6d4',
      fields: { field: p.isField ? p.field : 'branch.avu', key: p.key },
      args: [`${p.field}(${p.key})`],
      slots: null,
    };
  }
  if (expr.call) {
    const args = Array.isArray(expr.args) ? expr.args : [];
    const a0 = parseOperand(args[0]);
    const rest = args
      .slice(1)
      .map((a) => {
        const p = parseOperand(a);
        return p.isField ? `${p.field}:${p.key}` : p.key;
      })
      .join(', ');
    return {
      id: genBlockId('ecall'),
      op: 'EXPR_CALL',
      color: '#14b8a6',
      fields: {
        fn: String(expr.call),
        field: a0.isField ? a0.field : 'principal.avu',
        key: a0.key,
        rest,
      },
      args: [String(expr.call), `${a0.field}(${a0.key})`, rest],
      slots: null,
    };
  }
  for (const op of CMP_OPS) {
    if (Array.isArray(expr[op])) {
      const l = parseOperand(expr[op][0]);
      const r = parseOperand(expr[op][1]);
      const valStr = r.isField ? `${r.field}:${r.key}` : r.key;
      return {
        id: genBlockId('cmp'),
        op: 'COMPARE',
        color: '#0ea5e9',
        fields: {
          field: l.isField ? l.field : 'req.str',
          key: l.key,
          op,
          value: valStr,
        },
        args: [`${l.field}(${l.key})`, op, valStr],
        slots: null,
      };
    }
  }
  return {
    id: genBlockId('raw'),
    op: 'RAW',
    color: '#64748b',
    fields: { rawJson: JSON.stringify(expr) },
    args: [JSON.stringify(expr)],
    slots: null,
  };
}

export function blockToLithosExpr(blk) {
  if (!blk || typeof blk !== 'object') return null;
  const op = String(blk.op || '').toUpperCase();
  const f = blk.fields || {};
  if (op === 'WHEN') {
    const children = (blk.slots?.body || []).map(blockToLithosExpr).filter(Boolean);
    if (children.length === 0) return f.cond ? parseInlineLithosExpr(f.cond) : null;
    return children.length === 1 ? children[0] : { all: children };
  }
  if (op === 'ALL_OF') {
    const children = (blk.slots?.body || []).map(blockToLithosExpr).filter(Boolean);
    return { all: children };
  }
  if (op === 'ANY_OF') {
    const children = (blk.slots?.body || []).map(blockToLithosExpr).filter(Boolean);
    return { any: children };
  }
  if (op === 'NOT') {
    const children = (blk.slots?.body || []).map(blockToLithosExpr).filter(Boolean);
    return children.length ? { not: children[0] } : null;
  }
  if (op === 'EXISTS') {
    return { exists: { [f.field || 'branch.avu']: String(f.key ?? '') } };
  }
  if (op === 'EXPR_CALL') {
    const firstArg = { [f.field || 'principal.avu']: String(f.key ?? '') };
    const restStr = String(f.rest ?? '').trim();
    const rest = restStr ? restStr.split(',').map((s) => parseRhsValue(s, 'eq')) : [];
    return { call: String(f.fn || 'csv_contains'), args: [firstArg, ...rest] };
  }
  if (op === 'COMPARE') {
    const cmpOp = CMP_OPS.includes(f.op) ? f.op : 'eq';
    const fieldName = f.field || 'req.str';
    const lhs = { [fieldName]: String(f.key ?? '') };
    const rhs = parseRhsValue(f.value ?? '', cmpOp, fieldName);
    return { [cmpOp]: [lhs, rhs] };
  }
  if (op === 'RAW' && f.rawJson) {
    try {
      return JSON.parse(f.rawJson);
    } catch {
      return null;
    }
  }
  return null;
}

export function lithosStmtToBlocks(stmt) {
  if (!stmt || typeof stmt !== 'object') return [];
  if (Array.isArray(stmt.seq)) {
    return stmt.seq.flatMap(lithosStmtToBlocks);
  }
  if (stmt.if) {
    const condText = formatLithosExpr(stmt.if);
    return [
      {
        id: genBlockId('pif'),
        op: 'PEP_IF',
        color: '#38bdf8',
        fields: { cond: condText },
        args: [condText],
        rawIr: { ifExpr: stmt.if },
        slots: {
          then: lithosStmtToBlocks(stmt.then),
          else: lithosStmtToBlocks(stmt.else),
        },
      },
    ];
  }
  if (stmt.call) {
    const argsStr = (stmt.args || [])
      .map((a) => {
        const p = parseOperand(a);
        return p.isField ? `${p.field}:${p.key}` : p.key;
      })
      .join(', ');
    return [
      {
        id: genBlockId('msi'),
        op: 'CALL_MSI',
        color: '#f59e0b',
        fields: { msi: String(stmt.call), args: argsStr },
        args: [String(stmt.call), argsStr],
        slots: null,
      },
    ];
  }
  if (stmt.deny !== undefined) {
    return [
      {
        id: genBlockId('deny'),
        op: 'DENY',
        color: '#ef4444',
        fields: { reason: String(stmt.deny) },
        args: [String(stmt.deny)],
        slots: null,
      },
    ];
  }
  if (stmt.break_glass !== undefined) {
    return [
      {
        id: genBlockId('bg'),
        op: 'BREAK_GLASS',
        color: '#f97316',
        fields: { reason: typeof stmt.break_glass === 'string' ? stmt.break_glass : '' },
        args: ['BREAK_GLASS'],
        slots: null,
      },
    ];
  }
  if (stmt.allow !== undefined) {
    return [
      {
        id: genBlockId('allow'),
        op: 'ALLOW',
        color: '#10b981',
        fields: {},
        args: ['ALLOW'],
        slots: null,
      },
    ];
  }
  return [
    {
      id: genBlockId('raw'),
      op: 'RAW',
      color: '#64748b',
      fields: { rawJson: JSON.stringify(stmt) },
      args: [JSON.stringify(stmt)],
      slots: null,
    },
  ];
}

export function blocksToLithosStmt(blocks) {
  const stmts = [];
  for (const b of blocks || []) {
    const op = String(b.op || '').toUpperCase();
    const f = b.fields || {};
    if (op === 'WHEN' || op === 'ALL_OF' || op === 'ANY_OF' || op === 'NOT' || op === 'COMPARE' || op === 'EXISTS' || op === 'EXPR_CALL') {
      continue;
    }
    if (op === 'PEP_IF' || op === 'IF') {
      const condText = String(f.cond ?? '').trim();
      let ifExpr;
      if (b.rawIr?.ifExpr && formatLithosExpr(b.rawIr.ifExpr) === condText) {
        ifExpr = b.rawIr.ifExpr;
      } else {
        ifExpr = parseInlineLithosExpr(condText);
      }
      const thenStmt = blocksToLithosStmt(b.slots?.then || []);
      const elseStmt = blocksToLithosStmt(b.slots?.else || []);
      const node = { if: ifExpr, then: thenStmt || { allow: true } };
      if (elseStmt) node.else = elseStmt;
      stmts.push(node);
    } else if (op === 'CALL_MSI' || op === 'CALL') {
      const msi = String(f.msi || f.expr || 'msi_emit_audit').trim();
      const argsRaw = String(f.args ?? '').trim();
      const args = argsRaw ? argsRaw.split(',').map((s) => parseRhsValue(s, 'eq')) : [];
      stmts.push({ call: msi, args });
    } else if (op === 'DENY') {
      stmts.push({ deny: String(f.reason || 'Access denied by policy') });
    } else if (op === 'ALLOW') {
      stmts.push({ allow: true });
    } else if (op === 'BREAK_GLASS') {
      stmts.push({ break_glass: f.reason ? String(f.reason) : true });
    } else if (op === 'RAW' && f.rawJson) {
      try {
        stmts.push(JSON.parse(f.rawJson));
      } catch {
        // skip invalid raw json
      }
    }
  }
  if (stmts.length === 0) return null;
  if (stmts.length === 1) return stmts[0];
  return { seq: stmts };
}

export function lithosRuleToBlocks(rule) {
  const blocks = [];
  if (rule?.when) {
    const whenChild = lithosExprToBlock(rule.when);
    blocks.push({
      id: genBlockId('when'),
      op: 'WHEN',
      color: '#8b5cf6',
      fields: { label: 'rule guard' },
      args: ['rule guard'],
      slots: { body: whenChild ? [whenChild] : [] },
    });
  }
  if (rule?.body) {
    blocks.push(...lithosStmtToBlocks(rule.body));
  }
  return blocks;
}

export function blocksToLithosRule(ruleNode) {
  const p = ruleNode.props || {};
  const blocks = Array.isArray(ruleNode.blocks) ? ruleNode.blocks : [];
  const rule = {
    id: String(p.ruleId || ruleNode.title || 'custom-rule').trim(),
    op: String(p.op || 'Open'),
    phase: String(p.phase || 'Pre'),
    priority: Number.isFinite(Number(p.priority)) ? Number(p.priority) : 100,
  };

  // Extract WHEN guard (or top-level predicate blocks)
  const whenBlocks = blocks.filter((b) =>
    ['WHEN', 'ALL_OF', 'ANY_OF', 'NOT', 'COMPARE', 'EXISTS', 'EXPR_CALL'].includes(String(b.op || '').toUpperCase())
  );
  if (whenBlocks.length === 1) {
    const expr = blockToLithosExpr(whenBlocks[0]);
    if (expr) rule.when = expr;
  } else if (whenBlocks.length > 1) {
    const exprs = whenBlocks.map(blockToLithosExpr).filter(Boolean);
    if (exprs.length === 1) rule.when = exprs[0];
    else if (exprs.length > 1) rule.when = { all: exprs };
  }

  const body = blocksToLithosStmt(blocks);
  rule.body = body || { allow: true };
  return rule;
}

function makeRuleNode(rule, parentId, index) {
  const op = String(rule.op || 'Open');
  const phase = String(rule.phase || 'Pre');
  const priority = Number.isFinite(Number(rule.priority)) ? Number(rule.priority) : 100;
  const rid = String(rule.id || `rule-${index + 1}`);
  const isAudit = phase === 'Finally' || rule.body?.call === 'msi_emit_audit';
  const blocks = lithosRuleToBlocks(rule);
  return {
    id: `${parentId}::rule:${rid}:${index}`,
    parentId,
    level: 1,
    kind: isAudit ? 'obligation' : 'rule',
    title: rid,
    subtitle: summarizeLithosRule(rule),
    status: isAudit ? 'ACTIVE' : 'ENFORCE',
    badges: [op, phase, `P${priority}`],
    x: 64 + (index % 3) * 320,
    y: 72 + Math.floor(index / 3) * 168,
    width: 276,
    height: 122,
    inputs: [{ id: 'in', label: 'ctx', dataType: 'RequestCtx' }],
    outputs: [{ id: 'out', label: 'next', dataType: 'Effect' }],
    props: {
      ruleId: rid,
      op,
      phase,
      priority,
      effect: rule.body?.deny !== undefined ? 'DENY' : isAudit ? 'AUDIT_ONLY' : 'PERMIT',
    },
    blocks,
  };
}

/**
 * Hydrate a full 3-level PrismaGraph from LithOS /admin/policy-sets + /admin/policy/groups/bindings.
 */
export function lithosToPrismaGraph({
  policySets = [],
  bindings = [],
  serverGroups = ['default'],
  zone = 'default',
} = {}) {
  const nodes = [];
  const edges = [];
  const subscribed = new Set(serverGroups || ['default']);
  const groupNodeMap = new Map();

  const ensureGroupNode = (groupName) => {
    const clean = String(groupName || 'default').trim() || 'default';
    if (groupNodeMap.has(clean)) return groupNodeMap.get(clean);
    const idx = groupNodeMap.size;
    const gnode = {
      id: `grp:${clean}`,
      parentId: null,
      level: 0,
      kind: 'policy_group',
      title: clean,
      subtitle: subscribed.has(clean) ? 'Subscribed on server' : 'Enclave / custom group',
      status: subscribed.has(clean) ? 'SUBSCRIBED' : 'ENCLAVE',
      badges: ['GROUP', subscribed.has(clean) ? 'SERVER' : 'ENCLAVE'],
      x: 520,
      y: 72 + idx * 168,
      width: 248,
      height: 118,
      inputs: [{ id: 'in', label: 'policy_sets', dataType: 'PolicySet' }],
      outputs: [{ id: 'out', label: 'decision', dataType: 'Effect' }],
      props: {
        groupName: clean,
        subscribed: subscribed.has(clean),
      },
      blocks: [],
    };
    groupNodeMap.set(clean, gnode);
    nodes.push(gnode);
    return gnode;
  };

  let setIdx = 0;
  for (const s of policySets || []) {
    if (s.status === 'deprecated') continue;
    const rulesArr = Array.isArray(s.rules) ? s.rules : [];
    const name = String(s.name || `set_${setIdx + 1}`);
    const version = String(s.version || '2026.1');
    const setId = `ps:${name}@${version}`;
    const setNode = {
      id: setId,
      parentId: null,
      level: 0,
      kind: 'policy_set',
      title: `${name}@${version}`,
      subtitle: `${rulesArr.length} rule${rulesArr.length === 1 ? '' : 's'} · double-click to edit rules`,
      status: (s.status || 'published').toUpperCase(),
      badges: [(s.status || 'published').toUpperCase(), `${rulesArr.length} RULES`],
      x: 72,
      y: 72 + setIdx * 168,
      width: 272,
      height: 122,
      inputs: [{ id: 'in', label: 'request', dataType: 'RequestCtx' }],
      outputs: [{ id: 'out', label: 'bind_group', dataType: 'PolicySet' }],
      props: {
        name,
        version,
        parent_version: s.parent_version || '',
        author: s.author || 'admin',
        published: true,
      },
      blocks: [],
    };
    nodes.push(setNode);

    // L1 rules sorted by priority
    const sortedRules = [...rulesArr].sort((a, b) => Number(a.priority ?? 100) - Number(b.priority ?? 100));
    let prevRuleId = null;
    sortedRules.forEach((r, rIdx) => {
      const rNode = makeRuleNode(r, setId, rIdx);
      nodes.push(rNode);
      if (prevRuleId) {
        edges.push({
          id: `flow:${prevRuleId}->${rNode.id}`,
          source: prevRuleId,
          sourcePort: 'out',
          target: rNode.id,
          targetPort: 'in',
          label: `P${rNode.props.priority}`,
          kind: 'flow',
        });
      }
      prevRuleId = rNode.id;
    });

    for (const b of bindings || []) {
      if (b.name === name && b.version === version) {
        const gNode = ensureGroupNode(b.group || 'default');
        const mode = b.mode === 'shadow' ? 'shadow' : 'enforcing';
        edges.push({
          id: `bind:${setId}->${gNode.id}`,
          source: setId,
          sourcePort: 'out',
          target: gNode.id,
          targetPort: 'in',
          label: mode === 'shadow' ? 'SHADOW' : 'ENFORCING',
          kind: mode,
        });
      }
    }
    setIdx++;
  }

  return new PrismaGraph({
    schemaVersion: 1,
    lens: 'lithos-pep',
    title: `LithOS PEP · zone:${zone}`,
    meta: { zone },
    nodes,
    edges,
  });
}

/**
 * Append a LithOS catalog template or published PolicySet onto an existing PrismaGraph.
 * Returns the newly created PolicySet node ID.
 */
export function appendCatalogBundleToGraph(
  graph,
  { name, version, rules = [], targetGroup = 'default', isPublished = false, serverGroups = ['default'] }
) {
  const existingSets = graph.getChildren(null).filter((n) => n.kind === 'policy_set');
  const nextVer = isPublished ? bumpPolicyVersion(version) : String(version || '2026.1');
  const parentVer = isPublished ? String(version || '') : '';
  let setId = `ps:${name}@${nextVer}`;
  let suffix = 1;
  while (graph.nodes.has(setId)) {
    setId = `ps:${name}@${nextVer}_${suffix++}`;
  }

  const yPos = 72 + existingSets.length * 168;
  graph.addNode({
    id: setId,
    parentId: null,
    level: 0,
    kind: 'policy_set',
    title: `${name}@${nextVer}`,
    subtitle: `draft · ${rules.length} rule${rules.length === 1 ? '' : 's'}${parentVer ? ` · parent ${parentVer}` : ''}`,
    status: 'DRAFT',
    badges: ['DRAFT', `${rules.length} RULES`],
    x: 72,
    y: yPos,
    width: 272,
    height: 122,
    inputs: [{ id: 'in', label: 'request', dataType: 'RequestCtx' }],
    outputs: [{ id: 'out', label: 'bind_group', dataType: 'PolicySet' }],
    props: {
      name,
      version: nextVer,
      parent_version: parentVer,
      author: 'admin',
      published: false,
    },
    blocks: [],
  });

  const sortedRules = [...rules].sort((a, b) => Number(a.priority ?? 100) - Number(b.priority ?? 100));
  let prevRuleId = null;
  sortedRules.forEach((r, idx) => {
    const rNode = makeRuleNode(r, setId, idx);
    graph.addNode(rNode);
    if (prevRuleId) {
      graph.addEdge({
        id: `flow:${prevRuleId}->${rNode.id}`,
        source: prevRuleId,
        sourcePort: 'out',
        target: rNode.id,
        targetPort: 'in',
        label: `P${rNode.props.priority}`,
        kind: 'flow',
      });
    }
    prevRuleId = rNode.id;
  });

  if (targetGroup) {
    let gNode = graph.getChildren(null).find(
      (n) => n.kind === 'policy_group' && (n.props?.groupName === targetGroup || n.title === targetGroup)
    );
    if (!gNode) {
      const existingGroups = graph.getChildren(null).filter((n) => n.kind === 'policy_group');
      const isSub = (serverGroups || []).includes(targetGroup);
      gNode = graph.addNode({
        id: `grp:${targetGroup}_${Date.now().toString(36)}`,
        parentId: null,
        level: 0,
        kind: 'policy_group',
        title: targetGroup,
        subtitle: isSub ? 'Subscribed on server' : 'Enclave / custom group',
        status: isSub ? 'SUBSCRIBED' : 'ENCLAVE',
        badges: ['GROUP', isSub ? 'SERVER' : 'ENCLAVE'],
        x: 520,
        y: 72 + existingGroups.length * 168,
        width: 248,
        height: 118,
        inputs: [{ id: 'in', label: 'policy_sets', dataType: 'PolicySet' }],
        outputs: [{ id: 'out', label: 'decision', dataType: 'Effect' }],
        props: { groupName: targetGroup, subscribed: isSub },
        blocks: [],
      });
    }
    graph.addEdge({
      id: `bind:${setId}->${gNode.id}`,
      source: setId,
      sourcePort: 'out',
      target: gNode.id,
      targetPort: 'in',
      label: 'ENFORCING',
      kind: 'enforcing',
    });
  }

  return setId;
}

/**
 * Compile a PrismaGraph (lithos-pep lens) back into exact LithOS API payloads
 * for /admin/policy-sets, /admin/policy-sets/validate, /admin/policy-sets/verify,
 * and /admin/policy/groups/activate.
 */
export function prismaGraphToLithosPayloads(graph) {
  const policySets = [];
  const bindings = [];
  if (!graph) return { policySets, bindings };

  const setNodes = graph.getChildren(null).filter((n) => n.kind === 'policy_set');
  for (const sn of setNodes) {
    const p = sn.props || {};
    const name = String(p.name || sn.title.split('@')[0] || 'policy_set').trim();
    const version = String(p.version || sn.title.split('@')[1] || '2026.1').trim();
    const childRules = graph
      .getChildren(sn.id)
      .filter((n) => n.kind === 'rule' || n.kind === 'obligation')
      .map(blocksToLithosRule)
      .sort((a, b) => a.priority - b.priority);

    policySets.push({
      nodeId: sn.id,
      name,
      version,
      parent_version: p.parent_version || '',
      author: p.author || 'admin',
      published: Boolean(p.published),
      rules: childRules,
    });

    for (const e of graph.edges.values()) {
      if (e.source === sn.id) {
        const gn = graph.getNode(e.target);
        if (gn && gn.kind === 'policy_group') {
          bindings.push({
            edgeId: e.id,
            group: String(gn.props?.groupName || gn.title || 'default').trim(),
            name,
            version,
            mode: e.kind === 'shadow' || String(e.label).toUpperCase() === 'SHADOW' ? 'shadow' : 'enforcing',
          });
        }
      }
    }
  }
  return { policySets, bindings };
}

/**
 * Map a LithOS Z3 /admin/policy-sets/verify JSON response onto Prisma diagnostic banners
 * and node statuses.
 */
export function mapLithosVerifyDiagnostics(verifyResp, setNodeId, graph) {
  const diagnostics = [];
  if (!verifyResp || typeof verifyResp !== 'object') return diagnostics;

  const setNode = graph?.getNode(setNodeId);
  const childRules = graph ? graph.getChildren(setNodeId) : [];
  const ruleById = new Map(childRules.map((r) => [r.props?.ruleId || r.title, r]));

  for (const f of verifyResp.findings || []) {
    const targetRule = ruleById.get(f.rule_id);
    const kindStr = String(f.kind || 'Z3_FINDING');
    diagnostics.push({
      code: kindStr.toUpperCase(),
      severity: ['dead_rule', 'shadowed_rule', 'shadowed', 'dead'].includes(kindStr.toLowerCase()) ? 'warning' : 'error',
      module: setNode?.title || setNodeId,
      nodeId: targetRule?.id || setNodeId,
      message: `${f.rule_id ? `[${f.rule_id}] ` : ''}${f.detail || f.message || kindStr}${f.shadowed_by ? ` (shadowed by ${f.shadowed_by})` : ''}`,
    });
  }

  const mono = verifyResp.monotonic_tightening;
  if (mono && mono.checked && mono.status !== 'proven') {
    diagnostics.push({
      code: 'MONOTONIC_REGRESSION',
      severity: 'error',
      module: setNode?.title || setNodeId,
      nodeId: setNodeId,
      message: mono.message || 'Candidate policy relaxes baseline restrictions',
    });
  }

  for (const inv of verifyResp.invariants || []) {
    if (inv.status !== 'proven') {
      diagnostics.push({
        code: `INVARIANT_${String(inv.name || 'FAIL').toUpperCase()}`,
        severity: 'error',
        module: setNode?.title || setNodeId,
        nodeId: setNodeId,
        message: inv.message || `Invariant ${inv.name} failed`,
      });
    }
  }

  return diagnostics;
}
