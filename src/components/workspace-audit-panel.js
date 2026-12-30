/**
 * Pure HTML renderer & filter helpers for Prisma Studio's right-rail
 * Workspace Contract Audit dashboard (`#studioAuditHost`).
 *
 * Zero-dependency ESM usable in both Node unit tests and browser Studio.
 */

import {
  normalizeStrength,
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

const VALID_FILTERS = new Set(['all', 'needs-audit', 'strong', 'unconstrained']);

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
  const contract = Math.min(100, Math.floor((c / denom) * 1000) / 10);
  const remAfterContract = Math.max(0, Math.floor((100 - contract) * 10) / 10);
  const test = Math.min(remAfterContract, Math.floor((t / denom) * 1000) / 10);
  const remAfterTest = Math.max(0, Math.floor((100 - contract - test) * 10) / 10);
  const surviving = Math.min(remAfterTest, Math.floor((s / denom) * 1000) / 10);
  return { contract, test, surviving };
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
      const s = normalizeStrength(fn.strength);
      if (activeFilter === 'needs-audit') {
        if (s !== 'vacuous' && s !== 'tautological' && s !== 'partial') continue;
      } else if (activeFilter === 'strong') {
        if (s !== 'strong') continue;
      } else if (activeFilter === 'unconstrained') {
        if (s !== 'unconstrained') continue;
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
      if (!fnName.includes(needle) && !fnId.includes(needle) && !fnMod.includes(needle)) {
        continue;
      }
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
      const meta = strengthMeta(fn.strength);
      const metric = formatRowMetric(fn);
      const titleHint = fn.strength_reason
        ? `${modName ? `${modName}::` : ''}${displayName} — ${fn.strength_reason}`
        : `Jump to ${modName ? `${modName}::` : ''}${displayName}`;

      return `
        <li class="wa-fn-item"><button
          type="button"
          class="wa-fn-row"
          data-wa-jump-mod="${esc(modName)}"
          data-wa-jump-fn="${esc(fnId)}"
          data-wa-strength="${esc(meta.tier)}"
          title="${esc(titleHint)}"
        >
          <span class="wa-fn-top">
            <span class="wa-fn-name">${esc(displayName)}</span>
            <span class="wa-strength-pill tone-${esc(meta.tone)}">${esc(meta.label)}</span>
          </span>
          <span class="wa-fn-meta">
            <span class="wa-mod-pill">${esc(modName || 'workspace')}</span>
            <span class="wa-fn-metric tone-${esc(metric.tone)}">${esc(metric.text)}</span>
          </span>
        </button></li>
      `;
    })
    .join('');

  return `<ul class="wa-fn-items" aria-label="Audited functions">${itemsHtml}</ul>`;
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

      <div class="wa-filters">
        <div class="wa-chip-row" role="group" aria-label="Filter by contract strength">
          ${filterChips
            .map(
              (chip) => `
            <button
              type="button"
              class="wa-chip${activeFilter === chip.key ? ' active' : ''}"
              data-wa-filter="${esc(chip.key)}"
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
    </div>
  `;
}
