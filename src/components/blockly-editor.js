/**
 * Level-2 Nested Blockly AST Editor for <prisma-canvas>.
 *
 * Renders a pinned Contract & Proof Ribbon above true recursive C-block scope
 * containers (IF/THEN/ELSE, WHILE, MATCH/ARM, WITH_LOCK) with continuous
 * colored left scope rails, collapsible bodies, drag-and-drop insertion/reordering
 * across scopes, inline pill editing, and Z3 diagnostic banners matched by json_path.
 */

import { genBlockId, upgradeFlatBlocksToTree } from '../model/graph.js';

export const BLOCK_PALETTE = [
  {
    group: 'Bindings & Memory',
    items: [
      { op: 'LET', label: 'Let Binding', color: '#38bdf8', desc: 'Declare typed local variable' },
      { op: 'SET', label: 'Set Variable', color: '#0ea5e9', desc: 'Assign expression to variable' },
      { op: 'FIELD_SET', label: 'Field Set', color: '#14b8a6', desc: 'Mutate struct field' },
      { op: 'DEREF_SET', label: 'Deref Set', color: '#14b8a6', desc: 'Write through mut_ref' },
      { op: 'SLICE_SET', label: 'Slice Set', color: '#ec4899', desc: 'Store element at slice index' },
      { op: 'VEC_SET', label: 'Vec Set', color: '#ec4899', desc: 'Store element at vec index' },
    ],
  },
  {
    group: 'Control Flow',
    items: [
      { op: 'IF', label: 'If / Else', color: '#6366f1', desc: 'Conditional branch with THEN/ELSE scopes' },
      { op: 'WHILE', label: 'While Loop', color: '#06b6d4', desc: 'Verified loop with invariants & decreases' },
      { op: 'MATCH', label: 'Match Enum/Result', color: '#a855f7', desc: 'Exhaustive pattern match arms' },
      { op: 'RETURN', label: 'Return', color: '#10b981', desc: 'Return value or void' },
    ],
  },
  {
    group: 'Calls & Effects',
    items: [
      { op: 'CALL', label: 'Call Statement', color: '#f59e0b', desc: 'Invoke void function / side effect' },
      { op: 'WITH_LOCK', label: 'With Lock', color: '#f59e0b', desc: 'Scoped mutex guard block' },
      { op: 'RAW', label: 'Raw IR Stmt', color: '#64748b', desc: 'Raw Telos IR v10 JSON statement' },
    ],
  },
];

export const LITHOS_PEP_BLOCK_PALETTE = [
  {
    group: 'Rule Guard & Logic',
    items: [
      { op: 'WHEN', label: 'When Guard', color: '#8b5cf6', desc: 'Top-level rule trigger predicate (IF rule matches)' },
      { op: 'ALL_OF', label: 'All Of (AND)', color: '#7c3aed', desc: 'Every nested predicate must hold' },
      { op: 'ANY_OF', label: 'Any Of (OR)', color: '#6366f1', desc: 'At least one nested predicate must hold' },
      { op: 'NOT', label: 'Not (Negate)', color: '#ec4899', desc: 'Negate nested predicate' },
    ],
  },
  {
    group: 'Predicates',
    items: [
      { op: 'COMPARE', label: 'Compare Attr', color: '#0ea5e9', desc: 'Compare context attribute (eq, neq, gt, gte, lt, lte, prefix, in)' },
      { op: 'EXISTS', label: 'Attr Exists', color: '#06b6d4', desc: 'Check if AVU or request attribute exists' },
      { op: 'EXPR_CALL', label: 'Expr Call', color: '#14b8a6', desc: 'Call pure predicate function (e.g. csv_contains)' },
    ],
  },
  {
    group: 'Control Flow & PEP Actions',
    items: [
      { op: 'PEP_IF', label: 'If / Then / Else', color: '#38bdf8', desc: 'Branch policy action on predicate expression' },
      { op: 'CALL_MSI', label: 'Call Microservice', color: '#f59e0b', desc: 'Invoke LithOS MSI (audit, WORM, trash, quota, tier)' },
      { op: 'ALLOW', label: 'Allow Request', color: '#10b981', desc: 'Explicitly permit request' },
      { op: 'DENY', label: 'Deny Request', color: '#ef4444', desc: 'Fail-closed deny with reason message' },
      { op: 'BREAK_GLASS', label: 'Allow (Break-Glass)', color: '#f97316', desc: 'Emergency audited break-glass allow' },
    ],
  },
];

export function getBlockPaletteForLens(lensId) {
  if (lensId === 'lithos-pep') return LITHOS_PEP_BLOCK_PALETTE;
  return BLOCK_PALETTE;
}

export function createBlockTemplate(opKind) {
  const op = String(opKind || 'LET').toUpperCase();
  switch (op) {
    case 'WHEN':
      return {
        id: genBlockId('when'), op: 'WHEN', color: '#8b5cf6',
        fields: { label: 'rule matches' },
        args: ['rule matches'],
        slots: {
          body: [
            {
              id: genBlockId('cmp'), op: 'COMPARE', color: '#0ea5e9',
              fields: { field: 'branch.avu', key: 'phi', op: 'eq', value: 'true' },
              args: ['branch.avu(phi)', 'eq', 'true'],
              slots: null,
            },
          ],
        },
        _dirty: true,
      };
    case 'ALL_OF':
      return {
        id: genBlockId('all'), op: 'ALL_OF', color: '#7c3aed',
        fields: { label: 'AND' },
        args: ['AND'],
        slots: { body: [] },
        _dirty: true,
      };
    case 'ANY_OF':
      return {
        id: genBlockId('any'), op: 'ANY_OF', color: '#6366f1',
        fields: { label: 'OR' },
        args: ['OR'],
        slots: { body: [] },
        _dirty: true,
      };
    case 'NOT':
      return {
        id: genBlockId('not'), op: 'NOT', color: '#ec4899',
        fields: { label: 'NOT' },
        args: ['NOT'],
        slots: { body: [] },
        _dirty: true,
      };
    case 'COMPARE':
      return {
        id: genBlockId('cmp'), op: 'COMPARE', color: '#0ea5e9',
        fields: { field: 'req.bool', key: 'transport_tls', op: 'eq', value: 'true' },
        args: ['req.bool(transport_tls)', 'eq', 'true'],
        slots: null,
        _dirty: true,
      };
    case 'EXISTS':
      return {
        id: genBlockId('ex'), op: 'EXISTS', color: '#06b6d4',
        fields: { field: 'branch.avu', key: 'jurisdiction' },
        args: ['branch.avu(jurisdiction)'],
        slots: null,
        _dirty: true,
      };
    case 'EXPR_CALL':
      return {
        id: genBlockId('ecall'), op: 'EXPR_CALL', color: '#14b8a6',
        fields: { fn: 'csv_contains', field: 'principal.avu', key: 'groups', rest: 'hipaa_clinicians' },
        args: ['csv_contains', 'principal.avu(groups)', 'hipaa_clinicians'],
        slots: null,
        _dirty: true,
      };
    case 'PEP_IF':
      return {
        id: genBlockId('pif'), op: 'PEP_IF', color: '#38bdf8',
        fields: { cond: 'req.bool:transport_tls eq true' },
        args: ['req.bool:transport_tls eq true'],
        slots: {
          then: [
            { id: genBlockId('allow'), op: 'ALLOW', color: '#10b981', fields: {}, args: ['ALLOW'], slots: null },
          ],
          else: [
            { id: genBlockId('deny'), op: 'DENY', color: '#ef4444', fields: { reason: 'TLS required' }, args: ['TLS required'], slots: null },
          ],
        },
        _dirty: true,
      };
    case 'CALL_MSI':
      return {
        id: genBlockId('msi'), op: 'CALL_MSI', color: '#f59e0b',
        fields: { msi: 'msi_emit_audit', args: 'NORMAL, policy_event' },
        args: ['msi_emit_audit', 'NORMAL, policy_event'],
        slots: null,
        _dirty: true,
      };
    case 'ALLOW':
      return {
        id: genBlockId('allow'), op: 'ALLOW', color: '#10b981',
        fields: {},
        args: ['ALLOW'],
        slots: null,
        _dirty: true,
      };
    case 'DENY':
      return {
        id: genBlockId('deny'), op: 'DENY', color: '#ef4444',
        fields: { reason: 'Access denied by policy' },
        args: ['Access denied by policy'],
        slots: null,
        _dirty: true,
      };
    case 'BREAK_GLASS':
      return {
        id: genBlockId('bg'), op: 'BREAK_GLASS', color: '#f97316',
        fields: { reason: 'Emergency override' },
        args: ['BREAK_GLASS'],
        slots: null,
        _dirty: true,
      };
    case 'LET':
      return {
        id: genBlockId('let'), op: 'LET', color: '#38bdf8',
        fields: { name: 'v', type: 'i64', init: '(i64 0)' },
        args: ['v : i64', '= (i64 0)'], slots: null, _dirty: true,
      };
    case 'SET':
      return {
        id: genBlockId('set'), op: 'SET', color: '#0ea5e9',
        fields: { name: 'v', value: '(add (var v) (i64 1))' },
        args: ['v', '= (add (var v) (i64 1))'], slots: null, _dirty: true,
      };
    case 'IF':
      return {
        id: genBlockId('if'), op: 'IF', color: '#6366f1',
        fields: { cond: '(gt (var x) (i64 0))' },
        args: ['(gt (var x) (i64 0))'],
        slots: { then: [], else: [] }, _dirty: true,
      };
    case 'WHILE':
      return {
        id: genBlockId('while'), op: 'WHILE', color: '#06b6d4',
        fields: { cond: '(lt (var i) (var n))', invariants: ['(gte (var i) (i64 0))'], decreases: '(sub (var n) (var i))' },
        args: ['(lt (var i) (var n))'],
        slots: { body: [] }, _dirty: true,
      };
    case 'MATCH':
      return {
        id: genBlockId('match'), op: 'MATCH', color: '#a855f7',
        fields: { scrutinee: '(var res)' },
        args: ['(var res)'],
        slots: {
          arms: [
            { id: genBlockId('arm_ok'), tag: 'Ok', binding: 'val', body: [] },
            { id: genBlockId('arm_err'), tag: 'Err', binding: 'ec', body: [] },
          ],
        },
        _dirty: true,
      };
    case 'RETURN':
      return {
        id: genBlockId('ret'), op: 'RETURN', color: '#10b981',
        fields: { value: '(i64 0)' },
        args: ['(i64 0)'], slots: null, _dirty: true,
      };
    case 'CALL':
      return {
        id: genBlockId('call'), op: 'CALL', color: '#f59e0b',
        fields: { expr: '(call "fn:helper")' },
        args: ['(call "fn:helper")'], slots: null, _dirty: true,
      };
    case 'FIELD_SET':
      return {
        id: genBlockId('fset'), op: 'FIELD_SET', color: '#14b8a6',
        fields: { var_name: 's', field_name: 'value', value: '(i64 0)' },
        args: ['s.value', '= (i64 0)'], slots: null, _dirty: true,
      };
    case 'DEREF_SET':
      return {
        id: genBlockId('dset'), op: 'DEREF_SET', color: '#14b8a6',
        fields: { var_name: 'p', value: '(i64 0)' },
        args: ['*p', '= (i64 0)'], slots: null, _dirty: true,
      };
    case 'SLICE_SET':
      return {
        id: genBlockId('sset'), op: 'SLICE_SET', color: '#ec4899',
        fields: { var_name: 'buf', index: '(i64 0)', value: '(i64 0)' },
        args: ['buf[(i64 0)]', '= (i64 0)'], slots: null, _dirty: true,
      };
    case 'VEC_SET':
      return {
        id: genBlockId('vset'), op: 'VEC_SET', color: '#ec4899',
        fields: { vec: '(var v)', index: '(i64 0)', value: '(i64 0)' },
        args: ['(var v)[(i64 0)]', '= (i64 0)'], slots: null, _dirty: true,
      };
    case 'WITH_LOCK':
      return {
        id: genBlockId('lock'), op: 'WITH_LOCK', color: '#f59e0b',
        fields: { mutex: '(var mtx)', guard_name: 'guard', kind: 'with_lock' },
        args: ['(var mtx)', 'as guard'],
        slots: { body: [] }, _dirty: true,
      };
    default:
      return {
        id: genBlockId('raw'), op: 'RAW', color: '#64748b',
        fields: { rawJson: '{"kind":"thread_yield"}' },
        args: ['{"kind":"thread_yield"}'], slots: null, _dirty: true,
      };
  }
}

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function countBlocksRecursive(list) {
  let n = 0;
  for (const b of list || []) {
    ++n;
    if (b.slots?.then) n += countBlocksRecursive(b.slots.then);
    if (b.slots?.else) n += countBlocksRecursive(b.slots.else);
    if (b.slots?.body) n += countBlocksRecursive(b.slots.body);
    if (b.slots?.arms) {
      for (const a of b.slots.arms) n += countBlocksRecursive(a.body);
    }
  }
  return n;
}

function formatBlockSummaryPills(b) {
  const op = String(b.op || 'RAW').toUpperCase();
  const f = b.fields || {};
  const pill = (fieldKey, text, cls = '') =>
    `<button type="button" class="blk-pill ${cls}" data-inline-edit="${esc(fieldKey)}" data-block-id="${esc(b.id)}" title="Click to edit ${esc(fieldKey)}">${esc(text)}</button>`;

  switch (op) {
    case 'WHEN':
      return `<span class="blk-chip chip-inv">rule guard</span>${f.cond ? pill('cond', f.cond, 'pill-cond') : ''}`;
    case 'ALL_OF':
      return `<span class="blk-chip chip-inv">ALL (AND)</span>`;
    case 'ANY_OF':
      return `<span class="blk-chip chip-inv">ANY (OR)</span>`;
    case 'NOT':
      return `<span class="blk-chip chip-dec">NOT</span>`;
    case 'COMPARE':
      return `${pill('field', f.field || 'req.str', 'pill-ident')}<span class="blk-sep">(</span>${pill('key', f.key || '', 'pill-type')}<span class="blk-sep">)</span>${pill('op', f.op || 'eq', 'pill-cond')}${pill('value', f.value ?? '', 'pill-expr')}`;
    case 'EXISTS':
      return `${pill('field', f.field || 'branch.avu', 'pill-ident')}<span class="blk-sep">(</span>${pill('key', f.key || '', 'pill-type')}<span class="blk-sep">)</span>`;
    case 'EXPR_CALL':
      return `${pill('fn', f.fn || 'csv_contains', 'pill-ident')}<span class="blk-sep">(</span>${pill('field', f.field || 'principal.avu', 'pill-type')}<span class="blk-sep">:</span>${pill('key', f.key || '', 'pill-type')}<span class="blk-sep">,</span>${pill('rest', f.rest || '', 'pill-expr')}<span class="blk-sep">)</span>`;
    case 'PEP_IF':
      return pill('cond', f.cond || b.args?.[0] || 'all predicates hold', 'pill-cond');
    case 'CALL_MSI':
      return `${pill('msi', f.msi || 'msi_emit_audit', 'pill-ident')}<span class="blk-sep">(</span>${pill('args', f.args ?? '', 'pill-expr')}<span class="blk-sep">)</span>`;
    case 'ALLOW':
      return `<span class="blk-chip chip-inv">PERMIT REQUEST</span>`;
    case 'DENY':
      return `${pill('reason', f.reason || b.args?.[0] || 'Access denied', 'pill-expr')}`;
    case 'BREAK_GLASS':
      return `<span class="blk-chip chip-dec">BREAK-GLASS ALLOW</span>${f.reason ? pill('reason', f.reason, 'pill-expr') : ''}`;
    case 'LET': {
      let name = f.name;
      let type = f.type;
      let init = f.init;
      if (!name && b.args?.[0]) {
        const m = String(b.args[0]).match(/^\s*([^:\s]+)\s*:\s*(.+?)\s*$/);
        if (m) { name = m[1]; type = type || m[2]; }
        else name = String(b.args[0]).trim();
      }
      if (!init && b.args?.[1]) {
        init = String(b.args[1]).replace(/^\s*=\s*/, '').trim();
      }
      return `${pill('name', name || 'v', 'pill-ident')}<span class="blk-sep">:</span>${pill('type', type || 'i64', 'pill-type')}<span class="blk-sep">=</span>${pill('init', init || '(i64 0)', 'pill-expr')}`;
    }
    case 'SET': {
      const name = f.name || (b.args?.[0] ? String(b.args[0]).trim() : 'x');
      const val = f.value || (b.args?.[1] ? String(b.args[1]).replace(/^\s*=\s*/, '').trim() : '(i64 0)');
      return `${pill('name', name, 'pill-ident')}<span class="blk-sep">=</span>${pill('value', val, 'pill-expr')}`;
    }
    case 'IF':
      return pill('cond', f.cond || b.args?.[0] || '(bool true)', 'pill-cond');
    case 'WHILE': {
      const invCount = Array.isArray(f.invariants) ? f.invariants.length : 0;
      const decHtml = f.decreases ? `<span class="blk-chip chip-dec">decreases ${esc(f.decreases)}</span>` : '';
      const invHtml = invCount > 0 ? `<span class="blk-chip chip-inv">inv ×${invCount}</span>` : '';
      return `${pill('cond', f.cond || b.args?.[0] || '(bool false)', 'pill-cond')}${invHtml}${decHtml}`;
    }
    case 'MATCH':
      return pill('scrutinee', f.scrutinee || b.args?.[0] || '(var x)', 'pill-cond');
    case 'RETURN':
    case 'RET':
      return pill('value', f.value || b.args?.[0] || 'void', 'pill-expr');
    case 'CALL':
      return pill('expr', f.expr || b.args?.[0] || '(call "fn:noop")', 'pill-expr');
    case 'FIELD_SET':
      return `${pill('var_name', f.var_name || 's', 'pill-ident')}<span class="blk-sep">.</span>${pill('field_name', f.field_name || 'field', 'pill-ident')}<span class="blk-sep">=</span>${pill('value', f.value || '(i64 0)', 'pill-expr')}`;
    case 'DEREF_SET':
      return `<span class="blk-sep">*</span>${pill('var_name', f.var_name || 'p', 'pill-ident')}<span class="blk-sep">=</span>${pill('value', f.value || '(i64 0)', 'pill-expr')}`;
    case 'SLICE_SET':
      return `${pill('var_name', f.var_name || 'buf', 'pill-ident')}<span class="blk-sep">[</span>${pill('index', f.index || '(i64 0)', 'pill-expr')}<span class="blk-sep">] =</span>${pill('value', f.value || '(i64 0)', 'pill-expr')}`;
    case 'VEC_SET':
      return `${pill('vec', f.vec || '(var v)', 'pill-expr')}<span class="blk-sep">[</span>${pill('index', f.index || '(i64 0)', 'pill-expr')}<span class="blk-sep">] =</span>${pill('value', f.value || '(i64 0)', 'pill-expr')}`;
    case 'WITH_LOCK':
    case 'WITH_READ_LOCK':
    case 'WITH_WRITE_LOCK':
      return `${pill('mutex', f.mutex || '(var mtx)', 'pill-expr')}<span class="blk-sep">as</span>${pill('guard_name', f.guard_name || 'guard', 'pill-ident')}`;
    default:
      return (b.args || []).map((a) => `<span class="blk-arg">${esc(a)}</span>`).join('');
  }
}

function renderDropSlot(parentBlockId, slotName, index) {
  return `<div class="drop-slot" data-parent-block="${esc(parentBlockId || '')}" data-slot="${esc(slotName)}" data-index="${index}"></div>`;
}

function renderScopeAddButton(parentBlockId, slotName, label) {
  return `
    <div class="scope-add-row">
      <button type="button" class="scope-add-btn" data-scope-add="${esc(parentBlockId || '')}" data-slot="${esc(slotName)}">
        + Add block${label ? ` to ${esc(label)}` : ''}
      </button>
    </div>
  `;
}

function renderBlockList(blocks, { parentBlockId, slotName, selectedBlockId, diagByPath, depth, lensId }) {
  let html = renderDropSlot(parentBlockId, slotName, 0);
  for (let i = 0; i < blocks.length; ++i) {
    html += renderSingleBlock(blocks[i], {
      parentBlockId,
      slotName,
      index: i,
      siblingCount: blocks.length,
      selectedBlockId,
      diagByPath,
      depth,
      lensId,
    });
    html += renderDropSlot(parentBlockId, slotName, i + 1);
  }
  return html;
}

function renderSingleBlock(b, { parentBlockId, slotName, index, siblingCount, selectedBlockId, diagByPath, depth, lensId }) {
  const op = String(b.op || 'RAW').toUpperCase();
  const isContainer = Boolean(b.slots);
  const isSelected = b.id === selectedBlockId;
  const diags = b.jsonPath && diagByPath.has(b.jsonPath) ? diagByPath.get(b.jsonPath) : [];
  const hasErr = diags.length > 0;
  const accent = b.color || '#38bdf8';
  const isLithos = lensId === 'lithos-pep';

  const toolbarHtml = `
    <div class="blk-actions" aria-label="Block actions">
      <button type="button" class="blk-act" data-blk-act="up" data-block-id="${esc(b.id)}" ${index === 0 ? 'disabled' : ''} title="Move up (Alt+↑)">↑</button>
      <button type="button" class="blk-act" data-blk-act="down" data-block-id="${esc(b.id)}" ${index >= siblingCount - 1 ? 'disabled' : ''} title="Move down (Alt+↓)">↓</button>
      <button type="button" class="blk-act" data-blk-act="dup" data-block-id="${esc(b.id)}" title="Duplicate (Ctrl+D)">⧉</button>
      <button type="button" class="blk-act" data-blk-act="${isLithos ? 'wrap-pep-if' : 'wrap-if'}" data-block-id="${esc(b.id)}" title="Wrap in IF">IF</button>
      ${isLithos ? '' : `<button type="button" class="blk-act" data-blk-act="wrap-while" data-block-id="${esc(b.id)}" title="Wrap in WHILE">↻</button>`}
      <button type="button" class="blk-act danger" data-blk-act="del" data-block-id="${esc(b.id)}" title="Delete (Del)">×</button>
    </div>
  `;

  const diagHtml = diags
    .map(
      (d) => `<div class="block-diag-banner"><strong>${esc(d.code || 'Diagnostic')}</strong>: ${esc(d.message || '')}</div>`
    )
    .join('');

  if (!isContainer) {
    return `
      <div class="cblock cblock-leaf ${isSelected ? 'selected' : ''} ${hasErr ? 'has-diag' : ''}"
           data-block-id="${esc(b.id)}" data-op="${esc(op)}" data-depth="${depth}"
           data-parent-block="${esc(parentBlockId || '')}" data-slot="${esc(slotName)}" data-index="${index}"
           draggable="true" style="--cblock-accent:${esc(accent)}">
        <div class="cblock-head">
          <span class="blk-grip" title="Drag to reorder or nest">⋮⋮</span>
          <span class="blk-op">${esc(op)}</span>
          <div class="blk-pills">${formatBlockSummaryPills(b)}</div>
          ${toolbarHtml}
        </div>
        ${diagHtml}
      </div>
    `;
  }

  // Container C-Block (IF, WHILE, MATCH, WITH_LOCK, etc.)
  const childCount =
    countBlocksRecursive(b.slots.then) +
    countBlocksRecursive(b.slots.else) +
    countBlocksRecursive(b.slots.body) +
    (b.slots.arms ? b.slots.arms.reduce((s, a) => s + countBlocksRecursive(a.body), 0) : 0);

  let bodyHtml = '';
  if (!b.collapsed) {
    if ((op === 'IF' || op === 'PEP_IF') && b.slots.then) {
      bodyHtml = `
        <div class="cblock-branch">
          <div class="cblock-branch-label">THEN</div>
          <div class="cblock-rail">
            <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="then">
              ${renderBlockList(b.slots.then, { parentBlockId: b.id, slotName: 'then', selectedBlockId, diagByPath, depth: depth + 1, lensId })}
              ${renderScopeAddButton(b.id, 'then', 'THEN')}
            </div>
          </div>
        </div>
        <div class="cblock-branch">
          <div class="cblock-branch-label branch-else">ELSE</div>
          <div class="cblock-rail">
            <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="else">
              ${renderBlockList(b.slots.else || [], { parentBlockId: b.id, slotName: 'else', selectedBlockId, diagByPath, depth: depth + 1, lensId })}
              ${renderScopeAddButton(b.id, 'else', 'ELSE')}
            </div>
          </div>
        </div>
      `;
    } else if (op === 'MATCH' && Array.isArray(b.slots.arms)) {
      bodyHtml = b.slots.arms
        .map(
          (arm) => `
          <div class="cblock-branch">
            <div class="cblock-branch-label branch-arm">ARM ${esc(arm.tag)}(${esc(arm.binding || '_')})</div>
            <div class="cblock-rail">
              <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="arm:${esc(arm.id)}">
                ${renderBlockList(arm.body || [], { parentBlockId: b.id, slotName: `arm:${arm.id}`, selectedBlockId, diagByPath, depth: depth + 1, lensId })}
                ${renderScopeAddButton(b.id, `arm:${arm.id}`, arm.tag)}
              </div>
            </div>
          </div>
        `
        )
        .join('');
    } else {
      bodyHtml = `
        <div class="cblock-rail">
          <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="body">
            ${renderBlockList(b.slots.body || [], { parentBlockId: b.id, slotName: 'body', selectedBlockId, diagByPath, depth: depth + 1, lensId })}
            ${renderScopeAddButton(b.id, 'body', op)}
          </div>
        </div>
      `;
    }
  }

  return `
    <div class="cblock cblock-container ${isSelected ? 'selected' : ''} ${hasErr ? 'has-diag' : ''}"
         data-block-id="${esc(b.id)}" data-op="${esc(op)}" data-depth="${depth}"
         data-collapsed="${b.collapsed ? 'true' : 'false'}"
         data-parent-block="${esc(parentBlockId || '')}" data-slot="${esc(slotName)}" data-index="${index}"
         draggable="true" style="--cblock-accent:${esc(accent)}">
      <div class="cblock-head">
        <span class="blk-grip" title="Drag to reorder or nest">⋮⋮</span>
        <button type="button" class="blk-collapse" data-toggle-collapse="${esc(b.id)}" aria-expanded="${b.collapsed ? 'false' : 'true'}" title="Collapse / expand scope">
          ${b.collapsed ? '▸' : '▾'}
        </button>
        <span class="blk-op">${esc(op)}</span>
        <div class="blk-pills">${formatBlockSummaryPills(b)}</div>
        ${b.collapsed ? `<span class="blk-collapsed-pill">{ ${childCount} block${childCount === 1 ? '' : 's'} }</span>` : ''}
        ${toolbarHtml}
      </div>
      ${diagHtml}
      ${bodyHtml}
      ${!b.collapsed ? `<div class="cblock-foot"></div>` : ''}
    </div>
  `;
}

export function renderBlocklyEditorHtml({
  scopeNode,
  lens,
  selectedBlockId = null,
  diagnostics = [],
}) {
  const blocks = upgradeFlatBlocksToTree(scopeNode.blocks || []);
  const diagByPath = new Map();
  for (const d of diagnostics || []) {
    const jp = d?.json_path || '';
    if (!jp) continue;
    if (!diagByPath.has(jp)) diagByPath.set(jp, []);
    diagByPath.get(jp).push(d);
  }

  const isTelos = lens?.id === 'telos-workspace';
  const isLithos = lens?.id === 'lithos-pep';
  const p = scopeNode.props || {};
  const params = Array.isArray(p.params) ? p.params : [];
  const sigText = isLithos
    ? `rule ${p.ruleId || scopeNode.title} · ON ${p.op || 'Open'} (${p.phase || 'Pre'}) · P${p.priority ?? 100}`
    : params.length > 0 || p.retType
      ? `fn ${scopeNode.title}(${params.map((x) => `${x.name}: ${x.type}`).join(', ')}) -> ${p.retType || 'void'}`
      : `${scopeNode.title}${scopeNode.subtitle ? ` — ${scopeNode.subtitle}` : ''}`;

  const effects = Array.isArray(p.effects) ? p.effects : [];
  const reqs = Array.isArray(p.requires) ? p.requires : [];
  const enss = Array.isArray(p.ensures) ? p.ensures : [];
  const dec = p.decreases || '';

  const ribbonChips = isLithos
    ? [
        `<span class="ribbon-chip chip-eff">op: ${esc(p.op || 'Open')}</span>`,
        `<span class="ribbon-chip chip-req">phase: ${esc(p.phase || 'Pre')}</span>`,
        `<span class="ribbon-chip chip-ens">priority: ${esc(p.priority ?? 100)}</span>`,
      ].join('')
    : [
        ...(effects.length > 0
          ? effects.map((e) => `<span class="ribbon-chip chip-eff">${esc(e)}</span>`)
          : isTelos
            ? ['<span class="ribbon-chip chip-pure">pure</span>']
            : []),
        ...reqs.map((r) => `<span class="ribbon-chip chip-req">requires ${esc(r)}</span>`),
        ...enss.map((e) => `<span class="ribbon-chip chip-ens">ensures ${esc(e)}</span>`),
        ...(dec ? [`<span class="ribbon-chip chip-dec">decreases ${esc(dec)}</span>`] : []),
      ].join('');

  const statusTone =
    scopeNode.status === 'VERIFIED' || scopeNode.status === 'PROVEN' || scopeNode.status === 'ENFORCE'
      ? 'verified'
      : scopeNode.status === 'ERROR' || scopeNode.status === 'FAILED'
        ? 'error'
        : 'idle';

  const backLabel = isLithos ? '↑ Back to PolicySet' : isTelos ? '↑ Back to Module' : '↑ Back Up';

  return `
    <div class="blockly-shell" data-scope-node="${esc(scopeNode.id)}">
      <div class="contract-ribbon">
        <div class="contract-ribbon-top">
          <div class="contract-sig-wrap">
            <span class="contract-kind-pill" style="background:${esc(lens?.accent || '#6366f1')}22;color:${esc(lens?.accent || '#6366f1')};border-color:${esc(lens?.accent || '#6366f1')}55">L2 AST</span>
            <code class="contract-sig">${esc(sigText)}</code>
          </div>
          <div class="contract-ribbon-actions">
            <span class="contract-status" data-tone="${statusTone}">${esc(scopeNode.status || 'DRAFT')}</span>
            <button type="button" class="ribbon-btn" data-blockly-zoom-up>${backLabel}</button>
          </div>
        </div>
        <div class="contract-chips">${ribbonChips}</div>
      </div>

      <div class="blockly-stack" data-parent-block="" data-slot="root">
        ${
          blocks.length === 0
            ? `<div class="blockly-empty">No statements yet. Click <strong>+ Add block</strong> below or press <strong>Ctrl+K</strong> to add rule blocks.</div>`
            : renderBlockList(blocks, { parentBlockId: null, slotName: 'root', selectedBlockId, diagByPath, depth: 0, lensId: lens?.id })
        }
        ${renderScopeAddButton('', 'root', '')}
      </div>
    </div>
  `;
}

export function wireBlocklyEditorEvents(
  container,
  { graph, scopeNodeId, onSelectBlock, onMutate, onZoomUp, onShowQuickPicker }
) {
  if (!container) return;

  // Back to Module
  container.querySelector('[data-blockly-zoom-up]')?.addEventListener('click', () => {
    onZoomUp?.();
  });

  // Collapse / expand containers
  container.querySelectorAll('[data-toggle-collapse]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const blkId = btn.dataset.toggleCollapse;
      graph.toggleBlockCollapsed(scopeNodeId, blkId);
      onMutate?.('toggle-collapse', { reselectBlock: blkId });
    });
  });

  // Block selection on click
  container.querySelectorAll('.cblock').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      e.stopPropagation();
      onSelectBlock?.(el.dataset.blockId);
    });
  });

  // Inline pill editing
  container.querySelectorAll('[data-inline-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const blkId = btn.dataset.blockId;
      const fieldKey = btn.dataset.inlineEdit;
      const blk = graph.findBlock(scopeNodeId, blkId);
      if (!blk) return;
      onSelectBlock?.(blkId);

      const curVal = blk.fields?.[fieldKey] ?? '';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'blk-inline-input';
      input.value = String(curVal);
      input.size = Math.max(8, Math.min(48, String(curVal).length + 3));
      btn.replaceWith(input);
      input.focus();
      input.select();

      let committed = false;
      const commit = () => {
        if (committed) return;
        committed = true;
        const nextVal = input.value;
        if (nextVal !== String(curVal)) {
          graph.updateBlock(scopeNodeId, blkId, { fields: { [fieldKey]: nextVal } });
          onMutate?.('edit-block', { reselectBlock: blkId });
        } else {
          onMutate?.('cancel-inline', { reselectBlock: blkId });
        }
      };
      input.addEventListener('keydown', (ke) => {
        ke.stopPropagation();
        if (ke.key === 'Enter') {
          ke.preventDefault();
          commit();
        } else if (ke.key === 'Escape') {
          committed = true;
          onMutate?.('cancel-inline', { reselectBlock: blkId });
        }
      });
      input.addEventListener('blur', commit);
    });
  });

  // Hover/focus action toolbar (up, down, dup, wrap-if, wrap-while, del)
  container.querySelectorAll('[data-blk-act]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.dataset.blkAct;
      const blkId = btn.dataset.blockId;
      const blkEl = btn.closest('.cblock');
      const parentBlockId = blkEl?.dataset.parentBlock || null;
      const slot = blkEl?.dataset.slot || 'root';
      const idx = Number.parseInt(blkEl?.dataset.index || '0', 10);

      if (act === 'up' && idx > 0) {
        graph.moveBlock(scopeNodeId, blkId, { parentBlockId, slot, index: idx - 1 });
        onMutate?.('move-block', { reselectBlock: blkId });
      } else if (act === 'down') {
        graph.moveBlock(scopeNodeId, blkId, { parentBlockId, slot, index: idx + 2 });
        onMutate?.('move-block', { reselectBlock: blkId });
      } else if (act === 'dup') {
        const copy = graph.duplicateBlock(scopeNodeId, blkId);
        onMutate?.('duplicate-block', { reselectBlock: copy?.id || blkId });
      } else if (act === 'wrap-if') {
        const w = graph.wrapBlock(scopeNodeId, blkId, 'IF');
        onMutate?.('wrap-block', { reselectBlock: w.id });
      } else if (act === 'wrap-pep-if') {
        const w = graph.wrapBlock(scopeNodeId, blkId, 'PEP_IF');
        onMutate?.('wrap-block', { reselectBlock: w.id });
      } else if (act === 'wrap-while') {
        const w = graph.wrapBlock(scopeNodeId, blkId, 'WHILE');
        onMutate?.('wrap-block', { reselectBlock: w.id });
      } else if (act === 'del') {
        graph.removeBlock(scopeNodeId, blkId);
        onMutate?.('remove-block', { reselectBlock: null });
      }
    });
  });

  // "+ Add block" button inside each scope
  container.querySelectorAll('[data-scope-add]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const parentBlockId = btn.dataset.scopeAdd || null;
      const slot = btn.dataset.slot || 'root';
      const rect = btn.getBoundingClientRect();
      onShowQuickPicker?.({
        x: rect.left,
        y: rect.bottom + 4,
        parentBlockId,
        slot,
      });
    });
  });

  // Drag & Drop (reordering existing blocks OR dropping new statements from Palette)
  let draggedBlockId = null;
  container.querySelectorAll('.cblock[draggable="true"]').forEach((el) => {
    el.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      draggedBlockId = el.dataset.blockId;
      el.classList.add('dragging');
      e.dataTransfer?.setData('application/x-prisma-block-id', draggedBlockId);
      e.dataTransfer?.setData('text/plain', draggedBlockId);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('dragging');
      draggedBlockId = null;
      container.querySelectorAll('.drop-slot.active').forEach((s) => s.classList.remove('active'));
    });
  });

  container.querySelectorAll('.drop-slot').forEach((slotEl) => {
    slotEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      slotEl.classList.add('active');
    });
    slotEl.addEventListener('dragleave', () => {
      slotEl.classList.remove('active');
    });
    slotEl.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      slotEl.classList.remove('active');

      const parentBlockId = slotEl.dataset.parentBlock || null;
      const slot = slotEl.dataset.slot || 'root';
      const index = Number.parseInt(slotEl.dataset.index || '-1', 10);

      const paletteOp = e.dataTransfer?.getData('application/x-prisma-block-op');
      if (paletteOp) {
        const tmpl = createBlockTemplate(paletteOp);
        const inserted = graph.insertBlock(scopeNodeId, tmpl, { parentBlockId, slot, index });
        onMutate?.('insert-block', { reselectBlock: inserted.id });
        return;
      }

      const moveId = draggedBlockId || e.dataTransfer?.getData('application/x-prisma-block-id');
      if (moveId) {
        if (graph.moveBlock(scopeNodeId, moveId, { parentBlockId, slot, index })) {
          onMutate?.('move-block', { reselectBlock: moveId });
        }
      }
    });
  });
}
