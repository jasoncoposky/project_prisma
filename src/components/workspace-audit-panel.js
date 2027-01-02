/**
 * Pure HTML renderer & filter helpers for Prisma Studio's right-rail
 * Workspace Contract Audit dashboard (`#studioAuditHost`).
 *
 * Zero-dependency ESM usable in both Node unit tests and browser Studio.
 */

import {
  normalizeStrength,
  inspectFunctionTcb,
  summarizeWorkspaceAudit,
  sortWorkspaceAuditFunctions,
} from '../model/audit-summary.js';

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function compareCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

const VALID_FILTERS = new Set(['all', 'needs-audit', 'strong', 'unconstrained', 'tcb']);

function matchesExpandedKey(expandedKey, modName, fnId, displayName) {
  if (typeof expandedKey !== 'string' || !expandedKey) return false;
  if (expandedKey === `${modName}::${fnId}`) return true;
  if (displayName && expandedKey === `${modName}::${displayName}`) return true;
  if (fnId && expandedKey === fnId) return true;
  return false;
}

function renderTcbAssumptionsDetail(tcb) {
  const assumptions = Array.isArray(tcb?.assumptions) ? tcb.assumptions : [];
  if (assumptions.length === 0) {
    const total = Number(tcb?.total) || 0;
    const msg =
      total > 0
        ? `${total} external TCB assumption(s) (${Number(tcb?.contracted) || 0} contracted · ${Number(tcb?.uncontracted) || 0} opaque).`
        : 'None — 100% pure verified Telos.';
    return `
      <div class="audit-tcb-detail" data-wa-tcb-detail="1">
        <div class="audit-tcb-heading">Trusted Computing Base Assumptions</div>
        <div class="${total > 0 ? 'audit-tcb-no-clauses' : 'audit-tcb-empty'}">${esc(msg)}</div>
      </div>
    `;
  }

  const itemsHtml = assumptions
    .map((entry) => {
      const kind = entry.kind === 'fn_ptr'
        ? 'fn_ptr'
        : (typeof entry.kind === 'string' && entry.kind.trim() ? entry.kind.trim() : 'extern');
      const symbol = typeof entry.symbol === 'string' && entry.symbol.trim()
        ? entry.symbol.trim()
        : '(unknown)';
      const cName = typeof entry.c_name === 'string' ? entry.c_name.trim() : '';
      const viaFn = typeof entry.via_fn === 'string' ? entry.via_fn.trim() : '';
      const isDirect = entry.is_direct === true;
      const hasContract = entry.has_contract === true;
      const kindLabel = kind === 'extern' && cName ? `extern (${cName})` : kind;
      const originLabel = isDirect ? 'direct' : (viaFn ? `via ${viaFn}` : 'transitive');
      const statusLabel = hasContract ? 'CONTRACTED' : 'OPAQUE';
      const statusTone = hasContract ? 'contracted' : 'opaque';

      const engClauses = Array.isArray(entry.ensures_english)
        ? entry.ensures_english.filter((c) => typeof c === 'string' && c.trim())
        : [];
      const sexprClauses = Array.isArray(entry.ensures_sexpr)
        ? entry.ensures_sexpr.filter((c) => typeof c === 'string' && c.trim())
        : [];
      const clauses = engClauses.length > 0 ? engClauses : sexprClauses;
      const clausesAreSexpr = engClauses.length === 0 && sexprClauses.length > 0;

      return `
        <li class="audit-tcb-item">
          <div class="audit-tcb-item-head">
            <code class="audit-tcb-symbol" title="${esc(symbol)}">${esc(symbol)}</code>
            <span class="audit-tcb-status audit-tcb-status--${statusTone}">${statusLabel}</span>
          </div>
          <div class="audit-tcb-item-meta">
            <span class="audit-tcb-kind">${esc(kindLabel)}</span>
            <span class="audit-tcb-origin">${esc(originLabel)}</span>
          </div>
          ${
            clauses.length > 0
              ? `<ul class="audit-tcb-clauses${clausesAreSexpr ? ' is-sexpr' : ''}">${clauses
                  .map((clause) => `<li>${esc(clause)}</li>`)
                  .join('')}</ul>`
              : `<div class="audit-tcb-no-clauses">${
                  hasContract
                    ? 'Assumed boundary contract postcondition'
                    : 'No assumed postcondition (uncontracted boundary)'
                }</div>`
          }
        </li>
      `;
    })
    .join('');

  return `
    <div class="audit-tcb-detail" data-wa-tcb-detail="1">
      <div class="audit-tcb-heading">Trusted Computing Base Assumptions</div>
      <ul class="audit-tcb-list" aria-label="Trusted Computing Base Assumptions">${itemsHtml}</ul>
    </div>
  `;
}

function normalizeFilter(raw) {
  return typeof raw === 'string' && VALID_FILTERS.has(raw) ? raw : 'all';
}

function strengthMeta(raw) {
  const tier = normalizeStrength(raw);
  if (tier === 'strong') return { tier, label: 'STRONG', tone: 'strong' };
  if (tier === 'partial') return { tier, label: 'PARTIAL', tone: 'partial' };
  if (tier === 'vacuous') return { tier, label: 'VACUOUS', tone: 'danger' };
  if (tier === 'tautological') return { tier, label: 'TAUTOLOGICAL', tone: 'danger' };
  return { tier: 'unconstrained', label: 'UNCONSTRAINED', tone: 'unconstrained' };
}

function computeKillBarSegments(summary) {
  const totalMutants = Number(summary?.total_mutants) || 0;
  if (totalMutants <= 0) {
    return { contract: 0, test: 0, surviving: 0 };
  }
  const c = Math.max(0, Number(summary?.killed_by_contract) || 0);
  const t = Math.max(0, Number(summary?.killed_by_test) || 0);
  const s = Math.max(0, Number(summary?.surviving_ambiguities) || 0);
  const denom = Math.max(totalMutants, c + t + s);
  if (denom <= 0) {
    return { contract: 0, test: 0, surviving: 0 };
  }
  const contractTenths = Math.min(1000, Math.floor((c * 1000) / denom));
  const testTenths = Math.min(1000 - contractTenths, Math.floor((t * 1000) / denom));
  const survivingTenths = Math.min(1000 - contractTenths - testTenths, Math.floor((s * 1000) / denom));
  return {
    contract: contractTenths / 10,
    test: testTenths / 10,
    surviving: survivingTenths / 10,
  };
}

/**
 * Filters workspace function audit reports by strength filter chip, exact module name,
 * and case-insensitive substring query against `fn_name`, `fn_id`, and `module_name`.
 *
 * @param {Array<object>} [functions=[]]
 * @param {{ filter?: string, moduleFilter?: string, query?: string }} [opts={}]
 * @returns {Array<object>}
 */
export function filterWorkspaceAuditFunctions(
  functions = [],
  { filter = 'all', moduleFilter = '', query = '' } = {}
) {
  if (!Array.isArray(functions)) return [];
  const activeFilter = normalizeFilter(filter);
  const modFilter = typeof moduleFilter === 'string' ? moduleFilter : '';
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';

  const out = [];
  for (const fn of functions) {
    if (!fn || typeof fn !== 'object' || Array.isArray(fn)) continue;

    if (activeFilter !== 'all') {
      if (activeFilter === 'tcb') {
        if (inspectFunctionTcb(fn).total === 0) continue;
      } else {
        const s = normalizeStrength(fn.strength);
        if (activeFilter === 'needs-audit') {
          if (s !== 'vacuous' && s !== 'tautological' && s !== 'partial') continue;
        } else if (activeFilter === 'strong') {
          if (s !== 'strong') continue;
        } else if (activeFilter === 'unconstrained') {
          if (s !== 'unconstrained') continue;
        }
      }
    }

    if (modFilter) {
      const fnMod = typeof fn.module_name === 'string' ? fn.module_name : '';
      if (fnMod !== modFilter) continue;
    }

    if (needle) {
      const fnName = typeof fn.fn_name === 'string' ? fn.fn_name.toLowerCase() : '';
      const fnId = typeof fn.fn_id === 'string' ? fn.fn_id.toLowerCase() : '';
      const fnMod = typeof fn.module_name === 'string' ? fn.module_name.toLowerCase() : '';
      let matched = fnName.includes(needle) || fnId.includes(needle) || fnMod.includes(needle);
      if (!matched) {
        const tcb = inspectFunctionTcb(fn);
        matched = tcb.assumptions.some((a) => {
          const sym = typeof a.symbol === 'string' ? a.symbol.toLowerCase() : '';
          const cn = typeof a.c_name === 'string' ? a.c_name.toLowerCase() : '';
          const via = typeof a.via_fn === 'string' ? a.via_fn.toLowerCase() : '';
          return sym.includes(needle) || cn.includes(needle) || via.includes(needle);
        });
      }
      if (!matched) continue;
    }

    out.push(fn);
  }
  return out;
}

function formatRowMetric(fn) {
  if (fn.mutations_audited) {
    const total = Math.max(0, Number(fn.total_mutants) || 0);
    const killed =
      Math.max(0, Number(fn.killed_by_contract) || 0) +
      Math.max(0, Number(fn.killed_by_test) || 0);
    const openAmb = Array.isArray(fn.ambiguity_questions) ? fn.ambiguity_questions.length : 0;
    if (openAmb > 0) {
      return {
        text: `${killed}/${total} · ${openAmb} open`,
        tone: 'warn',
      };
    }
    return {
      text: `${killed}/${total}`,
      tone: total > 0 && killed >= total ? 'ok' : 'muted',
    };
  }
  const reqCount = Array.isArray(fn.requires_english)
    ? fn.requires_english.length
    : Array.isArray(fn.requires_sexpr)
      ? fn.requires_sexpr.length
      : 0;
  const ensCount = Array.isArray(fn.ensures_english)
    ? fn.ensures_english.length
    : Array.isArray(fn.ensures_sexpr)
      ? fn.ensures_sexpr.length
      : 0;
  return {
    text: `${reqCount} req · ${ensCount} ens`,
    tone: 'muted',
  };
}

/**
 * Renders only the triage list contents (inside `[data-wa-list="1"]`), enabling
 * live search input filtering without replacing the search input DOM node.
 */
export function renderWorkspaceAuditListHtml({
  bridgeAvailable = false,
  loading = false,
  mutating = false,
  functions = [],
  hasScanned = false,
  filter = 'all',
  moduleFilter = '',
  query = '',
  expandedKey = '',
} = {}) {
  const safeFns = Array.isArray(functions)
    ? functions.filter((fn) => fn && typeof fn === 'object' && !Array.isArray(fn))
    : [];

  if (!hasScanned && safeFns.length === 0) {
    if (loading || mutating) {
      return `
        <div class="wa-empty wa-loading-note" role="status">
          <span class="ca-spinner sm" aria-hidden="true"></span>
          <span>${mutating ? 'Auditing workspace contracts with mutations…' : 'Scanning workspace contracts…'}</span>
        </div>
      `;
    }
    if (!bridgeAvailable) {
      return `<div class="wa-empty">No workspace audit results in standalone mode.</div>`;
    }
    return `<div class="wa-empty">Click Scan Workspace to audit contracts across this workspace.</div>`;
  }

  const filtered = filterWorkspaceAuditFunctions(safeFns, { filter, moduleFilter, query });
  const sorted = sortWorkspaceAuditFunctions(filtered);

  if (sorted.length === 0) {
    return `<div class="wa-empty">${
      safeFns.length === 0 ? 'No functions found in this workspace.' : 'No functions match the current filter.'
    }</div>`;
  }

  const itemsHtml = sorted
    .map((fn) => {
      const modName = typeof fn.module_name === 'string' ? fn.module_name : '';
      const fnId = typeof fn.fn_id === 'string' && fn.fn_id ? fn.fn_id : (typeof fn.fn_name === 'string' ? fn.fn_name : '');
      const displayName = typeof fn.fn_name === 'string' && fn.fn_name ? fn.fn_name : fnId || '(unnamed)';
      const rowKey = `${modName}::${fnId}`;
      const meta = strengthMeta(fn.strength);
      const metric = formatRowMetric(fn);
      const tcb = inspectFunctionTcb(fn);
      const isExpanded = tcb.total > 0 && matchesExpandedKey(expandedKey, modName, fnId, displayName);
      const opaqueCountForTitle = Math.min(
        tcb.total,
        Math.max(
          tcb.uncontracted,
          Number.isFinite(Number(fn.tcb_uncontracted_count)) && Number(fn.tcb_uncontracted_count) > 0
            ? Number(fn.tcb_uncontracted_count)
            : 0
        )
      );
      const tcbBadgeHtml =
        tcb.total > 0
          ? `<span class="audit-tcb-badge ${
              tcb.hasOpaque ? 'audit-tcb-badge--opaque' : 'audit-tcb-badge--contracted'
            }" title="${esc(
              tcb.hasOpaque
                ? `${tcb.total} TCB assumption(s) (${opaqueCountForTitle} opaque/uncontracted)`
                : `${tcb.total} contracted TCB assumption(s)`
            )}">TCB: ${tcb.total}</span>`
          : '';
      const titleHint = fn.strength_reason
        ? `${modName ? `${modName}::` : ''}${displayName} — ${fn.strength_reason}`
        : `Jump to ${modName ? `${modName}::` : ''}${displayName}`;

      return `
        <li class="wa-fn-item${isExpanded ? ' is-expanded' : ''}"><button
          type="button"
          class="wa-fn-row"
          data-wa-jump-mod="${esc(modName)}"
          data-wa-jump-fn="${esc(fnId)}"
          data-wa-strength="${esc(meta.tier)}"
          title="${esc(titleHint)}"
        >
          <span class="wa-fn-top">
            <span class="wa-fn-name">${esc(displayName)}</span>
            <span class="wa-fn-pills">
              ${tcbBadgeHtml}
              <span class="wa-strength-pill tone-${esc(meta.tone)}">${esc(meta.label)}</span>
            </span>
          </span>
          <span class="wa-fn-meta">
            <span class="wa-mod-pill">${esc(modName || 'workspace')}</span>
            <span class="wa-fn-metric tone-${esc(metric.tone)}">${esc(metric.text)}</span>
          </span>
        </button>${
          tcb.total > 0
            ? `<button
                type="button"
                class="audit-tcb-toggle"
                data-wa-expand="${esc(rowKey)}"
                aria-expanded="${isExpanded ? 'true' : 'false'}"
                aria-label="${esc(`${isExpanded ? 'Collapse' : 'Expand'} ${tcb.total} TCB assumption${tcb.total === 1 ? '' : 's'} for ${displayName}`)}"
              >
                <span class="audit-tcb-caret" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
                <span>TCB assumptions (${tcb.total})</span>
              </button>`
            : ''
        }${isExpanded && tcb.total > 0 ? renderTcbAssumptionsDetail(tcb) : ''}</li>
      `;
    })
    .join('');

  return `<ul class="wa-fn-items" aria-label="Audited functions">${itemsHtml}</ul>`;
}

function isSpecRunning(specularState, proto, specPath) {
  if (proto?.running === true) return true;
  if (!specPath) return false;
  if (typeof specularState?.runningSpecPath === 'string' && specularState.runningSpecPath === specPath) {
    return true;
  }
  const runningSpecs = specularState?.runningSpecs;
  if (runningSpecs instanceof Set) return runningSpecs.has(specPath);
  if (Array.isArray(runningSpecs)) return runningSpecs.includes(specPath);
  return false;
}

function formatSpecularMetrics(lastResult) {
  const distinct = Math.max(0, Number(lastResult?.distinct_states) || 0);
  const generated = Math.max(0, Number(lastResult?.states_generated) || 0);
  const depth = Math.max(0, Number(lastResult?.depth) || 0);
  const elapsed = Math.max(0, Number(lastResult?.elapsed_ms) || 0);
  return `${distinct} distinct · ${generated} generated · depth ${depth} · ${elapsed} ms`;
}

/**
 * Renders the Horizontal Model Checking (Specular TLA+/TLC) dashboard section.
 *
 * @param {object} [specularState={}]
 * @returns {string}
 */
export function renderSpecularProtocolsSection(specularState = {}) {
  const st = specularState && typeof specularState === 'object' ? specularState : {};
  const loading = Boolean(st.loading);
  const error = typeof st.error === 'string' ? st.error.trim() : '';
  const isAvailable =
    st.available !== undefined
      ? Boolean(st.available)
      : st.specularAvailable !== undefined
        ? Boolean(st.specularAvailable)
        : true;
  const protocols = Array.isArray(st.protocols)
    ? st.protocols.filter((p) => p && typeof p === 'object' && !Array.isArray(p))
    : [];

  let verifiedCount = 0;
  let failedCount = 0;
  for (const proto of protocols) {
    const lr = proto.lastResult;
    if (lr && typeof lr === 'object') {
      if (lr.ok === true) verifiedCount += 1;
      else if (lr.ok === false) failedCount += 1;
    }
  }

  const hasAnyResult = verifiedCount > 0 || failedCount > 0;
  const pillText =
    loading && protocols.length === 0
      ? 'Loading…'
      : hasAnyResult
        ? `${verifiedCount}/${protocols.length} verified`
        : `${protocols.length} protocol${protocols.length === 1 ? '' : 's'}`;
  const pillTone =
    failedCount > 0
      ? 'audit-specular-pill--violation'
      : protocols.length > 0 && verifiedCount === protocols.length
        ? 'audit-specular-pill--verified'
        : 'audit-specular-pill--neutral';

  let bodyHtml = '';
  if (loading && protocols.length === 0) {
    bodyHtml = `
      <div class="audit-specular-empty" role="status">
        <span class="ca-spinner sm" aria-hidden="true"></span>
        <span>Discovering TLA+ specifications…</span>
      </div>
    `;
  } else if (protocols.length === 0) {
    bodyHtml = `<div class="audit-specular-empty">No TLA+ protocol specifications found in <code>specs/tla/</code>.</div>`;
  } else {
    const itemsHtml = protocols
      .map((proto) => {
        const name = typeof proto.name === 'string' && proto.name.trim() ? proto.name.trim() : '(unnamed)';
        const specPath = typeof proto.specPath === 'string' ? proto.specPath : '';
        const cfgPath = typeof proto.cfgPath === 'string' ? proto.cfgPath : '';
        const hasTraceSpec = proto.hasTraceSpec === true;
        const lastResult = proto.lastResult && typeof proto.lastResult === 'object' ? proto.lastResult : null;
        const running = isSpecRunning(st, proto, specPath);

        let statusLabel = 'READY';
        let statusTone = 'ready';
        if (running) {
          statusLabel = 'RUNNING';
          statusTone = 'running';
        } else if (lastResult) {
          const verdict = typeof lastResult.verdict === 'string' ? lastResult.verdict.trim().toUpperCase() : '';
          if (lastResult.ok === true) {
            statusLabel = 'VERIFIED';
            statusTone = 'verified';
          } else if (verdict === 'TIMEOUT') {
            statusLabel = 'TIMEOUT';
            statusTone = 'timeout';
          } else if (verdict === 'ERROR' || (!verdict && !lastResult.violated_invariant && lastResult.error)) {
            statusLabel = 'ERROR';
            statusTone = 'error';
          } else {
            statusLabel = 'VIOLATION';
            statusTone = 'violation';
          }
        }

        let resultHtml = '';
        if (lastResult) {
          const violatedInv =
            typeof lastResult.violated_invariant === 'string' ? lastResult.violated_invariant.trim() : '';
          const resultErr = typeof lastResult.error === 'string' ? lastResult.error.trim() : '';
          const hasCounts =
            lastResult.ok === true ||
            (Number(lastResult.distinct_states) || 0) > 0 ||
            (Number(lastResult.states_generated) || 0) > 0 ||
            (Number(lastResult.depth) || 0) > 0 ||
            (Number(lastResult.elapsed_ms) || 0) > 0;
          const failureParts = [];
          if (!lastResult.ok && violatedInv) {
            failureParts.push(
              `<div class="audit-specular-failure">Violated invariant: <code>${esc(violatedInv)}</code></div>`
            );
          }
          if (!lastResult.ok && resultErr) {
            failureParts.push(`<div class="audit-specular-failure">${esc(resultErr)}</div>`);
          }
          const metricsHtml = hasCounts
            ? `<div class="audit-specular-metrics">${esc(formatSpecularMetrics(lastResult))}</div>`
            : '';
          resultHtml = `<div class="audit-specular-result">${failureParts.join('')}${metricsHtml}</div>`;
        }

        const canRun = isAvailable && Boolean(specPath) && Boolean(cfgPath);
        const btnAttrs = running
          ? 'disabled aria-busy="true"'
          : !canRun
            ? `disabled${!isAvailable ? ' title="Specular TLC runner unavailable"' : ''}`
            : '';

        return `
          <li class="audit-specular-item">
            <div class="audit-specular-item-top">
              <div class="audit-specular-name-wrap">
                <span class="audit-specular-name" title="${esc(specPath || name)}">${esc(name)}</span>
                <span class="audit-specular-badges">
                  <span class="audit-specular-status audit-specular-status--${statusTone}">${statusLabel}</span>
                  ${
                    hasTraceSpec
                      ? `<span class="audit-specular-trace-badge" title="Loop A trace validation spec available">TRACE</span>`
                      : ''
                  }
                </span>
              </div>
              <button
                type="button"
                class="btn audit-specular-run-btn"
                data-wa-specular-run="${esc(specPath)}"
                data-wa-specular-cfg="${esc(cfgPath)}"
                aria-label="${esc(`Run TLC model check for ${name}`)}"
                ${btnAttrs}
              >${running ? '<span class="ca-spinner sm" aria-hidden="true"></span>Running…' : 'Run TLC'}</button>
            </div>
            ${resultHtml}
          </li>
        `;
      })
      .join('');
    bodyHtml = `<ul class="audit-specular-list" aria-label="Specular TLA+ protocols">${itemsHtml}</ul>`;
  }

  const unavailableNoteHtml = !isAvailable
    ? `<div class="audit-specular-empty" role="note">Specular TLC runner unavailable (requires <code>specular_run.py</code>, <code>tla2tools.jar</code>, and Java).</div>`
    : '';

  return `
    <section class="audit-specular" data-wa-specular="1" aria-label="Horizontal Specular Model Checking">
      <div class="audit-specular-head">
        <h2 class="audit-specular-heading">Horizontal Model Checking (Specular TLA+/TLC)</h2>
        <span class="audit-specular-pill ${pillTone}">${esc(pillText)}</span>
      </div>
      ${error ? `<div class="audit-specular-error" role="alert">${esc(error)}</div>` : ''}
      ${unavailableNoteHtml}
      ${bodyHtml}
    </section>
  `;
}

/**
 * Renders the full right-rail Workspace Contract Audit dashboard HTML.
 *
 * @param {object} [state={}]
 * @returns {string}
 */
export function renderWorkspaceAuditPanelHtml({
  bridgeAvailable = false,
  workspaceName = '',
  loading = false,
  mutating = false,
  error = '',
  functions = [],
  hasScanned = false,
  filter = 'all',
  moduleFilter = '',
  query = '',
  includePrivate = false,
  expandedKey = '',
  specular = null,
} = {}) {
  const safeFns = Array.isArray(functions)
    ? functions.filter((fn) => fn && typeof fn === 'object' && !Array.isArray(fn))
    : [];
  const summary = summarizeWorkspaceAudit(safeFns);
  const activeFilter = normalizeFilter(filter);
  const busy = Boolean(loading || mutating);
  const actionsDisabled = !bridgeAvailable || busy;

  const strongPct =
    summary.total_functions > 0
      ? Math.round((summary.counts.strong / summary.total_functions) * 100)
      : 0;
  const openCount =
    summary.counts.partial + summary.counts.vacuous + summary.counts.tautological;
  const vacTautCount = summary.counts.vacuous + summary.counts.tautological;
  const killRateDisplay = summary.kill_rate_pct === null ? '—' : `${summary.kill_rate_pct}%`;
  const segs = computeKillBarSegments(summary);
  const tcbFootprintText =
    summary.tcb_total_assumptions > 0
      ? `${summary.tcb_contracted_assumptions} contracted · ${summary.tcb_uncontracted_assumptions} opaque`
      : '0 external assumptions';
  const tcbPillTone =
    summary.tcb_uncontracted_assumptions > 0
      ? 'audit-tcb-pill--opaque'
      : summary.tcb_total_assumptions > 0
        ? 'audit-tcb-pill--contracted'
        : 'audit-tcb-pill--pure';

  const modules = Array.from(
    new Set(
      safeFns
        .map((fn) => (typeof fn.module_name === 'string' ? fn.module_name : ''))
        .filter(Boolean)
    )
  ).sort(compareCodeUnits);

  const filterChips = [
    { key: 'all', label: 'All', count: summary.total_functions },
    { key: 'needs-audit', label: 'Needs Audit', count: openCount },
    { key: 'strong', label: 'Strong', count: summary.counts.strong },
    { key: 'unconstrained', label: 'Unconstrained', count: summary.counts.unconstrained },
    { key: 'tcb', label: 'TCB', count: summary.tcb_functions },
  ];

  const listHtml = renderWorkspaceAuditListHtml({
    bridgeAvailable,
    loading,
    mutating,
    functions: safeFns,
    hasScanned,
    filter: activeFilter,
    moduleFilter,
    query,
    expandedKey,
  });

  return `
    <div class="wa-panel" data-workspace-audit-panel="1">
      ${
        workspaceName
          ? `<div class="wa-ws-header">
              <span class="wa-ws-label">Workspace Audit</span>
              <span class="wa-ws-name" title="${esc(workspaceName)}">${esc(workspaceName)}</span>
            </div>`
          : ''
      }

      ${
        !bridgeAvailable
          ? `<div class="wa-offline-note" role="note">
              Open a local Telos workspace to run Z3 Contract Audit.
            </div>`
          : ''
      }

      <div class="wa-actions">
        <div class="wa-action-btns">
          <button
            type="button"
            class="btn wa-btn-scan"
            data-wa-act="scan"
            ${actionsDisabled ? 'disabled' : ''}
          >
            ${loading ? '<span class="ca-spinner sm" aria-hidden="true"></span>Scanning…' : 'Scan Workspace'}
          </button>
          <button
            type="button"
            class="btn wa-btn-mutate"
            data-wa-act="scan-mutations"
            ${actionsDisabled ? 'disabled' : ''}
          >
            ${mutating ? '<span class="ca-spinner sm" aria-hidden="true"></span>Auditing…' : 'Audit Mutants'}
          </button>
        </div>
        <label class="wa-private-toggle">
          <input
            type="checkbox"
            data-wa-toggle="include-private"
            ${includePrivate ? 'checked' : ''}
            ${actionsDisabled ? 'disabled' : ''}
          />
          <span>Include private</span>
        </label>
      </div>

      ${
        error
          ? `<div class="wa-error-banner" role="alert">
              <div class="wa-error-text">${esc(error)}</div>
              <button
                type="button"
                class="btn wa-retry-btn"
                data-wa-act="retry"
                ${actionsDisabled ? 'disabled' : ''}
              >Retry</button>
            </div>`
          : ''
      }

      <div class="wa-kpi-grid" data-wa-kpi-strip="1" aria-label="Workspace contract health summary">
        <div class="wa-kpi-tile tone-strong">
          <span class="wa-kpi-label">Strong</span>
          <span class="wa-kpi-value">${summary.counts.strong}</span>
          <span class="wa-kpi-sub">${strongPct}% of ${summary.total_functions}</span>
        </div>

        <div class="wa-kpi-tile ${openCount > 0 || summary.surviving_ambiguities > 0 ? 'tone-warn' : 'tone-neutral'}">
          <span class="wa-kpi-label">Partial / Open</span>
          <span class="wa-kpi-value">${openCount}</span>
          <span class="wa-kpi-sub">${summary.surviving_ambiguities} open</span>
        </div>

        <div class="wa-kpi-tile ${vacTautCount > 0 ? 'tone-danger' : 'tone-neutral'}">
          <span class="wa-kpi-label">Unconstrained</span>
          <span class="wa-kpi-value">${summary.counts.unconstrained}</span>
          <span class="wa-kpi-sub">${
            vacTautCount > 0
              ? `${vacTautCount} vacuous/tautological`
              : 'no postcondition'
          }</span>
        </div>

        <div class="wa-kpi-tile tone-kill">
          <span class="wa-kpi-label">Kill Rate</span>
          <span class="wa-kpi-value">${esc(killRateDisplay)}</span>
          <div
            class="wa-kill-bar"
            data-kill-bar="1"
            role="img"
            aria-label="Mutant kill breakdown: ${summary.killed_by_contract} contract, ${summary.killed_by_test} test, ${summary.surviving_ambiguities} surviving"
          >
            <span
              class="wa-kill-seg seg-contract"
              data-kill-seg="contract"
              style="width:${segs.contract}%"
              title="Killed by contract: ${summary.killed_by_contract}"
            ></span>
            <span
              class="wa-kill-seg seg-test"
              data-kill-seg="test"
              style="width:${segs.test}%"
              title="Killed by test: ${summary.killed_by_test}"
            ></span>
            <span
              class="wa-kill-seg seg-surviving"
              data-kill-seg="surviving"
              style="width:${segs.surviving}%"
              title="Surviving ambiguities: ${summary.surviving_ambiguities}"
            ></span>
          </div>
        </div>
      </div>

      <div
        class="audit-tcb-pill ${tcbPillTone}"
        data-wa-tcb-summary="1"
        aria-label="TCB Footprint: ${esc(tcbFootprintText)}"
      >
        <span class="audit-tcb-pill-label">TCB Footprint</span>
        <span class="audit-tcb-pill-val">${esc(tcbFootprintText)}</span>
      </div>

      <div class="wa-filters">
        <div class="wa-chip-row" role="group" aria-label="Filter by contract strength or TCB">
          ${filterChips
            .map(
              (chip) => `
            <button
              type="button"
              class="wa-chip${activeFilter === chip.key ? ' active' : ''}"
              data-wa-filter="${esc(chip.key)}"
              data-audit-filter="${esc(chip.key)}"
              aria-pressed="${activeFilter === chip.key ? 'true' : 'false'}"
            >
              <span>${esc(chip.label)}</span>
              <span class="wa-chip-count">${chip.count}</span>
            </button>`
            )
            .join('')}
        </div>

        <div class="wa-filter-inputs">
          <select class="wa-select" data-wa-module="1" aria-label="Filter by module">
            <option value=""${moduleFilter === '' ? ' selected' : ''}>All modules</option>
            ${modules
              .map(
                (mod) =>
                  `<option value="${esc(mod)}"${moduleFilter === mod ? ' selected' : ''}>${esc(mod)}</option>`
              )
              .join('')}
          </select>
          <input
            class="wa-search"
            type="search"
            data-wa-query="1"
            value="${esc(query)}"
            placeholder="Filter functions…"
            aria-label="Filter functions"
            autocomplete="off"
            spellcheck="false"
          />
        </div>
      </div>

      <div class="wa-fn-list" data-wa-list="1" role="region" aria-label="Audited functions">
        ${listHtml}
      </div>
      ${specular && typeof specular === 'object' ? renderSpecularProtocolsSection(specular) : ''}
    </div>
  `;
}
