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
const LITHOS_OPS = ['Open', 'Close', 'Commit', 'Federate', 'Reconcile', 'Delete'];
const LITHOS_PHASES = ['Pre', 'Post', 'Except', 'Finally'];
const LITHOS_CONTEXT_FIELDS = [
  'principal.uid',
  'principal.role',
  'principal.avu',
  'vault.avu',
  'branch.worm_years',
  'branch.avu',
  'inode.path',
  'inode.avu',
  'target_zone.avu',
  'session.assurance',
  'req.str',
  'req.i64',
  'req.bool',
];
const LITHOS_CMP_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'prefix', 'in'];
const LITHOS_DEFAULT_MSIS = [
  'msi_emit_audit',
  'msi_set_worm_min',
  'soft_delete_trash',
  'msi_encrypt_chunk',
  'msi_shred_key',
  'msi_require_vault_attr',
  'msi_select_vault',
  'msi_replicate',
  'msi_trim_replica',
  'msi_verify_checksum',
  'msi_quarantine_replica',
  'msi_require_avus',
  'msi_check_quota',
  'msi_rate_limit',
  'msi_check_embargo',
  'msi_verify_ticket',
  'msi_check_zone_trust',
  'msi_replicate_zone',
  'msi_extract_metadata',
  'emit_openlineage',
  'emit_event',
  'set_transform_compress',
  'set_transform_ec',
];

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
  contractAudit = null,
  activeFunctionTab = null,
}) {
  if (!graph) {
    return `<div class="insp-empty">Open or create a workspace to inspect nodes, wires, and AST blocks.</div>`;
  }

  // 1. L2 Selected Block Inspector
  if (scopeId && selectedBlockId) {
    const scopeNode = graph.getNode(scopeId);
    const blk = scopeNode ? graph.findBlock(scopeId, selectedBlockId) : null;
    if (blk) {
      return renderBlockInspector(scopeNode, blk, diagnostics, { canReturnToAudit: scopeNode?.kind === 'function' });
    }
  }

  // 2. Selected Edge Inspector
  if (selectedEdgeId && graph.edges.has(selectedEdgeId)) {
    const edge = graph.edges.get(selectedEdgeId);
    const src = graph.getNode(edge.source);
    const dst = graph.getNode(edge.target);
    const isLithosBinding =
      lens?.id === 'lithos-pep' &&
      src?.kind === 'policy_set' &&
      dst?.kind === 'policy_group';
    if (isLithosBinding) {
      const mode = edge.kind === 'shadow' || String(edge.label).toUpperCase() === 'SHADOW' ? 'shadow' : 'enforcing';
      return `
        <div class="insp-section">
          <div class="insp-badge-row">
            <span class="insp-pill" style="--pill-c:${mode === 'shadow' ? '#f59e0b' : '#22c55e'}">POLICY BINDING</span>
            <span class="insp-id">${esc(mode.toUpperCase())}</span>
          </div>
          <div class="insp-route">${esc(src?.title || edge.source)} → ${esc(dst?.title || edge.target)}</div>
          <label class="insp-field">
            <span>Enforcement Mode</span>
            <select data-lithos-edge-mode="1">
              <option value="enforcing" ${mode === 'enforcing' ? 'selected' : ''}>enforcing (fail-closed active)</option>
              <option value="shadow" ${mode === 'shadow' ? 'selected' : ''}>shadow (audit-only dry-run)</option>
            </select>
          </label>
          <p class="insp-hint">Enforcing wires actively gate requests via LithOS PEP; shadow wires log telemetry without denying traffic.</p>
          <div class="insp-btn-row">
            <button type="button" class="insp-btn danger" data-insp-act="delete-edge">Disconnect Binding</button>
          </div>
        </div>
      `;
    }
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
            ${['flow', 'import', 'call', 'data', 'enforcing', 'shadow'].map((k) => `<option value="${k}" ${edge.kind === k ? 'selected' : ''}>${k}</option>`).join('')}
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
    if (node.kind === 'function') {
      return renderTelosFunctionInspector(node, scopeId, { contractAudit, activeFunctionTab });
    }
    if (node.kind === 'struct') return renderTelosStructInspector(node);
    if (node.kind === 'enum') return renderTelosEnumInspector(node);
    if (node.kind === 'extern') return renderTelosExternInspector(node);
  }

  if (lens?.id === 'lithos-pep') {
    if (node.kind === 'policy_set') return renderLithosPolicySetInspector(graph, node, scopeId, diagnostics);
    if (node.kind === 'policy_group') return renderLithosPolicyGroupInspector(graph, node, scopeId);
    if (node.kind === 'server') return renderLithosServerInspector(graph, node, scopeId);
    if (node.kind === 'operation_pep') return renderLithosOperationPepInspector(graph, node);
    if (node.kind === 'effective_rule') return renderLithosEffectiveRuleInspector(graph, node, diagnostics);
    if (node.kind === 'rule' || node.kind === 'obligation') return renderLithosRuleInspector(node, scopeId, diagnostics);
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

function formatStrengthMeta(auditData) {
  if (!auditData || !auditData.strength) return null;
  const raw = String(auditData.strength).toLowerCase().trim();
  const ambCount = Array.isArray(auditData.ambiguity_questions) ? auditData.ambiguity_questions.length : 0;
  if (raw === 'strong') return { strength: 'strong', label: 'STRONG', tone: 'strong' };
  if (raw === 'partial') {
    return {
      strength: 'partial',
      label: ambCount > 0 ? `PARTIAL · ${ambCount}` : 'PARTIAL',
      tone: 'partial',
    };
  }
  if (raw === 'unconstrained') return { strength: 'unconstrained', label: 'UNCONSTRAINED', tone: 'unconstrained' };
  if (raw === 'vacuous' || raw === 'tautological') {
    return { strength: raw, label: raw.toUpperCase(), tone: 'danger' };
  }
  return { strength: raw, label: raw.toUpperCase(), tone: 'unconstrained' };
}

function formatExampleKind(kind) {
  const k = String(kind || 'example').toLowerCase();
  if (k === 'zero_boundary') return 'zero';
  if (k === 'min_boundary') return 'min';
  if (k === 'max_boundary') return 'max';
  if (k === 'near_miss_rejected') return 'rejected';
  return k.replaceAll('_', ' ');
}

function formatExampleInputs(ex) {
  if (Array.isArray(ex?.args) && ex.args.length > 0) {
    return ex.args.map((a) => `${a.name} = ${a.value}`).join(', ');
  }
  return String(ex?.summary || '—');
}

function renderContractAuditTab(node, scopeId, contractAudit) {
  const audit = contractAudit || {};
  const fn = audit.data || null;
  const isLoading = audit.status === 'loading';
  const auditingMutations = Boolean(audit.auditingMutations);
  const pinningMutantId = audit.pinningMutantId || null;
  const canAudit = Boolean(audit.canAudit);
  const errMsg = audit.error ? String(audit.error) : '';

  if (!fn && !canAudit) {
    return `
      <div class="ca-panel" data-contract-audit-panel="1">
        <div class="ca-card ca-empty-card">
          <div class="ca-card-title">Human-Intent Contract Audit</div>
          <p class="insp-muted">Open a local Telos workspace via Studio Bridge to inspect plain-English contracts, Z3 + ORC LLJIT concrete examples, and SpecAmbiguity mutation audits.</p>
        </div>
        ${node.id !== scopeId ? `<div class="insp-btn-row"><button type="button" class="insp-btn primary" data-insp-act="drill-node">Edit Blocks (L2)</button></div>` : ''}
      </div>
    `;
  }

  if (!fn && isLoading) {
    return `
      <div class="ca-panel" data-contract-audit-panel="1">
        <div class="ca-card ca-loading-card">
          <span class="ca-spinner" aria-hidden="true"></span>
          <div>
            <div class="ca-card-title">Analyzing Contract…</div>
            <p class="insp-muted">Running Z3 boundary synthesis &amp; ORC LLJIT concrete evaluation.</p>
          </div>
        </div>
      </div>
    `;
  }

  if (!fn && errMsg) {
    return `
      <div class="ca-panel" data-contract-audit-panel="1">
        <div class="insp-diag-box"><strong>Contract Audit Error</strong>: ${esc(errMsg)}</div>
        <div class="insp-btn-row">
          <button type="button" class="insp-btn primary" data-audit-act="refresh">Retry Contract Audit</button>
        </div>
      </div>
    `;
  }

  if (!fn) {
    return `
      <div class="ca-panel" data-contract-audit-panel="1">
        <div class="ca-card ca-empty-card">
          <div class="ca-card-title">Contract Audit Ready</div>
          <p class="insp-muted">Click below to synthesize plain-English contracts and Z3 concrete examples for <code>${esc(node.title)}</code>.</p>
          <div class="insp-btn-row">
            <button type="button" class="insp-btn primary" data-audit-act="refresh">Run Contract Audit</button>
          </div>
        </div>
      </div>
    `;
  }

  const strengthMeta = formatStrengthMeta(fn);
  const reqEng = Array.isArray(fn.requires_english) ? fn.requires_english : [];
  const reqSexpr = Array.isArray(fn.requires_sexpr) ? fn.requires_sexpr : [];
  const ensEng = Array.isArray(fn.ensures_english) ? fn.ensures_english : [];
  const ensSexpr = Array.isArray(fn.ensures_sexpr) ? fn.ensures_sexpr : [];
  const allowedEff = Array.isArray(fn.allowed_effects) ? fn.allowed_effects : [];
  const forbiddenEff = Array.isArray(fn.forbidden_effects) ? fn.forbidden_effects : [];
  const loopSummaries = Array.isArray(fn.loop_summaries) ? fn.loop_summaries : [];
  const securityNotes = Array.isArray(fn.security_notes) ? fn.security_notes : [];
  const validExamples = Array.isArray(fn.valid_examples) ? fn.valid_examples : [];
  const rejectedExamples = Array.isArray(fn.rejected_examples) ? fn.rejected_examples : [];
  const questions = Array.isArray(fn.ambiguity_questions) ? fn.ambiguity_questions : [];
  const mutationsAudited = Boolean(fn.mutations_audited);

  const renderSexprDetails = (list, label) => {
    if (!list.length) return '';
    return `
      <details class="ca-sexpr-details">
        <summary title="Toggle formal Telos S-expression">S-expr (${list.length})</summary>
        <div class="ca-sexpr-list" aria-label="${esc(label)}">
          ${list.map((sx) => `<code class="ca-sexpr-code">${esc(sx)}</code>`).join('')}
        </div>
      </details>
    `;
  };

  return `
    <div class="ca-panel" data-contract-audit-panel="1">
      <!-- 1. Header & Strength Pill -->
      <div class="ca-card ca-header-card">
        <div class="ca-header-top">
          ${
            strengthMeta
              ? `<span class="ca-strength-pill tone-${esc(strengthMeta.tone)}" data-audit-strength="${esc(strengthMeta.strength)}" title="${esc(fn.strength_reason || strengthMeta.label)}">${esc(strengthMeta.label)}</span>`
              : ''
          }
          <button
            type="button"
            class="ca-audit-btn${auditingMutations ? ' is-loading' : ''}"
            data-audit-act="run-mutations"
            ${auditingMutations || Boolean(pinningMutantId) ? 'disabled' : ''}
            title="Mutate function body and check whether Z3 contracts and pinned tests kill every non-equivalent mutant"
          >
            ${auditingMutations ? '<span class="ca-spinner sm" aria-hidden="true"></span>Auditing Mutants…' : 'Audit Spec Strength'}
          </button>
        </div>
        <code class="ca-signature">${esc(fn.signature_display || `${node.title}(...)`)}</code>
        ${fn.strength_reason ? `<div class="ca-reason">${esc(fn.strength_reason)}</div>` : ''}
        ${errMsg ? `<div class="insp-diag-box">${esc(errMsg)}</div>` : ''}
      </div>

      <!-- 2. Plain-English Contract Card -->
      <div class="ca-card">
        <div class="ca-block">
          <div class="ca-block-head">
            <span class="ca-section-label">Requires (Preconditions)</span>
          </div>
          ${
            reqEng.length > 0
              ? `<ul class="ca-bullets">${reqEng.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`
              : `<div class="ca-muted-note">No preconditions (accepts full input domain)</div>`
          }
          ${renderSexprDetails(reqSexpr, 'Requires S-expressions')}
        </div>

        <div class="ca-block">
          <div class="ca-block-head">
            <span class="ca-section-label">Guarantees (Postconditions)</span>
          </div>
          ${
            ensEng.length > 0
              ? `<ul class="ca-bullets">${ensEng.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`
              : `<div class="ca-muted-note ca-warn-note">No behavioral postcondition declared</div>`
          }
          ${renderSexprDetails(ensSexpr, 'Ensures S-expressions')}
        </div>

        <div class="ca-block">
          <div class="ca-block-head">
            <span class="ca-section-label">Capabilities</span>
          </div>
          <div class="ca-chip-group">
            ${allowedEff
              .map((eff) => {
                const isPure = /pure/i.test(eff);
                return `<span class="ca-cap-chip ${isPure ? 'cap-pure' : 'cap-allowed'}">${esc(eff)}</span>`;
              })
              .join('')}
            ${forbiddenEff
              .map((eff) => `<span class="ca-cap-chip cap-forbidden" title="Statically forbidden by Telos effect checker"><span class="ca-shield" aria-hidden="true">🛡</span>${esc(eff)}</span>`)
              .join('')}
          </div>
        </div>

        ${
          loopSummaries.length > 0
            ? `<div class="ca-block">
                <div class="ca-block-head"><span class="ca-section-label">Loops &amp; Termination</span></div>
                <ul class="ca-bullets">${loopSummaries.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
              </div>`
            : ''
        }

        ${
          securityNotes.length > 0
            ? `<div class="ca-block">
                <div class="ca-block-head"><span class="ca-section-label">Security &amp; Information Flow</span></div>
                <ul class="ca-bullets">${securityNotes.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
              </div>`
            : ''
        }
      </div>

      <!-- 3. Concrete Examples Table (Z3 + ORC LLJIT) -->
      <div class="ca-card">
        <div class="ca-block-head">
          <span class="ca-section-label">Concrete Examples (Z3 + ORC LLJIT)</span>
          <span class="ca-count">${validExamples.length}</span>
        </div>
        ${
          validExamples.length > 0
            ? `<div class="ca-table-wrap">
                <table class="ca-table">
                  <thead>
                    <tr>
                      <th>Kind</th>
                      <th>Inputs</th>
                      <th>Output</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${validExamples
                      .map(
                        (ex) => `
                      <tr>
                        <td><span class="ca-kind-tag" title="${esc(ex.kind || '')}">${esc(formatExampleKind(ex.kind))}</span></td>
                        <td class="ca-cell-inputs">${esc(formatExampleInputs(ex))}</td>
                        <td class="ca-cell-out">${
                          ex.evaluated_jit
                            ? `<code class="ca-out-jit">${esc(ex.observed_output)}</code>`
                            : `<span class="ca-out-nonscalar">verified (non-scalar)</span>`
                        }</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
            : `<div class="ca-muted-note">No concrete examples synthesized for this function.</div>`
        }

        ${
          rejectedExamples.length > 0
            ? `<div class="ca-rejected-box" data-rejected-examples="1">
                <div class="ca-rejected-title">Near-Miss Rejected Inputs (${rejectedExamples.length})</div>
                <ul class="ca-rejected-list">
                  ${rejectedExamples
                    .map(
                      (rx) => `
                    <li class="ca-rejected-item">
                      <code class="ca-rejected-inputs">${esc(formatExampleInputs(rx))}</code>
                      <span class="ca-rejected-clause">violates ${esc(rx.violated_clause || rx.summary || 'precondition')}</span>
                    </li>`
                    )
                    .join('')}
                </ul>
              </div>`
            : ''
        }
      </div>

      <!-- 4. Interactive SpecAmbiguity Resolution Cards -->
      <div class="ca-card" data-spec-ambiguity-section="1">
        <div class="ca-block-head">
          <span class="ca-section-label">SpecAmbiguity Mutation Audit</span>
          ${mutationsAudited ? `<span class="ca-count">${questions.length} open</span>` : ''}
        </div>
        ${
          !mutationsAudited
            ? `<div class="ca-muted-note">Click <strong>Audit Spec Strength</strong> above to synthesize contract-valid mutants and surface underspecified edge cases.</div>`
            : `
              <div class="ca-mut-stats">
                <span class="ca-stat"><strong>${esc(fn.total_mutants ?? 0)}</strong> mutants</span>
                <span class="ca-stat tone-ok"><strong>${esc(fn.killed_by_contract ?? 0)}</strong> contract</span>
                <span class="ca-stat tone-cyan"><strong>${esc(fn.killed_by_test ?? 0)}</strong> test</span>
                <span class="ca-stat ${questions.length > 0 ? 'tone-warn' : 'tone-ok'}"><strong>${questions.length}</strong> surviving</span>
              </div>
              ${
                questions.length === 0
                  ? `<div class="ca-zero-banner" data-zero-ambiguity="1">
                      <span class="ca-check" aria-hidden="true">✓</span>
                      <span>Zero SpecAmbiguity — all non-equivalent mutants killed by contracts/tests</span>
                    </div>`
                  : `<div class="ca-amb-list">
                      ${questions
                        .map((q, idx) => {
                          const isPinning = pinningMutantId === q.mutant_id;
                          return `
                          <article class="ca-amb-card" data-ambiguity-card="${esc(q.mutant_id || idx)}">
                            <p class="ca-amb-question">${esc(q.question_text)}</p>
                            <div class="ca-amb-compare">
                              <div class="ca-amb-col cur">
                                <span class="ca-amb-col-lbl">Current returns</span>
                                <code class="ca-amb-val">${esc(q.current_output)}</code>
                              </div>
                              <div class="ca-amb-col mut">
                                <span class="ca-amb-col-lbl">Mutant (${esc(q.operator_name || 'mut')}) returns</span>
                                <code class="ca-amb-val">${esc(q.mutant_output)}</code>
                              </div>
                            </div>
                            ${
                              q.original_sexpr && q.mutated_sexpr
                                ? `<div class="ca-amb-diff"><code>${esc(q.original_sexpr)}</code> → <code>${esc(q.mutated_sexpr)}</code></div>`
                                : ''
                            }
                            <div class="ca-amb-actions">
                              <button
                                type="button"
                                class="ca-pin-btn"
                                data-audit-pin="${idx}"
                                ${Boolean(pinningMutantId) || auditingMutations ? 'disabled' : ''}
                                title="${esc(q.suggested_test_sexpr || 'Pin current return value as a verified regression test')}"
                              >
                                ${isPinning ? '<span class="ca-spinner sm" aria-hidden="true"></span>Pinning &amp; Verifying…' : 'Pin Current Behavior'}
                              </button>
                            </div>
                          </article>`;
                        })
                        .join('')}
                    </div>`
              }
            `
        }
      </div>

      ${
        node.id !== scopeId
          ? `<div class="insp-btn-row">
              <button type="button" class="insp-btn primary" data-insp-act="drill-node">Edit Blocks (L2)</button>
            </div>`
          : ''
      }
    </div>
  `;
}

function renderTelosFunctionInspector(node, scopeId, { contractAudit = null, activeFunctionTab = null } = {}) {
  const p = node.props || {};
  const params = Array.isArray(p.params) ? p.params : [];
  const effects = new Set(Array.isArray(p.effects) ? p.effects : []);
  const reqs = Array.isArray(p.requires) ? p.requires : [];
  const enss = Array.isArray(p.ensures) ? p.ensures : [];

  const resolvedTab =
    activeFunctionTab === 'audit' || activeFunctionTab === 'properties'
      ? activeFunctionTab
      : contractAudit?.canAudit || contractAudit?.data
        ? 'audit'
        : 'properties';

  const strengthMeta = formatStrengthMeta(contractAudit?.data);

  const tabBarHtml = `
    <div class="insp-subtabs" role="tablist" aria-label="Function inspector mode">
      <button
        type="button"
        class="insp-subtab${resolvedTab === 'audit' ? ' active' : ''}"
        role="tab"
        aria-selected="${resolvedTab === 'audit' ? 'true' : 'false'}"
        data-fn-tab="audit"
      >
        <span>Contract Audit</span>
        ${
          strengthMeta
            ? `<span class="ca-dot tone-${esc(strengthMeta.tone)}" aria-hidden="true"></span>`
            : ''
        }
      </button>
      <button
        type="button"
        class="insp-subtab${resolvedTab === 'properties' ? ' active' : ''}"
        role="tab"
        aria-selected="${resolvedTab === 'properties' ? 'true' : 'false'}"
        data-fn-tab="properties"
      >
        Properties
      </button>
    </div>
  `;

  if (resolvedTab === 'audit') {
    return `
      <div class="insp-section" data-insp-node="${esc(node.id)}">
        <div class="insp-badge-row">
          <span class="insp-pill" style="--pill-c:#10b981">FUNCTION</span>
          <span class="insp-id">${esc(p.symbolId || `fn:${node.title}`)}</span>
        </div>
        ${tabBarHtml}
        ${renderContractAuditTab(node, scopeId, contractAudit)}
      </div>
    `;
  }

  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#10b981">FUNCTION</span>
        <span class="insp-id">${esc(p.symbolId || `fn:${node.title}`)}</span>
      </div>
      ${tabBarHtml}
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

function renderLithosPolicySetInspector(graph, node, scopeId, diagnostics) {
  const p = node.props || {};
  const rules = graph.getChildren(node.id).filter((c) => c.kind === 'rule' || c.kind === 'obligation');
  const bindings = [];
  for (const e of graph.edges.values()) {
    if (e.source === node.id) {
      const grp = graph.getNode(e.target);
      if (grp && grp.kind === 'policy_group') {
        const mode = e.kind === 'shadow' ? 'shadow' : 'enforcing';
        bindings.push({ edgeId: e.id, groupName: grp.props?.groupName || grp.title, mode });
      }
    }
  }
  const diags = (diagnostics || []).filter((d) => d.nodeId === node.id || d.module === node.title);
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#22c55e">POLICY SET</span>
        <span class="insp-id">${esc(node.status || 'DRAFT')}</span>
      </div>
      <label class="insp-field">
        <span>PolicySet Name</span>
        <input type="text" data-lithos-ps-field="name" value="${esc(p.name || node.title.split('@')[0])}" />
      </label>
      <label class="insp-field">
        <span>Version</span>
        <div class="insp-list-row">
          <input type="text" data-lithos-ps-field="version" value="${esc(p.version || '2026.1')}" />
          <button type="button" class="insp-mini-btn" data-insp-act="lithos-bump-version" title="Fork published snapshot as a new draft version">v+</button>
        </div>
      </label>
      <label class="insp-field">
        <span>Author</span>
        <input type="text" data-prop-field="author" value="${esc(p.author || 'admin')}" />
      </label>
      ${p.parent_version ? `<div class="insp-muted">Parent version: <span class="insp-mono">${esc(p.parent_version)}</span></div>` : ''}
      <div class="insp-subhead">Rules (${rules.length})</div>
      <div class="insp-muted">${rules.length === 0 ? 'No rules yet. Drill in to add PEP rules.' : rules.map((r) => `${esc(r.props?.ruleId || r.title)} (${esc(r.props?.op || 'Open')}·${esc(r.props?.phase || 'Pre')})`).join(', ')}</div>
      <div class="insp-subhead">Wired PolicyGroups (${bindings.length})</div>
      <div class="insp-list">
        ${
          bindings.length === 0
            ? `<div class="insp-muted">Drag the right port to a PolicyGroup to bind this PolicySet.</div>`
            : bindings
                .map(
                  (b) => `
              <div class="insp-list-row">
                <span class="insp-mono">${esc(b.groupName)} (${esc(b.mode)})</span>
                <button type="button" class="insp-mini-btn danger" data-remove-edge="${esc(b.edgeId)}" title="Remove binding">×</button>
              </div>`
                )
                .join('')
        }
      </div>
      ${diags.map((d) => `<div class="insp-diag-box"><strong>${esc(d.code || 'Z3')}</strong>: ${esc(d.message)}</div>`).join('')}
      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Open Rules →</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

function renderLithosPolicyGroupInspector(graph, node, scopeId) {
  const p = node.props || {};
  const gname = p.groupName || node.title;
  const boundSets = [];
  const deployedServers = [];
  for (const e of graph.edges.values()) {
    if (e.target === node.id) {
      const src = graph.getNode(e.source);
      if (src && src.kind === 'policy_set') {
        boundSets.push({ edgeId: e.id, title: src.title, mode: e.kind === 'shadow' ? 'shadow' : 'enforcing' });
      }
    } else if (e.source === node.id) {
      const dst = graph.getNode(e.target);
      if (dst && dst.kind === 'server') {
        deployedServers.push(dst.title);
      }
    }
  }
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#38bdf8">POLICY GROUP</span>
        <span class="insp-id">${p.subscribed ? 'SUBSCRIBED' : 'ENCLAVE'}</span>
      </div>
      <label class="insp-field">
        <span>Group Name</span>
        <input type="text" data-lithos-grp-name="1" value="${esc(gname)}" placeholder="default, hipaa_phi, regulated..." />
      </label>
      <div class="insp-subhead">Bound PolicySets (${boundSets.length})</div>
      <div class="insp-list">
        ${
          boundSets.length === 0
            ? `<div class="insp-muted">Wire any PolicySet output port here to activate it on this group.</div>`
            : boundSets
                .map(
                  (b) => `
              <div class="insp-list-row">
                <span class="insp-mono">${esc(b.title)} · ${esc(b.mode)}</span>
                <button type="button" class="insp-mini-btn danger" data-remove-edge="${esc(b.edgeId)}" title="Disconnect">×</button>
              </div>`
                )
                .join('')
        }
      </div>
      <div class="insp-subhead">Participating Servers (${deployedServers.length})</div>
      <div class="insp-muted">${deployedServers.length ? deployedServers.map((s) => `<span class="insp-mono">${esc(s)}</span>`).join(', ') : 'No servers currently subscribed to this group.'}</div>
      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Effective PEPs →</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

function renderLithosServerInspector(graph, node, scopeId) {
  const p = node.props || {};
  const groups = Array.isArray(p.policyGroups) ? p.policyGroups : [];
  const children = graph.getChildren(node.id);
  const pepNodes = children.filter((c) => c.kind === 'operation_pep');
  const effRules = children.filter((c) => c.kind === 'effective_rule');
  const opCounts = new Map();
  for (const r of effRules) {
    const op = r.props?.op || 'Open';
    opCounts.set(op, (opCounts.get(op) || 0) + 1);
  }
  const ops = Array.isArray(p.ops) && p.ops.length ? p.ops : LITHOS_OPS;
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#6366f1">LITHOS SERVER</span>
        <span class="insp-id">${esc(node.status || 'HEALTHY')}</span>
      </div>
      <div class="insp-route">${esc(node.title)}${p.host ? ` · ${esc(p.host)}:${esc(p.port || 8080)}` : ''}</div>
      <div class="insp-subhead">Subscribed Policy Groups (${groups.length})</div>
      <div class="insp-list">
        ${groups.length ? groups.map((g) => `<div class="insp-list-row"><span class="insp-mono">${esc(g)}</span></div>`).join('') : '<div class="insp-muted">default</div>'}
      </div>
      <div class="insp-subhead">Active Operation PEPs (${ops.length} hooks · ${effRules.length} rules)</div>
      <div class="insp-list">
        ${ops
          .map((op) => {
            const cnt = opCounts.get(op) || 0;
            return `<div class="insp-list-row"><span class="insp-mono">${esc(op)} PEP</span><span class="insp-muted">${cnt} rule${cnt === 1 ? '' : 's'}</span></div>`;
          })
          .join('')}
      </div>
      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Inspect Server PEPs →</button>` : ''}
      </div>
    </div>
  `;
}

function renderLithosOperationPepInspector(graph, node) {
  const p = node.props || {};
  const op = p.op || 'Open';
  const isAuthoring = p.mode !== 'effective';
  const attachedByPhase = { Pre: [], Post: [], Except: [], Finally: [] };
  for (const e of graph.edges.values()) {
    if (e.source === node.id) {
      const dst = graph.getNode(e.target);
      const ph = ['Pre', 'Post', 'Except', 'Finally'].includes(e.sourcePort) ? e.sourcePort : (dst?.props?.phase || 'Pre');
      if (dst && attachedByPhase[ph]) attachedByPhase[ph].push(dst);
    }
  }
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:#f59e0b">OPERATION PEP</span>
        <span class="insp-id">${esc(op)}</span>
      </div>
      <p class="insp-hint">${
        isAuthoring
          ? 'Drag from Pre, Post, Except, or Finally ports on this PEP card to attach or re-wire policies, or click a quick-attach button below.'
          : 'Effective composed PEP hooks active across all bound PolicySets on this target.'
      }</p>
      ${
        isAuthoring
          ? `<div class="insp-subhead">Quick-Attach Policy to Hook</div>
             <div class="insp-btn-row" style="flex-wrap:wrap">
               <button type="button" class="insp-btn" data-lithos-attach-phase="Pre">+ Pre</button>
               <button type="button" class="insp-btn" data-lithos-attach-phase="Post">+ Post</button>
               <button type="button" class="insp-btn" data-lithos-attach-phase="Except">+ Except</button>
               <button type="button" class="insp-btn" data-lithos-attach-phase="Finally">+ Finally</button>
             </div>`
          : ''
      }
      <div class="insp-subhead">Attached Policies</div>
      ${['Pre', 'Post', 'Except', 'Finally']
        .map((ph) => {
          const list = attachedByPhase[ph];
          return `<div class="insp-list-row"><span class="insp-mono">${ph}</span><span class="insp-muted">${list.length ? list.map((r) => esc(r.props?.ruleId || r.title)).join(', ') : 'none'}</span></div>`;
        })
        .join('')}
    </div>
  `;
}

function renderLithosEffectiveRuleInspector(graph, node, diagnostics) {
  const p = node.props || {};
  const diags = (diagnostics || []).filter((d) => d.nodeId === node.id || d.nodeId === p.sourceRuleNodeId);
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:${p.mode === 'shadow' ? '#f59e0b' : '#22c55e'}">${esc((p.mode || 'enforcing').toUpperCase())}</span>
        <span class="insp-id">${esc(p.op || 'Open')}·${esc(p.phase || 'Pre')}·P${esc(p.priority ?? 100)}</span>
      </div>
      <div class="insp-route">${esc(p.ruleId || node.title)}</div>
      <div class="insp-muted">Owning PolicySet: <strong class="insp-mono">${esc(p.policySetTitle || p.policySetName || '')}</strong></div>
      ${p.groupName ? `<div class="insp-muted">Via PolicyGroup: <strong class="insp-mono">${esc(p.groupName)}</strong></div>` : ''}
      <div class="insp-muted" style="margin-top:6px">${esc(node.subtitle || '')}</div>
      ${diags.map((d) => `<div class="insp-diag-box"><strong>${esc(d.code || 'Z3')}</strong>: ${esc(d.message)}</div>`).join('')}
      <div class="insp-btn-row">
        ${p.sourceRuleNodeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Edit Blockly AST →</button>` : ''}
        ${p.policySetNodeId ? `<button type="button" class="insp-btn" data-lithos-jump-node="${esc(p.policySetNodeId)}">Open PolicySet ↗</button>` : ''}
      </div>
    </div>
  `;
}

function renderLithosRuleInspector(node, scopeId, diagnostics) {
  const p = node.props || {};
  const diags = (diagnostics || []).filter((d) => d.nodeId === node.id || d.module === node.title);
  return `
    <div class="insp-section" data-insp-node="${esc(node.id)}">
      <div class="insp-badge-row">
        <span class="insp-pill" style="--pill-c:${node.kind === 'obligation' ? '#10b981' : '#a855f7'}">${node.kind === 'obligation' ? 'OBLIGATION' : 'PEP RULE'}</span>
        <span class="insp-id">${esc(p.op || 'Open')}·${esc(p.phase || 'Pre')}·P${esc(p.priority ?? 100)}</span>
      </div>
      <label class="insp-field">
        <span>Rule ID</span>
        <input type="text" data-lithos-rule-field="ruleId" value="${esc(p.ruleId || node.title)}" />
      </label>
      <label class="insp-field">
        <span>Operation (Hook)</span>
        <select data-lithos-rule-field="op">
          ${LITHOS_OPS.map((o) => `<option value="${o}" ${(p.op || 'Open') === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
      </label>
      <label class="insp-field">
        <span>Execution Phase</span>
        <select data-lithos-rule-field="phase">
          ${LITHOS_PHASES.map((ph) => `<option value="${ph}" ${(p.phase || 'Pre') === ph ? 'selected' : ''}>${ph}</option>`).join('')}
        </select>
      </label>
      <label class="insp-field">
        <span>Priority (lower runs earlier, or higher precedence per phase)</span>
        <input type="number" data-lithos-rule-field="priority" value="${esc(p.priority ?? 100)}" />
      </label>
      ${diags.map((d) => `<div class="insp-diag-box"><strong>${esc(d.code || 'Z3')}</strong>: ${esc(d.message)}</div>`).join('')}
      <div class="insp-btn-row">
        ${node.id !== scopeId ? `<button type="button" class="insp-btn primary" data-insp-act="drill-node">Edit Rule Blocks →</button>` : ''}
        <button type="button" class="insp-btn danger" data-insp-act="del-selection">Delete</button>
      </div>
    </div>
  `;
}

function renderBlockInspector(scopeNode, blk, diagnostics, { canReturnToAudit = false } = {}) {
  const op = String(blk.op || 'RAW').toUpperCase();
  const f = blk.fields || {};
  const fieldInput = (key, label, placeholder = '') => `
    <label class="insp-field">
      <span>${esc(label)}</span>
      <input type="text" data-blk-field="${esc(key)}" value="${esc(f[key] ?? '')}" placeholder="${esc(placeholder)}" />
    </label>
  `;

  let bodyFields = '';
  if (op === 'WHEN') {
    bodyFields = `<p class="insp-hint">All nested predicates inside this <strong>WHEN</strong> block determine whether this rule triggers.</p>`;
  } else if (op === 'ALL_OF' || op === 'ANY_OF' || op === 'NOT') {
    bodyFields = `<p class="insp-hint">Boolean combinator (${op === 'ALL_OF' ? 'AND' : op === 'ANY_OF' ? 'OR' : 'NOT'}). Drag predicate blocks inside its scope rail.</p>`;
  } else if (op === 'COMPARE') {
    bodyFields = `
      <label class="insp-field">
        <span>Context Field</span>
        <select data-blk-field="field">
          ${LITHOS_CONTEXT_FIELDS.map((cf) => `<option value="${cf}" ${(f.field || 'req.str') === cf ? 'selected' : ''}>${cf}</option>`).join('')}
        </select>
      </label>
      ${fieldInput('key', 'Attribute Key', 'phi, transport_tls, purpose_of_use')}
      <label class="insp-field">
        <span>Operator</span>
        <select data-blk-field="op">
          ${LITHOS_CMP_OPS.map((co) => `<option value="${co}" ${(f.op || 'eq') === co ? 'selected' : ''}>${co}</option>`).join('')}
        </select>
      </label>
      ${fieldInput('value', 'Value (or field:key, CSV for "in")', 'true')}
    `;
  } else if (op === 'EXISTS') {
    bodyFields = `
      <label class="insp-field">
        <span>Context Field</span>
        <select data-blk-field="field">
          ${LITHOS_CONTEXT_FIELDS.map((cf) => `<option value="${cf}" ${(f.field || 'branch.avu') === cf ? 'selected' : ''}>${cf}</option>`).join('')}
        </select>
      </label>
      ${fieldInput('key', 'Attribute Key', 'jurisdiction')}
    `;
  } else if (op === 'EXPR_CALL') {
    bodyFields = `
      ${fieldInput('fn', 'Expression Function', 'csv_contains')}
      <label class="insp-field">
        <span>First Arg Context Field</span>
        <select data-blk-field="field">
          ${LITHOS_CONTEXT_FIELDS.map((cf) => `<option value="${cf}" ${(f.field || 'principal.avu') === cf ? 'selected' : ''}>${cf}</option>`).join('')}
        </select>
      </label>
      ${fieldInput('key', 'First Arg Key', 'groups')}
      ${fieldInput('rest', 'Additional Args (CSV)', 'hipaa_clinicians')}
    `;
  } else if (op === 'PEP_IF') {
    bodyFields = fieldInput('cond', 'Condition Expression (or JSON expr)', 'req.bool:transport_tls eq true');
  } else if (op === 'CALL_MSI') {
    const curMsi = f.msi || 'msi_emit_audit';
    const msiList = LITHOS_DEFAULT_MSIS.includes(curMsi) ? LITHOS_DEFAULT_MSIS : [curMsi, ...LITHOS_DEFAULT_MSIS];
    bodyFields = `
      <label class="insp-field">
        <span>Microservice (MSI)</span>
        <select data-blk-field="msi">
          ${msiList.map((m) => `<option value="${esc(m)}" ${curMsi === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
      </label>
      ${fieldInput('args', 'Arguments (comma-separated)', 'NORMAL, hipaa_access')}
    `;
  } else if (op === 'ALLOW') {
    bodyFields = `<p class="insp-hint">Explicitly permits the request when reached.</p>`;
  } else if (op === 'DENY') {
    bodyFields = fieldInput('reason', 'Deny Reason Message', 'Access denied by policy');
  } else if (op === 'BREAK_GLASS') {
    bodyFields = fieldInput('reason', 'Break-Glass Audit Reason', 'Emergency clinical access');
  } else if (op === 'LET') {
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
      ${
        canReturnToAudit
          ? `<button type="button" class="ca-back-link" data-audit-act="back-to-function">← Back to ${esc(scopeNode.title)} Contract Audit</button>`
          : ''
      }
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
  {
    graph,
    scopeId,
    selectedNodeIds,
    selectedEdgeId,
    selectedBlockId,
    contractAudit = null,
    onMutate,
    onDrill,
    onDuplicateSelection,
    onDeleteSelection,
    onSelectFunctionTab,
    onRunMutationAudit,
    onRefreshAudit,
    onPinBehavior,
    onDeselectBlock,
  }
) {
  if (!container || !graph) return;

  const nodeRoot = container.querySelector('[data-insp-node]');
  const nodeId = nodeRoot?.dataset.inspNode || null;
  const blkRoot = container.querySelector('[data-insp-block]');
  const blkId = blkRoot?.dataset.inspBlock || selectedBlockId;
  const blkScopeId = blkRoot?.dataset.scopeNode || scopeId;

  // Function inspector sub-tabs (Contract Audit / Properties)
  container.querySelectorAll('[data-fn-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.fnTab;
      if (tab === 'audit' || tab === 'properties') {
        onSelectFunctionTab?.(tab);
      }
    });
  });

  // Contract Audit actions
  container.querySelectorAll('[data-audit-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.auditAct;
      const fnNode = nodeId ? graph.getNode(nodeId) : null;
      if (act === 'run-mutations' && fnNode) {
        onRunMutationAudit?.(fnNode);
      } else if (act === 'refresh' && fnNode) {
        onRefreshAudit?.(fnNode);
      } else if (act === 'back-to-function') {
        onDeselectBlock?.();
      }
    });
  });

  // Pin Current Behavior buttons on SpecAmbiguity cards
  container.querySelectorAll('[data-audit-pin]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number.parseInt(btn.dataset.auditPin, 10);
      const fnNode = nodeId ? graph.getNode(nodeId) : null;
      const questions = Array.isArray(contractAudit?.data?.ambiguity_questions)
        ? contractAudit.data.ambiguity_questions
        : [];
      const q = Number.isInteger(idx) ? questions[idx] : null;
      if (fnNode && q) {
        onPinBehavior?.(fnNode, q);
      }
    });
  });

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

  // LithOS PEP PolicySet -> PolicyGroup binding enforcement mode
  container.querySelectorAll('[data-lithos-edge-mode]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!selectedEdgeId) return;
      const mode = el.value === 'shadow' ? 'shadow' : 'enforcing';
      graph.updateEdge(selectedEdgeId, {
        kind: mode,
        label: mode === 'shadow' ? 'SHADOW' : 'ENFORCING',
      });
      onMutate?.('edit-edge');
    });
  });

  // LithOS PolicySet fields (mark draft on edit)
  container.querySelectorAll('[data-lithos-ps-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      if (!cur) return;
      const key = el.dataset.lithosPsField;
      const nextVal = el.value.trim();
      const nextProps = { ...(cur.props || {}), [key]: nextVal, published: false };
      const title = `${nextProps.name || 'policy_set'}@${nextProps.version || '2026.1'}`;
      const rulesCount = graph.getChildren(nodeId).length;
      graph.updateNode(nodeId, {
        title,
        status: 'DRAFT',
        subtitle: `draft · ${rulesCount} rule${rulesCount === 1 ? '' : 's'}`,
        badges: ['DRAFT', `${rulesCount} RULES`],
        props: nextProps,
      });
      onMutate?.('edit-lithos-policyset');
    });
  });

  // LithOS PolicyGroup name
  container.querySelectorAll('[data-lithos-grp-name]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const gname = el.value.trim() || 'default';
      graph.updateNode(nodeId, {
        title: gname,
        props: { groupName: gname },
      });
      onMutate?.('edit-lithos-group');
    });
  });

  // LithOS Rule metadata (ruleId, op, phase, priority)
  container.querySelectorAll('[data-lithos-rule-field]').forEach((el) => {
    el.addEventListener('change', () => {
      if (!nodeId) return;
      const cur = graph.getNode(nodeId);
      if (!cur) return;
      const key = el.dataset.lithosRuleField;
      const val = key === 'priority' ? Number(el.value || 100) : el.value.trim();
      const nextProps = { ...(cur.props || {}), [key]: val };
      const title = nextProps.ruleId || cur.title;
      const op = nextProps.op || 'Open';
      const phase = nextProps.phase || 'Pre';
      const prio = nextProps.priority ?? 100;
      graph.updateNode(nodeId, {
        title,
        badges: [op, phase, `P${prio}`],
        props: nextProps,
      });
      onMutate?.('edit-lithos-rule');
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

  // Jump to another scope node (e.g. from Effective Policy -> owning PolicySet)
  container.querySelectorAll('[data-lithos-jump-node]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.lithosJumpNode;
      if (targetId) onDrill?.(targetId);
    });
  });

  // Quick-attach a new Policy to an Operation PEP phase port
  container.querySelectorAll('[data-lithos-attach-phase]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!nodeId) return;
      const pepNode = graph.getNode(nodeId);
      if (!pepNode || pepNode.kind !== 'operation_pep') return;
      const op = pepNode.props?.op || 'Open';
      const phase = btn.dataset.lithosAttachPhase || 'Pre';
      const parentSetId = pepNode.parentId;
      const existingRules = graph.getChildren(parentSetId).filter((c) => c.kind === 'rule' || c.kind === 'obligation');
      const idx = existingRules.length + 1;
      const rid = `${op.toLowerCase()}-${phase.toLowerCase()}-${idx}`;
      const isFinally = phase === 'Finally';
      const prio = isFinally ? 900 : 100;
      const ruleNode = graph.addNode({
        id: `${parentSetId}::rule:${rid}:${Date.now().toString(36)}`,
        parentId: parentSetId,
        level: 1,
        kind: isFinally ? 'obligation' : 'rule',
        title: rid,
        subtitle: isFinally ? 'ALWAYS → msi_emit_audit(NORMAL, policy_event)' : 'IF req.bool:transport_tls eq true → ALLOW',
        status: isFinally ? 'ACTIVE' : 'ENFORCE',
        badges: [op, phase, `P${prio}`],
        x: Math.round((pepNode.x || 48) + 340),
        y: Math.round((pepNode.y || 64) + existingRules.length * 144),
        width: 280,
        height: 122,
        inputs: [{ id: 'in', label: 'pep_hook', dataType: 'RequestCtx' }],
        outputs: [{ id: 'out', label: 'next', dataType: 'Effect' }],
        props: { ruleId: rid, op, phase, priority: prio, attached: true },
        blocks: isFinally
          ? [{ id: `blk_${Date.now().toString(36)}_msi`, op: 'CALL_MSI', color: '#f59e0b', fields: { msi: 'msi_emit_audit', args: 'NORMAL, policy_event' }, args: ['msi_emit_audit', 'NORMAL, policy_event'], slots: null }]
          : [
              {
                id: `blk_${Date.now().toString(36)}_when`,
                op: 'WHEN',
                color: '#8b5cf6',
                fields: { label: 'rule guard' },
                args: ['rule guard'],
                slots: {
                  body: [{ id: `blk_${Date.now().toString(36)}_cmp`, op: 'COMPARE', color: '#0ea5e9', fields: { field: 'req.bool', key: 'transport_tls', op: 'eq', value: 'true' }, args: ['req.bool(transport_tls)', 'eq', 'true'], slots: null }],
                },
              },
              { id: `blk_${Date.now().toString(36)}_allow`, op: 'ALLOW', color: '#10b981', fields: {}, args: ['ALLOW'], slots: null },
            ],
      });
      graph.addEdge({
        id: `pep:${pepNode.id}:${phase}->${ruleNode.id}`,
        source: pepNode.id,
        sourcePort: phase,
        target: ruleNode.id,
        targetPort: 'in',
        label: `${phase} · P${prio}`,
        kind: `pep-${phase.toLowerCase()}`,
      });
      onMutate?.('attach-lithos-rule');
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
      } else if (act === 'lithos-bump-version' && nodeId) {
        const cur = graph.getNode(nodeId);
        if (cur) {
          const oldVer = String(cur.props?.version || '2026.1');
          const m = oldVer.match(/^(.*?)(\d+)$/);
          const nextVer = m ? `${m[1]}${Number(m[2]) + 1}` : `${oldVer}.1`;
          const name = cur.props?.name || cur.title.split('@')[0];
          const rulesCount = graph.getChildren(nodeId).length;
          graph.updateNode(nodeId, {
            title: `${name}@${nextVer}`,
            status: 'DRAFT',
            subtitle: `draft · ${rulesCount} rule${rulesCount === 1 ? '' : 's'} · parent ${oldVer}`,
            badges: ['DRAFT', `${rulesCount} RULES`],
            props: {
              version: nextVer,
              parent_version: oldVer,
              published: false,
            },
          });
          onMutate?.('lithos-bump-version');
        }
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
