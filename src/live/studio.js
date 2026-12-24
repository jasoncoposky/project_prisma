import {
  listLenses,
  SAMPLE_DATASETS,
  PrismaCdcClient,
  createSwarmReplayEvents,
} from '../index.js';

const canvas = document.getElementById('studioCanvas');
const lensSelect = document.getElementById('lensSelect');
const sseUrlInput = document.getElementById('sseUrlInput');
const connectBtn = document.getElementById('connectBtn');
const pauseBtn = document.getElementById('pauseBtn');
const simulateBtn = document.getElementById('simulateBtn');
const loadSampleBtn = document.getElementById('loadSampleBtn');
const workspaceRailTitleEl = document.getElementById('workspaceRailTitle');
const connectionPill = document.getElementById('connectionPill');
const connectionText = document.getElementById('connectionText');
const moduleListEl = document.getElementById('moduleList');
const moduleCountEl = document.getElementById('moduleCount');
const agentListEl = document.getElementById('agentList');
const agentCountEl = document.getElementById('agentCount');
const topicFilterInput = document.getElementById('topicFilterInput');
const clearFeedBtn = document.getElementById('clearFeedBtn');
const eventFeedEl = document.getElementById('eventFeed');
const eventCountEl = document.getElementById('eventCount');
const payloadPreEl = document.getElementById('payloadPre');
const liveStatusEl = document.getElementById('liveStatus');
const statSeqEl = document.getElementById('statSeq');
const statHlcEl = document.getElementById('statHlc');
const statNodesEl = document.getElementById('statNodes');
const statEdgesEl = document.getElementById('statEdges');

const state = {
  events: [],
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
  lastSeq: null,
  lastHlc: null,
  lastAnnounce: '',
  agents: new Map([
    ['Architect', { role: 'Architect', status: 'idle', task: 'Standing by for workspace plan' }],
    ['Implementer', { role: 'Implementer', status: 'idle', task: 'Ready for verified synthesis' }],
    ['Verifier', { role: 'Verifier', status: 'idle', task: 'Z3 QF_ABV solver idle' }],
  ]),
};

function announce(msg) {
  // Stable empty live region updated in place for screen-reader reliability
  liveStatusEl.textContent = msg;
}

function setConnectionUI(mode, label) {
  connectionPill.dataset.state = mode;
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

function renderModuleTree() {
  const rootNodes = [];
  for (const n of canvas.graph.nodes.values()) {
    if (n.parentId === null) rootNodes.push(n);
  }
  moduleListEl.innerHTML = '';
  for (const node of rootNodes) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'module-btn';
    btn.setAttribute('aria-current', canvas.scopeId === node.id ? 'true' : 'false');

    const title = document.createElement('span');
    title.className = 'module-btn-title';
    title.textContent = node.title;

    const tone = node.status === 'verified' ? 'verified' : node.status === 'proving' ? 'proving' : 'idle';
    const badge = document.createElement('span');
    badge.className = 'status-tag';
    badge.dataset.tone = tone;
    badge.textContent = node.status || node.kind;

    btn.append(title, badge);
    btn.addEventListener('click', () => {
      if (canvas.drillInto(node.id)) {
        announce(`Focused scope ${node.title}`);
      } else {
        canvas.highlightNode(node.id, 1400);
        announce(`Highlighted ${node.title}`);
      }
      renderModuleTree();
    });

    li.appendChild(btn);
    moduleListEl.appendChild(li);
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
      : 'Connect to a MorpheKVG CDC relay or run the agent replay to stream live graph deltas.';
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
      if (targetNode) {
        canvas.highlightNode(String(targetNode), 1600);
      }
      renderFeed();
    });

    li.appendChild(btn);
    frag.appendChild(li);
  }
  eventFeedEl.appendChild(frag);
}

function flushStudioRender() {
  state.renderRaf = null;
  if (state.lastSeq !== null) {
    statSeqEl.textContent = String(state.lastSeq);
  }
  if (state.lastHlc !== null) {
    statHlcEl.textContent = state.lastHlc;
  }
  if (state.dirtyAgents) {
    state.dirtyAgents = false;
    renderAgents();
  }
  if (state.dirtyTree) {
    state.dirtyTree = false;
    renderModuleTree();
  }
  if (state.dirtyFeed) {
    state.dirtyFeed = false;
    renderFeed();
  }
  if (state.dirtyPayload && state.selectedEventIdx >= 0 && state.selectedEventIdx < state.events.length) {
    state.dirtyPayload = false;
    payloadPreEl.textContent = JSON.stringify(state.events[state.selectedEventIdx], null, 2);
  }
  if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
    const target = state.pendingDrill;
    state.pendingDrill = null;
    if (typeof canvas.flushCdcRender === 'function') {
      canvas.flushCdcRender();
    }
    canvas.drillInto(target);
    renderModuleTree();
  }
  updateTelemetry();
  if (state.lastAnnounce) {
    announce(state.lastAnnounce);
    state.lastAnnounce = '';
  }
}

function scheduleStudioRender() {
  if (typeof setTimeout !== 'function') {
    flushStudioRender();
    return;
  }
  if (state.renderRaf === null) {
    state.renderRaf = setTimeout(flushStudioRender, 16);
  }
}

function handleIncomingCdc(ev) {
  state.events.push(ev);
  if (state.events.length > 250) {
    state.events.shift();
  }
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
    if (workspaceRailTitleEl) {
      workspaceRailTitleEl.textContent = `Workspace · ${state.workspaceName}`;
    }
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

  // Clear offline static sample automatically when live CDC topology starts streaming
  const isLiveStreamEvent = !state.simTimer;
  if (
    isLiveStreamEvent &&
    state.showingSample &&
    (ev.op === 'node_put' || ev.op === 'edge_put' || (p.reset === true && String(ev.key || '').includes('telos:ws:session')))
  ) {
    canvas.setGraph({ lens: lensSelect.value, title: state.workspaceName || 'Live workspace', nodes: [], edges: [] });
    state.showingSample = false;
  }

  const res = canvas.applyCdcEvent(ev, { autoLayoutNew: true });
  if (res.action === 'resetSession') {
    state.showingSample = false;
  }
  if (res.changed) {
    state.dirtyTree = true;
    state.lastAnnounce = `Applied ${ev.op} (${res.action}) on ${res.touchedNodeId ?? res.touchedEdgeId ?? 'graph'}`;
  }
  scheduleStudioRender();
}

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
  if (typeof canvas.flushCdcRender === 'function') {
    canvas.flushCdcRender();
  }
  simulateBtn.textContent = 'Simulate swarm';
}

function startSimulation() {
  cdcClient.disconnect();
  stopSimulation();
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

// Initialize lens selector
for (const lens of listLenses()) {
  const opt = document.createElement('option');
  opt.value = lens.id;
  opt.textContent = lens.name;
  lensSelect.appendChild(opt);
}

const urlParams = new URLSearchParams(window.location.search);
const initialLens = urlParams.get('lens') || 'telos-workspace';
const initialStream = urlParams.get('stream');
const initialDrill = urlParams.get('drill');
const autoSimulate = urlParams.get('simulate') === '1';
if (initialDrill) {
  state.pendingDrill = initialDrill;
}

lensSelect.value = SAMPLE_DATASETS[initialLens] ? initialLens : 'telos-workspace';
if (initialStream) {
  sseUrlInput.value = initialStream;
  // In live stream mode (?stream=...), start with a clean canvas so static sample modules never mix with live workspaces
  canvas.setGraph({ lens: lensSelect.value, title: 'Live CDC workspace', nodes: [], edges: [] });
  state.showingSample = false;
} else {
  canvas.setGraph(SAMPLE_DATASETS[lensSelect.value]);
  state.showingSample = true;
}

lensSelect.addEventListener('change', () => {
  canvas.setGraph(SAMPLE_DATASETS[lensSelect.value]);
  state.showingSample = true;
  if (workspaceRailTitleEl) workspaceRailTitleEl.textContent = 'Workspace modules';
  renderModuleTree();
  updateTelemetry();
  announce(`Switched workspace lens to ${lensSelect.value}`);
  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('lens', lensSelect.value);
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore history updates under restricted file:// contexts
  }
});

connectBtn.addEventListener('click', () => {
  stopSimulation();
  if (cdcClient.status === 'connected' || cdcClient.status === 'connecting' || cdcClient.status === 'reconnecting' || cdcClient.status === 'paused') {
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
  if (state.simTimer) {
    setConnectionUI(state.paused ? 'paused' : 'simulating', state.paused ? 'Paused' : 'Swarm replay');
  }
  announce(state.paused ? 'Live CDC stream paused' : 'Live CDC stream resumed');
});

simulateBtn.addEventListener('click', () => {
  if (state.simTimer) {
    stopSimulation();
    setConnectionUI('disconnected', 'Offline');
    announce('Stopped swarm replay');
  } else {
    state.paused = false;
    pauseBtn.textContent = 'Pause';
    startSimulation();
  }
});

if (loadSampleBtn) {
  loadSampleBtn.addEventListener('click', () => {
    stopSimulation();
    cdcClient.disconnect();
    canvas.setGraph(SAMPLE_DATASETS[lensSelect.value]);
    state.showingSample = true;
    state.workspaceName = '';
    if (workspaceRailTitleEl) workspaceRailTitleEl.textContent = 'Workspace modules';
    renderModuleTree();
    updateTelemetry();
    announce(`Loaded offline ${lensSelect.value} sample dataset`);
  });
}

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
  announce('Cleared CDC event log');
});

canvas.addEventListener('prisma-drill', () => renderModuleTree());
canvas.addEventListener('prisma-change', () => {
  renderModuleTree();
  updateTelemetry();
});

// Initial render
setConnectionUI('disconnected', 'Offline');
renderAgents();
renderModuleTree();
renderFeed();
updateTelemetry();

if (initialStream) {
  cdcClient.connect(initialStream, '');
} else if (autoSimulate) {
  startSimulation();
} else if (state.pendingDrill && canvas.graph.canDrillInto(state.pendingDrill)) {
  canvas.drillInto(state.pendingDrill);
  state.pendingDrill = null;
  renderModuleTree();
}
