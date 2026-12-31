/**
 * Shared Workspace Contract Audit summary, strength normalization, and sorting helpers.
 *
 * Pure zero-dependency ESM — imported by both Node (`server/studio-bridge.mjs`)
 * and browser Studio components (`src/live/studio.js`, `src/components/workspace-audit-panel.js`).
 */

const STRENGTH_ORDER = Object.freeze({
  vacuous: 0,
  tautological: 1,
  partial: 2,
  unconstrained: 3,
  strong: 4,
});

/**
 * Normalizes a raw Telos contract strength string into one of the five canonical tiers.
 * Unknown, empty, or non-string values default to `'unconstrained'`.
 *
 * @param {unknown} raw
 * @returns {'vacuous' | 'tautological' | 'partial' | 'unconstrained' | 'strong'}
 */
export function normalizeStrength(raw) {
  if (typeof raw !== 'string') return 'unconstrained';
  const s = raw.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(STRENGTH_ORDER, s) ? s : 'unconstrained';
}

function compareCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Extracts normalized Trusted Computing Base (TCB) assumption entries and counts
 * from a single `telos ws explain --json` function report.
 *
 * Legacy payloads omitting `tcb_*` fields and malformed `tcb_assumptions` values
 * degrade cleanly to zero counts without throwing.
 *
 * @param {object | null | undefined} fn
 * @returns {{
 *   assumptions: Array<object>,
 *   total: number,
 *   contracted: number,
 *   uncontracted: number,
 *   hasOpaque: boolean,
 * }}
 */
export function inspectFunctionTcb(fn) {
  if (!fn || typeof fn !== 'object' || Array.isArray(fn)) {
    return { assumptions: [], total: 0, contracted: 0, uncontracted: 0, hasOpaque: false };
  }
  const assumptions = Array.isArray(fn.tcb_assumptions)
    ? fn.tcb_assumptions.filter((a) => a && typeof a === 'object' && !Array.isArray(a))
    : [];

  const directRaw = Number(fn.tcb_direct_count);
  const transRaw = Number(fn.tcb_transitive_count);
  const uncontractedRaw = Number(fn.tcb_uncontracted_count);
  const safeDirect = Number.isFinite(directRaw) && directRaw > 0 ? directRaw : 0;
  const safeTrans = Number.isFinite(transRaw) && transRaw > 0 ? transRaw : 0;
  const safeUncontracted = Number.isFinite(uncontractedRaw) && uncontractedRaw > 0 ? uncontractedRaw : 0;

  if (assumptions.length > 0) {
    let contracted = 0;
    let uncontracted = 0;
    for (const a of assumptions) {
      if (a.has_contract === true) contracted += 1;
      else uncontracted += 1;
    }
    return {
      assumptions,
      total: assumptions.length,
      contracted,
      uncontracted,
      hasOpaque: uncontracted > 0 || safeUncontracted > 0,
    };
  }

  const fallbackTotal = safeDirect + safeTrans;
  if (fallbackTotal > 0) {
    const uncontracted = Math.min(fallbackTotal, safeUncontracted);
    return {
      assumptions: [],
      total: fallbackTotal,
      contracted: fallbackTotal - uncontracted,
      uncontracted,
      hasOpaque: uncontracted > 0,
    };
  }

  return { assumptions: [], total: 0, contracted: 0, uncontracted: 0, hasOpaque: false };
}

/**
 * Aggregates workspace-level contract strength counts, mutation-testing metrics,
 * and Trusted Computing Base (TCB) assumption totals across a list of
 * `telos ws explain --json` function reports.
 *
 * Only non-null plain object entries are counted so `total_functions` always matches
 * the sum of `counts`.
 *
 * @param {Array<object>} [functions=[]]
 */
export function summarizeWorkspaceAudit(functions = []) {
  const counts = {
    strong: 0,
    partial: 0,
    unconstrained: 0,
    vacuous: 0,
    tautological: 0,
  };
  let totalFunctions = 0;
  let mutationsAudited = false;
  let totalMutants = 0;
  let killedByContract = 0;
  let killedByTest = 0;
  let survivingAmbiguities = 0;
  let tcbFunctions = 0;
  let tcbTotalAssumptions = 0;
  let tcbContractedAssumptions = 0;
  let tcbUncontractedAssumptions = 0;

  if (Array.isArray(functions)) {
    for (const fn of functions) {
      if (!fn || typeof fn !== 'object' || Array.isArray(fn)) continue;
      totalFunctions += 1;
      counts[normalizeStrength(fn.strength)] += 1;

      if (fn.mutations_audited) mutationsAudited = true;

      const fnMutants = Number(fn.total_mutants);
      if (Number.isFinite(fnMutants) && fnMutants > 0) totalMutants += fnMutants;

      const fnKilledContract = Number(fn.killed_by_contract);
      if (Number.isFinite(fnKilledContract) && fnKilledContract > 0) killedByContract += fnKilledContract;

      const fnKilledTest = Number(fn.killed_by_test);
      if (Number.isFinite(fnKilledTest) && fnKilledTest > 0) killedByTest += fnKilledTest;

      if (Array.isArray(fn.ambiguity_questions)) {
        survivingAmbiguities += fn.ambiguity_questions.length;
      }

      const tcb = inspectFunctionTcb(fn);
      if (tcb.total > 0) {
        tcbFunctions += 1;
        tcbTotalAssumptions += tcb.total;
        tcbContractedAssumptions += tcb.contracted;
        tcbUncontractedAssumptions += tcb.uncontracted;
      }
    }
  }

  const killed = killedByContract + killedByTest;
  const killRatePct = totalMutants > 0 ? Math.round((killed / totalMutants) * 1000) / 10 : null;

  return {
    total_functions: totalFunctions,
    counts,
    mutations_audited: mutationsAudited,
    total_mutants: totalMutants,
    killed_by_contract: killedByContract,
    killed_by_test: killedByTest,
    surviving_ambiguities: survivingAmbiguities,
    kill_rate_pct: killRatePct,
    tcb_functions: tcbFunctions,
    tcb_total_assumptions: tcbTotalAssumptions,
    tcb_contracted_assumptions: tcbContractedAssumptions,
    tcb_uncontracted_assumptions: tcbUncontractedAssumptions,
  };
}

/**
 * Returns a new sorted array of function audit reports ordered by severity:
 * `vacuous` -> `tautological` -> `partial` (descending by `ambiguity_questions.length`)
 * -> `unconstrained` -> `strong`, then `module_name` ascending, then `fn_name` ascending.
 *
 * @param {Array<object>} [functions=[]]
 * @returns {Array<object>}
 */
export function sortWorkspaceAuditFunctions(functions = []) {
  if (!Array.isArray(functions)) return [];
  const list = functions.filter((fn) => fn && typeof fn === 'object' && !Array.isArray(fn));
  list.sort((a, b) => {
    const sa = normalizeStrength(a.strength);
    const sb = normalizeStrength(b.strength);
    const rankDiff = STRENGTH_ORDER[sa] - STRENGTH_ORDER[sb];
    if (rankDiff !== 0) return rankDiff;

    if (sa === 'partial') {
      const ambA = Array.isArray(a.ambiguity_questions) ? a.ambiguity_questions.length : 0;
      const ambB = Array.isArray(b.ambiguity_questions) ? b.ambiguity_questions.length : 0;
      if (ambB !== ambA) return ambB - ambA;
    }

    const modA = typeof a.module_name === 'string' ? a.module_name : '';
    const modB = typeof b.module_name === 'string' ? b.module_name : '';
    if (modA !== modB) return compareCodeUnits(modA, modB);

    const fnA = typeof a.fn_name === 'string' ? a.fn_name : (typeof a.fn_id === 'string' ? a.fn_id : '');
    const fnB = typeof b.fn_name === 'string' ? b.fn_name : (typeof b.fn_id === 'string' ? b.fn_id : '');
    return compareCodeUnits(fnA, fnB);
  });
  return list;
}

/**
 * Counts open contract-audit issues (`vacuous + tautological + partial`) for badge display.
 *
 * @param {object | null | undefined} summary
 * @returns {number}
 */
export function countOpenAuditIssues(summary) {
  const c = summary?.counts;
  if (!c || typeof c !== 'object') return 0;
  return (Number(c.vacuous) || 0) + (Number(c.tautological) || 0) + (Number(c.partial) || 0);
}
