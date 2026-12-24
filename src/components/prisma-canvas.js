import { PrismaGraph } from '../model/graph.js';
import { getLens, listLenses } from '../lenses/index.js';
import { SAMPLE_DATASETS } from '../samples/datasets.js';
import { applyCdcEventToGraph } from '../live/cdc-client.js';

const STYLES = `
:host {
  --prisma-bg: #0b0f19;
  --prisma-surface: #111827;
  --prisma-surface-2: #1a2234;
  --prisma-border: rgba(148, 163, 184, 0.22);
  --prisma-text: #e2e8f0;
  --prisma-muted: #94a3b8;
  --prisma-radius: 12px;
  --prisma-font: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --prisma-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--prisma-bg);
  color: var(--prisma-text);
  font-family: var(--prisma-font);
  box-sizing: border-box;
  user-select: none;
  overflow: hidden;
  position: relative;
}

*, *::before, *::after { box-sizing: border-box; }

.shell {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr) 300px;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.shell.inspector-closed {
  grid-template-columns: minmax(0, 1fr) 0px;
}

/* Top Toolbar & Breadcrumbs */
.topbar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: rgba(17, 24, 39, 0.94);
  border-bottom: 1px solid var(--prisma-border);
  backdrop-filter: blur(8px);
  z-index: 20;
  flex-wrap: wrap;
}

.topbar-left, .topbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.lens-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: color-mix(in srgb, var(--prisma-accent, var(--prisma-lens-accent, #6366f1)) 16%, transparent);
  border: 1px solid var(--prisma-accent, var(--prisma-lens-accent, #6366f1));
  color: #f8fafc;
}

.lens-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--prisma-accent, var(--prisma-lens-accent, #6366f1));
}

.breadcrumbs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: var(--prisma-muted);
}

.crumb-btn {
  background: transparent;
  border: none;
  color: var(--prisma-text);
  font-size: 13px;
  padding: 3px 7px;
  border-radius: 6px;
  cursor: pointer;
}

.crumb-btn:hover { background: rgba(148, 163, 184, 0.14); }
.crumb-btn.active { color: #ffffff; font-weight: 600; background: rgba(255, 255, 255, 0.08); }

.vpl-badge {
  font-family: var(--prisma-mono);
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #7dd3fc;
}

.btn {
  background: var(--prisma-surface-2);
  color: var(--prisma-text);
  border: 1px solid var(--prisma-border);
  border-radius: 8px;
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.btn:hover:not(:disabled) {
  background: #243047;
  border-color: rgba(148, 163, 184, 0.45);
}

.btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.btn-primary {
  background: var(--prisma-accent, var(--prisma-lens-accent, #6366f1));
  border-color: var(--prisma-accent, var(--prisma-lens-accent, #6366f1));
  color: var(--prisma-accent-ink, #ffffff);
}

.btn-primary:hover:not(:disabled) {
  filter: brightness(1.12);
  background: var(--prisma-accent, var(--prisma-lens-accent, #6366f1));
}

/* Main Viewport */
.viewport {
  position: relative;
  overflow: hidden;
  background-color: var(--prisma-bg);
  background-image: radial-gradient(rgba(148, 163, 184, 0.16) 1px, transparent 1px);
  background-size: 24px 24px;
  cursor: grab;
}

.node-card.cdc-live {
  border-color: #22c55e !important;
  box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.35), 0 8px 24px rgba(0, 0, 0, 0.45);
}

@media (prefers-reduced-motion: no-preference) {
  .node-card.cdc-live {
    transition: border-color 180ms ease-out, box-shadow 260ms ease-out;
  }
}

.viewport.panning { cursor: grabbing; }

.stage {
  position: absolute;
  top: 0;
  left: 0;
  width: 3200px;
  height: 2200px;
  transform-origin: 0 0;
}

svg.edges-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: visible;
}

.edge-path {
  fill: none;
  stroke: rgba(148, 163, 184, 0.52);
  stroke-width: 2.2;
  transition: stroke 0.15s ease, stroke-width 0.15s ease;
  pointer-events: stroke;
  cursor: pointer;
}

.edge-path:hover, .edge-path.selected {
  stroke: var(--prisma-accent);
  stroke-width: 3.2;
}

.edge-path.edge-type {
  stroke: rgba(6, 182, 212, 0.72);
}

.edge-path.edge-call {
  stroke: rgba(129, 140, 248, 0.72);
}

.edge-path.edge-boundary {
  stroke: rgba(148, 163, 184, 0.62);
  stroke-dasharray: 6 4;
}

.edge-path.edge-cabi {
  stroke: rgba(245, 158, 11, 0.65);
  stroke-dasharray: 5 4;
}

.node-card.boundary-stub {
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.86), rgba(11, 15, 25, 0.86));
  border-style: dashed;
  border-color: color-mix(in srgb, var(--node-color, #94a3b8) 55%, transparent);
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
}

.node-card.boundary-stub:hover {
  border-color: var(--node-color, #94a3b8);
}

.node-status.tone-proving {
  background: rgba(245, 158, 11, 0.16);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.4);
}

.edge-label-bg {
  fill: rgba(15, 23, 42, 0.9);
  stroke: rgba(148, 163, 184, 0.25);
  stroke-width: 1;
}

.edge-label-text {
  fill: #cbd5e1;
  font-size: 11px;
  font-family: var(--prisma-mono);
  text-anchor: middle;
  dominant-baseline: middle;
}

.nodes-layer {
  position: absolute;
  inset: 0;
}

/* Node Card */
.node-card {
  position: absolute;
  background: linear-gradient(180deg, rgba(26, 34, 52, 0.96), rgba(15, 23, 42, 0.96));
  border: 1px solid var(--prisma-border);
  border-radius: var(--prisma-radius);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  cursor: move;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.node-card:hover {
  border-color: rgba(226, 232, 240, 0.45);
}

.node-card.selected {
  border-color: var(--node-color, var(--prisma-accent));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--node-color, var(--prisma-accent)) 45%, transparent),
              0 12px 28px rgba(0, 0, 0, 0.5);
}

.node-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 11px 6px 11px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.14);
  border-top: 3px solid var(--node-color, var(--prisma-accent));
  border-radius: var(--prisma-radius) var(--prisma-radius) 0 0;
}

.node-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.node-icon {
  color: var(--node-color, var(--prisma-accent));
  font-size: 13px;
  flex-shrink: 0;
}

.node-title {
  font-size: 13px;
  font-weight: 600;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.node-status {
  font-family: var(--prisma-mono);
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  color: #6ee7b7;
  border: 1px solid rgba(16, 185, 129, 0.35);
  flex-shrink: 0;
}

.node-body {
  padding: 7px 11px 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.node-subtitle {
  font-size: 11.5px;
  color: var(--prisma-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.badge {
  font-family: var(--prisma-mono);
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.12);
  color: #cbd5e1;
}

.drill-hint {
  font-size: 10px;
  color: var(--node-color, #93c5fd);
  margin-left: auto;
  cursor: pointer;
  background: transparent;
  border: none;
  padding: 0;
  font-weight: 600;
}

.drill-hint:hover { text-decoration: underline; }

/* Ports */
.port {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #0f172a;
  border: 2px solid var(--node-color, var(--prisma-accent));
  cursor: crosshair;
  z-index: 4;
  transition: transform 0.12s ease, background 0.12s ease;
}

.port:hover, .port.wiring {
  transform: scale(1.35);
  background: var(--node-color, var(--prisma-accent));
}

.port.port-in { left: -6px; }
.port.port-out { right: -6px; }

/* Blockly-style Level 2 AST View */
.blockly-view {
  padding: 24px 28px;
  height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.blockly-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--prisma-surface);
  border: 1px solid var(--prisma-border);
}

.blockly-stack {
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-width: 960px;
}

.ast-block {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 13px;
  margin-left: calc(var(--blk-depth, 0) * 24px);
  border-radius: 10px;
  background: var(--prisma-surface);
  border: 1px solid var(--prisma-border);
  border-left: 5px solid var(--blk-color, #8b5cf6);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  flex-wrap: wrap;
}

.ast-block[data-depth]:not([data-depth="0"])::before {
  content: "";
  position: absolute;
  left: -15px;
  top: -8px;
  bottom: 50%;
  width: 10px;
  border-left: 2px solid rgba(148, 163, 184, 0.3);
  border-bottom: 2px solid rgba(148, 163, 184, 0.3);
  border-bottom-left-radius: 5px;
  pointer-events: none;
}

.ast-op {
  font-family: var(--prisma-mono);
  font-size: 11.5px;
  font-weight: 700;
  color: #ffffff;
  background: color-mix(in srgb, var(--blk-color, #8b5cf6) 28%, transparent);
  padding: 3px 8px;
  border-radius: 6px;
  letter-spacing: 0.02em;
  flex-shrink: 0;
}

.ast-arg-input {
  background: #0b0f19;
  color: #e2e8f0;
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 6px;
  padding: 4px 8px;
  font-family: var(--prisma-mono);
  font-size: 12px;
  min-width: 110px;
  flex: 0 1 auto;
}

.ast-arg-chip {
  background: #0b0f19;
  color: #e2e8f0;
  border: 1px solid rgba(148, 163, 184, 0.24);
  border-radius: 6px;
  padding: 4px 9px;
  font-family: var(--prisma-mono);
  font-size: 12px;
  word-break: break-word;
}

/* Inspector Sidebar */
.inspector {
  background: var(--prisma-surface);
  border-left: 1px solid var(--prisma-border);
  padding: 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.shell.inspector-closed .inspector {
  display: none;
}

.inspector h3 {
  margin: 0;
  font-size: 13px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--prisma-muted);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field label {
  font-size: 11px;
  color: var(--prisma-muted);
}

.field input, .field select {
  background: #0b0f19;
  color: #f8fafc;
  border: 1px solid var(--prisma-border);
  border-radius: 7px;
  padding: 6px 8px;
  font-size: 12.5px;
  font-family: var(--prisma-font);
}

.empty-inspector {
  font-size: 12.5px;
  color: var(--prisma-muted);
  line-height: 1.5;
}

/* Status Footer */
.statusbar {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 14px;
  font-size: 11.5px;
  font-family: var(--prisma-mono);
  color: var(--prisma-muted);
  background: rgba(17, 24, 39, 0.94);
  border-top: 1px solid var(--prisma-border);
  gap: 12px;
  flex-wrap: wrap;
}

@media (max-width: 720px) {
  .shell {
    grid-template-columns: 1fr 0px;
  }
  .shell.mobile-inspector-open {
    grid-template-columns: 1fr;
  }
  .shell.mobile-inspector-open .inspector {
    display: flex;
    position: absolute;
    right: 0;
    top: 48px;
    bottom: 28px;
    width: min(300px, 86vw);
    z-index: 30;
    box-shadow: -8px 0 24px rgba(0, 0, 0, 0.55);
  }
}
`;

export class PrismaCanvas extends HTMLElement {
  static get observedAttributes() {
    return ['lens', 'readonly', 'hide-inspector'];
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._graph = new PrismaGraph(SAMPLE_DATASETS['lithos-pep']);
    this._scopeId = null;
    this._selectedNodeId = null;
    this._selectedEdgeId = null;
    this._pendingWire = null;
    this._zoom = 1;
    this._panX = 24;
    this._panY = 20;
    this._inspectorOpen = true;
    this._dragState = null;
    this._panState = null;
    this._readonly = false;
    this._highlightedNodes = new Map();
    this._cdcRaf = null;
    this._cdcDirtyScopes = new Set();
    this._cdcNeedFit = false;
    this._cdcLastTouched = null;
    this._cdcLastHighlightMs = 1500;
    this._cdcLastEvent = null;
    this._cdcLastRes = null;
  }

  connectedCallback() {
    const attrLens = this.getAttribute('lens');
    if (attrLens && attrLens !== this._graph.lens) {
      this.setLens(attrLens, { loadSample: true, silent: true });
    }
    this._readonly = this.hasAttribute('readonly');
    if (this.hasAttribute('hide-inspector') || (typeof window !== 'undefined' && window.innerWidth <= 720)) {
      this._inspectorOpen = false;
    }
    this._render();
    this._bindGlobalListeners();
  }

  disconnectedCallback() {
    if (this._cdcRaf !== null) {
      clearTimeout(this._cdcRaf);
      this._cdcRaf = null;
    }
    this._unbindGlobalListeners();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (oldVal === newVal) return;
    if (name === 'lens' && newVal) {
      this.setLens(newVal, { loadSample: false });
    } else if (name === 'readonly') {
      this._readonly = newVal !== null;
      this._render();
    } else if (name === 'hide-inspector') {
      this._inspectorOpen = newVal === null;
      this._render();
    }
  }

  setInspectorOpen(open) {
    this._inspectorOpen = Boolean(open);
    this._render();
  }

  // ---- Public API ----

  get graph() {
    return this._graph;
  }

  get lens() {
    return this._graph.lens;
  }

  get scopeId() {
    return this._scopeId;
  }

  highlightNode(nodeId, durationMs = 1500) {
    if (!nodeId || !this._graph.getNode(nodeId)) return false;
    const prev = this._highlightedNodes.get(nodeId);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      this._highlightedNodes.delete(nodeId);
      const el = this.shadowRoot?.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`);
      if (el) el.classList.remove('cdc-live');
    }, Math.max(200, durationMs));
    this._highlightedNodes.set(nodeId, timer);
    const el = this.shadowRoot?.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`);
    if (el) el.classList.add('cdc-live');
    return true;
  }

  flushCdcRender() {
    if (this._cdcRaf !== null) {
      clearTimeout(this._cdcRaf);
      this._cdcRaf = null;
    }
    if (
      this._cdcDirtyScopes.size === 0 &&
      !this._cdcNeedFit &&
      !this._cdcLastTouched &&
      !this._cdcLastEvent
    ) {
      return;
    }
    this._flushCdcRender();
  }

  _flushCdcRender() {
    this._cdcRaf = null;
    if (this._cdcDirtyScopes.size > 0) {
      for (const scope of this._cdcDirtyScopes) {
        if (scope === null || this._graph.getNode(scope)) {
          this._graph.autoLayout(scope, { recordHistory: false });
        }
      }
      this._cdcDirtyScopes.clear();
    }
    if (this._scopeId && !this._graph.getNode(this._scopeId)) {
      this._scopeId = null;
    }
    this._render();
    if (this._cdcNeedFit) {
      this._cdcNeedFit = false;
      this.zoomToFit();
    }
    if (this._cdcLastTouched) {
      const nid = this._cdcLastTouched;
      this._cdcLastTouched = null;
      this.highlightNode(nid, this._cdcLastHighlightMs);
    }
    if (this._cdcLastEvent) {
      const ev = this._cdcLastEvent;
      const res = this._cdcLastRes;
      this._cdcLastEvent = null;
      this._cdcLastRes = null;
      this._emit('prisma-cdc', { event: ev, result: res });
    }
  }

  applyCdcEvent(ev, opts = {}) {
    const canBatch = !opts.sync && typeof setTimeout === 'function';
    const res = applyCdcEventToGraph(
      this._graph,
      ev,
      canBatch ? { ...opts, autoLayoutNew: false } : opts
    );
    if (res.changed) {
      if (res.action === 'resetSession') {
        this._scopeId = null;
        this._selectedNodeId = null;
        this._selectedEdgeId = null;
        this._pendingWire = null;
        this._cdcDirtyScopes.clear();
      } else if (this._scopeId && !this._graph.getNode(this._scopeId)) {
        this._scopeId = null;
      }

      if (!canBatch) {
        this._render();
        if (opts.autoFit !== false && (res.action === 'addNode' || res.action === 'addEdge')) {
          this.zoomToFit();
        }
        if (res.touchedNodeId) {
          this.highlightNode(res.touchedNodeId, opts.highlightMs ?? 1500);
        }
        this._emit('prisma-cdc', { event: ev, result: res, graph: this.exportGraph() });
        return res;
      }

      if (opts.autoLayoutNew !== false && (res.action === 'addNode' || res.action === 'addEdge')) {
        this._cdcDirtyScopes.add(res.layoutScope ?? null);
      }
      if (
        opts.autoFit !== false &&
        (res.action === 'addNode' || res.action === 'addEdge' || res.action === 'resetSession')
      ) {
        this._cdcNeedFit = true;
      }
      if (res.touchedNodeId) {
        this._cdcLastTouched = res.touchedNodeId;
        this._cdcLastHighlightMs = opts.highlightMs ?? 1500;
      }
      this._cdcLastEvent = ev;
      this._cdcLastRes = res;
      if (this._cdcRaf === null) {
        this._cdcRaf = setTimeout(() => this._flushCdcRender(), 16);
      }
    }
    return res;
  }

  setGraph(data) {
    this._graph = data instanceof PrismaGraph ? data : PrismaGraph.fromJSON(data);
    this._scopeId = null;
    this._selectedNodeId = null;
    this._selectedEdgeId = null;
    this._pendingWire = null;
    this.setAttribute('lens', this._graph.lens);
    this._render();
    this.zoomToFit();
    this._emit('prisma-change', { reason: 'setGraph', graph: this.exportGraph() });
  }

  exportGraph() {
    return this._graph.toJSON();
  }

  setLens(lensId, { loadSample = false, silent = false } = {}) {
    const resolved = getLens(lensId);
    if (loadSample && SAMPLE_DATASETS[resolved.id]) {
      this._graph = PrismaGraph.fromJSON(SAMPLE_DATASETS[resolved.id]);
    } else {
      this._graph.lens = resolved.id;
    }
    this._scopeId = null;
    this._selectedNodeId = null;
    this._selectedEdgeId = null;
    this._pendingWire = null;
    this._render();
    this.zoomToFit();
    if (!silent) {
      this._emit('prisma-lens-change', { lens: resolved.id, lensMeta: resolved });
    }
  }

  drillInto(nodeId) {
    if (nodeId === null) {
      this._scopeId = null;
    } else {
      const node = this._graph.getNode(nodeId);
      if (!node || !this._graph.canDrillInto(nodeId)) return false;
      this._scopeId = nodeId;
    }
    this._selectedNodeId = null;
    this._selectedEdgeId = null;
    this._pendingWire = null;
    this._render();
    this.zoomToFit();
    this._emit('prisma-drill', {
      scopeId: this._scopeId,
      level: this._graph.getScopeLevel(this._scopeId),
      breadcrumbs: this._graph.getBreadcrumbs(this._scopeId),
    });
    return true;
  }

  zoomUp() {
    if (!this._scopeId) return false;
    const cur = this._graph.getNode(this._scopeId);
    return this.drillInto(cur?.parentId ?? null);
  }

  setZoom(nextZoom) {
    this._zoom = Math.max(0.35, Math.min(2.2, Number(nextZoom) || 1));
    this._applyTransform();
  }

  zoomToFit() {
    const nodes = this._graph.getChildren(this._scopeId);
    const vp = this.shadowRoot?.querySelector('.viewport');
    if (!vp || nodes.length === 0) {
      this._zoom = 1;
      this._panX = 24;
      this._panY = 20;
      this._applyTransform();
      return;
    }
    const rect = vp.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;

    const boundary = this._computeBoundaryScene(nodes);
    const allBoxNodes = nodes.concat(boundary.stubs);

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of allBoxNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    const pad = 36;
    const spanW = Math.max(120, maxX - minX + pad * 2);
    const spanH = Math.max(120, maxY - minY + pad * 2);
    const scale = Math.max(0.25, Math.min(1.15, Math.min(rect.width / spanW, rect.height / spanH)));
    this._zoom = Number(scale.toFixed(3));
    this._panX = Math.round((rect.width - (maxX - minX) * this._zoom) / 2 - minX * this._zoom);
    this._panY = Math.round((rect.height - (maxY - minY) * this._zoom) / 2 - minY * this._zoom);
    this._applyTransform();
  }

  // ---- Internal Helpers ----

  _emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  _currentScopeNode() {
    return this._scopeId ? this._graph.getNode(this._scopeId) : null;
  }

  _isBlocklyScope() {
    const scopeNode = this._currentScopeNode();
    if (!scopeNode) return false;
    const hasChildNodes = this._graph.hasChildren(scopeNode.id);
    return !hasChildNodes && Array.isArray(scopeNode.blocks) && scopeNode.blocks.length > 0;
  }

  _applyTransform() {
    const stage = this.shadowRoot?.querySelector('.stage');
    if (stage) {
      stage.style.transform = `translate(${this._panX}px, ${this._panY}px) scale(${this._zoom})`;
    }
    const zoomLbl = this.shadowRoot?.querySelector('[data-zoom-readout]');
    if (zoomLbl) {
      zoomLbl.textContent = `${Math.round(this._zoom * 100)}%`;
    }
  }

  _bindGlobalListeners() {
    this._onPointerMove = (e) => {
      if (this._dragState) {
        const dx = (e.clientX - this._dragState.startX) / this._zoom;
        const dy = (e.clientY - this._dragState.startY) / this._zoom;
        this._graph.moveNode(this._dragState.nodeId, this._dragState.origX + dx, this._dragState.origY + dy);
        this._dragState.moved = true;
        this._updateCanvasGeometry();
      } else if (this._panState) {
        this._panX = this._panState.origPanX + (e.clientX - this._panState.startX);
        this._panY = this._panState.origPanY + (e.clientY - this._panState.startY);
        this._applyTransform();
      }
    };
    this._onPointerUp = () => {
      if (this._dragState?.moved) {
        this._emit('prisma-change', { reason: 'moveNode', nodeId: this._dragState.nodeId, graph: this.exportGraph() });
      }
      this._dragState = null;
      if (this._panState) {
        this._panState = null;
        this.shadowRoot?.querySelector('.viewport')?.classList.remove('panning');
      }
    };
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
  }

  _unbindGlobalListeners() {
    if (this._onPointerMove) window.removeEventListener('pointermove', this._onPointerMove);
    if (this._onPointerUp) window.removeEventListener('pointerup', this._onPointerUp);
  }

  _portPosition(node, dir, portId) {
    const list = dir === 'in' ? node.inputs : node.outputs;
    const idx = Math.max(0, list.findIndex((p) => p.id === portId));
    const count = Math.max(1, list.length);
    const yFrac = (idx + 1) / (count + 1);
    return {
      x: dir === 'in' ? node.x : node.x + node.width,
      y: node.y + Math.round(node.height * yFrac),
    };
  }

  _computeBoundaryScene(scopeNodes) {
    if (!this._scopeId || this._isBlocklyScope() || scopeNodes.length === 0) {
      return { stubs: [], edges: [], nodeMap: new Map() };
    }
    const boundary = this._graph.getBoundaryConnections(this._scopeId);
    let minX = Infinity, minY = Infinity, maxX = -Infinity;
    for (const n of scopeNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
    }

    const stubs = [];
    const edges = [];
    const nodeMap = new Map();

    // 1. Incoming cross-module callers (left column)
    const inGroups = new Map();
    const localsWithIncomingCall = new Set();
    for (const item of boundary.incoming) {
      const ext = item.externalNode;
      if (!inGroups.has(ext.id)) {
        inGroups.set(ext.id, { ext, links: [] });
      }
      inGroups.get(ext.id).links.push(item);
      if (item.edge.label === 'CALLS') {
        localsWithIncomingCall.add(item.localNode.id);
      }
    }

    let leftY = minY;
    const stubW = 228;
    const stubH = 92;
    const stubGap = 32;
    for (const { ext, links } of inGroups.values()) {
      const parentMod = ext.parentId ? this._graph.getNode(ext.parentId) : null;
      const stubId = `__ext_in:${ext.id}`;
      const isTypeRef = ext.kind === 'struct' || ext.kind === 'enum';
      const stub = {
        id: stubId,
        targetRealId: ext.id,
        targetScopeId: ext.parentId ?? null,
        kind: isTypeRef ? ext.kind : 'external_ref',
        title: ext.title,
        subtitle: parentMod
          ? `${isTypeRef ? 'type' : 'caller'} in ${parentMod.title}`
          : isTypeRef
            ? 'external type'
            : 'external caller',
        status: 'EXT',
        badges: [parentMod ? parentMod.title : 'EXTERNAL', 'JUMP ↗'],
        x: Math.round(minX - stubW - 110),
        y: Math.round(leftY),
        width: stubW,
        height: stubH,
        inputs: [],
        outputs: [{ id: 'out', label: 'out', dir: 'out', dataType: isTypeRef ? ext.title : 'call' }],
        isBoundaryStub: true,
      };
      stubs.push(stub);
      nodeMap.set(stubId, stub);
      leftY += stubH + stubGap;

      for (const item of links) {
        edges.push({
          id: `__be_in:${item.edge.id}`,
          source: stubId,
          sourcePort: 'out',
          target: item.localNode.id,
          targetPort: item.edge.targetPort || item.localNode.inputs?.[0]?.id || 'in',
          label: item.edge.label || 'CALLS',
          kind: 'boundary',
        });
      }
    }

    // 2. C-ABI Host boundary stub for EXPORT_C functions without an internal/cross-module Telos caller
    const internalTargets = new Set(
      this._graph.getEdgesForScope(this._scopeId).filter((e) => e.label === 'CALLS').map((e) => e.target)
    );
    const cAbiEntries = scopeNodes.filter(
      (n) =>
        (n.kind === 'function' || n.kind === 'generic_fn') &&
        (n.badges?.includes('EXPORT_C') || n.props?.exportC === 'true') &&
        !localsWithIncomingCall.has(n.id) &&
        !internalTargets.has(n.id)
    );
    if (cAbiEntries.length > 0) {
      const stubId = `__cabi:${this._scopeId}`;
      const avgY = Math.round(cAbiEntries.reduce((s, n) => s + n.y, 0) / cAbiEntries.length);
      const stubY = inGroups.size > 0 ? Math.max(leftY, avgY) : avgY;
      const stub = {
        id: stubId,
        targetRealId: null,
        targetScopeId: null,
        kind: 'c_abi_boundary',
        title: 'C-ABI Host (extern "C")',
        subtitle: `${cAbiEntries.length} exported entry point${cAbiEntries.length === 1 ? '' : 's'}`,
        status: 'C-ABI',
        badges: ['EXTERN "C"', `${cAbiEntries.length} EXPORTS`],
        x: Math.round(minX - stubW - 110),
        y: Math.round(stubY),
        width: stubW,
        height: stubH,
        inputs: [],
        outputs: [{ id: 'out', label: 'call', dir: 'out', dataType: 'C-ABI' }],
        isBoundaryStub: true,
      };
      stubs.push(stub);
      nodeMap.set(stubId, stub);
      for (const fnNode of cAbiEntries) {
        edges.push({
          id: `__be_cabi:${fnNode.id}`,
          source: stubId,
          sourcePort: 'out',
          target: fnNode.id,
          targetPort: fnNode.inputs?.[0]?.id || 'in',
          label: 'EXPORT_C',
          kind: 'cabi',
        });
      }
    }

    // 3. Outgoing cross-module callees (right column)
    const outGroups = new Map();
    for (const item of boundary.outgoing) {
      const ext = item.externalNode;
      if (!outGroups.has(ext.id)) {
        outGroups.set(ext.id, { ext, links: [] });
      }
      outGroups.get(ext.id).links.push(item);
    }

    let rightY = minY;
    for (const { ext, links } of outGroups.values()) {
      const parentMod = ext.parentId ? this._graph.getNode(ext.parentId) : null;
      const stubId = `__ext_out:${ext.id}`;
      const stub = {
        id: stubId,
        targetRealId: ext.id,
        targetScopeId: ext.parentId ?? null,
        kind: 'external_ref',
        title: ext.title,
        subtitle: parentMod ? `in ${parentMod.title}` : 'external target',
        status: 'EXT',
        badges: [parentMod ? parentMod.title : 'EXTERNAL', 'JUMP ↗'],
        x: Math.round(maxX + 110),
        y: Math.round(rightY),
        width: stubW,
        height: stubH,
        inputs: [{ id: 'in', label: 'in', dir: 'in', dataType: 'call' }],
        outputs: [],
        isBoundaryStub: true,
      };
      stubs.push(stub);
      nodeMap.set(stubId, stub);
      rightY += stubH + stubGap;

      for (const item of links) {
        edges.push({
          id: `__be_out:${item.edge.id}`,
          source: item.localNode.id,
          sourcePort: item.edge.sourcePort || item.localNode.outputs?.[0]?.id || 'out',
          target: stubId,
          targetPort: 'in',
          label: item.edge.label || 'CALLS',
          kind: 'boundary',
        });
      }
    }

    return { stubs, edges, nodeMap };
  }

  _buildEdgeSvg(edge, virtualNodes = null) {
    const src = this._graph.getNode(edge.source) || virtualNodes?.get(edge.source);
    const dst = this._graph.getNode(edge.target) || virtualNodes?.get(edge.target);
    if (!src || !dst) return '';
    const p1 = this._portPosition(src, 'out', edge.sourcePort);
    const p2 = this._portPosition(dst, 'in', edge.targetPort);
    const dx = Math.max(54, Math.abs(p2.x - p1.x) * 0.45);
    const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
    const midX = Math.round((p1.x + p2.x) / 2);
    const midY = Math.round((p1.y + p2.y) / 2);
    const sel = edge.id === this._selectedEdgeId ? ' selected' : '';
    const kindCls =
      edge.kind === 'boundary'
        ? ' edge-boundary'
        : edge.kind === 'cabi'
          ? ' edge-cabi'
          : edge.kind === 'type_ref'
            ? ' edge-type'
            : edge.kind === 'call'
              ? ' edge-call'
              : '';
    const labelW = Math.max(44, edge.label.length * 7 + 16);
    const labelSvg = edge.label
      ? `<rect class="edge-label-bg" x="${midX - labelW / 2}" y="${midY - 10}" width="${labelW}" height="20" rx="6" />
         <text class="edge-label-text" x="${midX}" y="${midY}">${this._esc(edge.label)}</text>`
      : '';
    return `<g data-edge-id="${this._esc(edge.id)}">
      <path class="edge-path${kindCls}${sel}" data-edge-hit="${this._esc(edge.id)}" d="${d}" marker-end="url(#prisma-arrow)" />
      ${labelSvg}
    </g>`;
  }

  _updateCanvasGeometry() {
    const nodesLayer = this.shadowRoot?.querySelector('.nodes-layer');
    const edgesSvg = this.shadowRoot?.querySelector('svg.edges-layer .edges-group');
    if (!nodesLayer || !edgesSvg) return;
    const scopeNodes = this._graph.getChildren(this._scopeId);
    for (const n of scopeNodes) {
      const el = nodesLayer.querySelector(`[data-node-id="${CSS.escape(n.id)}"]`);
      if (el) {
        el.style.left = `${n.x}px`;
        el.style.top = `${n.y}px`;
      }
    }
    const boundary = this._computeBoundaryScene(scopeNodes);
    for (const stub of boundary.stubs) {
      const el = nodesLayer.querySelector(`[data-stub-id="${CSS.escape(stub.id)}"]`);
      if (el) {
        el.style.left = `${stub.x}px`;
        el.style.top = `${stub.y}px`;
      }
    }
    const edges = this._graph.getEdgesForScope(this._scopeId);
    edgesSvg.innerHTML = edges
      .map((e) => this._buildEdgeSvg(e))
      .concat(boundary.edges.map((e) => this._buildEdgeSvg(e, boundary.nodeMap)))
      .join('');
  }

  _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _renderBlocklyView(scopeNode, lens) {
    const blocksHtml = scopeNode.blocks
      .map((blk, idx) => {
        const depth = Number.isInteger(blk.depth) && blk.depth > 0 ? Math.min(blk.depth, 6) : 0;
        const argsHtml = (blk.args || [])
          .map((arg, aIdx) => {
            const text = String(arg);
            if (this._readonly) {
              return `<span class="ast-arg-chip">${this._esc(text)}</span>`;
            }
            const wideStyle = text.length > 42 ? ' style="flex:1 1 320px;"' : '';
            return `<input class="ast-arg-input"${wideStyle} size="${Math.max(12, Math.min(84, text.length + 2))}" data-block-arg="${idx}:${aIdx}" value="${this._esc(text)}" />`;
          })
          .join('');
        return `
      <div class="ast-block" style="--blk-color: ${this._esc(blk.color || lens.accent)}; --blk-depth: ${depth}" data-depth="${depth}" data-block-idx="${idx}">
        <span class="ast-op">${this._esc(blk.op)}</span>
        ${argsHtml}
      </div>`;
      })
      .join('');

    const statusTone = scopeNode.status === 'proving' ? ' tone-proving' : '';
    const badgesHtml = (scopeNode.badges || [])
      .map((b) => `<span class="badge">${this._esc(b)}</span>`)
      .join('');

    return `
      <div class="blockly-view">
        <div class="blockly-header">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span style="font-weight:700;font-size:15px;">${this._esc(scopeNode.title)}</span>
              ${scopeNode.status ? `<span class="node-status${statusTone}">${this._esc(scopeNode.status)}</span>` : ''}
            </div>
            <div style="font-family:var(--prisma-mono);font-size:12px;color:var(--prisma-muted);margin-top:4px;word-break:break-word;">${this._esc(scopeNode.subtitle || 'Structured Level-2 Blockly AST')}</div>
            ${badgesHtml ? `<div class="badge-row" style="margin-top:6px;">${badgesHtml}</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0;">
            ${!this._readonly ? `<button class="btn" data-action="add-block">+ Add Block</button>` : ''}
            <button class="btn btn-primary" data-action="zoom-up">↑ Back to Flow</button>
          </div>
        </div>
        <div class="blockly-stack">${blocksHtml}</div>
      </div>`;
  }

  _renderInspector(lens) {
    const node = this._selectedNodeId ? this._graph.getNode(this._selectedNodeId) : this._currentScopeNode();
    if (!node) {
      return `
        <h3>Inspector</h3>
        <div class="empty-inspector">
          Click any node to inspect or edit properties.<br/><br/>
          <strong>Double-click</strong> a group, module, or rule to semantically zoom into its internal flow or Blockly AST.<br/><br/>
          Click an <strong>output port</strong> (right dot) then an <strong>input port</strong> (left dot) to wire a new edge.
        </div>`;
    }

    const kindMeta = lens.nodeKinds[node.kind] || { label: node.kind, color: lens.accent };
    const fieldsHtml = (lens.inspectorFields || [])
      .map((f) => {
        const val = node.props?.[f.key] ?? '';
        if (f.type === 'select') {
          return `<div class="field">
            <label>${this._esc(f.label)}</label>
            <select data-prop-key="${this._esc(f.key)}" ${this._readonly ? 'disabled' : ''}>
              ${f.options
                .map((opt) => `<option value="${this._esc(opt)}" ${String(val) === opt ? 'selected' : ''}>${this._esc(opt)}</option>`)
                .join('')}
            </select>
          </div>`;
        }
        return `<div class="field">
          <label>${this._esc(f.label)}</label>
          <input type="${f.type === 'number' ? 'number' : 'text'}" data-prop-key="${this._esc(f.key)}" value="${this._esc(val)}" ${this._readonly ? 'disabled' : ''} />
        </div>`;
      })
      .join('');

    const canDrill = this._graph.canDrillInto(node.id) && node.id !== this._scopeId;

    return `
      <h3>${this._esc(kindMeta.label)} Inspector</h3>
      <div class="field">
        <label>ID</label>
        <input type="text" value="${this._esc(node.id)}" disabled />
      </div>
      <div class="field">
        <label>Title</label>
        <input type="text" data-node-field="title" value="${this._esc(node.title)}" ${this._readonly ? 'disabled' : ''} />
      </div>
      <div class="field">
        <label>Subtitle</label>
        <input type="text" data-node-field="subtitle" value="${this._esc(node.subtitle)}" ${this._readonly ? 'disabled' : ''} />
      </div>
      <div class="field">
        <label>Status</label>
        <input type="text" data-node-field="status" value="${this._esc(node.status)}" ${this._readonly ? 'disabled' : ''} />
      </div>
      ${fieldsHtml}
      <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;">
        ${canDrill ? `<button class="btn btn-primary" data-action="drill-selected">Zoom Into ↘</button>` : ''}
        ${!this._readonly && node.id !== this._scopeId ? `<button class="btn" data-action="delete-selected" style="color:#fca5a5;">Delete Node</button>` : ''}
      </div>
    `;
  }

  _render() {
    const lens = getLens(this._graph.lens);
    const scopeLevel = this._graph.getScopeLevel(this._scopeId);
    const levelMeta = lens.levels[Math.min(scopeLevel, lens.levels.length - 1)] || lens.levels[0];
    const crumbs = this._graph.getBreadcrumbs(this._scopeId);
    const scopeNodes = this._graph.getChildren(this._scopeId);
    const scopeEdges = this._graph.getEdgesForScope(this._scopeId);
    const isBlockly = this._isBlocklyScope();
    const boundary = isBlockly ? { stubs: [], edges: [], nodeMap: new Map() } : this._computeBoundaryScene(scopeNodes);

    const crumbsHtml = crumbs
      .map((c, idx) => {
        const isLast = idx === crumbs.length - 1;
        return `${idx > 0 ? '<span>›</span>' : ''}<button class="crumb-btn${isLast ? ' active' : ''}" data-crumb-id="${c.id === null ? '' : this._esc(c.id)}">${this._esc(c.title)}</button>`;
      })
      .join('');

    const nodesHtml = scopeNodes
      .map((n) => {
        const kindMeta = lens.nodeKinds[n.kind] || { color: lens.accent, icon: '◆' };
        const sel = n.id === this._selectedNodeId ? ' selected' : '';
        const liveCls = this._highlightedNodes.has(n.id) ? ' cdc-live' : '';
        const statusTone = n.status === 'proving' ? ' tone-proving' : '';
        const drillable = this._graph.canDrillInto(n.id);
        const inPorts = n.inputs
          .map((p, idx) => {
            const topPct = ((idx + 1) / (n.inputs.length + 1)) * 100;
            return `<span class="port port-in" title="in: ${this._esc(p.label)} (${this._esc(p.dataType)})" data-port-dir="in" data-port-node="${this._esc(n.id)}" data-port-id="${this._esc(p.id)}" style="top:calc(${topPct}% - 6px)"></span>`;
          })
          .join('');
        const outPorts = n.outputs
          .map((p, idx) => {
            const topPct = ((idx + 1) / (n.outputs.length + 1)) * 100;
            const wiring =
              this._pendingWire &&
              this._pendingWire.nodeId === n.id &&
              this._pendingWire.portId === p.id
                ? ' wiring'
                : '';
            return `<span class="port port-out${wiring}" title="out: ${this._esc(p.label)} (${this._esc(p.dataType)})" data-port-dir="out" data-port-node="${this._esc(n.id)}" data-port-id="${this._esc(p.id)}" style="top:calc(${topPct}% - 6px)"></span>`;
          })
          .join('');

        return `
          <div class="node-card${sel}${liveCls}" data-node-id="${this._esc(n.id)}"
               style="left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.height}px;--node-color:${this._esc(kindMeta.color)}">
            ${inPorts}${outPorts}
            <div class="node-header">
              <div class="node-title-wrap">
                <span class="node-icon">${this._esc(kindMeta.icon)}</span>
                <span class="node-title" title="${this._esc(n.title)}">${this._esc(n.title)}</span>
              </div>
              ${n.status ? `<span class="node-status${statusTone}">${this._esc(n.status)}</span>` : ''}
            </div>
            <div class="node-body">
              <div class="node-subtitle" title="${this._esc(n.subtitle)}">${this._esc(n.subtitle)}</div>
              <div class="badge-row">
                ${n.badges.slice(0, 3).map((b) => `<span class="badge">${this._esc(b)}</span>`).join('')}
                ${drillable ? `<button class="drill-hint" data-drill-btn="${this._esc(n.id)}">Drill ↘</button>` : ''}
              </div>
            </div>
          </div>`;
      })
      .join('');

    const stubsHtml = boundary.stubs
      .map((s) => {
        const kindMeta = lens.nodeKinds[s.kind] || { color: '#94a3b8', icon: '↗' };
        const inPorts = s.inputs
          .map(
            (p) =>
              `<span class="port port-in" title="in: ${this._esc(p.label)}" style="top:calc(50% - 6px);pointer-events:none;"></span>`
          )
          .join('');
        const outPorts = s.outputs
          .map(
            (p) =>
              `<span class="port port-out" title="out: ${this._esc(p.label)}" style="top:calc(50% - 6px);pointer-events:none;"></span>`
          )
          .join('');
        return `
          <div class="node-card boundary-stub" data-stub-id="${this._esc(s.id)}"
               data-jump-scope="${this._esc(s.targetScopeId ?? '')}"
               data-jump-node="${this._esc(s.targetRealId ?? '')}"
               style="left:${s.x}px;top:${s.y}px;width:${s.width}px;height:${s.height}px;--node-color:${this._esc(kindMeta.color)}">
            ${inPorts}${outPorts}
            <div class="node-header">
              <div class="node-title-wrap">
                <span class="node-icon">${this._esc(kindMeta.icon)}</span>
                <span class="node-title">${this._esc(s.title)}</span>
              </div>
              <span class="node-status">${this._esc(s.status)}</span>
            </div>
            <div class="node-body">
              <div class="node-subtitle">${this._esc(s.subtitle)}</div>
              <div class="badge-row">
                ${s.badges.map((b) => `<span class="badge">${this._esc(b)}</span>`).join('')}
              </div>
            </div>
          </div>`;
      })
      .join('');

    const edgesHtml = scopeEdges
      .map((e) => this._buildEdgeSvg(e))
      .concat(boundary.edges.map((e) => this._buildEdgeSvg(e, boundary.nodeMap)))
      .join('');

    const viewportContent = isBlockly
      ? this._renderBlocklyView(this._currentScopeNode(), lens)
      : `
        <div class="stage" style="transform:translate(${this._panX}px,${this._panY}px) scale(${this._zoom})">
          <svg class="edges-layer">
            <defs>
              <marker id="prisma-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(148,163,184,0.75)" />
              </marker>
            </defs>
            <g class="edges-group">${edgesHtml}</g>
          </svg>
          <div class="nodes-layer">${nodesHtml}${stubsHtml}</div>
        </div>`;

    const shellClass = this._inspectorOpen ? 'shell mobile-inspector-open' : 'shell inspector-closed';

    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="${shellClass}" style="--prisma-lens-accent:${this._esc(lens.accent)}">
        <header class="topbar">
          <div class="topbar-left">
            <span class="lens-pill"><span class="lens-dot"></span>${this._esc(lens.name)}</span>
            <nav class="breadcrumbs" aria-label="Hierarchy Breadcrumbs">${crumbsHtml}</nav>
            <span class="vpl-badge">L${scopeLevel} · ${this._esc(levelMeta.vplStyle)}</span>
          </div>
          <div class="topbar-right">
            ${!this._readonly && !isBlockly ? `<button class="btn btn-primary" data-action="add-node">+ Node</button>` : ''}
            ${!isBlockly ? `<button class="btn" data-action="auto-layout">Auto-Layout</button>` : ''}
            <button class="btn" data-action="undo" ${this._graph.canUndo() ? '' : 'disabled'}>Undo</button>
            <button class="btn" data-action="redo" ${this._graph.canRedo() ? '' : 'disabled'}>Redo</button>
            ${!isBlockly ? `<button class="btn" data-action="zoom-fit">Fit</button>` : ''}
            <button class="btn" data-action="toggle-inspector">${this._inspectorOpen ? 'Hide Inspector' : 'Inspector'}</button>
          </div>
        </header>

        <main class="viewport" tabindex="0">
          ${viewportContent}
        </main>

        <aside class="inspector">
          ${this._renderInspector(lens)}
        </aside>

        <footer class="statusbar">
          <span>${this._esc(levelMeta.label)} · ${isBlockly ? `${this._currentScopeNode().blocks.length} AST blocks` : `${scopeNodes.length} nodes · ${scopeEdges.length} internal${boundary.edges.length > 0 ? ` · ${boundary.edges.length} boundary` : ''} edges`}</span>
          <span>${this._pendingWire ? `Wiring from ${this._esc(this._pendingWire.nodeId)} — click an input port` : `Zoom: `}<strong data-zoom-readout>${Math.round(this._zoom * 100)}%</strong></span>
        </footer>
      </div>
    `;

    this._wireDomEvents();
  }

  _wireDomEvents() {
    const root = this.shadowRoot;

    // Breadcrumb clicks
    root.querySelectorAll('[data-crumb-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-crumb-id');
        this.drillInto(cid ? cid : null);
      });
    });

    // Toolbar actions
    root.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-action');
        if (act === 'add-node') {
          const lens = getLens(this._graph.lens);
          const lvl = this._graph.getScopeLevel(this._scopeId);
          const id = `n_${Date.now().toString(36)}_${Math.floor(Math.random() * 100)}`;
          const count = this._graph.getChildren(this._scopeId).length;
          const template = lens.defaultNewNode(this._scopeId, lvl);
          this._graph.addNode({ ...template, id, x: 96 + (count % 4) * 270, y: 84 + Math.floor(count / 4) * 150 });
          this._selectedNodeId = id;
          this._render();
          this._emit('prisma-change', { reason: 'addNode', nodeId: id, graph: this.exportGraph() });
        } else if (act === 'auto-layout') {
          this._graph.autoLayout(this._scopeId);
          this._render();
          this.zoomToFit();
          this._emit('prisma-change', { reason: 'autoLayout', graph: this.exportGraph() });
        } else if (act === 'undo') {
          if (this._graph.undo()) {
            this._render();
            this._emit('prisma-change', { reason: 'undo', graph: this.exportGraph() });
          }
        } else if (act === 'redo') {
          if (this._graph.redo()) {
            this._render();
            this._emit('prisma-change', { reason: 'redo', graph: this.exportGraph() });
          }
        } else if (act === 'zoom-fit') {
          this.zoomToFit();
        } else if (act === 'zoom-up') {
          this.zoomUp();
        } else if (act === 'toggle-inspector') {
          this._inspectorOpen = !this._inspectorOpen;
          this._render();
        } else if (act === 'drill-selected' && this._selectedNodeId) {
          this.drillInto(this._selectedNodeId);
        } else if (act === 'delete-selected' && this._selectedNodeId) {
          const removed = this._selectedNodeId;
          this._graph.removeNode(removed);
          this._selectedNodeId = null;
          this._render();
          this._emit('prisma-change', { reason: 'removeNode', nodeId: removed, graph: this.exportGraph() });
        } else if (act === 'add-block') {
          const scopeNode = this._currentScopeNode();
          if (scopeNode) {
            const nextBlocks = [
              ...scopeNode.blocks,
              { id: `blk_${Date.now().toString(36)}`, op: 'ASSERT_PRED', color: '#38bdf8', args: ['attr', '==', 'value'] },
            ];
            this._graph.updateNode(scopeNode.id, { blocks: nextBlocks });
            this._render();
            this._emit('prisma-change', { reason: 'addBlock', nodeId: scopeNode.id, graph: this.exportGraph() });
          }
        }
      });
    });

    // Drill hint buttons
    root.querySelectorAll('[data-drill-btn]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.drillInto(btn.getAttribute('data-drill-btn'));
      });
    });

    // Port wiring
    root.querySelectorAll('.port').forEach((portEl) => {
      portEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      portEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this._readonly) return;
        const dir = portEl.getAttribute('data-port-dir');
        const nodeId = portEl.getAttribute('data-port-node');
        const portId = portEl.getAttribute('data-port-id');
        if (dir === 'out') {
          this._pendingWire = { nodeId, portId };
          this._render();
        } else if (dir === 'in' && this._pendingWire) {
          if (this._pendingWire.nodeId !== nodeId) {
            try {
              const edge = this._graph.addEdge({
                id: `e_${Date.now().toString(36)}`,
                source: this._pendingWire.nodeId,
                sourcePort: this._pendingWire.portId,
                target: nodeId,
                targetPort: portId,
                label: 'link',
              });
              this._emit('prisma-connect', { edge });
              this._emit('prisma-change', { reason: 'addEdge', edge, graph: this.exportGraph() });
            } catch (_) {
              // Duplicate or self-loop safely ignored
            }
          }
          this._pendingWire = null;
          this._render();
        }
      });
    });

    // Boundary stub click/dblclick jumps to external module and highlights symbol
    root.querySelectorAll('.boundary-stub').forEach((stubEl) => {
      stubEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      stubEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetScope = stubEl.getAttribute('data-jump-scope');
        const targetNode = stubEl.getAttribute('data-jump-node');
        if (!targetNode) return;
        if (targetScope) {
          this.drillInto(targetScope);
        } else {
          this.drillInto(null);
        }
        this._selectedNodeId = targetNode;
        this._render();
        this.highlightNode(targetNode, 1800);
      });
    });

    // Node selection, drag, and double-click drill-down
    root.querySelectorAll('.node-card[data-node-id]').forEach((card) => {
      const nodeId = card.getAttribute('data-node-id');
      card.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.port') || e.target.closest('.drill-hint')) return;
        e.stopPropagation();
        const node = this._graph.getNode(nodeId);
        if (!node) return;
        const prev = this._selectedNodeId;
        this._selectedNodeId = nodeId;
        this._selectedEdgeId = null;
        if (prev !== nodeId) {
          this._render();
          this._emit('prisma-select', { nodeId, node });
        }
        if (!this._readonly) {
          this._dragState = {
            nodeId,
            startX: e.clientX,
            startY: e.clientY,
            origX: node.x,
            origY: node.y,
            moved: false,
          };
        }
      });
      card.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.drillInto(nodeId);
      });
    });

    // Viewport pan & wheel zoom
    const vp = root.querySelector('.viewport');
    if (vp && !this._isBlocklyScope()) {
      vp.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.node-card')) return;
        if (this._selectedNodeId || this._pendingWire) {
          this._selectedNodeId = null;
          this._pendingWire = null;
          this._render();
        }
        this._panState = { startX: e.clientX, startY: e.clientY, origPanX: this._panX, origPanY: this._panY };
        vp.classList.add('panning');
      });
      vp.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.08 : 0.92;
          this.setZoom(this._zoom * factor);
        },
        { passive: false }
      );
    }

    // Inspector editing
    const targetNodeId = this._selectedNodeId || this._scopeId;
    root.querySelectorAll('[data-node-field]').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (!targetNodeId || this._readonly) return;
        const field = inp.getAttribute('data-node-field');
        this._graph.updateNode(targetNodeId, { [field]: inp.value });
        this._render();
        this._emit('prisma-change', { reason: 'updateNode', nodeId: targetNodeId, graph: this.exportGraph() });
      });
    });

    root.querySelectorAll('[data-prop-key]').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (!targetNodeId || this._readonly) return;
        const key = inp.getAttribute('data-prop-key');
        const val = inp.type === 'number' ? Number(inp.value) : inp.value;
        this._graph.updateNode(targetNodeId, { props: { [key]: val } });
        this._render();
        this._emit('prisma-change', { reason: 'updateProp', nodeId: targetNodeId, key, value: val, graph: this.exportGraph() });
      });
    });

    // Blockly Level-2 AST argument editing
    root.querySelectorAll('[data-block-arg]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const scopeNode = this._currentScopeNode();
        if (!scopeNode || this._readonly) return;
        const [bIdx, aIdx] = inp.getAttribute('data-block-arg').split(':').map(Number);
        const nextBlocks = scopeNode.blocks.map((b, i) =>
          i === bIdx ? { ...b, args: b.args.map((a, j) => (j === aIdx ? inp.value : a)) } : b
        );
        this._graph.updateNode(scopeNode.id, { blocks: nextBlocks });
        this._emit('prisma-change', { reason: 'editBlock', nodeId: scopeNode.id, graph: this.exportGraph() });
      });
    });
  }
}

export function definePrismaCanvas(tagName = 'prisma-canvas') {
  if (typeof customElements !== 'undefined' && !customElements.get(tagName)) {
    customElements.define(tagName, PrismaCanvas);
  }
  return PrismaCanvas;
}

definePrismaCanvas();
