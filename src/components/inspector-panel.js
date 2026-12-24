/**
 * Adaptive Property Inspector for <prisma-canvas> and Prisma Live Studio.
 *
 * Supports:
 *  - Multi-selection batch actions (Duplicate, Auto-Layout, Delete)
 *  - L0 Telos Module (name, IR version, imports add/remove)
 *  - L1 Telos Function (name, visibility, export_c, params list, return type,
 *    effects toggles, requires/ensures/decreases contracts)
 *  - L1 Telos Struct & Enum (fields / variants add/remove)
 *  - L1 Telos Extern (C symbol, params, return type, effects)
 *  - L2 Statement Block (structured fields + loop invariants/decreases + raw IR JSON)
 *  - Wire / Edge Inspector (label, kind, delete)
 *  - Generic Lens Inspector (LithOS PEP, Dendron, MorpheKVG)
 */

const TELOS_EFFECTS = ['read_mem', 'write_mem', 'alloc', 'io', 'thread', 'ffi'];

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderInspectorHtml({
  graph,
  lens,
  scopeId = null,
  selectedNodeIds = new Set(),
  selectedEdgeId = null,
  selectedBlockId = null,
  diagnostics = [],
}) {
  if (!graph) {
    return `<div class="insp-empty">Open or create a workspace to inspect nodes, wires, and AST blocks.</div>`;
  }

  // 1. L2 Selected Block Inspector
  if (scopeId && selectedBlockId) {
    const scopeNode = graph.getNode(scopeId);
    const blk = scopeNode ? graph.findBlock(scopeId, selectedBlockId) : null;
    if (blk) {
      return renderBlockInspector(scopeNode, blk, diagnostics);
    }
  }

  // 2. Selected Edge Inspector
  if (selectedEdgeId && graph.edges.has(selectedEdgeId)) {
    const edge = graph.edges.get(selectedEdgeId);
    const src = graph.getNode(edge.source);
    const dst = graph.getNode(edge.target);
    return `
      <div class="insp-section">
        <div class="insp-badge-row">
          <span class="insp-pill">WIRE / EDGE</span>
          <span class="insp-id">${esc(edge.kind || 'flow')}</span>
        </div>
        <div class="insp-route">${esc(src?.title || edge.source)} → ${esc(dst?.title || edge.target)}</div>
        <label class="insp-field">
          <span>Label</span>
          <input type="text" data-edge-field="label" value="${esc(edge.label)}" />
        </label>
        <label class="insp-field">
          <span>Kind</span>
          <select data-edge-field="kind">
            ${['flow', 'import', 'call', 'data'].map((k) => `<option value="${k}" ${edge.kind === k ? 'selected' : ''}>${k}</option>`).join('')}
          </select>
        </label>
        <div class="insp-btn-row">
          <button type="button" class="insp-btn danger" data-insp-act="delete-edge">Delete Wire</button>
        </div>
      </div>
    `;
  }

  // 3. Multi-selection summary
  const selList = Array.from(selectedNodeIds || []).filter((id) => graph.nodes.has(id));
  if (selList.length > 1) {
    return `
      <div class="insp-section">
        <div class="insp-badge-row">
          <span class="insp-pill">${selList.length} NODES SELECTED</span>
        </div>
        <p class="insp-hint">Drag any selected node to move the group together on the 16px grid (hold Alt for free placement).</p>
        <div class="insp-btn-row">
          <button type="button" class="insp-btn" data-insp-act="dup-selection">Duplicate All</button>
          <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete All</button>
        </div>
      </div>
    `;
  }

  // 4. Single selected node (or active scope node if inside L1/L2 with nothing else selected)
  const targetId = selList[0] || scopeId;
  const node = targetId ? graph.getNode(targetId) : null;
  if (!node) {
    return `
      <div class="insp-empty">
        <strong>${esc(graph.title)}</strong>
        <p>Select a node, wire, or statement block to edit its properties, or double-click empty canvas to add a node.</p>
      </div>
    `;
  }

  if (lens?.id === 'telos-workspace') {
    if (node.kind === 'module') return renderTelosModuleInspector(graph, node, scopeId);
    if (node.kind === 'function') return renderTelosFunctionInspector(node, scopeId);
    if (node.kind === 'struct') return renderTelosStructInspector(node);
    if (node.kind === 'enum') return renderTelosEnumInspector(node);
    if (node.kind === 'extern') return renderTelosExternInspector(node);
  }

  return renderGenericNodeInspector(graph, node, lens, scopeId);
}

function renderTelosModuleInspector(graph, node, scopeId) {
  const siblings = graph.getChildren(null).filter((n) => n.kind === 'module' && n.id !== node.id);
  const importedIds = new Set();
  const imports = [];
  for (const edge of graph.edges.values()) {
    if (edge.target === node.id) {
      const dep = graph.getNode(edge.source);
      if (dep) {
        importedIds.add(dep.id);
        imports.push({ edgeId: edge.id, depId: dep.id, depName: dep.title, label: edge.label });
      }
    }
  }
  const availableDeps = siblings.filter((s) => !importedIds.has(s.id));

  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#6366f1">MODULE</span>
        <span class="insp-id">IR v${esc(node.props?.irVersion || 10)}</span>
      </div>
      <label class="insp-field">
        <span>Module Name</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <label class="insp-field">
        <span>File Path</span>
        <input type="text" data-prop-field="relPath" value="${esc(node.props?.relPath || `${node.title}.telos`)}" />
      </label>
      <div class="insp-subhead">Module Imports (${imports.length})</div>
      <div class="insp-list">
        ${
          imports.length === 0
            ? `<div class="insp-muted">No imports yet. Wire a module or add one below.</div>`
            : imports
                .map(
                  (imp) => `
              <div class="insp-list-row">
                <span class="insp-mono">${esc(imp.depName)}</span>
                <button type="button" class="insp-mini-btn danger" data-remove-edge="${esc(imp.edgeId)}" title="Remove import">×</button>
              </div>`
                )
                .join('')
        }
      </div>
      ${
        availableDeps.length > 0
          ? `<div class="insp-inline-add">
              <select id="inspAddImportSelect">
                ${availableDeps.map((d) => `<option value="${esc(d.id)}">${esc(d.title)}</option>`).join('')}
              </select>
              <button type="button" class="insp-btn" data-insp-act="add-import">+ Import</button>
            </div>`
          : ''
      }
      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Open Module (L1)</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

function renderTelosFunctionInspector(node, scopeId) {
  const p = node.props || {};
  const params = Array.isArray(p.params) ? p.params : [];
  const effects = new Set(Array.isArray(p.effects) ? p.effects : []);
  const reqs = Array.isArray(p.requires) ? p.requires : [];
  const enss = Array.isArray(p.ensures) ? p.ensures : [];

  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#10b981">FUNCTION</span>
        <span class="insp-id">${esc(p.symbolId || `fn:${node.title}`)}</span>
      </div>
      <label class="insp-field">
        <span>Function Name</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <div class="insp-grid-2">
        <label class="insp-field">
          <span>Visibility</span>
          <select data-prop-field="visibility">
            <option value="public" ${p.visibility === 'public' ? 'selected' : ''}>public</option>
            <option value="private" ${p.visibility !== 'public' ? 'selected' : ''}>private</option>
          </select>
        </label>
        <label class="insp-field">
          <span>Return Type</span>
          <input type="text" data-prop-field="retType" value="${esc(p.retType || 'i64')}" />
        </label>
      </div>
      <label class="insp-checkbox">
        <input type="checkbox" data-prop-bool="exportC" ${p.exportC ? 'checked' : ''} />
        <span>Export C ABI symbol (<code>export_c</code>)</span>
      </label>

      <div class="insp-subhead">
        <span>Parameters (${params.length})</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-param">+ Param</button>
      </div>
      <div class="insp-list">
        ${params
          .map(
            (pr, i) => `
          <div class="insp-kv-row">
            <input type="text" data-param-name="${i}" value="${esc(pr.name)}" placeholder="name" />
            <input type="text" data-param-type="${i}" value="${esc(pr.type)}" placeholder="i64" />
            <button type="button" class="insp-mini-btn danger" data-remove-param="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>

      <div class="insp-subhead">Effects</div>
      <div class="insp-effects-grid">
        ${TELOS_EFFECTS.map(
          (eff) => `
          <label class="insp-eff-chip ${effects.has(eff) ? 'on' : ''}">
            <input type="checkbox" data-effect-toggle="${eff}" ${effects.has(eff) ? 'checked' : ''} />
            <span>${eff}</span>
          </label>`
        ).join('')}
      </div>

      <div class="insp-subhead">
        <span>Requires (Z3)</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-req">+ Req</button>
      </div>
      <div class="insp-list">
        ${reqs
          .map(
            (r, i) => `
          <div class="insp-list-row">
            <input type="text" data-contract-req="${i}" value="${esc(r)}" />
            <button type="button" class="insp-mini-btn danger" data-remove-req="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>

      <div class="insp-subhead">
        <span>Ensures (Z3)</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-ens">+ Ens</button>
      </div>
      <div class="insp-list">
        ${enss
          .map(
            (e, i) => `
          <div class="insp-list-row">
            <input type="text" data-contract-ens="${i}" value="${esc(e)}" />
            <button type="button" class="insp-mini-btn danger" data-remove-ens="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>

      <label class="insp-field">
        <span>Decreases (Bounded Recursion)</span>
        <input type="text" data-prop-contract="decreases" value="${esc(p.decreases || '')}" placeholder="(var n)" />
      </label>

      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Edit Blocks (L2)</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

function renderTelosStructInspector(node) {
  const p = node.props || {};
  const fields = Array.isArray(p.fields) ? p.fields : [];
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#06b6d4">STRUCT</span>
      </div>
      <label class="insp-field">
        <span>Struct Name</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <label class="insp-field">
        <span>Visibility</span>
        <select data-prop-field="visibility">
          <option value="public" ${p.visibility === 'public' ? 'selected' : ''}>public</option>
          <option value="private" ${p.visibility !== 'public' ? 'selected' : ''}>private</option>
        </select>
      </label>
      <div class="insp-subhead">
        <span>Fields (${fields.length})</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-struct-field">+ Field</button>
      </div>
      <div class="insp-list">
        ${fields
          .map(
            (f, i) => `
          <div class="insp-kv-row">
            <input type="text" data-struct-fname="${i}" value="${esc(f.name)}" placeholder="field" />
            <input type="text" data-struct-ftype="${i}" value="${esc(f.type)}" placeholder="i64" />
            <button type="button" class="insp-mini-btn danger" data-remove-struct-field="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>
      <div class="insp-btn-row">
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete Struct</button>
      </div>
    </div>
  `;
}

function renderTelosEnumInspector(node) {
  const p = node.props || {};
  const variants = Array.isArray(p.variants) ? p.variants : [];
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#a855f7">ENUM</span>
      </div>
      <label class="insp-field">
        <span>Enum Name</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <div class="insp-subhead">
        <span>Variants (${variants.length})</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-enum-variant">+ Variant</button>
      </div>
      <div class="insp-list">
        ${variants
          .map(
            (v, i) => `
          <div class="insp-kv-row">
            <input type="text" data-enum-vname="${i}" value="${esc(v.name)}" placeholder="Variant" />
            <input type="text" data-enum-vtype="${i}" value="${esc(v.payload || '')}" placeholder="payload type (optional)" />
            <button type="button" class="insp-mini-btn danger" data-remove-enum-variant="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>
      <div class="insp-btn-row">
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete Enum</button>
      </div>
    </div>
  `;
}

function renderTelosExternInspector(node) {
  const p = node.props || {};
  const params = Array.isArray(p.params) ? p.params : [];
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#f59e0b">EXTERN C</span>
      </div>
      <label class="insp-field">
        <span>C Symbol Name</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <label class="insp-field">
        <span>Return Type</span>
        <input type="text" data-prop-field="retType" value="${esc(p.retType || 'i64')}" />
      </label>
      <div class="insp-subhead">
        <span>Parameters (${params.length})</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-param">+ Param</button>
      </div>
      <div class="insp-list">
        ${params
          .map(
            (pr, i) => `
          <div class="insp-kv-row">
            <input type="text" data-param-name="${i}" value="${esc(pr.name)}" />
            <input type="text" data-param-type="${i}" value="${esc(pr.type)}" />
            <button type="button" class="insp-mini-btn danger" data-remove-param="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>
      <div class="insp-btn-row">
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete Extern</button>
      </div>
    </div>
  `;
}

function renderBlockInspector(scopeNode, blk, diagnostics) {
  const op = String(blk.op || 'RAW').toUpperCase();
  const f = blk.fields || {};
  const fieldInput = (key, label, placeholder = '') => `
    <label class="insp-field">
      <span>${esc(label)}</span>
      <input type="text" data-blk-field="${esc(key)}" value="${esc(f[key] ?? '')}" placeholder="${esc(placeholder)}" />
    </label>
  `;

  let bodyFields = '';
  if (op === 'LET') {
    bodyFields = fieldInput('name', 'Variable Name', 'x') + fieldInput('type', 'Type', 'i64') + fieldInput('init', 'Initializer Expr', '(i64 0)');
  } else if (op === 'SET') {
    bodyFields = fieldInput('name', 'Variable Name', 'x') + fieldInput('value', 'Value Expr', '(add (var x) (i64 1))');
  } else if (op === 'IF') {
    bodyFields = fieldInput('cond', 'Condition Expr', '(lt (var a) (var b))');
  } else if (op === 'WHILE') {
    const invs = Array.isArray(f.invariants) ? f.invariants : [];
    bodyFields =
      fieldInput('cond', 'Loop Condition', '(lt (var i) (var n))') +
      fieldInput('decreases', 'Decreases Variant (Z3)', '(sub (var n) (var i))') +
      `<div class="insp-subhead">
        <span>Invariants (${invs.length})</span>
        <button type="button" class="insp-mini-btn" data-insp-act="add-while-inv">+ Inv</button>
      </div>
      <div class="insp-list">
        ${invs
          .map(
            (inv, i) => `
          <div class="insp-list-row">
            <input type="text" data-while-inv="${i}" value="${esc(inv)}" />
            <button type="button" class="insp-mini-btn danger" data-remove-while-inv="${i}">×</button>
          </div>`
          )
          .join('')}
      </div>`;
  } else if (op === 'MATCH') {
    bodyFields = fieldInput('scrutinee', 'Scrutinee Expr', '(var res)');
  } else if (op === 'RETURN') {
    bodyFields = fieldInput('value', 'Return Value (blank for void)', '(var x)');
  } else if (op === 'CALL') {
    bodyFields = fieldInput('expr', 'Call Expression', '(call "fn:helper" (var x))');
  } else if (op === 'FIELD_SET') {
    bodyFields = fieldInput('var_name', 'Target Var', 's') + fieldInput('field_name', 'Field', 'val') + fieldInput('value', 'Value Expr', '(i64 0)');
  } else if (op === 'DEREF_SET') {
    bodyFields = fieldInput('var_name', 'Pointer Var', 'p') + fieldInput('value', 'Value Expr', '(i64 0)');
  } else if (op === 'SLICE_SET') {
    bodyFields = fieldInput('var_name', 'Slice/Buf Var', 'buf') + fieldInput('index', 'Index Expr', '(i64 0)') + fieldInput('value', 'Value Expr', '(i64 0)');
  } else if (op === 'VEC_SET') {
    bodyFields = fieldInput('vec', 'Vec Expr', '(var v)') + fieldInput('index', 'Index Expr', '(i64 0)') + fieldInput('value', 'Value Expr', '(i64 0)');
  } else if (op === 'WITH_LOCK' || op === 'WITH_READ_LOCK' || op === 'WITH_WRITE_LOCK') {
    bodyFields = fieldInput('mutex', 'Lock Expr', '(var mtx)') + fieldInput('guard_name', 'Guard Name', 'guard');
  } else {
    bodyFields = `
      <label class="insp-field">
        <span>Raw Telos IR JSON</span>
        <textarea rows="6" data-blk-field="rawJson">${esc(f.rawJson || (blk.rawIr ? JSON.stringify(blk.rawIr, null, 2) : '{}'))}</textarea>
      </label>
    `;
  }

  const diags = (diagnostics || []).filter((d) => d.json_path && d.json_path === blk.jsonPath);

  return `
    <div class="insp-section" data-insp-block="${esc(blk.id)}" data-scope-node="${esc(scopeNode.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:${esc(blk.color || '#38bdf8')}">${esc(op)} BLOCK</span>
        <span class="insp-id">${esc(blk.jsonPath || blk.id)}</span>
      </div>
      ${bodyFields}
      ${diags.map((d) => `<div class="insp-diag-box"><strong>${esc(d.code)}</strong>: ${esc(d.message)}</div>`).join('')}
      <div class="insp-btn-row">
        <button type="button" class="insp-btn" data-insp-act="dup-block">Duplicate</button>
        <button type="button" class="insp-btn danger" data-insp-act="del-block">Delete Block</button>
      </div>
    </div>
  `;
}

function renderGenericNodeInspector(graph, node, lens, scopeId) {
  const kindMeta = lens?.nodeKinds?.[node.kind] || { label: node.kind, color: '#6366f1' };
  const fieldsHtml = (lens?.inspectorFields || [])
    .map((f) => {
      const val = node.props?.[f.key] ?? '';
      if (f.type === 'select') {
        return `
          <label class="insp-field">
            <span>${esc(f.label)}</span>
            <select data-prop-field="${esc(f.key)}">
              ${(f.options || []).map((opt) => `<option value="${esc(opt)}" ${String(val) === String(opt) ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
            </select>
          </label>`;
      }
      return `
        <label class="insp-field">
          <span>${esc(f.label)}</span>
          <input type="${f.type === 'number' ? 'number' : 'text'}" data-prop-field="${esc(f.key)}" value="${esc(val)}" />
        </label>`;
    })
    .join('');

  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:${esc(kindMeta.color)}">${esc(kindMeta.label)}</span>
        <span class="insp-id">L${node.level}</span>
      </div>
      <label class="insp-field">
        <span>Title</span>
        <input type="text" data-node-field="title" value="${esc(node.title)}" />
      </label>
      <label class="insp-field">
        <span>Subtitle</span>
        <input type="text" data-node-field="subtitle" value="${esc(node.subtitle)}" />
      </label>
      <label class="insp-field">
        <span>Status</span>
        <input type="text" data-node-field="status" value="${esc(node.status)}" />
      </label>
      ${fieldsHtml}
      <div class="insp-btn-row">
        ${graph.canDrillInto(node.id) && node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Drill Into</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

export function wireInspectorEvents(
  container,
  { graph, scopeId, selectedNodeIds, selectedEdgeId, selectedBlockId, onMutate, onDrill, onDuplicateSelection, onDeleteSelection }
) {
  if (!container || !graph) return;

  const nodeRoot = container.querySelector('[data-insp-node]');
  const nodeId = nodeRoot?.dataset.inspNode || null;
  const blkRoot = container.querySelector('[data-insp-block]');
  const blkId = blkRoot?.dataset.inspBlock || selectedBlockId;
  const blkScopeId = blkRoot?.dataset.scopeNode || scopeId;

  const updateFnSubtitle = (nid) => {
    const n = graph.getNode(nid);
    if (!n || n.kind !== 'function') return;
    const p = n.props || {};
    const sig = `(${(p.params || []).map((x) => `${x.name}: ${x.type}`).join(', ')}) -> ${p.retType || 'void'}`;
    graph.updateNode(nid, { subtitle: sig.length > 44 ? sig.slice(0, 41) + '…' : sig }, { recordHistory: false });
  };

  // Edge edits
  container.querySelectorAll('[data-edge-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!selectedEdgeId) return;
      graph.updateEdge(selectedEdgeId, { [el.dataset.edgeField]: el.value });
      onMutate?.('edit-edge');
    });
  });

  // Node top-level fields (title, subtitle, status)
  container.querySelectorAll('[data-node-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const field = el.dataset.nodeField;
      const cur = graph.getNode(nodeId);
      const patch = { [field]: el.value };
      if (field === 'title' && cur?.kind === 'function') {
        patch.props = { symbolId: `fn:${el.value.trim() || cur.title}` };
      } else if (field === 'title' && cur?.kind === 'struct') {
        patch.props = { _dirty: true };
      } else if (field === 'title' && cur?.kind === 'enum') {
        patch.props = { _dirty: true };
      }
      graph.updateNode(nodeId, patch);
      onMutate?.('edit-node');
    });
  });

  // Node props scalar fields
  container.querySelectorAll('[data-prop-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const key = el.dataset.propField;
      const val = el.type === 'number' ? Number(el.value) : el.value;
      graph.updateNode(nodeId, { props: { [key]: val, _dirty: true } });
      updateFnSubtitle(nodeId);
      onMutate?.('edit-prop');
    });
  });

  container.querySelectorAll('[data-prop-bool]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      graph.updateNode(nodeId, { props: { [el.dataset.propBool]: el.checked, _dirty: true } });
      onMutate?.('edit-prop');
    });
  });

  container.querySelectorAll('[data-prop-contract]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      graph.updateNode(nodeId, { props: { [el.dataset.propContract]: el.value, _contractsDirty: true } });
      onMutate?.('edit-contract');
    });
  });

  // Effects checkboxes
  container.querySelectorAll('[data-effect-toggle]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const set = new Set(cur?.props?.effects || []);
      if (el.checked) set.add(el.dataset.effectToggle);
      else set.delete(el.dataset.effectToggle);
      graph.updateNode(nodeId, { props: { effects: Array.from(set), _dirty: true } });
      onMutate?.('edit-effects');
    });
  });

  // Function/Extern parameter edits
  container.querySelectorAll('[data-param-name], [data-param-type]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const params = (cur?.props?.params || []).map((x) => ({ ...x }));
      const idx = Number(el.dataset.paramName ?? el.dataset.paramType);
      if (params[idx]) {
        if (el.dataset.paramName !== undefined) params[idx].name = el.value;
        else params[idx].type = el.value;
        graph.updateNode(nodeId, { props: { params, _dirty: true } });
        updateFnSubtitle(nodeId);
        onMutate?.('edit-param');
      }
    });
  });
  container.querySelectorAll('[data-remove-param]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const params = (cur?.props?.params || []).filter((_, i) => i !== Number(btn.dataset.removeParam));
      graph.updateNode(nodeId, { props: { params, _dirty: true } });
      updateFnSubtitle(nodeId);
      onMutate?.('remove-param');
    });
  });

  // Contracts requires/ensures
  container.querySelectorAll('[data-contract-req]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const reqs = [...(cur?.props?.requires || [])];
      reqs[Number(el.dataset.contractReq)] = el.value;
      graph.updateNode(nodeId, { props: { requires: reqs, _contractsDirty: true } });
      onMutate?.('edit-contract');
    });
  });
  container.querySelectorAll('[data-remove-req]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const reqs = (cur?.props?.requires || []).filter((_, i) => i !== Number(btn.dataset.removeReq));
      graph.updateNode(nodeId, { props: { requires: reqs, _contractsDirty: true } });
      onMutate?.('edit-contract');
    });
  });
  container.querySelectorAll('[data-contract-ens]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const enss = [...(cur?.props?.ensures || [])];
      enss[Number(el.dataset.contractEns)] = el.value;
      graph.updateNode(nodeId, { props: { ensures: enss, _contractsDirty: true } });
      onMutate?.('edit-contract');
    });
  });
  container.querySelectorAll('[data-remove-ens]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const enss = (cur?.props?.ensures || []).filter((_, i) => i !== Number(btn.dataset.removeEns));
      graph.updateNode(nodeId, { props: { ensures: enss, _contractsDirty: true } });
      onMutate?.('edit-contract');
    });
  });

  // Struct fields
  container.querySelectorAll('[data-struct-fname], [data-struct-ftype]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const fields = (cur?.props?.fields || []).map((x) => ({ ...x }));
      const idx = Number(el.dataset.structFname ?? el.dataset.structFtype);
      if (fields[idx]) {
        if (el.dataset.structFname !== undefined) fields[idx].name = el.value;
        else fields[idx].type = el.value;
        graph.updateNode(nodeId, {
          subtitle: `struct · ${fields.length} field${fields.length === 1 ? '' : 's'}`,
          props: { fields, _dirty: true },
        });
        onMutate?.('edit-struct');
      }
    });
  });
  container.querySelectorAll('[data-remove-struct-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const fields = (cur?.props?.fields || []).filter((_, i) => i !== Number(btn.dataset.removeStructField));
      graph.updateNode(nodeId, {
        subtitle: `struct · ${fields.length} field${fields.length === 1 ? '' : 's'}`,
        props: { fields, _dirty: true },
      });
      onMutate?.('edit-struct');
    });
  });

  // Enum variants
  container.querySelectorAll('[data-enum-vname], [data-enum-vtype]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const variants = (cur?.props?.variants || []).map((x) => ({ ...x }));
      const idx = Number(el.dataset.enumVname ?? el.dataset.enumVtype);
      if (variants[idx]) {
        if (el.dataset.enumVname !== undefined) variants[idx].name = el.value;
        else variants[idx].payload = el.value;
        graph.updateNode(nodeId, {
          subtitle: `enum · ${variants.length} variant${variants.length === 1 ? '' : 's'}`,
          props: { variants, _dirty: true },
        });
        onMutate?.('edit-enum');
      }
    });
  });
  container.querySelectorAll('[data-remove-enum-variant]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      const variants = (cur?.props?.variants || []).filter((_, i) => i !== Number(btn.dataset.removeEnumVariant));
      graph.updateNode(nodeId, {
        subtitle: `enum · ${variants.length} variant${variants.length === 1 ? '' : 's'}`,
        props: { variants, _dirty: true },
      });
      onMutate?.('edit-enum');
    });
  });

  // Remove import edge
  container.querySelectorAll('[data-remove-edge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      graph.removeEdge(btn.dataset.removeEdge);
      onMutate?.('remove-import');
    });
  });

  // L2 Block field edits
  container.querySelectorAll('[data-blk-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!blkScopeId || !blkId) return;
      graph.updateBlock(blkScopeId, blkId, { fields: { [el.dataset.blkField]: el.value } });
      onMutate?.('edit-block');
    });
  });
  container.querySelectorAll('[data-while-inv]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!blkScopeId || !blkId) return;
      const blk = graph.findBlock(blkScopeId, blkId);
      const invs = [...(blk?.fields?.invariants || [])];
      invs[Number(el.dataset.whileInv)] = el.value;
      graph.updateBlock(blkScopeId, blkId, { fields: { invariants: invs } });
      onMutate?.('edit-block');
    });
  });
  container.querySelectorAll('[data-remove-while-inv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!blkScopeId || !blkId) return;
      const blk = graph.findBlock(blkScopeId, blkId);
      const invs = (blk?.fields?.invariants || []).filter((_, i) => i !== Number(btn.dataset.removeWhileInv));
      graph.updateBlock(blkScopeId, blkId, { fields: { invariants: invs } });
      onMutate?.('edit-block');
    });
  });

  // Action buttons
  container.querySelectorAll('[data-insp-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.inspAct;
      if (act === 'drill-node' && nodeId) {
        onDrill?.(nodeId);
      } else if (act === 'delete-edge' && selectedEdgeId) {
        graph.removeEdge(selectedEdgeId);
        onMutate?.('delete-edge');
      } else if (act === 'dup-selection') {
        onDuplicateSelection?.();
      } else if (act === 'del-selection') {
        onDeleteSelection?.();
      } else if (act === 'add-import' && nodeId) {
        const sel = container.querySelector('#inspAddImportSelect');
        const depId = sel?.value;
        if (depId && !graph.wouldCreateCycle(depId, nodeId)) {
          const dep = graph.getNode(depId);
          graph.addEdge({
            id: `imp:${nodeId}<-${depId}:${Date.now().toString(36)}`,
            source: depId,
            sourcePort: 'out',
            target: nodeId,
            targetPort: 'in',
            label: `import as ${dep?.title || depId}`,
            kind: 'import',
          });
          onMutate?.('add-import');
        }
      } else if (act === 'add-param' && nodeId) {
        const cur = graph.getNode(nodeId);
        const params = [...(cur?.props?.params || []), { name: `arg${(cur?.props?.params || []).length}`, type: 'i64' }];
        graph.updateNode(nodeId, { props: { params, _dirty: true } });
        updateFnSubtitle(nodeId);
        onMutate?.('add-param');
      } else if (act === 'add-req' && nodeId) {
        const cur = graph.getNode(nodeId);
        const reqs = [...(cur?.props?.requires || []), '(gte (var x) (i64 0))'];
        graph.updateNode(nodeId, { props: { requires: reqs, _contractsDirty: true } });
        onMutate?.('add-contract');
      } else if (act === 'add-ens' && nodeId) {
        const cur = graph.getNode(nodeId);
        const enss = [...(cur?.props?.ensures || []), '(gte (var result) (i64 0))'];
        graph.updateNode(nodeId, { props: { ensures: enss, _contractsDirty: true } });
        onMutate?.('add-contract');
      } else if (act === 'add-struct-field' && nodeId) {
        const cur = graph.getNode(nodeId);
        const fields = [...(cur?.props?.fields || []), { name: `f${(cur?.props?.fields || []).length}`, type: 'i64' }];
        graph.updateNode(nodeId, {
          subtitle: `struct · ${fields.length} fields`,
          props: { fields, _dirty: true },
        });
        onMutate?.('add-struct-field');
      } else if (act === 'add-enum-variant' && nodeId) {
        const cur = graph.getNode(nodeId);
        const variants = [...(cur?.props?.variants || []), { name: `Variant${(cur?.props?.variants || []).length}`, payload: '' }];
        graph.updateNode(nodeId, {
          subtitle: `enum · ${variants.length} variants`,
          props: { variants, _dirty: true },
        });
        onMutate?.('add-enum-variant');
      } else if (act === 'add-while-inv' && blkScopeId && blkId) {
        const blk = graph.findBlock(blkScopeId, blkId);
        const invs = [...(blk?.fields?.invariants || []), '(gte (var i) (i64 0))'];
        graph.updateBlock(blkScopeId, blkId, { fields: { invariants: invs } });
        onMutate?.('edit-block');
      } else if (act === 'dup-block' && blkScopeId && blkId) {
        graph.duplicateBlock(blkScopeId, blkId);
        onMutate?.('duplicate-block');
      } else if (act === 'del-block' && blkScopeId && blkId) {
        graph.removeBlock(blkScopeId, blkId);
        onMutate?.('remove-block');
      }
    });
  });
}
