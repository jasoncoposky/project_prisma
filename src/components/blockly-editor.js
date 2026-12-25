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

export function createBlockTemplate(opKind) {
  const op = String(opKind || 'LET').toUpperCase();
  switch (op) {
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

function renderBlockList(blocks, { parentBlockId, slotName, selectedBlockId, diagByPath, depth }) {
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
    });
    html += renderDropSlot(parentBlockId, slotName, i + 1);
  }
  return html;
}

function renderSingleBlock(b, { parentBlockId, slotName, index, siblingCount, selectedBlockId, diagByPath, depth }) {
  const op = String(b.op || 'RAW').toUpperCase();
  const isContainer = Boolean(b.slots);
  const isSelected = b.id === selectedBlockId;
  const diags = b.jsonPath && diagByPath.has(b.jsonPath) ? diagByPath.get(b.jsonPath) : [];
  const hasErr = diags.length > 0;
  const accent = b.color || '#38bdf8';

  const toolbarHtml = `
    <div class="blk-actions" aria-label="Block actions">
      <button type="button" class="blk-act" data-blk-act="up" data-block-id="${esc(b.id)}" ${index === 0 ? 'disabled' : ''} title="Move up (Alt+↑)">↑</button>
      <button type="button" class="blk-act" data-blk-act="down" data-block-id="${esc(b.id)}" ${index >= siblingCount - 1 ? 'disabled' : ''} title="Move down (Alt+↓)">↓</button>
      <button type="button" class="blk-act" data-blk-act="dup" data-block-id="${esc(b.id)}" title="Duplicate (Ctrl+D)">⧉</button>
      <button type="button" class="blk-act" data-blk-act="wrap-if" data-block-id="${esc(b.id)}" title="Wrap in IF">IF</button>
      <button type="button" class="blk-act" data-blk-act="wrap-while" data-block-id="${esc(b.id)}" title="Wrap in WHILE">↻</button>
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
    if (op === 'IF' && b.slots.then) {
      bodyHtml = `
        <div class="cblock-branch">
          <div class="cblock-branch-label">THEN</div>
          <div class="cblock-rail">
            <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="then">
              ${renderBlockList(b.slots.then, { parentBlockId: b.id, slotName: 'then', selectedBlockId, diagByPath, depth: depth + 1 })}
              ${renderScopeAddButton(b.id, 'then', 'THEN')}
            </div>
          </div>
        </div>
        <div class="cblock-branch">
          <div class="cblock-branch-label branch-else">ELSE</div>
          <div class="cblock-rail">
            <div class="cblock-children" data-parent-block="${esc(b.id)}" data-slot="else">
              ${renderBlockList(b.slots.else || [], { parentBlockId: b.id, slotName: 'else', selectedBlockId, diagByPath, depth: depth + 1 })}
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
                ${renderBlockList(arm.body || [], { parentBlockId: b.id, slotName: `arm:${arm.id}`, selectedBlockId, diagByPath, depth: depth + 1 })}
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
            ${renderBlockList(b.slots.body || [], { parentBlockId: b.id, slotName: 'body', selectedBlockId, diagByPath, depth: depth + 1 })}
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

  const p = scopeNode.props || {};
  const params = Array.isArray(p.params) ? p.params : [];
  const sigText = params.length > 0 || p.retType
    ? `fn ${scopeNode.title}(${params.map((x) => `${x.name}: ${x.type}`).join(', ')}) -> ${p.retType || 'void'}`
    : `${scopeNode.title}${scopeNode.subtitle ? ` — ${scopeNode.subtitle}` : ''}`;

  const effects = Array.isArray(p.effects) ? p.effects : [];
  const reqs = Array.isArray(p.requires) ? p.requires : [];
  const enss = Array.isArray(p.ensures) ? p.ensures : [];
  const dec = p.decreases || '';

  const isTelos = lens?.id === 'telos-workspace';
  const ribbonChips = [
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
    scopeNode.status === 'VERIFIED' || scopeNode.status === 'PROVEN'
      ? 'verified'
      : scopeNode.status === 'ERROR' || scopeNode.status === 'FAILED'
        ? 'error'
        : 'idle';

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
            <button type="button" class="ribbon-btn" data-blockly-zoom-up>↑ Back to Module</button>
          </div>
        </div>
        <div class="contract-chips">${ribbonChips}</div>
      </div>

      <div class="blockly-stack" data-parent-block="" data-slot="root">
        ${
          blocks.length === 0
            ? `<div class="blockly-empty">No statements yet. Drag a block from the left palette or click <strong>+ Add block</strong> below.</div>`
            : renderBlockList(blocks, { parentBlockId: null, slotName: 'root', selectedBlockId, diagByPath, depth: 0 })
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
