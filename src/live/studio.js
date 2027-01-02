import {
  listLenses,
  getLens,
  SAMPLE_DATASETS,
  PrismaCdcClient,
  createSwarmReplayEvents,
  WorkspaceSession,
  telosWorkspaceToPrismaGraph,
  BLOCK_PALETTE,
  renderInspectorHtml,
  wireInspectorEvents,
} from '../index.js';
import { summarizeWorkspaceAudit, countOpenAuditIssues } from '../model/audit-summary.js';
import {
  renderWorkspaceAuditPanelHtml,
  renderWorkspaceAuditListHtml,
  renderSpecularProtocolsSection,
} from '../components/workspace-audit-panel.js';

const canvas = document.getElementById('studioCanvas');
const lensSelect = document.getElementById('lensSelect');
const workspaceNameBadge = document.getElementById('workspaceNameBadge');
const workspaceModeTag = document.getElementById('workspaceModeTag');
const wsWatchBadge = document.getElementById('wsWatchBadge');
const dirtyBadge = document.getElementById('dirtyBadge');
const newWsBtn = document.getElementById('newWsBtn');
const openWsBtn = document.getElementById('openWsBtn');
const saveWsBtn = document.getElementById('saveWsBtn');
const verifyWsBtn = document.getElementById('verifyWsBtn');
const auditWsBtn = document.getElementById('auditWsBtn');
const closeWsBtn = document.getElementById('closeWsBtn');

const cdcPopoverBtn = document.getElementById('cdcPopoverBtn');
const cdcPopover = document.getElementById('cdcPopover');
const legendPopoverBtn = document.getElementById('legendPopoverBtn');
const legendPopover = document.getElementById('legendPopover');
const sseUrlInput = document.getElementById('sseUrlInput');
const connectBtn = document.getElementById('connectBtn');
const pauseBtn = document.getElementById('pauseBtn');
const simulateBtn = document.getElementById('simulateBtn');
const loadSampleBtn = document.getElementById('loadSampleBtn');
const connectionText = document.getElementById('connectionText');

const paletteTitleEl = document.getElementById('paletteTitle');
const paletteLevelBadge = document.getElementById('paletteLevelBadge');
const paletteContainer = document.getElementById('paletteContainer');
const workspaceRailTitleEl = document.getElementById('workspaceRailTitle');
const moduleListEl = document.getElementById('moduleList');
const moduleCountEl = document.getElementById('moduleCount');

const welcomeOverlay = document.getElementById('welcomeOverlay');
const welcomeNewBtn = document.getElementById('welcomeNewBtn');
const welcomeOpenLocalBtn = document.getElementById('welcomeOpenLocalBtn');
const welcomeOpenFileBtn = document.getElementById('welcomeOpenFileBtn');
const welcomeSampleBtn = document.getElementById('welcomeSampleBtn');
const welcomeDiscoveredWrap = document.getElementById('welcomeDiscoveredWrap');
const welcomeDiscoveredList = document.getElementById('welcomeDiscoveredList');

const tabInspectorBtn = document.getElementById('tabInspectorBtn');
const tabAuditBtn = document.getElementById('tabAuditBtn');
const auditBadgeCount = document.getElementById('auditBadgeCount');
const tabLiveBtn = document.getElementById('tabLiveBtn');
const liveBadgeCount = document.getElementById('liveBadgeCount');
const panelInspector = document.getElementById('panelInspector');
const panelAudit = document.getElementById('panelAudit');
const panelLive = document.getElementById('panelLive');
const studioInspectorHost = document.getElementById('studioInspectorHost');
const studioAuditHost = document.getElementById('studioAuditHost');

const diagCountEl = document.getElementById('diagCount');
const diagSummaryEl = document.getElementById('diagSummary');
const diagListEl = document.getElementById('diagList');
const agentListEl = document.getElementById('agentList');
const agentCountEl = document.getElementById('agentCount');
const topicFilterInput = document.getElementById('topicFilterInput');
const clearFeedBtn = document.getElementById('clearFeedBtn');
const eventFeedEl = document.getElementById('eventFeed');
const eventCountEl = document.getElementById('eventCount');
const payloadPreEl = document.getElementById('payloadPre');

const liveStatusEl = document.getElementById('liveStatus');
const statBridgeEl = document.getElementById('statBridge');
const statSeqEl = document.getElementById('statSeq');
const statHlcEl = document.getElementById('statHlc');
const statNodesEl = document.getElementById('statNodes');
const statEdgesEl = document.getElementById('statEdges');

// Dialogs
const newWsDialog = document.getElementById('newWsDialog');
const newWsForm = document.getElementById('newWsForm');
const newWsNameInput = document.getElementById('newWsNameInput');
const newWsDirField = document.getElementById('newWsDirField');
const newWsDirInput = document.getElementById('newWsDirInput');
const newWsStarterField = document.getElementById('newWsStarterField');
const newWsStarterInput = document.getElementById('newWsStarterInput');
const newWsLensSelect = document.getElementById('newWsLensSelect');
const newWsError = document.getElementById('newWsError');
const newWsCancelBtn = document.getElementById('newWsCancelBtn');

const openWsDialog = document.getElementById('openWsDialog');
const openWsBridgeSection = document.getElementById('openWsBridgeSection');
const discoverList = document.getElementById('discoverList');
const openWsPathInput = document.getElementById('openWsPathInput');
const openWsPathBtn = document.getElementById('openWsPathBtn');
const openWsJsonFileBtn = document.getElementById('openWsJsonFileBtn');
const openWsError = document.getElementById('openWsError');
const openWsCancelBtn = document.getElementById('openWsCancelBtn');

const dirtyDialog = document.getElementById('dirtyDialog');
const dirtyCancelBtn = document.getElementById('dirtyCancelBtn');
const dirtyDiscardBtn = document.getElementById('dirtyDiscardBtn');
const dirtySaveBtn = document.getElementById('dirtySaveBtn');

const session = new WorkspaceSession({ apiBase: '' });

const state = {
  events: [],
  diagnostics: [],
  discovered: [],
  selectedEventIdx: -1,
  topicFilter: '',
  paused: false,
  showingSample: false,
  workspaceName: '',
  simTimer: null,
  renderRaf: null,
  dirtyAgents: false,
  dirtyTree: false,
  dirtyFeed: false,
  dirtyPayload: false,
  restoringHistory: false,
  lastHistoryKey: '',
  lastSeq: null,
  lastHlc: null,
  lastAnnounce: '',
  pendingDrill: null,
  activeRightTab: 'inspector',
  wsWatchSource: null,
  wsWatchDir: '',
  suppressWatchUntil: 0,
  contractAudits: new Map(),
  moduleExplainLoaded: new Set(),
  moduleExplainLoading: new Set(),
  fnExplainLoading: new Set(),
  fnMutationLoading: new Set(),
  fnPinningMutant: new Map(),
  auditErrors: new Map(),
  functionInspectorTab: null,
  explainEpoch: 0,
  workspaceAudit: {
    loading: false,
    mutating: false,
    hasScanned: false,
    error: '',
    functions: [],
    filter: 'all',
    moduleFilter: '',
    query: '',
    includePrivate: false,
    expandedKey: '',
    abortController: null,
    lastWithMutations: false,
  },
  specular: {
    epoch: 0,
    loading: false,
    loadedDir: '',
    available: false,
    repoDir: '',
    specsDir: null,
    protocols: [],
    runningSpecs: new Set(),
    checkAbortControllers: new Map(),
    error: '',
    abortController: null,
  },
  agents: new Map([
    ['Architect', { role: 'Architect', status: 'idle', task: 'Standing by for workspace plan' }],
    ['Implementer', { role: 'Implementer', status: 'idle', task: 'Ready for verified synthesis' }],
    ['Verifier', { role: 'Verifier', status: 'idle', task: 'Z3 QF_ABV solver idle' }],
  ]),
};

function announce(msg) {
  liveStatusEl.textContent = msg;
}

function setRightTab(tab) {
  const next = tab === 'live' || tab === 'audit' ? tab : 'inspector';
  state.activeRightTab = next;
  const isInsp = next === 'inspector';
  const isAudit = next === 'audit';
  const isLive = next === 'live';

  tabInspectorBtn.classList.toggle('active', isInsp);
  tabInspectorBtn.setAttribute('aria-selected', String(isInsp));
  panelInspector.hidden = !isInsp;

  if (tabAuditBtn && panelAudit) {
    tabAuditBtn.classList.toggle('active', isAudit);
    tabAuditBtn.setAttribute('aria-selected', String(isAudit));
    panelAudit.hidden = !isAudit;
  }

  tabLiveBtn.classList.toggle('active', isLive);
  tabLiveBtn.setAttribute('aria-selected', String(isLive));
  panelLive.hidden = !isLive;
}

function canRunWorkspaceAudit() {
  return session.mode === 'bridge-telos' && session.bridgeAvailable && Boolean(session.dir);
}

function updateAuditBadge() {
  if (!auditBadgeCount) return;
  const openIssues = countOpenAuditIssues(summarizeWorkspaceAudit(state.workspaceAudit.functions));
  auditBadgeCount.textContent = String(openIssues);
  auditBadgeCount.classList.toggle('has-errors', openIssues > 0);
}

function buildSpecularViewState() {
  const sp = state.specular;
  const showSpecular =
    canRunWorkspaceAudit() ||
    sp.loading ||
    sp.protocols.length > 0 ||
    Boolean(sp.error);
  if (!showSpecular) return null;
  return {
    loading: sp.loading,
    available: sp.available,
    error: sp.error,
    repoDir: sp.repoDir,
    specsDir: sp.specsDir,
    protocols: sp.protocols,
    runningSpecs: sp.runningSpecs,
  };
}

function renderWorkspaceAuditPanel() {
  updateAuditBadge();
  if (!studioAuditHost) return;
  const wa = state.workspaceAudit;
  studioAuditHost.innerHTML = renderWorkspaceAuditPanelHtml({
    bridgeAvailable: canRunWorkspaceAudit(),
    workspaceName: session.isOpen() ? (session.name || canvas.graph.title || '') : '',
    loading: wa.loading,
    mutating: wa.mutating,
    error: wa.error,
    functions: wa.functions,
    hasScanned: wa.hasScanned,
    filter: wa.filter,
    moduleFilter: wa.moduleFilter,
    query: wa.query,
    includePrivate: wa.includePrivate,
    expandedKey: wa.expandedKey,
    specular: buildSpecularViewState(),
  });
}

function renderSpecularSectionOnly() {
  if (!studioAuditHost) return;
  const existing = studioAuditHost.querySelector('[data-wa-specular="1"]');
  const viewState = buildSpecularViewState();
  if (!existing || !viewState) {
    renderWorkspaceAuditPanel();
    return;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = renderSpecularProtocolsSection(viewState).trim();
  const nextEl = tpl.content.firstElementChild;
  if (nextEl) {
    existing.replaceWith(nextEl);
  } else {
    renderWorkspaceAuditPanel();
  }
}

function resetSpecularState() {
  const sp = state.specular;
  sp.epoch += 1;
  if (sp.abortController) {
    try { sp.abortController.abort(); } catch {}
    sp.abortController = null;
  }
  for (const ac of sp.checkAbortControllers.values()) {
    try { ac.abort(); } catch {}
  }
  sp.checkAbortControllers.clear();
  sp.loading = false;
  sp.loadedDir = '';
  sp.available = Boolean(session.bridgeInfo?.specularAvailable);
  sp.repoDir = '';
  sp.specsDir = null;
  sp.protocols = [];
  sp.runningSpecs.clear();
  sp.error = '';
}

function focusSpecularRunButton(specPath, { allowBodyFocus = false } = {}) {
  if (!studioAuditHost || !specPath || panelAudit?.hidden) return;
  const specularEl = studioAuditHost.querySelector('[data-wa-specular="1"]');
  const active = document.activeElement;
  const canMoveFocus =
    (allowBodyFocus && active === document.body) ||
    Boolean(specularEl && specularEl.contains(active));
  if (!canMoveFocus) return;
  const btn = Array.from(studioAuditHost.querySelectorAll('[data-wa-specular-run]')).find(
    (el) => el.getAttribute('data-wa-specular-run') === specPath
  );
  if (btn instanceof HTMLElement && !btn.disabled) {
    btn.focus();
  }
}

async function loadWorkspaceSpecular({ force = false } = {}) {
  if (!canRunWorkspaceAudit()) {
    resetSpecularState();
    renderWorkspaceAuditPanel();
    return;
  }
  const sp = state.specular;
  const targetDir = session.dir;
  if (!force && sp.loadedDir === targetDir && !sp.error) return;

  if (sp.abortController) {
    try { sp.abortController.abort(); } catch {}
    sp.abortController = null;
  }
  const ac = new AbortController();
  sp.abortController = ac;
  const epoch = sp.epoch;
  sp.loading = true;
  sp.error = '';
  renderSpecularSectionOnly();

  try {
    const res = await session.getWorkspaceSpecular({ dir: targetDir, signal: ac.signal });
    if (ac.signal.aborted || epoch !== sp.epoch || sp.abortController !== ac || session.dir !== targetDir) return;
    if (res && res.ok) {
      sp.available = Boolean(res.specularAvailable);
      sp.repoDir = res.repoDir || '';
      sp.specsDir = res.specsDir || null;
      sp.protocols = Array.isArray(res.protocols) ? res.protocols : [];
      sp.loadedDir = targetDir;
      sp.error = '';
    } else {
      sp.error = res?.error || 'Failed to discover Specular TLA+ specifications';
    }
  } catch (err) {
    if (err?.name === 'AbortError' || ac.signal.aborted || epoch !== sp.epoch || session.dir !== targetDir) return;
    sp.error = err?.message || 'Failed to discover Specular TLA+ specifications';
  } finally {
    if (epoch === sp.epoch && sp.abortController === ac) {
      sp.abortController = null;
      sp.loading = false;
      renderSpecularSectionOnly();
    }
  }
}

async function runWorkspaceSpecularCheck(specPath, cfgPath) {
  if (!canRunWorkspaceAudit() || !specPath || !cfgPath) return;
  const sp = state.specular;
  if (sp.runningSpecs.has(specPath)) return;

  const targetDir = session.dir;
  const epoch = sp.epoch;
  const ac = new AbortController();
  const protoEntry = sp.protocols.find((p) => p && p.specPath === specPath);
  const protoName = protoEntry?.name || specPath;

  sp.runningSpecs.add(specPath);
  sp.checkAbortControllers.set(specPath, ac);
  sp.error = '';
  renderSpecularSectionOnly();
  announce(`Running TLC model check for ${protoName}…`);

  try {
    const res = await session.runSpecularCheck({ specPath, cfgPath, signal: ac.signal });
    if (ac.signal.aborted || epoch !== sp.epoch || session.dir !== targetDir) return;
    if (res && res.result && typeof res.result === 'object') {
      const idx = sp.protocols.findIndex((p) => p && p.specPath === specPath);
      if (idx >= 0) {
        sp.protocols[idx] = { ...sp.protocols[idx], lastResult: res.result };
      }
      const verdict = typeof res.result.verdict === 'string' ? res.result.verdict.toUpperCase() : '';
      if (res.result.ok) {
        announce(
          `TLC verified ${res.protocol || protoName}: ${res.result.distinct_states} distinct states in ${res.result.elapsed_ms} ms`
        );
      } else if (verdict === 'TIMEOUT') {
        announce(`TLC timed out for ${res.protocol || protoName}: ${res.result.error || 'execution limit exceeded'}`);
      } else if (verdict === 'ERROR') {
        announce(`TLC error for ${res.protocol || protoName}: ${res.result.error || 'unexpected TLC error'}`);
      } else {
        const reason = res.result.violated_invariant || res.result.error || 'invariant violation';
        announce(`TLC violation in ${res.protocol || protoName}: ${reason}`);
      }
    } else {
      const errMsg = res?.error || `TLC model check failed for ${protoName}`;
      sp.error = errMsg;
      announce(`TLC check failed: ${errMsg}`);
    }
  } catch (err) {
    if (err?.name === 'AbortError' || ac.signal.aborted || epoch !== sp.epoch || session.dir !== targetDir) return;
    sp.error = err?.message || `TLC model check error for ${protoName}`;
    announce(`TLC check error: ${sp.error}`);
  } finally {
    if (sp.checkAbortControllers.get(specPath) === ac) {
      sp.checkAbortControllers.delete(specPath);
    }
    if (epoch === sp.epoch && session.dir === targetDir) {
      const prevSpecularEl = studioAuditHost?.querySelector('[data-wa-specular="1"]');
      const shouldRestoreFocus =
        !panelAudit?.hidden &&
        (document.activeElement === document.body ||
          Boolean(prevSpecularEl && prevSpecularEl.contains(document.activeElement)));
      sp.runningSpecs.delete(specPath);
      renderSpecularSectionOnly();
      if (shouldRestoreFocus) {
        focusSpecularRunButton(specPath, { allowBodyFocus: true });
      }
    }
  }
}

function resetWorkspaceAudit({ preserveFilters = false } = {}) {
  const wa = state.workspaceAudit;
  if (wa.abortController) {
    try { wa.abortController.abort(); } catch {}
    wa.abortController = null;
  }
  wa.loading = false;
  wa.mutating = false;
  wa.hasScanned = false;
  wa.error = '';
  wa.functions = [];
  wa.lastWithMutations = false;
  wa.expandedKey = '';
  if (!preserveFilters) {
    wa.filter = 'all';
    wa.moduleFilter = '';
    wa.query = '';
    wa.includePrivate = false;
  }
  if (!preserveFilters || !canRunWorkspaceAudit() || state.specular.loadedDir !== session.dir) {
    resetSpecularState();
  }
  renderWorkspaceAuditPanel();
}

function updateWorkspaceChrome() {
  const open = session.isOpen();
  welcomeOverlay.hidden = open;

  const modeLabels = {
    none: 'Closed',
    'bridge-telos': 'Local Telos',
    'browser-json': 'Browser JSON',
    sample: 'Sample',
    'live-cdc': 'Live CDC',
  };

  workspaceNameBadge.textContent = open ? (session.name || canvas.graph.title || 'Workspace') : 'No workspace';
  workspaceModeTag.textContent = modeLabels[session.mode] || 'Standalone';
  const dirty = session.isDirty(canvas.graph);
  dirtyBadge.hidden = !dirty;

  saveWsBtn.disabled = !open;
  closeWsBtn.disabled = !open;
  const canVerify = session.mode === 'bridge-telos' && session.bridgeAvailable;
  verifyWsBtn.disabled = !canVerify;
  verifyWsBtn.title = canVerify
    ? 'Verify workspace with Z3 (telos ws verify · Ctrl+Shift+V)'
    : 'Open or create a local Telos workspace (Ctrl+O) to run Z3 verification';

  if (auditWsBtn) {
    const canAuditWs = canRunWorkspaceAudit();
    auditWsBtn.disabled = !canAuditWs;
    auditWsBtn.title = canAuditWs
      ? 'Audit workspace contracts (Z3 explain & SpecAmbiguity dashboard)'
      : 'Open a local Telos workspace to run Z3 Contract Audit';
  }

  if (workspaceRailTitleEl) {
    workspaceRailTitleEl.textContent = open ? `Outline · ${canvas.graph.title}` : 'Workspace outline';
  }
}

function setConnectionUI(mode, label) {
  cdcPopoverBtn.dataset.state = mode;
  connectionText.textContent = label;
  const isConnected = mode === 'connected' || mode === 'connecting' || mode === 'reconnecting' || mode === 'paused';
  connectBtn.textContent = isConnected ? 'Disconnect' : 'Connect stream';
  pauseBtn.disabled = !(mode === 'connected' || mode === 'paused' || mode === 'simulating');
}

function updateTelemetry() {
  const g = canvas.graph;
  statNodesEl.textContent = String(g.nodes.size);
  statEdgesEl.textContent = String(g.edges.size);
  let rootCount = 0;
  for (const n of g.nodes.values()) {
    if (n.parentId === null) ++rootCount;
  }
  moduleCountEl.textContent = String(rootCount);
  eventCountEl.textContent = String(state.events.length);

  const errCount = state.diagnostics.length;
  liveBadgeCount.textContent = errCount > 0 ? `${errCount}!` : String(state.events.length);
  liveBadgeCount.classList.toggle('has-errors', errCount > 0);
  updateWorkspaceChrome();
}

// ---- Left Rail: Context-Sensitive Draggable Palette ----
function renderPalette() {
  const g = canvas.graph;
  const lens = getLens(g.lens);
  const lvl = g.getScopeLevel(canvas.scopeId);
  const scopeNode = canvas.scopeId ? g.getNode(canvas.scopeId) : null;
  const isBlockly = Boolean(
    scopeNode &&
      !g.hasChildren(scopeNode.id) &&
      (scopeNode.blocks?.length > 0 || lvl >= 2 || ['function', 'rule', 'handler'].includes(scopeNode.kind))
  );

  paletteLevelBadge.textContent = isBlockly ? 'L2 AST' : `L${lvl}`;
  paletteTitleEl.textContent = isBlockly ? 'Blockly Palette' : lvl === 0 ? 'Workspace Palette' : 'Module Palette';
  paletteContainer.innerHTML = '';

  if (isBlockly) {
    for (const grp of BLOCK_PALETTE) {
      const heading = document.createElement('div');
      heading.className = 'palette-group-title';
      heading.textContent = grp.group;
      const grid = document.createElement('div');
      grid.className = 'palette-grid';
      for (const item of grp.items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'palette-card';
        btn.draggable = true;
        btn.style.setProperty('--pal-c', item.color);
        btn.innerHTML = `
          <span class="palette-icon">+</span>
          <span class="palette-meta">
            <span class="palette-label">${item.op} · ${item.label}</span>
            <span class="palette-desc">${item.desc}</span>
          </span>
        `;
        btn.addEventListener('dragstart', (e) => {
          e.dataTransfer?.setData('application/x-prisma-block-op', item.op);
          e.dataTransfer?.setData('text/plain', item.op);
        });
        btn.addEventListener('click', () => {
          canvas.addBlockOfKind(item.op);
          announce(`Added ${item.op} block`);
        });
        grid.appendChild(btn);
      }
      paletteContainer.append(heading, grid);
    }
    return;
  }

  const kinds = [];
  for (const [kind, meta] of Object.entries(lens.nodeKinds || {})) {
    if (!meta.canCreate) continue;
    if (meta.level !== undefined && meta.level !== lvl) continue;
    kinds.push({ kind, ...meta });
  }
  if (kinds.length === 0) {
    for (const [kind, meta] of Object.entries(lens.nodeKinds || {})) {
      if (meta.canCreate) kinds.push({ kind, ...meta });
    }
  }

  const grid = document.createElement('div');
  grid.className = 'palette-grid';
  for (const item of kinds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-card';
    btn.draggable = true;
    btn.style.setProperty('--pal-c', item.color);
    btn.innerHTML = `
      <span class="palette-icon">${item.icon || '+'}</span>
      <span class="palette-meta">
        <span class="palette-label">${item.label}</span>
        <span class="palette-desc">Drag onto canvas or click to add</span>
      </span>
    `;
    btn.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('application/x-prisma-node-kind', item.kind);
      e.dataTransfer?.setData('text/plain', item.kind);
    });
    btn.addEventListener('click', () => {
      if (!session.isOpen()) {
        session.createStandaloneWorkspace({ name: 'Untitled Workspace', lens: lensSelect.value });
        updateWorkspaceChrome();
      }
      const created = canvas.addNodeOfKind(item.kind);
      if (created) announce(`Created ${item.label}: ${created.title}`);
    });
    grid.appendChild(btn);
  }
  paletteContainer.appendChild(grid);
}

const ACTIVE_DEV_RECENT_MS = 10 * 60 * 1000;
const ACTIVE_DEV_LIVE_TTL_MS = 3 * 60 * 1000;

function formatRelativeAge(mtimeMs) {
  const sec = Math.max(0, Math.round((Date.now() - mtimeMs) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  return `${min}m ago`;
}

function syncActiveDevFromGraph(graph, { changedModules = [], addedNodeIds = [] } = {}) {
  const now = Date.now();
  const changedSet = new Set(changedModules.map((m) => `mod:${m}`));
  const addedSet = new Set(addedNodeIds);
  const existing = canvas.activeDevNodes;
  const next = new Map();

  for (const node of graph.getChildren(null)) {
    const prev = existing.get(node.id);
    if (changedSet.has(node.id) || addedSet.has(node.id)) {
      next.set(node.id, {
        reason: 'editing',
        label: 'EDITING',
        detail: addedSet.has(node.id) ? 'New module detected on disk' : 'Modified live on disk',
        updatedAt: now,
        ttlMs: ACTIVE_DEV_LIVE_TTL_MS,
      });
    } else if (node.props?.gitDirty) {
      next.set(node.id, {
        reason: 'uncommitted',
        label: 'IN DEV',
        detail: `Uncommitted git changes (${node.props.gitStatus || 'M'})`,
        updatedAt: node.props.mtimeMs || now,
      });
    } else if (typeof node.props?.mtimeMs === 'number' && now - node.props.mtimeMs <= ACTIVE_DEV_RECENT_MS) {
      next.set(node.id, {
        reason: 'recent',
        label: 'IN DEV',
        detail: `Modified ${formatRelativeAge(node.props.mtimeMs)}`,
        updatedAt: node.props.mtimeMs,
        ttlMs: Math.max(15_000, ACTIVE_DEV_RECENT_MS - (now - node.props.mtimeMs)),
      });
    } else if (prev && (prev.pinned || (prev.reason === 'editing' && now - prev.updatedAt < ACTIVE_DEV_LIVE_TTL_MS))) {
      next.set(node.id, prev);
    }
  }
  canvas.setActiveDevNodes(next);
}

// ---- Left Rail: Hierarchical Workspace Outline ----
function renderModuleTree() {
  const g = canvas.graph;
  const lens = getLens(g.lens);
  const rootNodes = g.getChildren(null);
  const activeDev = canvas.activeDevNodes;
  moduleListEl.innerHTML = '';

  for (const node of rootNodes) {
    const li = document.createElement('li');
    li.className = 'outline-group';
    const devInfo = activeDev.get(node.id) || null;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `module-btn${devInfo ? ' active-dev' : ''}`;
    if (devInfo) {
      btn.dataset.devReason = devInfo.reason || 'editing';
      btn.title = devInfo.detail || 'Under active development';
    }
    btn.setAttribute('aria-current', canvas.scopeId === node.id ? 'true' : 'false');

    const title = document.createElement('span');
    title.className = 'module-btn-title';
    title.textContent = node.title;

    const stLow = String(node.status || '').toLowerCase();
    const tone = devInfo
      ? (devInfo.reason === 'proving' ? 'proving' : 'dev')
      : stLow === 'verified' || stLow === 'proven'
        ? 'verified'
        : stLow === 'proving'
          ? 'proving'
          : stLow === 'error'
            ? 'error'
            : 'idle';
    const badge = document.createElement('span');
    badge.className = `status-tag${devInfo ? ' dev-tag' : ''}`;
    badge.dataset.tone = tone;
    badge.textContent = devInfo ? (devInfo.label || 'IN DEV') : (node.status || node.kind);

    btn.append(title, badge);
    btn.addEventListener('click', () => {
      if (canvas.drillInto(node.id)) {
        announce(`Opened ${node.title}`);
      } else {
        canvas.highlightNode(node.id, 1400);
      }
      renderModuleTree();
      renderPalette();
      renderStudioInspector();
    });
    li.appendChild(btn);

    const children = g.getChildren(node.id);
    if (children.length > 0) {
      const subUl = document.createElement('ul');
      subUl.className = 'outline-children';
      for (const child of children) {
        const subLi = document.createElement('li');
        const subBtn = document.createElement('button');
        subBtn.type = 'button';
        subBtn.className = 'outline-child-btn';
        subBtn.setAttribute('aria-current', canvas.scopeId === child.id || canvas.selectedNodeIds.has(child.id) ? 'true' : 'false');
        const kMeta = lens.nodeKinds?.[child.kind] || { color: '#94a3b8' };
        subBtn.innerHTML = `
          <span class="outline-child-label">
            <span class="outline-kind-dot" style="background:${kMeta.color}"></span>
            <span>${child.title}</span>
          </span>
          <span>${child.kind === 'function' ? 'ƒ' : child.kind === 'struct' ? '◇' : child.kind === 'enum' ? '◈' : ''}</span>
        `;
        subBtn.addEventListener('click', () => {
          if (g.canDrillInto(child.id)) {
            canvas.drillInto(child.id);
          } else {
            canvas.drillInto(node.id);
            canvas.highlightNode(child.id, 1400);
          }
          renderModuleTree();
          renderPalette();
          renderStudioInspector();
        });
        subLi.appendChild(subBtn);
        subUl.appendChild(subLi);
      }
      li.appendChild(subUl);
    }

    moduleListEl.appendChild(li);
  }
}

// ---- Human-Intent Contract Audit (L1 Badges + L2 Inspector) ----
function resetContractAudits({ preserveWorkspaceAuditFilters = false } = {}) {
  state.explainEpoch += 1;
  state.contractAudits.clear();
  state.moduleExplainLoaded.clear();
  state.moduleExplainLoading.clear();
  state.fnExplainLoading.clear();
  state.fnMutationLoading.clear();
  state.fnPinningMutant.clear();
  state.auditErrors.clear();
  if (typeof canvas.clearContractAudits === 'function') {
    canvas.clearContractAudits();
  }
  resetWorkspaceAudit({ preserveFilters: preserveWorkspaceAuditFilters });
}

function getInspectedTargetNode() {
  const g = canvas.graph;
  if (!g) return null;
  if (canvas.scopeId && canvas.selectedBlockId) return null;
  if (canvas.selectedEdgeId && g.edges.has(canvas.selectedEdgeId)) return null;
  const selList = Array.from(canvas.selectedNodeIds || []).filter((id) => g.nodes.has(id));
  if (selList.length > 1) return null;
  const targetId = selList[0] || canvas.scopeId;
  return targetId ? g.getNode(targetId) : null;
}

function resolveFnNodeIdForExplain(modName, fnExplain) {
  const modId = `mod:${modName}`;
  const exactId = `${modId}::${fnExplain.fn_id}`;
  if (canvas.graph.nodes.has(exactId)) return exactId;
  const children = canvas.graph.getChildren(modId);
  const bySym = children.find(
    (c) => c.kind === 'function' && (c.props?.symbolId === fnExplain.fn_id || c.title === fnExplain.fn_name)
  );
  return bySym ? bySym.id : null;
}

function applyExplainFunctions(modName, fns, { preserveMutations = true } = {}) {
  const delta = new Map();
  for (const fnExplain of fns || []) {
    if (!fnExplain || typeof fnExplain !== 'object') continue;
    const nodeId = resolveFnNodeIdForExplain(modName, fnExplain);
    if (!nodeId) continue;
    const prev = state.contractAudits.get(nodeId);
    if (preserveMutations && prev?.mutations_audited && !fnExplain.mutations_audited) {
      continue;
    }
    state.contractAudits.set(nodeId, fnExplain);
    state.auditErrors.delete(nodeId);
    delta.set(nodeId, fnExplain);
  }
  if (delta.size > 0 && typeof canvas.mergeContractAudits === 'function') {
    canvas.mergeContractAudits(delta);
  }
}

async function fetchModuleExplain(modName, { force = false } = {}) {
  if (!modName || session.mode !== 'bridge-telos' || !session.bridgeAvailable || !session.dir) return;
  if (!force && (state.moduleExplainLoaded.has(modName) || state.moduleExplainLoading.has(modName))) return;

  const epoch = state.explainEpoch;
  state.moduleExplainLoading.add(modName);
  state.auditErrors.delete(`mod:${modName}`);
  renderStudioInspector();

  try {
    const res = await session.explainWorkspace({
      module: modName,
      includePrivate: true,
      withMutations: false,
      forceRefresh: force,
    });
    if (epoch !== state.explainEpoch) return;
    if (res && res.ok) {
      state.moduleExplainLoaded.add(modName);
      applyExplainFunctions(modName, res.functions || [], { preserveMutations: !force });
    } else {
      state.auditErrors.set(`mod:${modName}`, res?.error || 'Failed to explain module contracts');
    }
  } catch (err) {
    if (epoch !== state.explainEpoch) return;
    state.auditErrors.set(`mod:${modName}`, err.message || 'Failed to explain module contracts');
  } finally {
    if (epoch === state.explainEpoch) {
      state.moduleExplainLoading.delete(modName);
      renderStudioInspector();
    }
  }
}

async function fetchSingleFnExplain(fnNode, { withMutations = false, forceRefresh = false } = {}) {
  if (!fnNode || fnNode.kind !== 'function') return;
  if (session.mode !== 'bridge-telos' || !session.bridgeAvailable || !session.dir) return;
  const modNode = fnNode.parentId ? canvas.graph.getNode(fnNode.parentId) : null;
  const modName = modNode?.title || '';
  if (!modName) return;

  if (withMutations && session.isDirty(canvas.graph)) {
    const saved = await handleSaveWorkspace();
    if (!saved) return;
  }

  const epoch = state.explainEpoch;
  const loadSet = withMutations ? state.fnMutationLoading : state.fnExplainLoading;
  if (loadSet.has(fnNode.id)) return;
  loadSet.add(fnNode.id);
  state.auditErrors.delete(fnNode.id);
  renderStudioInspector();
  if (withMutations) {
    announce(`Auditing spec strength with mutations for ${fnNode.title}…`);
  }

  try {
    const res = await session.explainWorkspace({
      module: modName,
      fn: fnNode.props?.symbolId || fnNode.title,
      includePrivate: true,
      withMutations,
      forceRefresh,
    });
    if (epoch !== state.explainEpoch) return;
    if (res && res.ok && Array.isArray(res.functions) && res.functions.length > 0) {
      const fnAudit = res.functions[0];
      state.contractAudits.set(fnNode.id, fnAudit);
      state.auditErrors.delete(fnNode.id);
      if (typeof canvas.mergeContractAudits === 'function') {
        canvas.mergeContractAudits(new Map([[fnNode.id, fnAudit]]));
      }
      if (state.workspaceAudit.hasScanned) {
        const idx = state.workspaceAudit.functions.findIndex(
          (f) =>
            f &&
            f.module_name === modName &&
            ((fnAudit.fn_id && f.fn_id === fnAudit.fn_id) ||
              (fnAudit.fn_name && f.fn_name === fnAudit.fn_name))
        );
        if (idx >= 0) {
          const nextEntry = fnAudit.module_name ? fnAudit : { ...fnAudit, module_name: modName };
          state.workspaceAudit.functions[idx] = nextEntry;
          renderWorkspaceAuditPanel();
        }
      }
      if (withMutations) {
        const amb = Array.isArray(fnAudit.ambiguity_questions) ? fnAudit.ambiguity_questions.length : 0;
        announce(
          amb === 0
            ? `Contract audit complete for ${fnNode.title}: ${fnAudit.strength.toUpperCase()} (zero SpecAmbiguity)`
            : `Contract audit for ${fnNode.title}: ${amb} SpecAmbiguity question${amb === 1 ? '' : 's'} found`
        );
      }
    } else {
      const errMsg = res?.error || `No audit result returned for ${fnNode.title}`;
      state.auditErrors.set(fnNode.id, errMsg);
      if (withMutations) announce(`Contract audit failed: ${errMsg}`);
    }
  } catch (err) {
    if (epoch !== state.explainEpoch) return;
    state.auditErrors.set(fnNode.id, err.message || 'Contract audit error');
    if (withMutations) announce(`Contract audit error: ${err.message}`);
  } finally {
    if (epoch === state.explainEpoch) {
      loadSet.delete(fnNode.id);
      renderStudioInspector();
    }
  }
}

async function handlePinBehavior(fnNode, question) {
  if (!fnNode || !question?.suggested_test_sexpr) return;
  if (session.mode !== 'bridge-telos' || !session.bridgeAvailable || !session.dir) return;
  const modNode = fnNode.parentId ? canvas.graph.getNode(fnNode.parentId) : null;
  if (!modNode) return;

  if (session.isDirty(canvas.graph)) {
    const saved = await handleSaveWorkspace();
    if (!saved) return;
  }

  const epoch = state.explainEpoch;
  state.fnPinningMutant.set(fnNode.id, question.mutant_id || 'pin');
  state.auditErrors.delete(fnNode.id);
  state.suppressWatchUntil = Date.now() + 4500;
  renderStudioInspector();
  announce(`Pinning current behavior for ${fnNode.title} and verifying with Z3…`);

  try {
    const res = await session.pinTest({
      module: modNode.title,
      testSexpr: question.suggested_test_sexpr,
    });
    state.suppressWatchUntil = Math.max(state.suppressWatchUntil, Date.now() + 2500);
    if (epoch !== state.explainEpoch) return;
    state.fnPinningMutant.delete(fnNode.id);

    if (!res || !res.ok) {
      const errMsg = res?.error || 'Pinning behavior failed; disk changes rolled back.';
      state.auditErrors.set(fnNode.id, errMsg);
      renderStudioInspector();
      announce(`Pin failed: ${errMsg}`);
      return;
    }

    // Keep in-memory module _rawExtras.tests synchronized so future saves preserve pinned tests
    if (Array.isArray(res.tests)) {
      const curExtras = modNode.props?._rawExtras || {};
      modNode.props = {
        ...(modNode.props || {}),
        _rawExtras: { ...curExtras, tests: res.tests },
      };
    }
    state.moduleExplainLoaded.delete(modNode.title);
    renderStudioInspector();
    announce(`Pinned test in ${modNode.title} (Z3 verified) — re-running Contract Audit…`);

    // Re-run Contract Audit with mutations automatically
    await fetchSingleFnExplain(fnNode, { withMutations: true, forceRefresh: true });
  } catch (err) {
    state.suppressWatchUntil = Math.max(state.suppressWatchUntil, Date.now() + 2500);
    if (epoch !== state.explainEpoch) return;
    state.fnPinningMutant.delete(fnNode.id);
    state.auditErrors.set(fnNode.id, err.message || 'Pinning behavior failed');
    renderStudioInspector();
    announce(`Pin error: ${err.message}`);
  } finally {
    if (epoch === state.explainEpoch && state.fnPinningMutant.has(fnNode.id)) {
      state.suppressWatchUntil = Math.max(state.suppressWatchUntil, Date.now() + 2500);
      state.fnPinningMutant.delete(fnNode.id);
    }
  }
}

async function runWorkspaceAudit({ withMutations = false, forceRefresh = false } = {}) {
  if (!canRunWorkspaceAudit()) {
    renderWorkspaceAuditPanel();
    announce('Open a local Telos workspace to run Z3 Contract Audit.');
    return;
  }

  if (withMutations && session.isDirty(canvas.graph)) {
    const saved = await handleSaveWorkspace();
    if (!saved) return;
  }

  const wa = state.workspaceAudit;
  if (wa.abortController) {
    try { wa.abortController.abort(); } catch {}
    wa.abortController = null;
  }

  const ac = new AbortController();
  wa.abortController = ac;
  const epoch = state.explainEpoch;

  wa.loading = !withMutations;
  wa.mutating = Boolean(withMutations);
  wa.error = '';
  wa.lastWithMutations = Boolean(withMutations);
  renderWorkspaceAuditPanel();
  loadWorkspaceSpecular({ force: forceRefresh });
  announce(
    withMutations
      ? 'Auditing workspace contracts with mutations (Z3 + ORC LLJIT)…'
      : 'Scanning workspace contracts…'
  );

  try {
    const res = await session.explainWorkspaceSummary({
      includePrivate: wa.includePrivate,
      withMutations,
      forceRefresh,
      signal: ac.signal,
    });
    if (ac.signal.aborted || epoch !== state.explainEpoch || wa.abortController !== ac) return;

    if (res && res.ok) {
      const rawFns = Array.isArray(res.functions) ? res.functions : [];
      const preserveMutations = !withMutations && !forceRefresh;
      let fns = rawFns;
      if (preserveMutations) {
        const prevByKey = new Map();
        for (const prev of wa.functions) {
          if (!prev || typeof prev !== 'object' || !prev.mutations_audited) continue;
          const pm = typeof prev.module_name === 'string' ? prev.module_name : '';
          if (prev.fn_id) prevByKey.set(`${pm}::id::${prev.fn_id}`, prev);
          if (prev.fn_name) prevByKey.set(`${pm}::name::${prev.fn_name}`, prev);
        }
        fns = rawFns.map((fn) => {
          if (!fn || typeof fn !== 'object' || fn.mutations_audited) return fn;
          const modName = typeof fn.module_name === 'string' ? fn.module_name : '';
          const prevWa =
            (fn.fn_id && prevByKey.get(`${modName}::id::${fn.fn_id}`)) ||
            (fn.fn_name && prevByKey.get(`${modName}::name::${fn.fn_name}`)) ||
            null;
          if (prevWa) return prevWa;
          if (modName) {
            const nodeId = resolveFnNodeIdForExplain(modName, fn);
            const prevAudit = nodeId ? state.contractAudits.get(nodeId) : null;
            if (prevAudit?.mutations_audited) {
              return prevAudit.module_name ? prevAudit : { ...prevAudit, module_name: modName };
            }
          }
          return fn;
        });
      }
      wa.functions = fns;
      wa.hasScanned = true;
      wa.error = '';
      if (wa.moduleFilter && !fns.some((fn) => fn && fn.module_name === wa.moduleFilter)) {
        wa.moduleFilter = '';
      }

      // Group audited functions by module and sync into canvas badges + inspector cache
      const byMod = new Map();
      for (const fn of fns) {
        if (!fn || typeof fn !== 'object') continue;
        const modName = typeof fn.module_name === 'string' ? fn.module_name : '';
        if (!modName) continue;
        if (!byMod.has(modName)) byMod.set(modName, []);
        byMod.get(modName).push(fn);
      }
      for (const [modName, modFns] of byMod.entries()) {
        applyExplainFunctions(modName, modFns, { preserveMutations });
      }
      renderStudioInspector();

      const summary = summarizeWorkspaceAudit(fns);
      const openIssues = countOpenAuditIssues(summary);
      announce(
        withMutations
          ? `Workspace mutation audit complete: ${fns.length} function(s), ${summary.surviving_ambiguities} open SpecAmbiguity issue(s)`
          : `Workspace scan complete: ${fns.length} function(s), ${openIssues} needing audit`
      );
    } else {
      wa.error = res?.error || 'Workspace contract audit failed';
      announce(`Workspace audit failed: ${wa.error}`);
    }
  } catch (err) {
    if (err?.name === 'AbortError' || ac.signal.aborted || epoch !== state.explainEpoch) return;
    wa.error = err?.message || 'Workspace contract audit error';
    announce(`Workspace audit error: ${wa.error}`);
  } finally {
    if (wa.abortController === ac) {
      wa.abortController = null;
    }
    if (epoch === state.explainEpoch && wa.abortController === null) {
      wa.loading = false;
      wa.mutating = false;
      renderWorkspaceAuditPanel();
    }
  }
}

function jumpToAuditedFunction(modName, fnId) {
  if (!modName && !fnId) return;
  const g = canvas.graph;
  let modId = modName && g.nodes.has(`mod:${modName}`) ? `mod:${modName}` : null;
  if (!modId && modName) {
    const modNode = g.getChildren(null).find((n) => n.kind === 'module' && n.title === modName);
    if (modNode) modId = modNode.id;
  }

  const fnAudit =
    state.workspaceAudit.functions.find(
      (f) =>
        f &&
        f.module_name === modName &&
        ((fnId && f.fn_id === fnId) || (fnId && f.fn_name === fnId))
    ) || null;

  let fnNodeId = resolveFnNodeIdForExplain(modName, fnAudit || { fn_id: fnId, fn_name: fnId });
  if (!fnNodeId && modId && fnId) {
    const exact = `${modId}::${fnId}`;
    if (g.nodes.has(exact)) fnNodeId = exact;
  }

  if (fnNodeId && fnAudit) {
    const prev = state.contractAudits.get(fnNodeId);
    if (!prev || fnAudit.mutations_audited || !prev.mutations_audited) {
      state.contractAudits.set(fnNodeId, fnAudit);
      state.auditErrors.delete(fnNodeId);
      if (typeof canvas.mergeContractAudits === 'function') {
        canvas.mergeContractAudits(new Map([[fnNodeId, fnAudit]]));
      }
    }
  }

  state.functionInspectorTab = 'audit';
  setRightTab('inspector');

  let navigated = false;
  if (modId && g.canDrillInto(modId) && canvas.scopeId !== modId) {
    navigated = canvas.drillInto(modId) || navigated;
  }

  if (fnNodeId && g.nodes.has(fnNodeId)) {
    navigated = canvas.selectNode(fnNodeId) || navigated;
    canvas.highlightNode(fnNodeId, 1800);
  }

  if (!navigated) {
    renderModuleTree();
    renderPalette();
    renderStudioInspector();
  }
  announce(`Jumped to ${modName ? `${modName}::` : ''}${fnAudit?.fn_name || fnId}`);
}

function syncContractAuditForCurrentView() {
  if (session.mode !== 'bridge-telos' || !session.bridgeAvailable || !session.dir) return;
  if (canvas.graph.lens !== 'telos-workspace') return;

  const scopeNode = canvas.scopeId ? canvas.graph.getNode(canvas.scopeId) : null;
  if (scopeNode?.kind === 'module') {
    fetchModuleExplain(scopeNode.title);
    return;
  }
  if (scopeNode?.kind === 'function') {
    if (!state.contractAudits.has(scopeNode.id)) {
      fetchSingleFnExplain(scopeNode, { withMutations: false });
    }
    return;
  }
  const target = getInspectedTargetNode();
  if (target?.kind === 'function') {
    const modNode = target.parentId ? canvas.graph.getNode(target.parentId) : null;
    if (modNode) fetchModuleExplain(modNode.title);
  }
}

function buildContractAuditForTarget(targetNode) {
  if (!targetNode || targetNode.kind !== 'function' || canvas.graph.lens !== 'telos-workspace') {
    return null;
  }
  const modNode = targetNode.parentId ? canvas.graph.getNode(targetNode.parentId) : null;
  const modName = modNode?.title || '';
  const canAudit = session.mode === 'bridge-telos' && session.bridgeAvailable && Boolean(session.dir);
  const data = state.contractAudits.get(targetNode.id) || null;
  const loading =
    state.fnExplainLoading.has(targetNode.id) ||
    (Boolean(modName) && state.moduleExplainLoading.has(modName));
  const error =
    state.auditErrors.get(targetNode.id) ||
    (modName ? state.auditErrors.get(`mod:${modName}`) : '') ||
    '';
  return {
    canAudit,
    status: data ? 'ready' : loading ? 'loading' : error ? 'error' : 'idle',
    data,
    error,
    auditingMutations: state.fnMutationLoading.has(targetNode.id),
    pinningMutantId: state.fnPinningMutant.get(targetNode.id) || null,
  };
}

// ---- Right Rail Tab 1: Live Interactive Inspector ----
function renderStudioInspector() {
  const g = canvas.graph;
  const lens = getLens(g.lens);
  const targetNode = getInspectedTargetNode();
  const contractAudit = buildContractAuditForTarget(targetNode);

  studioInspectorHost.innerHTML = renderInspectorHtml({
    graph: g,
    lens,
    scopeId: canvas.scopeId,
    selectedNodeIds: canvas.selectedNodeIds,
    selectedEdgeId: canvas.selectedEdgeId,
    selectedBlockId: canvas.selectedBlockId,
    diagnostics: state.diagnostics,
    contractAudit,
    activeFunctionTab: state.functionInspectorTab,
  });
  wireInspectorEvents(studioInspectorHost, {
    graph: g,
    lens,
    scopeId: canvas.scopeId,
    selectedNodeIds: canvas.selectedNodeIds,
    selectedEdgeId: canvas.selectedEdgeId,
    selectedBlockId: canvas.selectedBlockId,
    contractAudit,
    onMutate: (reason) => {
      canvas._render();
      renderModuleTree();
      renderStudioInspector();
      updateTelemetry();
      announce(`Updated (${reason})`);
    },
    onDrill: (nid) => {
      canvas.drillInto(nid);
      renderModuleTree();
      renderPalette();
      renderStudioInspector();
    },
    onDuplicateSelection: () => canvas.duplicateSelection(),
    onDeleteSelection: () => canvas.deleteSelection(),
    onSelectFunctionTab: (tab) => {
      state.functionInspectorTab = tab;
      renderStudioInspector();
    },
    onRunMutationAudit: (fnNode) => {
      fetchSingleFnExplain(fnNode, { withMutations: true, forceRefresh: false });
    },
    onRefreshAudit: (fnNode) => {
      fetchSingleFnExplain(fnNode, { withMutations: false, forceRefresh: true });
    },
    onPinBehavior: (fnNode, question) => {
      handlePinBehavior(fnNode, question);
    },
    onDeselectBlock: () => {
      canvas.clearSelection();
      renderStudioInspector();
    },
  });
}

// ---- Right Rail Tab 2: Diagnostics, Agents & CDC Feed ----
function renderDiagnostics(summaryText = null, summaryTone = '') {
  diagCountEl.textContent = String(state.diagnostics.length);
  if (summaryText !== null) {
    diagSummaryEl.textContent = summaryText;
    diagSummaryEl.className = `diag-summary${summaryTone ? ` ${summaryTone}` : ''}`;
  }
  diagListEl.innerHTML = '';
  for (const d of state.diagnostics) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diag-item';
    btn.textContent = `[${d.module || 'ws'}] ${d.code || 'Error'} @ ${d.json_path || '$'}: ${d.message || ''}`;
    btn.addEventListener('click', () => {
      const modNode = canvas.graph.getChildren(null).find((n) => n.title === d.module);
      if (modNode) {
        const fnMatch = String(d.json_path || '').match(/^\$\.functions\[(\d+)\]/);
        const fns = canvas.graph.getChildren(modNode.id).filter((n) => n.kind === 'function');
        if (fnMatch && fns[Number(fnMatch[1])]) {
          canvas.drillInto(fns[Number(fnMatch[1])].id);
        } else {
          canvas.drillInto(modNode.id);
        }
        renderModuleTree();
        renderPalette();
        renderStudioInspector();
      }
    });
    li.appendChild(btn);
    diagListEl.appendChild(li);
  }
}

function renderAgents() {
  agentListEl.innerHTML = '';
  agentCountEl.textContent = String(state.agents.size);
  for (const agent of state.agents.values()) {
    const li = document.createElement('li');
    li.className = 'agent-row';
    li.dataset.active = agent.status !== 'idle' ? 'true' : 'false';
    const meta = document.createElement('div');
    meta.className = 'agent-meta';
    const name = document.createElement('span');
    name.className = 'agent-name';
    name.textContent = agent.role;
    const task = document.createElement('span');
    task.className = 'agent-task';
    task.textContent = agent.task;
    meta.append(name, task);
    const tag = document.createElement('span');
    tag.className = 'status-tag';
    tag.dataset.tone = agent.status;
    tag.textContent = agent.status;
    li.append(meta, tag);
    agentListEl.appendChild(li);
  }
}

function renderFeed() {
  const filter = state.topicFilter.trim().toLowerCase();
  const visible = [];
  for (let idx = 0; idx < state.events.length; ++idx) {
    const ev = state.events[idx];
    if (
      !filter ||
      String(ev.topic || '').toLowerCase().includes(filter) ||
      String(ev.op || '').toLowerCase().includes(filter)
    ) {
      visible.push({ ev, origIdx: idx });
    }
  }
  eventFeedEl.innerHTML = '';
  if (visible.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = filter
      ? 'No events match this topic filter.'
      : 'Connect to MorpheKVG CDC relay or run Simulate swarm inside the Live CDC menu.';
    eventFeedEl.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = visible.length - 1; i >= 0; --i) {
    const { ev, origIdx } = visible[i];
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'event-item';
    btn.setAttribute('aria-pressed', origIdx === state.selectedEventIdx ? 'true' : 'false');

    const top = document.createElement('div');
    top.className = 'event-item-top';
    const opSpan = document.createElement('span');
    opSpan.className = 'event-op';
    opSpan.dataset.op = ev.op || 'event';
    opSpan.textContent = ev.op || 'event';
    const seqSpan = document.createElement('span');
    seqSpan.className = 'event-seq';
    seqSpan.textContent = `#${ev.seq ?? ev.relay_id ?? 0}`;
    top.append(opSpan, seqSpan);

    const topicDiv = document.createElement('div');
    topicDiv.className = 'event-topic';
    topicDiv.textContent = ev.topic || ev.key || 'graph.delta';

    const summaryDiv = document.createElement('div');
    summaryDiv.className = 'event-summary';
    const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
    summaryDiv.textContent =
      p.summary || p.subtitle || p.title || (ev.label ? `${ev.label} (${ev.src_hex ?? p.source} -> ${ev.dst_hex ?? p.target})` : 'Morphe delta');

    btn.append(top, topicDiv, summaryDiv);
    btn.addEventListener('click', () => {
      state.selectedEventIdx = origIdx;
      payloadPreEl.textContent = JSON.stringify(ev, null, 2);
      const targetNode = p.id || p.nodeId || ev.node_hex;
      if (targetNode) canvas.highlightNode(String(targetNode), 1600);
      renderFeed();
    });
    li.appendChild(btn);
    frag.appendChild(li);
  }
  eventFeedEl.appendChild(frag);
}

// ---- Workspace Lifecycle Actions (New / Open / Save / Verify / Close) ----
async function confirmIfDirty(actionLabel = 'continue') {
  if (!session.isDirty(canvas.graph)) return true;
  document.getElementById('dirtyDialogCopy').textContent =
    `You have unsaved changes in "${session.name || canvas.graph.title}". Save before you ${actionLabel}?`;
  dirtyDialog.showModal();
  return new Promise((resolve) => {
    const cleanup = () => {
      dirtyCancelBtn.onclick = null;
      dirtyDiscardBtn.onclick = null;
      dirtySaveBtn.onclick = null;
    };
    dirtyCancelBtn.onclick = () => {
      cleanup();
      dirtyDialog.close();
      resolve(false);
    };
    dirtyDiscardBtn.onclick = () => {
      cleanup();
      dirtyDialog.close();
      resolve(true);
    };
    dirtySaveBtn.onclick = async () => {
      cleanup();
      dirtyDialog.close();
      const ok = await handleSaveWorkspace();
      resolve(ok);
    };
  });
}

function applyLoadedGraph(graph) {
  resetContractAudits();
  state.diagnostics = [];
  canvas.setDiagnostics([]);
  canvas.setGraph(graph);
  syncActiveDevFromGraph(canvas.graph);
  lensSelect.value = canvas.lens;
  renderPalette();
  renderModuleTree();
  renderStudioInspector();
  renderWorkspaceAuditPanel();
  renderDiagnostics('Workspace loaded. Click Verify Z3 to prove contracts & bounds.', '');
  updateTelemetry();
  syncContractAuditForCurrentView();
}

function stopWorkspaceWatch() {
  if (state.wsWatchSource) {
    try { state.wsWatchSource.close(); } catch {}
    state.wsWatchSource = null;
  }
  state.wsWatchDir = '';
  if (wsWatchBadge) {
    wsWatchBadge.hidden = true;
    wsWatchBadge.textContent = '● Live';
  }
}

function startWorkspaceWatch(dir) {
  stopWorkspaceWatch();
  if (!dir || !session.bridgeAvailable || typeof EventSource === 'undefined') return;
  const watchUrl = `${session.apiBase}/api/workspace/watch?dir=${encodeURIComponent(dir)}`;
  const es = new EventSource(watchUrl);
  state.wsWatchSource = es;
  state.wsWatchDir = dir;

  es.addEventListener('ready', () => {
    if (state.wsWatchSource !== es) return;
    if (wsWatchBadge) {
      wsWatchBadge.hidden = false;
      wsWatchBadge.textContent = '● Live';
    }
  });

  es.addEventListener('workspace_changed', (ev) => {
    if (state.wsWatchSource !== es) return;
    if (state.fnPinningMutant.size > 0 || Date.now() < state.suppressWatchUntil) return;
    let data;
    try {
      data = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (!data?.ok || !data.workspace) return;
    if (session.mode !== 'bridge-telos' || session.dir !== data.dir) return;

    if (session.isDirty(canvas.graph)) {
      renderDiagnostics('External disk changes detected while you have unsaved edits. Save or re-open to sync.', 'err');
      announce('External changes detected on disk (unsaved local edits preserved)');
      return;
    }

    const prevRootIds = new Set(canvas.graph.getChildren(null).map((n) => n.id));
    const prevScope = canvas.scopeId;
    const nextGraph = telosWorkspaceToPrismaGraph(data.workspace);
    const addedRootIds = nextGraph
      .getChildren(null)
      .filter((n) => !prevRootIds.has(n.id))
      .map((n) => n.id);

    session.name = nextGraph.title;
    resetContractAudits({ preserveWorkspaceAuditFilters: true });
    canvas.setGraph(nextGraph);
    session.markSaved(canvas.graph);
    const changedMods = Array.isArray(data.changedModules) ? data.changedModules : [];
    syncActiveDevFromGraph(canvas.graph, { changedModules: changedMods, addedNodeIds: addedRootIds });

    if (prevScope && canvas.graph.canDrillInto(prevScope)) {
      state.restoringHistory = true;
      try {
        canvas.drillInto(prevScope);
      } finally {
        state.restoringHistory = false;
      }
    }
    for (const id of addedRootIds) {
      canvas.highlightNode(id, 2600);
    }
    for (const modName of changedMods) {
      canvas.highlightNode(`mod:${modName}`, 2600);
    }

    const rootCount = canvas.graph.getChildren(null).length;
    const summary = `Synced ${nextGraph.title} from disk (${rootCount} module${rootCount === 1 ? '' : 's'}${changedMods.length ? `, updated ${changedMods.join(', ')}` : addedRootIds.length ? `, +${addedRootIds.length} new` : ''})`;
    state.events.push({
      seq: (state.lastSeq ?? 0) + 1,
      op: 'ws_sync',
      topic: `workspace.disk.${nextGraph.title}`,
      payload: {
        summary,
        dir: data.dir,
        modules: (data.workspace.modules || []).map((m) => m.name),
        addedModules: addedRootIds,
      },
    });
    if (state.events.length > 250) state.events.shift();
    state.selectedEventIdx = state.events.length - 1;
    state.lastSeq = (state.lastSeq ?? 0) + 1;

    renderPalette();
    renderModuleTree();
    renderStudioInspector();
    renderFeed();
    renderDiagnostics(`${summary}. Click Verify Z3 to prove.`, 'ok');
    updateTelemetry();
    syncContractAuditForCurrentView();
    announce(summary);
  });

  es.addEventListener('workspace_error', (ev) => {
    if (state.wsWatchSource !== es) return;
    try {
      const data = JSON.parse(ev.data);
      if (data?.error) {
        announce(`Waiting for valid Telos edit on disk: ${data.error}`);
      }
    } catch {}
  });

  es.onerror = () => {
    if (state.wsWatchSource !== es) return;
    if (wsWatchBadge && !wsWatchBadge.hidden) {
      wsWatchBadge.textContent = '◌ Syncing…';
    }
  };
}

async function openLocalDir(dir, { skipHistory = false } = {}) {
  try {
    const { graph } = await session.openLocalWorkspace(dir);
    state.showingSample = false;
    applyLoadedGraph(graph);
    loadWorkspaceSpecular({ force: true });
    startWorkspaceWatch(session.dir);
    if (!skipHistory) recordNavHistory();
    announce(`Opened local Telos workspace: ${graph.title}`);
    return true;
  } catch (err) {
    announce(`Open failed: ${err.message}`);
    throw err;
  }
}

async function handleSaveWorkspace() {
  if (!session.isOpen()) return false;
  announce('Saving workspace…');
  state.suppressWatchUntil = Date.now() + 1500;
  try {
    const res = await session.saveWorkspace(canvas.graph);
    if (!res.ok) {
      state.diagnostics = res.diagnostics || [{ code: 'SaveError', json_path: '$', message: res.error }];
      canvas.setDiagnostics(state.diagnostics);
      renderDiagnostics(`Save rejected (disk untouched): ${res.error}`, 'err');
      setRightTab('live');
      updateTelemetry();
      announce(`Save failed: ${res.error}`);
      return false;
    }
    state.diagnostics = [];
    canvas.setDiagnostics([]);
    resetContractAudits({ preserveWorkspaceAuditFilters: true });
    renderDiagnostics(`Saved ${(res.savedFiles || []).join(', ')}`, 'ok');
    updateTelemetry();
    syncContractAuditForCurrentView();
    announce(`Saved workspace (${(res.savedFiles || []).length} file(s))`);
    return true;
  } catch (err) {
    announce(`Save cancelled or failed: ${err.message}`);
    return false;
  }
}

async function handleVerifyWorkspace() {
  if (session.mode !== 'bridge-telos') {
    announce('Open a local Telos workspace via Studio Bridge to run Z3 verification.');
    return;
  }
  if (session.isDirty(canvas.graph)) {
    const saved = await handleSaveWorkspace();
    if (!saved) return;
  }
  announce('Running Z3 verification (`telos ws verify`)…');
  verifyWsBtn.disabled = true;
  try {
    const res = await session.verifyWorkspace();
    state.diagnostics = res.diagnostics || [];
    canvas.setDiagnostics(state.diagnostics);

    // Update module & function status badges
    const errMods = new Set(state.diagnostics.map((d) => d.module).filter(Boolean));
    for (const mod of canvas.graph.getChildren(null)) {
      const modOk = res.ok || !errMods.has(mod.title);
      canvas.graph.updateNode(mod.id, { status: modOk ? 'VERIFIED' : 'ERROR' }, { recordHistory: false });
      for (const ch of canvas.graph.getChildren(mod.id)) {
        if (ch.kind === 'function') {
          canvas.graph.updateNode(ch.id, { status: modOk ? 'VERIFIED' : 'ERROR' }, { recordHistory: false });
        }
      }
    }
    session.markSaved(canvas.graph);
    resetContractAudits({ preserveWorkspaceAuditFilters: true });
    canvas._render();
    renderModuleTree();
    renderStudioInspector();
    syncContractAuditForCurrentView();

    const r = res.report || {};
    if (res.ok) {
      renderDiagnostics(
        `Z3 PROVED — ${r.vc_checks_passed ?? 0} VCs passed, ${r.loops_proved ?? 0} loops, ${r.slice_bounds_proved ?? 0} bounds.`,
        'ok'
      );
      announce(`Z3 verified workspace (${r.vc_checks_passed ?? 0} VCs passed)`);
    } else {
      renderDiagnostics(`Z3 found ${state.diagnostics.length} diagnostic(s). Click an item to jump.`, 'err');
      setRightTab('live');
      announce(`Z3 verification failed with ${state.diagnostics.length} diagnostic(s)`);
    }
    updateTelemetry();
  } catch (err) {
    renderDiagnostics(`Verify error: ${err.message}`, 'err');
    announce(`Verify error: ${err.message}`);
  } finally {
    verifyWsBtn.disabled = !(session.mode === 'bridge-telos' && session.bridgeAvailable);
  }
}

async function handleCloseWorkspace({ skipDirty = false, skipHistory = false } = {}) {
  if (!session.isOpen()) return;
  if (!skipDirty && !(await confirmIfDirty('close the workspace'))) return;
  stopSimulation();
  stopWorkspaceWatch();
  cdcClient.disconnect();
  session.closeWorkspace();
  resetContractAudits();
  state.showingSample = false;
  state.diagnostics = [];
  canvas.setDiagnostics([]);
  canvas.setGraph({ lens: lensSelect.value, title: 'Closed', nodes: [], edges: [] });
  renderPalette();
  renderModuleTree();
  renderStudioInspector();
  renderDiagnostics('No workspace open.', '');
  updateTelemetry();
  if (!skipHistory) recordNavHistory();
  announce('Workspace closed');
}

async function refreshDiscoveredWorkspaces() {
  if (!session.bridgeAvailable) return;
  try {
    state.discovered = await session.discoverWorkspaces(3);
    const populate = (ulEl, onPick) => {
      ulEl.innerHTML = '';
      if (state.discovered.length === 0) {
        ulEl.innerHTML = `<li class="empty-state">No telos.workspace.json found under ${session.bridgeInfo?.rootDir || 'root'}.</li>`;
        return;
      }
      for (const w of state.discovered) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'discover-item-btn';
        btn.innerHTML = `
          <span><strong>${w.name}</strong> <span class="discover-path">(${w.moduleCount} mod${w.moduleCount === 1 ? '' : 's'})</span></span>
          <span class="discover-path">${w.relPath}</span>
        `;
        btn.addEventListener('click', () => onPick(w));
        li.appendChild(btn);
        ulEl.appendChild(li);
      }
    };
    welcomeDiscoveredWrap.hidden = state.discovered.length === 0;
    populate(welcomeDiscoveredList, async (w) => {
      await openLocalDir(w.dir);
    });
    populate(discoverList, async (w) => {
      openWsError.hidden = true;
      try {
        await openLocalDir(w.dir);
        openWsDialog.close();
      } catch (err) {
        openWsError.textContent = err.message;
        openWsError.hidden = false;
      }
    });
  } catch {
    // ignore discovery errors
  }
}

function openNewWorkspaceDialog() {
  newWsError.hidden = true;
  newWsDirField.hidden = !session.bridgeAvailable;
  newWsStarterField.hidden = !session.bridgeAvailable;
  newWsLensSelect.value = lensSelect.value;
  if (session.bridgeAvailable && !newWsDirInput.value) {
    newWsDirInput.value = 'my_telos_app';
  }
  newWsDialog.showModal();
  newWsNameInput.focus();
}

async function openOpenWorkspaceDialog() {
  openWsError.hidden = true;
  openWsBridgeSection.hidden = !session.bridgeAvailable;
  if (session.bridgeAvailable) {
    await refreshDiscoveredWorkspaces();
  }
  openWsDialog.showModal();
}

// ---- CDC Streaming & Batched Render ----
function flushStudioRender() {
  state.renderRaf = null;
  if (state.lastSeq !== null) statSeqEl.textContent = String(state.lastSeq);
  if (state.lastHlc !== null) statHlcEl.textContent = state.lastHlc;
  if (state.dirtyAgents) { state.dirtyAgents = false; renderAgents(); }
  if (state.dirtyTree) { state.dirtyTree = false; renderModuleTree(); }
  if (state.dirtyFeed) { state.dirtyFeed = false; renderFeed(); }
  if (state.dirtyPayload && state.selectedEventIdx >= 0 && state.selectedEventIdx < state.events.length) {
    state.dirtyPayload = false;
    payloadPreEl.textContent = JSON.stringify(state.events[state.selectedEventIdx], null, 2);
  }
  if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
    const target = state.pendingDrill;
    state.pendingDrill = null;
    if (typeof canvas.flushCdcRender === 'function') canvas.flushCdcRender();
    canvas.drillInto(target);
    renderModuleTree();
    renderPalette();
    renderStudioInspector();
  }
  updateTelemetry();
  if (state.lastAnnounce) {
    announce(state.lastAnnounce);
    state.lastAnnounce = '';
  }
}

function scheduleStudioRender() {
  if (typeof setTimeout !== 'function') { flushStudioRender(); return; }
  if (state.renderRaf === null) state.renderRaf = setTimeout(flushStudioRender, 16);
}

function handleIncomingCdc(ev) {
  state.events.push(ev);
  if (state.events.length > 250) state.events.shift();
  state.selectedEventIdx = state.events.length - 1;
  state.dirtyFeed = true;
  state.dirtyPayload = true;
  if (ev.seq !== undefined) state.lastSeq = ev.seq;
  if (ev.hlc?.wall !== undefined) {
    state.lastHlc = `${ev.hlc.wall}:${ev.hlc.logical ?? 0}@n${ev.hlc.node ?? 0}`;
  }
  const p = ev.payload && typeof ev.payload === 'object' ? ev.payload : {};
  if (p.workspace && (ev.key === 'telos:ws:session' || String(ev.topic || '').includes('telos:ws:session'))) {
    state.workspaceName = String(p.workspace);
    session.mode = 'live-cdc';
    session.name = state.workspaceName;
  }
  if (p.agent) {
    const role = String(p.agent);
    state.agents.set(role, {
      role,
      status: p.status === 'verified' ? 'verified' : 'proving',
      task: String(p.summary || p.subtitle || p.title || (p.workspace ? `Workspace ${p.workspace}` : ev.topic)),
    });
    state.dirtyAgents = true;
  }
  const isLiveStreamEvent = !state.simTimer;
  if (
    isLiveStreamEvent &&
    state.showingSample &&
    (ev.op === 'node_put' || ev.op === 'edge_put' || (p.reset === true && String(ev.key || '').includes('telos:ws:session')))
  ) {
    canvas.setGraph({ lens: lensSelect.value, title: state.workspaceName || 'Live workspace', nodes: [], edges: [] });
    state.showingSample = false;
    session.mode = 'live-cdc';
  }
  const res = canvas.applyCdcEvent(ev, { autoLayoutNew: true });
  if (res.action === 'resetSession') {
    state.showingSample = false;
    session.mode = 'live-cdc';
  }
  if (res.changed) {
    state.dirtyTree = true;
    state.lastAnnounce = `Applied ${ev.op} (${res.action}) on ${res.touchedNodeId ?? res.touchedEdgeId ?? 'graph'}`;
    if (res.touchedNodeId) {
      let rootMod = canvas.graph.getNode(res.touchedNodeId);
      while (rootMod && rootMod.parentId) {
        rootMod = canvas.graph.getNode(rootMod.parentId);
      }
      if (rootMod) {
        const st = String(p.status || rootMod.status || '').toLowerCase();
        if (st === 'proving') {
          canvas.markNodeActiveDev(rootMod.id, {
            reason: 'proving',
            label: 'PROVING',
            detail: p.summary || 'Live Z3 verification in progress',
            ttlMs: 45_000,
          });
        } else if (st === 'verified' || st === 'proven') {
          const curDev = canvas.activeDevNodes.get(rootMod.id);
          if (curDev && curDev.reason === 'proving') {
            canvas.clearNodeActiveDev(rootMod.id);
          }
        } else if (ev.op === 'node_put' || ev.op === 'edge_put') {
          canvas.markNodeActiveDev(rootMod.id, {
            reason: 'editing',
            label: 'LIVE DEV',
            detail: p.summary || `Updated via CDC (${ev.op})`,
            ttlMs: 60_000,
          });
        }
      }
    }
  }
  scheduleStudioRender();
}

canvas.addEventListener('prisma-active-dev-change', () => {
  renderModuleTree();
});

const cdcClient = new PrismaCdcClient({
  url: sseUrlInput.value,
  prefix: 'graph.',
  onEvent: handleIncomingCdc,
  onStatus: (status, detail) => {
    const labels = {
      disconnected: 'Offline',
      connecting: 'Connecting…',
      connected: 'Live SSE',
      reconnecting: 'Reconnecting…',
      paused: 'Paused',
      error: 'Error',
    };
    setConnectionUI(status, labels[status] || status);
    if (detail) announce(`CDC stream ${status}: ${detail}`);
  },
});

function stopSimulation() {
  if (state.simTimer) {
    clearInterval(state.simTimer);
    state.simTimer = null;
  }
  if (state.renderRaf !== null) {
    clearTimeout(state.renderRaf);
    flushStudioRender();
  }
  if (typeof canvas.flushCdcRender === 'function') canvas.flushCdcRender();
  simulateBtn.textContent = 'Simulate swarm';
}

function startSimulation() {
  cdcClient.disconnect();
  stopSimulation();
  if (!session.isOpen()) {
    session.mode = 'sample';
    session.name = 'Swarm Replay';
    canvas.setGraph(SAMPLE_DATASETS[lensSelect.value]);
    updateWorkspaceChrome();
  }
  const script = createSwarmReplayEvents();
  let cursor = 0;
  setConnectionUI('simulating', 'Swarm replay');
  simulateBtn.textContent = 'Stop replay';
  announce('Started Telos agent swarm CDC replay');

  const step = () => {
    if (state.paused) return;
    if (cursor >= script.length) {
      stopSimulation();
      setConnectionUI('disconnected', 'Replay complete');
      announce('Agent swarm replay completed — all 2,312 VCs verified');
      return;
    }
    handleIncomingCdc(script[cursor++]);
  };
  step();
  state.simTimer = setInterval(step, 550);
}

// ---- Wire Controls & Dialog Events ----
for (const lens of listLenses()) {
  for (const sel of [lensSelect, newWsLensSelect]) {
    const opt = document.createElement('option');
    opt.value = lens.id;
    opt.textContent = lens.name;
    sel.appendChild(opt);
  }
}

tabInspectorBtn.addEventListener('click', () => setRightTab('inspector'));
if (tabAuditBtn) {
  tabAuditBtn.addEventListener('click', () => {
    setRightTab('audit');
    if (canRunWorkspaceAudit()) {
      loadWorkspaceSpecular();
    }
  });
}
tabLiveBtn.addEventListener('click', () => setRightTab('live'));

if (studioAuditHost) {
  studioAuditHost.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const specularRunBtn = e.target.closest('[data-wa-specular-run]');
    if (specularRunBtn) {
      const specPath = specularRunBtn.getAttribute('data-wa-specular-run') || '';
      const cfgPath = specularRunBtn.getAttribute('data-wa-specular-cfg') || '';
      runWorkspaceSpecularCheck(specPath, cfgPath);
      return;
    }

    const actBtn = e.target.closest('[data-wa-act]');
    if (actBtn) {
      const act = actBtn.getAttribute('data-wa-act');
      if (act === 'scan') {
        runWorkspaceAudit({ withMutations: false, forceRefresh: state.workspaceAudit.hasScanned });
      } else if (act === 'scan-mutations') {
        runWorkspaceAudit({ withMutations: true, forceRefresh: false });
      } else if (act === 'retry') {
        runWorkspaceAudit({ withMutations: state.workspaceAudit.lastWithMutations, forceRefresh: true });
      }
      return;
    }

    const filterBtn = e.target.closest('[data-wa-filter], [data-audit-filter]');
    if (filterBtn) {
      const nextFilter =
        filterBtn.getAttribute('data-wa-filter') ||
        filterBtn.getAttribute('data-audit-filter') ||
        'all';
      if (state.workspaceAudit.filter !== nextFilter) {
        state.workspaceAudit.filter = nextFilter;
        renderWorkspaceAuditPanel();
      }
      return;
    }

    const expandBtn = e.target.closest('[data-wa-expand]');
    if (expandBtn) {
      const key = expandBtn.getAttribute('data-wa-expand') || '';
      state.workspaceAudit.expandedKey = state.workspaceAudit.expandedKey === key ? '' : key;
      const listEl = studioAuditHost.querySelector('[data-wa-list="1"]');
      if (listEl) {
        listEl.innerHTML = renderWorkspaceAuditListHtml({
          bridgeAvailable: canRunWorkspaceAudit(),
          loading: state.workspaceAudit.loading,
          mutating: state.workspaceAudit.mutating,
          functions: state.workspaceAudit.functions,
          hasScanned: state.workspaceAudit.hasScanned,
          filter: state.workspaceAudit.filter,
          moduleFilter: state.workspaceAudit.moduleFilter,
          query: state.workspaceAudit.query,
          expandedKey: state.workspaceAudit.expandedKey,
        });
        const nextToggle = Array.from(listEl.querySelectorAll('[data-wa-expand]')).find(
          (el) => el.getAttribute('data-wa-expand') === key
        );
        if (nextToggle instanceof HTMLElement) {
          nextToggle.focus();
        }
      } else {
        renderWorkspaceAuditPanel();
        const nextToggle = Array.from(studioAuditHost.querySelectorAll('[data-wa-expand]')).find(
          (el) => el.getAttribute('data-wa-expand') === key
        );
        if (nextToggle instanceof HTMLElement) {
          nextToggle.focus();
        }
      }
      return;
    }

    const jumpBtn = e.target.closest('[data-wa-jump-fn]');
    if (jumpBtn) {
      const modName = jumpBtn.getAttribute('data-wa-jump-mod') || '';
      const fnId = jumpBtn.getAttribute('data-wa-jump-fn') || '';
      jumpToAuditedFunction(modName, fnId);
    }
  });

  studioAuditHost.addEventListener('change', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.matches('[data-wa-toggle="include-private"]')) {
      state.workspaceAudit.includePrivate = Boolean(target.checked);
      if (canRunWorkspaceAudit() && state.workspaceAudit.hasScanned) {
        runWorkspaceAudit({ withMutations: state.workspaceAudit.lastWithMutations, forceRefresh: false });
      } else {
        renderWorkspaceAuditPanel();
      }
      return;
    }
    if (target.matches('[data-wa-module="1"]')) {
      state.workspaceAudit.moduleFilter = target.value || '';
      renderWorkspaceAuditPanel();
    }
  });

  studioAuditHost.addEventListener('input', (e) => {
    const target = e.target;
    if (!(target instanceof Element) || !target.matches('[data-wa-query="1"]')) return;
    state.workspaceAudit.query = target.value || '';
    const listEl = studioAuditHost.querySelector('[data-wa-list="1"]');
    if (listEl) {
      listEl.innerHTML = renderWorkspaceAuditListHtml({
        bridgeAvailable: canRunWorkspaceAudit(),
        loading: state.workspaceAudit.loading,
        mutating: state.workspaceAudit.mutating,
        functions: state.workspaceAudit.functions,
        hasScanned: state.workspaceAudit.hasScanned,
        filter: state.workspaceAudit.filter,
        moduleFilter: state.workspaceAudit.moduleFilter,
        query: state.workspaceAudit.query,
        expandedKey: state.workspaceAudit.expandedKey,
      });
    }
  });
}

cdcPopoverBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (legendPopover) {
    legendPopover.hidden = true;
    legendPopoverBtn?.setAttribute('aria-expanded', 'false');
  }
  const nextHidden = !cdcPopover.hidden;
  cdcPopover.hidden = nextHidden;
  cdcPopoverBtn.setAttribute('aria-expanded', String(!nextHidden));
});
if (legendPopoverBtn && legendPopover) {
  legendPopoverBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cdcPopover.hidden = true;
    cdcPopoverBtn.setAttribute('aria-expanded', 'false');
    const nextHidden = !legendPopover.hidden;
    legendPopover.hidden = nextHidden;
    legendPopoverBtn.setAttribute('aria-expanded', String(!nextHidden));
  });
}
document.addEventListener('pointerdown', (e) => {
  if (!cdcPopover.hidden && !cdcPopover.contains(e.target) && !cdcPopoverBtn.contains(e.target)) {
    cdcPopover.hidden = true;
    cdcPopoverBtn.setAttribute('aria-expanded', 'false');
  }
  if (legendPopover && !legendPopover.hidden && !legendPopover.contains(e.target) && !legendPopoverBtn?.contains(e.target)) {
    legendPopover.hidden = true;
    legendPopoverBtn?.setAttribute('aria-expanded', 'false');
  }
});

newWsBtn.addEventListener('click', async () => {
  if (await confirmIfDirty('create a new workspace')) openNewWorkspaceDialog();
});
welcomeNewBtn.addEventListener('click', () => openNewWorkspaceDialog());
newWsCancelBtn.addEventListener('click', () => newWsDialog.close());
newWsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  newWsError.hidden = true;
  const name = newWsNameInput.value.trim() || 'untitled';
  const lens = newWsLensSelect.value || 'telos-workspace';
  try {
    if (session.bridgeAvailable && lens === 'telos-workspace' && newWsDirInput.value.trim()) {
      const { graph } = await session.createLocalWorkspace({
        dir: newWsDirInput.value.trim(),
        name,
        starterModule: newWsStarterInput.value.trim() || 'main',
      });
      state.showingSample = false;
      applyLoadedGraph(graph);
      startWorkspaceWatch(session.dir);
      announce(`Created local Telos workspace: ${name}`);
    } else {
      stopWorkspaceWatch();
      const { graph } = session.createStandaloneWorkspace({ name, lens });
      state.showingSample = false;
      applyLoadedGraph(graph);
      announce(`Created standalone workspace: ${name}`);
    }
    newWsDialog.close();
  } catch (err) {
    newWsError.textContent = err.message;
    newWsError.hidden = false;
  }
});

openWsBtn.addEventListener('click', async () => {
  if (await confirmIfDirty('open another workspace')) openOpenWorkspaceDialog();
});
welcomeOpenLocalBtn.addEventListener('click', () => openOpenWorkspaceDialog());
openWsCancelBtn.addEventListener('click', () => openWsDialog.close());
openWsPathBtn.addEventListener('click', async () => {
  openWsError.hidden = true;
  try {
    await openLocalDir(openWsPathInput.value.trim());
    openWsDialog.close();
  } catch (err) {
    openWsError.textContent = err.message;
    openWsError.hidden = false;
  }
});

const handleOpenBrowserJson = async () => {
  try {
    const { graph, filename } = await session.openBrowserFile();
    stopWorkspaceWatch();
    state.showingSample = false;
    applyLoadedGraph(graph);
    if (openWsDialog.open) openWsDialog.close();
    announce(`Opened ${filename}`);
  } catch (err) {
    if (err.message !== 'Cancelled') announce(`Open file failed: ${err.message}`);
  }
};
openWsJsonFileBtn.addEventListener('click', handleOpenBrowserJson);
welcomeOpenFileBtn.addEventListener('click', handleOpenBrowserJson);

saveWsBtn.addEventListener('click', () => handleSaveWorkspace());
verifyWsBtn.addEventListener('click', () => handleVerifyWorkspace());
if (auditWsBtn) {
  auditWsBtn.addEventListener('click', () => {
    setRightTab('audit');
    if (canRunWorkspaceAudit()) {
      loadWorkspaceSpecular();
    }
    if (
      canRunWorkspaceAudit() &&
      !state.workspaceAudit.hasScanned &&
      !state.workspaceAudit.loading &&
      !state.workspaceAudit.mutating
    ) {
      runWorkspaceAudit({ withMutations: false });
    }
  });
}
closeWsBtn.addEventListener('click', () => handleCloseWorkspace());

const loadSample = ({ skipHistory = false } = {}) => {
  stopSimulation();
  stopWorkspaceWatch();
  cdcClient.disconnect();
  const ds = SAMPLE_DATASETS[lensSelect.value] || SAMPLE_DATASETS['telos-workspace'];
  session.mode = 'sample';
  session.dir = '';
  session.name = ds.title || lensSelect.value;
  state.showingSample = true;
  resetContractAudits();
  canvas.setGraph(ds);
  session.markSaved(canvas.graph);
  renderPalette();
  renderModuleTree();
  renderStudioInspector();
  updateTelemetry();
  if (!skipHistory) recordNavHistory();
  announce(`Loaded ${lensSelect.value} sample dataset`);
};
loadSampleBtn.addEventListener('click', () => {
  cdcPopover.hidden = true;
  loadSample();
});
welcomeSampleBtn.addEventListener('click', () => loadSample());

lensSelect.addEventListener('change', () => {
  if (session.mode === 'sample' || !session.isOpen()) {
    loadSample();
  } else {
    canvas.setLens(lensSelect.value, { loadSample: false });
    renderPalette();
    renderStudioInspector();
    updateTelemetry();
  }
});

connectBtn.addEventListener('click', () => {
  stopSimulation();
  if (['connected', 'connecting', 'reconnecting', 'paused'].includes(cdcClient.status)) {
    cdcClient.disconnect();
  } else {
    state.paused = false;
    pauseBtn.textContent = 'Pause';
    cdcClient.connect(sseUrlInput.value.trim(), topicFilterInput.value.trim());
  }
});
pauseBtn.addEventListener('click', () => {
  state.paused = !state.paused;
  pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
  cdcClient.setPaused(state.paused);
  if (state.simTimer) setConnectionUI(state.paused ? 'paused' : 'simulating', state.paused ? 'Paused' : 'Swarm replay');
});
simulateBtn.addEventListener('click', () => {
  cdcPopover.hidden = true;
  if (state.simTimer) {
    stopSimulation();
    setConnectionUI('disconnected', 'Offline');
  } else {
    state.paused = false;
    pauseBtn.textContent = 'Pause';
    startSimulation();
  }
});

topicFilterInput.addEventListener('input', () => {
  state.topicFilter = topicFilterInput.value;
  renderFeed();
});
clearFeedBtn.addEventListener('click', () => {
  state.events.length = 0;
  state.selectedEventIdx = -1;
  payloadPreEl.textContent = 'Select an event to inspect its decoded Morphe envelope.';
  renderFeed();
  updateTelemetry();
});

// Browser Back/Forward Navigation History (History API)
function snapshotNavState() {
  return {
    prismaNav: true,
    mode: session.mode || 'closed',
    dir: session.dir || '',
    lens: canvas.lens || lensSelect.value || 'telos-workspace',
    scopeId: canvas.scopeId ?? null,
  };
}

function recordNavHistory({ replace = false } = {}) {
  if (state.restoringHistory) return;
  const snap = snapshotNavState();
  const key = JSON.stringify([snap.mode, snap.dir, snap.lens, snap.scopeId]);
  if (!replace && key === state.lastHistoryKey) return;
  state.lastHistoryKey = key;

  try {
    let nextUrl = undefined;
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      const u = new URL(window.location.href);
      u.searchParams.delete('open');
      u.searchParams.delete('lens');
      u.searchParams.delete('drill');
      u.searchParams.delete('welcome');
      if (snap.mode === 'bridge-telos' && snap.dir) {
        u.searchParams.set('open', snap.dir);
      } else if (snap.mode === 'closed') {
        u.searchParams.set('welcome', '1');
      } else if (snap.lens) {
        u.searchParams.set('lens', snap.lens);
      }
      if (snap.scopeId) {
        u.searchParams.set('drill', snap.scopeId);
      }
      nextUrl = u.pathname + u.search + u.hash;
    }
    if (replace) {
      window.history.replaceState(snap, '', nextUrl);
    } else {
      window.history.pushState(snap, '', nextUrl);
    }
  } catch {
    // Ignore history API restrictions in sandboxed/file contexts
  }
}

window.addEventListener('popstate', async (e) => {
  const snap = e.state;
  if (!snap || !snap.prismaNav) return;
  state.restoringHistory = true;
  try {
    const key = JSON.stringify([snap.mode, snap.dir, snap.lens, snap.scopeId]);
    state.lastHistoryKey = key;

    if (snap.mode === 'bridge-telos' && snap.dir) {
      if (session.mode !== 'bridge-telos' || session.dir !== snap.dir) {
        await openLocalDir(snap.dir, { skipHistory: true });
      }
    } else if (snap.mode === 'sample') {
      if (snap.lens && lensSelect.value !== snap.lens) {
        lensSelect.value = snap.lens;
      }
      if (session.mode !== 'sample' || canvas.lens !== (snap.lens || lensSelect.value)) {
        loadSample({ skipHistory: true });
      }
    } else if (snap.mode === 'closed') {
      if (session.isOpen()) {
        await handleCloseWorkspace({ skipDirty: true, skipHistory: true });
      }
    }

    const targetScope = snap.scopeId ?? null;
    if (canvas.scopeId !== targetScope) {
      if (targetScope === null || canvas.graph.canDrillInto(targetScope)) {
        canvas.drillInto(targetScope);
      } else {
        canvas.drillInto(null);
      }
    }
    renderPalette();
    renderModuleTree();
    renderStudioInspector();
    updateTelemetry();
  } finally {
    state.restoringHistory = false;
  }
});

// Sync Studio rails on canvas changes
canvas.addEventListener('prisma-drill', () => {
  renderPalette();
  renderModuleTree();
  renderStudioInspector();
  recordNavHistory();
  syncContractAuditForCurrentView();
});
canvas.addEventListener('prisma-select', () => {
  renderModuleTree();
  renderStudioInspector();
  syncContractAuditForCurrentView();
});
canvas.addEventListener('prisma-change', () => {
  renderModuleTree();
  renderStudioInspector();
  updateTelemetry();
});

// Global Workspace Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    handleSaveWorkspace();
  } else if (mod && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    confirmIfDirty('open another workspace').then((ok) => ok && openOpenWorkspaceDialog());
  } else if (mod && e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    confirmIfDirty('create a new workspace').then((ok) => ok && openNewWorkspaceDialog());
  } else if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
    e.preventDefault();
    handleVerifyWorkspace();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (session.isDirty(canvas.graph)) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---- Startup Boot Sequence ----
const urlParams = new URLSearchParams(window.location.search);
const initialLens = urlParams.get('lens') || 'telos-workspace';
const initialStream = urlParams.get('stream');
const initialOpen = urlParams.get('open');
const initialPreload = urlParams.get('preload');
const initialDrill = urlParams.get('drill');
const autoSimulate = urlParams.get('simulate') === '1';
const startWelcome = urlParams.get('welcome') === '1';

lensSelect.value = SAMPLE_DATASETS[initialLens] ? initialLens : 'telos-workspace';
if (initialDrill) state.pendingDrill = initialDrill;

setConnectionUI('disconnected', 'Offline');
renderAgents();
renderFeed();
renderWorkspaceAuditPanel();

(async function boot() {
  const bridge = await session.detectBridge();
  statBridgeEl.textContent = bridge ? 'connected' : 'standalone';
  if (bridge) {
    await refreshDiscoveredWorkspaces();
  }

  if (initialOpen && bridge) {
    try {
      await openLocalDir(initialOpen, { skipHistory: true });
      if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
        state.restoringHistory = true;
        try { canvas.drillInto(state.pendingDrill); } finally { state.restoringHistory = false; }
        state.pendingDrill = null;
        renderPalette();
        renderModuleTree();
        renderStudioInspector();
        syncContractAuditForCurrentView();
      }
      recordNavHistory({ replace: true });
      return;
    } catch (err) {
      announce(`Could not open ${initialOpen}: ${err.message}`);
    }
  }

  if (initialPreload) {
    try {
      const res = await fetch(initialPreload);
      const data = await res.json();
      session.mode = data?.meta?.sourceKind === 'telos-workspace' ? 'bridge-telos' : 'browser-json';
      session.dir = data?.meta?.dir || '';
      session.name = data?.title || 'Preloaded Workspace';
      state.showingSample = false;
      applyLoadedGraph(data);
      session.markSaved(canvas.graph);
      if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
        canvas.drillInto(state.pendingDrill);
        state.pendingDrill = null;
        renderPalette();
        renderModuleTree();
        renderStudioInspector();
      }
      updateTelemetry();
      return;
    } catch (err) {
      announce(`Could not preload ${initialPreload}: ${err.message}`);
    }
  }

  if (initialStream) {
    sseUrlInput.value = initialStream;
    session.mode = 'live-cdc';
    session.name = 'Live CDC workspace';
    resetContractAudits();
    canvas.setGraph({ lens: lensSelect.value, title: 'Live CDC workspace', nodes: [], edges: [] });
    state.showingSample = false;
    renderPalette();
    renderModuleTree();
    renderStudioInspector();
    updateTelemetry();
    cdcClient.connect(initialStream, '');
  } else if (autoSimulate) {
    loadSample();
    setRightTab('live');
    startSimulation();
  } else if (startWelcome) {
    session.closeWorkspace();
    resetContractAudits();
    canvas.setGraph({ lens: lensSelect.value, title: 'No workspace', nodes: [], edges: [] });
    renderPalette();
    renderModuleTree();
    renderStudioInspector();
    updateTelemetry();
    recordNavHistory({ replace: true });
  } else {
    loadSample({ skipHistory: true });
    if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
      state.restoringHistory = true;
      try { canvas.drillInto(state.pendingDrill); } finally { state.restoringHistory = false; }
      state.pendingDrill = null;
      renderPalette();
      renderModuleTree();
      renderStudioInspector();
    }
    recordNavHistory({ replace: true });
  }
})();
