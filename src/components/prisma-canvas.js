import { PrismaGraph } from '../model/graph.js';
import { getLens } from '../lenses/index.js';
import { SAMPLE_DATASETS } from '../samples/datasets.js';
import { applyCdcEventToGraph } from '../live/cdc-client.js';
import {
  BLOCK_PALETTE,
  getBlockPaletteForLens,
  createBlockTemplate,
  renderBlocklyEditorHtml,
  wireBlocklyEditorEvents,
} from './blockly-editor.js';
import { renderInspectorHtml, wireInspectorEvents } from './inspector-panel.js';
import { showContextMenu, showQuickAddPopover, closeFloatingMenus } from './context-menu.js';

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

.node-card.active-dev {
  --dev-accent: #f59e0b;
  border-color: color-mix(in srgb, var(--dev-accent) 85%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--dev-accent) 45%, transparent), 0 10px 26px color-mix(in srgb, var(--dev-accent) 18%, rgba(0, 0, 0, 0.48));
}
.node-card.active-dev[data-dev-reason="proving"] {
  --dev-accent: #38bdf8;
}
.node-card.active-dev[data-dev-reason="editing"] {
  --dev-accent: #f59e0b;
}
.active-dev-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--prisma-mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 2px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dev-accent, #f59e0b) 20%, rgba(15, 23, 42, 0.92));
  border: 1px solid color-mix(in srgb, var(--dev-accent, #f59e0b) 65%, transparent);
  color: color-mix(in srgb, var(--dev-accent, #f59e0b) 75%, #ffffff);
  white-space: nowrap;
}
.active-dev-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dev-accent, #f59e0b);
  flex-shrink: 0;
}

@keyframes prisma-dev-halo {
  0% {
    transform: scale(1);
    opacity: 0.78;
  }
  70% {
    transform: scale(1.038, 1.08);
    opacity: 0;
  }
  100% {
    transform: scale(1.038, 1.08);
    opacity: 0;
  }
}

@keyframes prisma-dev-dot-pulse {
  0%, 100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.38);
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .node-card.cdc-live {
    transition: border-color 180ms ease-out, box-shadow 260ms ease-out;
  }
  .node-card.active-dev::after {
    content: "";
    position: absolute;
    inset: -4px;
    border-radius: 15px;
    border: 2px solid color-mix(in srgb, var(--dev-accent, #f59e0b) 78%, transparent);
    pointer-events: none;
    will-change: transform, opacity;
    animation: prisma-dev-halo 2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite;
  }
  .node-card.active-dev .active-dev-dot {
    will-change: transform, opacity;
    animation: prisma-dev-dot-pulse 1.5s ease-in-out infinite;
  }
}

.viewport.mode-pan { cursor: grab; }
.viewport.mode-select { cursor: default; }
.viewport.panning { cursor: grabbing; user-select: none; }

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

.edge-path.edge-enforcing {
  stroke: #22c55e;
  stroke-width: 2.6;
}

.edge-path.edge-shadow {
  stroke: #f59e0b;
  stroke-width: 2.4;
  stroke-dasharray: 6 4;
}

.edge-path.edge-deployed {
  stroke: #6366f1;
  stroke-width: 2.2;
}

.edge-path.edge-pep-pre {
  stroke: #a855f7;
  stroke-width: 2.4;
}

.edge-path.edge-pep-post {
  stroke: #06b6d4;
  stroke-width: 2.4;
}

.edge-path.edge-pep-except {
  stroke: #f59e0b;
  stroke-width: 2.4;
  stroke-dasharray: 5 3;
}

.edge-path.edge-pep-finally {
  stroke: #10b981;
  stroke-width: 2.4;
}

.pep-port-list {
  display: flex;
  flex-direction: column;
  justify-content: space-around;
  position: absolute;
  top: 38px;
  right: 12px;
  bottom: 10px;
  pointer-events: none;
}

.pep-port-tag {
  font-family: var(--prisma-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  text-align: right;
  background: rgba(15, 23, 42, 0.85);
  border: 1px solid var(--pep-port-c, rgba(148, 163, 184, 0.35));
  color: var(--pep-port-c, #e2e8f0);
}

.port.pep-port {
  border-color: var(--pep-port-c, #f59e0b);
  background: color-mix(in srgb, var(--pep-port-c, #f59e0b) 28%, #0b0f19);
}

.node-card.unattached-rule {
  opacity: 0.72;
  border-style: dashed;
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

.edge-label-group {
  pointer-events: all;
  cursor: pointer;
}

.edge-label-bg {
  fill: rgba(15, 23, 42, 0.9);
  stroke: rgba(148, 163, 184, 0.25);
  stroke-width: 1;
}

.edge-label-bg.edge-enforcing {
  fill: rgba(20, 83, 45, 0.92);
  stroke: #22c55e;
}

.edge-label-bg.edge-shadow {
  fill: rgba(120, 53, 15, 0.92);
  stroke: #f59e0b;
}

.edge-label-bg.edge-deployed {
  fill: rgba(49, 46, 129, 0.9);
  stroke: #6366f1;
}

.edge-label-bg.edge-pep-pre {
  fill: rgba(88, 28, 135, 0.9);
  stroke: #a855f7;
}

.edge-label-bg.edge-pep-post {
  fill: rgba(22, 78, 99, 0.9);
  stroke: #06b6d4;
}

.edge-label-bg.edge-pep-except {
  fill: rgba(120, 53, 15, 0.9);
  stroke: #f59e0b;
}

.edge-label-bg.edge-pep-finally {
  fill: rgba(6, 78, 59, 0.9);
  stroke: #10b981;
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

.badge.strength-pill {
  font-weight: 700;
  letter-spacing: 0.03em;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 1.5px 7px;
  white-space: nowrap;
}
.badge.strength-pill.tone-strong {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
  border-color: rgba(16, 185, 129, 0.45);
}
.badge.strength-pill.tone-partial {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.45);
}
.badge.strength-pill.tone-unconstrained {
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
  border-color: rgba(148, 163, 184, 0.36);
}
.badge.strength-pill.tone-danger {
  background: rgba(244, 63, 94, 0.2);
  color: #fda4af;
  border-color: rgba(244, 63, 94, 0.5);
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

/* Interactive Node/Edge States & Marquee */
.node-card.has-diag {
  border-color: #f43f5e !important;
  box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.35), 0 10px 26px rgba(0, 0, 0, 0.45);
}
.node-title-input {
  width: 100%;
  min-width: 80px;
  background: #0b0f19;
  color: #f8fafc;
  border: 1px solid #38bdf8;
  border-radius: 5px;
  padding: 2px 6px;
  font-size: 13px;
  font-weight: 600;
  font-family: var(--prisma-font);
  outline: none;
}
.edge-path {
  pointer-events: stroke;
  cursor: pointer;
}
.edge-path:hover {
  stroke: #93c5fd;
  stroke-width: 2.8;
}
.edge-path.selected {
  stroke: #38bdf8;
  stroke-width: 3.2;
  filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.55));
}
.wire-preview {
  fill: none;
  stroke: #38bdf8;
  stroke-width: 2.4;
  stroke-dasharray: 6 4;
  pointer-events: none;
}
.wire-preview.invalid {
  stroke: #f43f5e;
}
.port.snap-valid {
  transform: scale(1.45);
  background: #10b981 !important;
  border-color: #ecfdf5 !important;
  box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.35);
}
.port.snap-invalid {
  transform: scale(1.35);
  background: #f43f5e !important;
  border-color: #fff1f2 !important;
  box-shadow: 0 0 0 4px rgba(244, 63, 94, 0.35);
}
.marquee-box {
  position: absolute;
  border: 1.5px solid #38bdf8;
  background: rgba(56, 189, 248, 0.14);
  border-radius: 4px;
  pointer-events: none;
  z-index: 25;
}
.empty-scope-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 12;
}
.empty-scope-card {
  pointer-events: auto;
  max-width: 420px;
  padding: 20px 24px;
  border-radius: 14px;
  border: 1px dashed rgba(148, 163, 184, 0.32);
  background: rgba(15, 23, 42, 0.84);
  backdrop-filter: blur(8px);
  text-align: center;
  color: var(--prisma-text);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
}
.empty-scope-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}
.empty-scope-sub {
  font-size: 12px;
  color: var(--prisma-muted);
  line-height: 1.45;
  margin-bottom: 14px;
}
.empty-scope-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
}
.wire-tooltip {
  position: absolute;
  padding: 4px 8px;
  border-radius: 6px;
  background: #1f2937;
  border: 1px solid rgba(244, 63, 94, 0.55);
  color: #fecdd3;
  font-size: 11px;
  font-family: var(--prisma-mono);
  pointer-events: none;
  z-index: 40;
}
.tool-seg {
  display: inline-flex;
  border: 1px solid var(--prisma-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--prisma-surface-2);
}
.tool-seg button {
  background: transparent;
  color: var(--prisma-muted);
  border: none;
  padding: 5px 9px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.tool-seg button.active {
  background: var(--prisma-lens-accent, #6366f1);
  color: #fff;
}

/* Nested L2 Blockly C-Block Editor */
.blockly-shell {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  padding: 16px 22px 48px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: radial-gradient(circle at top right, rgba(99, 102, 241, 0.08), transparent 45%), var(--prisma-bg);
}
.contract-ribbon {
  position: sticky;
  top: 0;
  z-index: 12;
  background: rgba(15, 23, 42, 0.96);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
}
.contract-ribbon-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.contract-sig-wrap {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.contract-kind-pill {
  font-family: var(--prisma-mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid transparent;
  flex-shrink: 0;
}
.contract-sig {
  font-family: var(--prisma-mono);
  font-size: 13px;
  color: #f8fafc;
  font-weight: 600;
  word-break: break-word;
}
.contract-ribbon-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.contract-status {
  font-family: var(--prisma-mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}
.contract-status[data-tone="verified"] {
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}
.contract-status[data-tone="error"] {
  background: rgba(244, 63, 94, 0.2);
  color: #fda4af;
}
.ribbon-btn {
  background: var(--prisma-surface-2);
  color: var(--prisma-text);
  border: 1px solid var(--prisma-border);
  border-radius: 7px;
  padding: 4px 10px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.ribbon-btn:hover { border-color: rgba(148, 163, 184, 0.55); }
.expr-mode-seg {
  display: inline-flex;
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 7px;
  overflow: hidden;
  background: #0b0f19;
}
.expr-mode-btn {
  background: transparent;
  border: none;
  color: var(--prisma-muted);
  font-family: var(--prisma-mono);
  font-size: 10.5px;
  font-weight: 600;
  padding: 3px 8px;
  cursor: pointer;
}
.expr-mode-btn.active {
  background: rgba(99, 102, 241, 0.35);
  color: #f8fafc;
}
.contract-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ribbon-chip {
  font-family: var(--prisma-mono);
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(15, 23, 42, 0.8);
  color: #cbd5e1;
}
.ribbon-chip.chip-eff { border-color: rgba(245, 158, 11, 0.4); color: #fcd34d; }
.ribbon-chip.chip-pure { border-color: rgba(16, 185, 129, 0.35); color: #6ee7b7; }
.ribbon-chip.chip-req { border-color: rgba(56, 189, 248, 0.35); color: #7dd3fc; }
.ribbon-chip.chip-ens { border-color: rgba(16, 185, 129, 0.4); color: #6ee7b7; }
.ribbon-chip.chip-dec { border-color: rgba(168, 85, 247, 0.4); color: #d8b4fe; }

.blockly-stack {
  max-width: 980px;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.blockly-empty {
  padding: 24px;
  border: 1px dashed rgba(148, 163, 184, 0.3);
  border-radius: 10px;
  color: var(--prisma-muted);
  font-size: 13px;
  text-align: center;
}
.cblock {
  position: relative;
  border-radius: 9px;
  background: var(--prisma-surface);
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-left: 5px solid var(--cblock-accent, #38bdf8);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.24);
  transition: border-color 0.12s, box-shadow 0.12s, opacity 0.12s;
}
.cblock::before {
  content: "";
  position: absolute;
  left: 22px;
  top: -1px;
  width: 24px;
  height: 4px;
  border-bottom-left-radius: 4px;
  border-bottom-right-radius: 4px;
  background: color-mix(in srgb, var(--cblock-accent, #38bdf8) 55%, #0b0f19);
  pointer-events: none;
}
.cblock.selected {
  border-color: #38bdf8;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.28), 0 6px 18px rgba(0, 0, 0, 0.35);
}
.cblock.has-diag {
  border-color: #f43f5e;
  box-shadow: 0 0 0 2px rgba(244, 63, 94, 0.3);
}
.cblock.dragging { opacity: 0.45; }
.cblock-head {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 10px;
  flex-wrap: wrap;
}
.blk-grip {
  color: rgba(148, 163, 184, 0.45);
  cursor: grab;
  font-size: 12px;
  letter-spacing: -1px;
  padding: 0 2px;
}
.blk-collapse {
  background: transparent;
  border: none;
  color: var(--prisma-muted);
  cursor: pointer;
  font-size: 12px;
  width: 18px;
  height: 18px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.blk-collapse:hover { color: #f8fafc; }
.blk-op {
  font-family: var(--prisma-mono);
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: color-mix(in srgb, var(--cblock-accent, #38bdf8) 30%, #0f172a);
  border: 1px solid color-mix(in srgb, var(--cblock-accent, #38bdf8) 55%, transparent);
  padding: 2px 7px;
  border-radius: 5px;
  flex-shrink: 0;
}
.blk-pills {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  flex: 1;
  min-width: 0;
}
.blk-sep {
  font-family: var(--prisma-mono);
  font-size: 11.5px;
  color: var(--prisma-muted);
}
.blk-pill {
  background: #0b0f19;
  color: #e2e8f0;
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 5px;
  padding: 2px 7px;
  font-family: var(--prisma-mono);
  font-size: 11.5px;
  cursor: text;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.blk-pill:hover { border-color: #38bdf8; }
.blk-pill.pill-ident { color: #93c5fd; }
.blk-pill.pill-type { color: #67e8f9; }
.blk-pill.pill-cond { color: #c4b5fd; }

/* Nested Blockly Visual Expression Reporter Blocks */
.blk-expr-slot {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  cursor: pointer;
  max-width: 100%;
  outline: none;
}
.blk-expr-slot:hover > .bx-block,
.blk-expr-slot:focus-visible > .bx-block {
  box-shadow: 0 0 0 1.5px rgba(56, 189, 248, 0.72), 0 3px 10px rgba(0, 0, 0, 0.35);
}
.bx-block {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  font-family: var(--prisma-mono);
  font-size: 11.5px;
  line-height: 1.25;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(15, 23, 42, 0.9);
  color: #f1f5f9;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 1px 3px rgba(0, 0, 0, 0.28);
}
.bx-logic {
  border-radius: 7px;
  padding: 4px 8px;
  background: linear-gradient(180deg, rgba(99, 102, 241, 0.3), rgba(79, 70, 229, 0.2));
  border-color: rgba(129, 140, 248, 0.65);
}
.bx-cmp {
  border-radius: 7px;
  padding: 3px 8px;
  background: linear-gradient(180deg, rgba(139, 92, 246, 0.3), rgba(109, 40, 217, 0.2));
  border-color: rgba(167, 139, 250, 0.65);
}
.bx-math {
  border-radius: 999px;
  padding: 3px 8px;
  background: linear-gradient(180deg, rgba(6, 182, 212, 0.26), rgba(8, 145, 178, 0.18));
  border-color: rgba(34, 211, 238, 0.58);
}
.bx-call {
  border-radius: 9px;
  padding: 3px 8px;
  background: linear-gradient(180deg, rgba(245, 158, 11, 0.28), rgba(217, 119, 6, 0.18));
  border-color: rgba(251, 191, 36, 0.62);
}
.bx-cast {
  border-radius: 8px;
  padding: 3px 8px;
  background: rgba(148, 163, 184, 0.18);
  border-color: rgba(148, 163, 184, 0.5);
}
.bx-mem {
  border-radius: 8px;
  padding: 3px 8px;
  background: linear-gradient(180deg, rgba(236, 72, 153, 0.26), rgba(190, 24, 93, 0.16));
  border-color: rgba(244, 114, 182, 0.6);
}
.bx-struct {
  border-radius: 8px;
  padding: 3px 8px;
  background: linear-gradient(180deg, rgba(20, 184, 166, 0.26), rgba(13, 148, 136, 0.16));
  border-color: rgba(45, 212, 191, 0.58);
}
.bx-var {
  background: rgba(14, 165, 233, 0.26);
  border-color: rgba(56, 189, 248, 0.68);
  color: #e0f2fe;
  font-weight: 600;
  padding: 2px 8px;
}
.bx-var-dot {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: #38bdf8;
  flex-shrink: 0;
}
.bx-lit {
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(52, 211, 153, 0.58);
  color: #d1fae5;
  font-weight: 600;
  padding: 2px 7px;
}
.bx-lit-str {
  background: rgba(245, 158, 11, 0.2);
  border-color: rgba(251, 191, 36, 0.55);
  color: #fef3c7;
}
.bx-type-tag {
  font-size: 9.5px;
  font-weight: 700;
  color: #6ee7b7;
  background: rgba(6, 78, 59, 0.65);
  border-radius: 4px;
  padding: 0 4px;
}
.bx-op {
  font-weight: 800;
  font-size: 11px;
  letter-spacing: 0.03em;
  color: #ffffff;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.45);
}
.bx-args {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.blk-inline-input {
  background: #020617;
  color: #f8fafc;
  border: 1px solid #38bdf8;
  border-radius: 5px;
  padding: 2px 6px;
  font-family: var(--prisma-mono);
  font-size: 11.5px;
  outline: none;
}
.blk-chip {
  font-family: var(--prisma-mono);
  font-size: 10.5px;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(148, 163, 184, 0.12);
  color: #cbd5e1;
}
.blk-chip.chip-inv { color: #7dd3fc; }
.blk-chip.chip-dec { color: #d8b4fe; }
.blk-collapsed-pill {
  font-family: var(--prisma-mono);
  font-size: 11px;
  color: var(--prisma-muted);
  background: rgba(148, 163, 184, 0.12);
  padding: 2px 7px;
  border-radius: 5px;
}
.blk-actions {
  display: inline-flex;
  gap: 3px;
  opacity: 0.25;
  transition: opacity 0.12s;
  margin-left: auto;
}
.cblock:hover > .cblock-head > .blk-actions,
.cblock.selected > .cblock-head > .blk-actions,
.cblock-head:focus-within > .blk-actions {
  opacity: 1;
}
.blk-act {
  background: #0b0f19;
  color: #cbd5e1;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 5px;
  padding: 2px 5px;
  font-size: 10.5px;
  font-family: var(--prisma-mono);
  cursor: pointer;
}
.blk-act:hover:not(:disabled) { border-color: #38bdf8; color: #fff; }
.blk-act.danger:hover { border-color: #f43f5e; color: #fda4af; }
.blk-act:disabled { opacity: 0.35; cursor: default; }

.cblock-branch-label {
  font-family: var(--prisma-mono);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: #a5b4fc;
  padding: 3px 12px 2px;
  background: rgba(99, 102, 241, 0.08);
  border-top: 1px solid rgba(148, 163, 184, 0.12);
}
.cblock-branch-label.branch-else { color: #f9a8d4; background: rgba(236, 72, 153, 0.07); }
.cblock-branch-label.branch-arm { color: #d8b4fe; background: rgba(168, 85, 247, 0.08); }
.cblock-rail {
  margin-left: 16px;
  padding: 4px 10px 6px 14px;
  border-left: 3px solid color-mix(in srgb, var(--cblock-accent, #6366f1) 65%, transparent);
  background: color-mix(in srgb, var(--cblock-accent, #6366f1) 4%, transparent);
}
.cblock-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cblock-foot {
  height: 7px;
  border-top: 1px solid rgba(148, 163, 184, 0.12);
  background: color-mix(in srgb, var(--cblock-accent, #6366f1) 10%, transparent);
  border-bottom-right-radius: 8px;
}
.drop-slot {
  height: 7px;
  border-radius: 4px;
  transition: height 0.1s, background 0.1s;
}
.drop-slot.active {
  height: 12px;
  background: rgba(56, 189, 248, 0.35);
  box-shadow: inset 0 0 0 1.5px #38bdf8;
}
.scope-add-row {
  padding: 4px 0 2px;
}
.scope-add-btn {
  background: transparent;
  color: var(--prisma-muted);
  border: 1px dashed rgba(148, 163, 184, 0.28);
  border-radius: 7px;
  padding: 4px 10px;
  font-size: 11.5px;
  cursor: pointer;
}
.scope-add-btn:hover {
  color: #e2e8f0;
  border-color: #38bdf8;
  background: rgba(56, 189, 248, 0.08);
}
.block-diag-banner {
  margin: 0 10px 8px;
  padding: 6px 9px;
  border-radius: 6px;
  background: rgba(244, 63, 94, 0.15);
  border: 1px solid rgba(244, 63, 94, 0.4);
  color: #fecdd3;
  font-size: 11.5px;
  font-family: var(--prisma-mono);
}

/* Adaptive Inspector Styles */
.insp-section { display: flex; flex-direction: column; gap: 10px; }
.insp-empty { font-size: 12.5px; color: var(--prisma-muted); line-height: 1.5; }
.insp-badge-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.insp-pill {
  font-family: var(--prisma-mono);
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--pill-c, #6366f1) 22%, transparent);
  color: #f8fafc;
  border: 1px solid color-mix(in srgb, var(--pill-c, #6366f1) 50%, transparent);
}
.insp-id { font-family: var(--prisma-mono); font-size: 11px; color: var(--prisma-muted); overflow: hidden; text-overflow: ellipsis; }
.insp-route { font-family: var(--prisma-mono); font-size: 12px; color: #e2e8f0; padding: 6px 8px; background: #0b0f19; border-radius: 6px; border: 1px solid var(--prisma-border); }
.insp-field { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--prisma-muted); }
.insp-field input, .insp-field select, .insp-field textarea, .insp-kv-row input, .insp-list-row input, .insp-inline-add select {
  background: #0b0f19;
  color: #f8fafc;
  border: 1px solid var(--prisma-border);
  border-radius: 6px;
  padding: 5px 7px;
  font-size: 12px;
  font-family: var(--prisma-mono);
  width: 100%;
  min-width: 0;
}
.insp-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.insp-checkbox { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--prisma-text); cursor: pointer; }
.insp-subhead { display: flex; align-items: center; justify-content: space-between; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--prisma-muted); margin-top: 2px; }
.insp-list { display: flex; flex-direction: column; gap: 5px; }
.insp-list-row { display: flex; align-items: center; gap: 5px; }
.insp-kv-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; align-items: center; }
.insp-inline-add { display: flex; gap: 6px; }
.insp-effects-grid { display: flex; flex-wrap: wrap; gap: 5px; }
.insp-eff-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border-radius: 6px; border: 1px solid var(--prisma-border); font-family: var(--prisma-mono); font-size: 11px; color: var(--prisma-muted); cursor: pointer; }
.insp-eff-chip.on { border-color: #f59e0b; color: #fcd34d; background: rgba(245, 158, 11, 0.14); }
.insp-eff-chip input { display: none; }
.insp-btn-row { display: flex; gap: 6px; margin-top: 4px; }
.insp-btn { flex: 1; background: var(--prisma-surface-2); color: var(--prisma-text); border: 1px solid var(--prisma-border); border-radius: 7px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
.insp-btn.primary { background: var(--prisma-lens-accent, #6366f1); border-color: transparent; color: #fff; }
.insp-btn.danger { border-color: rgba(244, 63, 94, 0.45); color: #fda4af; }
.insp-mini-btn { background: var(--prisma-surface-2); color: var(--prisma-text); border: 1px solid var(--prisma-border); border-radius: 5px; padding: 2px 7px; font-size: 11px; cursor: pointer; }
.insp-mini-btn.danger { color: #fda4af; border-color: rgba(244, 63, 94, 0.4); }
.insp-mono { font-family: var(--prisma-mono); font-size: 12px; color: #e2e8f0; flex: 1; }
.insp-muted, .insp-hint { font-size: 11.5px; color: var(--prisma-muted); margin: 0; }
.insp-diag-box { padding: 7px 9px; border-radius: 6px; background: rgba(244, 63, 94, 0.15); border: 1px solid rgba(244, 63, 94, 0.4); color: #fecdd3; font-size: 11.5px; font-family: var(--prisma-mono); }

/* Floating Context Menu & Quick-Add Popover */
.prisma-float-menu {
  position: absolute;
  z-index: 60;
  background: #0f172a;
  border: 1px solid rgba(148, 163, 184, 0.32);
  border-radius: 10px;
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}
.ctx-menu { min-width: 210px; padding: 5px; display: flex; flex-direction: column; gap: 2px; }
.ctx-sep { height: 1px; background: rgba(148, 163, 184, 0.18); margin: 3px 4px; }
.ctx-item {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  width: 100%; background: transparent; border: none; color: #e2e8f0;
  padding: 6px 9px; border-radius: 6px; font-size: 12px; cursor: pointer; text-align: left;
}
.ctx-item:hover:not(:disabled) { background: rgba(99, 102, 241, 0.25); color: #fff; }
.ctx-item.danger { color: #fda4af; }
.ctx-item:disabled { opacity: 0.4; cursor: default; }
.ctx-label { display: inline-flex; align-items: center; gap: 7px; }
.ctx-kbd { font-family: var(--prisma-mono); font-size: 10.5px; color: var(--prisma-muted); }

.quick-add-pop { width: 268px; display: flex; flex-direction: column; }
.qa-head { padding: 8px; border-bottom: 1px solid rgba(148, 163, 184, 0.18); }
.qa-search {
  width: 100%; background: #020617; color: #f8fafc;
  border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 7px;
  padding: 6px 9px; font-size: 12.5px; outline: none;
}
.qa-search:focus { border-color: #38bdf8; }
.qa-list { max-height: 260px; overflow-y: auto; padding: 5px; display: flex; flex-direction: column; gap: 2px; }
.qa-item {
  display: flex; align-items: center; gap: 9px; width: 100%;
  background: transparent; border: none; color: #e2e8f0; padding: 7px 9px;
  border-radius: 7px; text-align: left; cursor: pointer;
}
.qa-item.active, .qa-item:hover { background: rgba(99, 102, 241, 0.25); color: #fff; }
.qa-dot { width: 9px; height: 9px; border-radius: 999px; flex-shrink: 0; }
.qa-meta { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.qa-name { font-size: 12.5px; font-weight: 600; }
.qa-desc { font-size: 11px; color: var(--prisma-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qa-empty { padding: 14px; text-align: center; color: var(--prisma-muted); font-size: 12px; }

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
    this._selectedNodeIds = new Set();
    this._selectedEdgeId = null;
    this._selectedBlockId = null;
    this._pendingWire = null;
    this._wireDrag = null;
    this._toolMode = 'pan';
    this._spaceDown = false;
    this._marqueeState = null;
    this._clipboard = null;
    this._diagnostics = [];
    this._zoom = 1;
    this._panX = 24;
    this._panY = 20;
    this._inspectorOpen = true;
    this._dragState = null;
    this._panState = null;
    this._readonly = false;
    this._blocklyExprMode = 'visual';
    this._highlightedNodes = new Map();
    this._activeDevNodes = new Map();
    this._contractAudits = new Map();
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
    for (const entry of this._activeDevNodes.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this._activeDevNodes.clear();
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

  get selectedNodeIds() {
    return new Set(this._selectedNodeIds);
  }

  get selectedEdgeId() {
    return this._selectedEdgeId;
  }

  get selectedBlockId() {
    return this._selectedBlockId;
  }

  get toolMode() {
    return this._toolMode;
  }

  get diagnostics() {
    return this._diagnostics;
  }

  get blocklyExprMode() {
    return this._blocklyExprMode;
  }

  setBlocklyExprMode(mode) {
    const next = mode === 'sexpr' ? 'sexpr' : 'visual';
    if (this._blocklyExprMode === next) return;
    this._blocklyExprMode = next;
    this._render();
  }

  get activeDevNodes() {
    const out = new Map();
    for (const [id, info] of this._activeDevNodes.entries()) {
      out.set(id, { reason: info.reason, label: info.label, detail: info.detail, updatedAt: info.updatedAt, pinned: Boolean(info.pinned) });
    }
    return out;
  }

  isNodeActiveDev(nodeId) {
    return this._activeDevNodes.has(nodeId);
  }

  markNodeActiveDev(nodeId, { reason = 'editing', label = 'IN DEV', detail = '', ttlMs = 0, pinned = false } = {}) {
    if (!nodeId || !this._graph.getNode(nodeId)) return false;
    const prev = this._activeDevNodes.get(nodeId);
    if (prev?.timer) clearTimeout(prev.timer);
    let timer = null;
    if (ttlMs > 0 && !pinned) {
      timer = setTimeout(() => {
        const cur = this._activeDevNodes.get(nodeId);
        if (cur && cur.timer === timer) {
          this._activeDevNodes.delete(nodeId);
          this._render();
          this._emit('prisma-active-dev-change', { nodeId, active: false, activeDevNodes: this.activeDevNodes });
        }
      }, ttlMs);
    }
    this._activeDevNodes.set(nodeId, { reason, label, detail, updatedAt: Date.now(), pinned: Boolean(pinned), timer });
    this._render();
    return true;
  }

  clearNodeActiveDev(nodeId) {
    const prev = this._activeDevNodes.get(nodeId);
    if (!prev) return false;
    if (prev.timer) clearTimeout(prev.timer);
    this._activeDevNodes.delete(nodeId);
    this._render();
    return true;
  }

  setActiveDevNodes(entries) {
    // Clear timers on existing non-pinned entries that are being replaced
    const incoming = entries instanceof Map ? entries : new Map(Object.entries(entries || {}));
    for (const [id, cur] of Array.from(this._activeDevNodes.entries())) {
      if (cur.pinned && !incoming.has(id)) continue;
      if (cur.timer) clearTimeout(cur.timer);
      this._activeDevNodes.delete(id);
    }
    for (const [id, meta] of incoming.entries()) {
      if (!this._graph.getNode(id)) continue;
      const m = typeof meta === 'object' && meta ? meta : { reason: 'editing', label: 'IN DEV' };
      let timer = null;
      if (m.ttlMs > 0 && !m.pinned) {
        timer = setTimeout(() => {
          const cur = this._activeDevNodes.get(id);
          if (cur && cur.timer === timer) {
            this._activeDevNodes.delete(id);
            this._render();
            this._emit('prisma-active-dev-change', { nodeId: id, active: false, activeDevNodes: this.activeDevNodes });
          }
        }, m.ttlMs);
      }
      this._activeDevNodes.set(id, {
        reason: m.reason || 'editing',
        label: m.label || 'IN DEV',
        detail: m.detail || '',
        updatedAt: m.updatedAt || Date.now(),
        pinned: Boolean(m.pinned),
        timer,
      });
    }
    this._render();
  }

  setDiagnostics(diags = []) {
    this._diagnostics = Array.isArray(diags) ? diags : [];
    this._render();
  }

  get contractAudits() {
    return new Map(this._contractAudits);
  }

  setContractAudits(entries) {
    this._contractAudits.clear();
    const incoming = entries instanceof Map ? entries : new Map(Object.entries(entries || {}));
    for (const [id, info] of incoming.entries()) {
      if (info && typeof info === 'object') {
        this._contractAudits.set(id, info);
      }
    }
    this._render();
  }

  mergeContractAudits(entries) {
    const incoming = entries instanceof Map ? entries : new Map(Object.entries(entries || {}));
    let changed = false;
    for (const [id, info] of incoming.entries()) {
      if (info && typeof info === 'object') {
        this._contractAudits.set(id, info);
        changed = true;
      }
    }
    if (changed) this._render();
  }

  clearContractAudits() {
    if (this._contractAudits.size === 0) return;
    this._contractAudits.clear();
    this._render();
  }

  _formatStrengthPill(audit) {
    if (!audit || typeof audit !== 'object' || !audit.strength) return null;
    const raw = String(audit.strength).toLowerCase().trim();
    const reason = String(audit.strength_reason || '');
    const ambCount = Array.isArray(audit.ambiguity_questions) ? audit.ambiguity_questions.length : 0;
    if (raw === 'strong') {
      return { strength: 'strong', label: 'STRONG', toneCls: 'tone-strong', reason };
    }
    if (raw === 'partial') {
      return {
        strength: 'partial',
        label: ambCount > 0 ? `PARTIAL · ${ambCount}` : 'PARTIAL',
        toneCls: 'tone-partial',
        reason,
      };
    }
    if (raw === 'unconstrained') {
      return { strength: 'unconstrained', label: 'UNCONSTRAINED', toneCls: 'tone-unconstrained', reason };
    }
    if (raw === 'vacuous' || raw === 'tautological') {
      return { strength: raw, label: raw.toUpperCase(), toneCls: 'tone-danger', reason };
    }
    return { strength: raw, label: raw.toUpperCase(), toneCls: 'tone-unconstrained', reason };
  }

  setToolMode(mode) {
    this._toolMode = mode === 'pan' ? 'pan' : 'select';
    this._render();
  }

  selectNode(nodeId) {
    if (!nodeId || !this._graph.nodes.has(nodeId)) return false;
    this._selectedNodeIds = new Set([nodeId]);
    this._selectedNodeId = nodeId;
    this._selectedEdgeId = null;
    this._selectedBlockId = null;
    this._pendingWire = null;
    this._render();
    this._emitSelection();
    return true;
  }

  selectAll() {
    const nodes = this._graph.getChildren(this._scopeId);
    this._selectedNodeIds = new Set(nodes.map((n) => n.id));
    this._selectedNodeId = nodes[0]?.id ?? null;
    this._selectedEdgeId = null;
    this._render();
    this._emitSelection();
  }

  clearSelection() {
    this._selectedNodeIds.clear();
    this._selectedNodeId = null;
    this._selectedEdgeId = null;
    this._selectedBlockId = null;
    this._pendingWire = null;
    this._render();
    this._emitSelection();
  }

  _emitSelection() {
    const primary = this._selectedNodeId ? this._graph.getNode(this._selectedNodeId) : null;
    this._emit('prisma-select', {
      nodeId: this._selectedNodeId,
      nodeIds: Array.from(this._selectedNodeIds),
      node: primary,
      edgeId: this._selectedEdgeId,
      blockId: this._selectedBlockId,
      scopeId: this._scopeId,
      level: this._graph.getScopeLevel(this._scopeId),
    });
  }

  _screenToGraph(clientX, clientY) {
    const vp = this.shadowRoot?.querySelector('.viewport');
    if (!vp) return { x: 96, y: 84 };
    const rect = vp.getBoundingClientRect();
    return {
      x: Math.round((clientX - rect.left - this._panX) / this._zoom),
      y: Math.round((clientY - rect.top - this._panY) / this._zoom),
    };
  }

  _snapGrid(val, bypass = false) {
    if (bypass) return Math.round(val);
    return Math.round(val / 16) * 16;
  }

  _creatableKindsForCurrentScope() {
    const lens = getLens(this._graph.lens);
    const lvl = this._graph.getScopeLevel(this._scopeId);
    const out = [];
    for (const [kind, meta] of Object.entries(lens.nodeKinds || {})) {
      if (!meta.canCreate) continue;
      if (meta.level !== undefined && meta.level !== lvl) continue;
      out.push({ kind, label: meta.label, color: meta.color, icon: meta.icon, desc: `Create ${meta.label}` });
    }
    if (out.length === 0) {
      for (const [kind, meta] of Object.entries(lens.nodeKinds || {})) {
        if (meta.canCreate) out.push({ kind, label: meta.label, color: meta.color, icon: meta.icon, desc: `Create ${meta.label}` });
      }
    }
    return out;
  }

  addNodeOfKind(kind, pos = null) {
    if (this._readonly) return null;
    const lens = getLens(this._graph.lens);
    const lvl = this._graph.getScopeLevel(this._scopeId);
    const template = lens.createNodeForKind(kind, this._scopeId, lvl);
    const existing = this._graph.getChildren(this._scopeId);
    const prefix = kind === 'module' ? 'mod' : kind === 'function' ? 'fn' : kind || 'n';
    const baseScope = this._scopeId ? `${this._scopeId}::` : '';
    let id = `${baseScope}${prefix}:${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
    while (this._graph.nodes.has(id)) {
      id += '_1';
    }
    const x = pos ? this._snapGrid(pos.x) : 96 + (existing.length % 4) * 272;
    const y = pos ? this._snapGrid(pos.y) : 80 + Math.floor(existing.length / 4) * 148;
    const created = this._graph.addNode({ ...template, id, parentId: this._scopeId, level: lvl, x, y });
    this._selectedNodeIds = new Set([id]);
    this._selectedNodeId = id;
    this._selectedEdgeId = null;
    this._render();
    this._emitSelection();
    this._emit('prisma-change', { reason: 'addNode', nodeId: id, revision: this._graph.revision, graph: this.exportGraph() });
    return created;
  }

  addBlockOfKind(op, target = { parentBlockId: null, slot: 'root', index: -1 }) {
    if (this._readonly || !this._isBlocklyScope() || !this._scopeId) return null;
    const blk = createBlockTemplate(op);
    const inserted = this._graph.insertBlock(this._scopeId, blk, target);
    this._selectedBlockId = inserted.id;
    this._render();
    this._emitSelection();
    this._emit('prisma-change', { reason: 'insertBlock', blockId: inserted.id, revision: this._graph.revision, graph: this.exportGraph() });
    return inserted;
  }

  duplicateSelection() {
    if (this._readonly) return;
    if (this._isBlocklyScope() && this._selectedBlockId && this._scopeId) {
      const copy = this._graph.duplicateBlock(this._scopeId, this._selectedBlockId);
      if (copy) {
        this._selectedBlockId = copy.id;
        this._render();
        this._emitSelection();
        this._emit('prisma-change', { reason: 'duplicateBlock', blockId: copy.id, revision: this._graph.revision, graph: this.exportGraph() });
      }
      return;
    }
    const ids = Array.from(this._selectedNodeIds);
    if (ids.length === 0) return;
    const dup = this._graph.duplicateNodes(ids, { offsetX: 32, offsetY: 32 });
    if (dup.nodes.length > 0) {
      this._selectedNodeIds = new Set(dup.nodes.map((n) => n.id));
      this._selectedNodeId = dup.nodes[0].id;
      this._render();
      this._emitSelection();
      this._emit('prisma-change', { reason: 'duplicateNodes', revision: this._graph.revision, graph: this.exportGraph() });
    }
  }

  deleteSelection() {
    if (this._readonly) return;
    if (this._isBlocklyScope() && this._selectedBlockId && this._scopeId) {
      if (this._graph.removeBlock(this._scopeId, this._selectedBlockId)) {
        this._selectedBlockId = null;
        this._render();
        this._emitSelection();
        this._emit('prisma-change', { reason: 'removeBlock', revision: this._graph.revision, graph: this.exportGraph() });
      }
      return;
    }
    if (this._selectedEdgeId) {
      const eid = this._selectedEdgeId;
      const edgeObj = this._graph.edges.get(eid);
      const srcObj = edgeObj ? this._graph.getNode(edgeObj.source) : null;
      const dstObj = edgeObj ? this._graph.getNode(edgeObj.target) : null;
      if (this._graph.removeEdge(eid)) {
        if (
          this._graph.lens === 'lithos-pep' &&
          srcObj?.kind === 'operation_pep' &&
          dstObj &&
          (dstObj.kind === 'rule' || dstObj.kind === 'obligation')
        ) {
          this._graph.updateNode(
            dstObj.id,
            { status: 'UNATTACHED', props: { attached: false } },
            { recordHistory: false }
          );
        }
        this._selectedEdgeId = null;
        this._render();
        this._emitSelection();
        this._emit('prisma-change', { reason: 'removeEdge', edgeId: eid, revision: this._graph.revision, graph: this.exportGraph() });
      }
      return;
    }
    const ids = Array.from(this._selectedNodeIds);
    if (ids.length > 0 && this._graph.removeNodes(ids) > 0) {
      this._selectedNodeIds.clear();
      this._selectedNodeId = null;
      this._render();
      this._emitSelection();
      this._emit('prisma-change', { reason: 'removeNodes', revision: this._graph.revision, graph: this.exportGraph() });
    }
  }

  copySelection() {
    const ids = Array.from(this._selectedNodeIds);
    if (ids.length > 0) {
      this._clipboard = { kind: 'nodes', ids };
    }
  }

  pasteSelection() {
    if (this._readonly || !this._clipboard || this._clipboard.kind !== 'nodes') return;
    const dup = this._graph.duplicateNodes(this._clipboard.ids, { offsetX: 40, offsetY: 40 });
    if (dup.nodes.length > 0) {
      this._selectedNodeIds = new Set(dup.nodes.map((n) => n.id));
      this._selectedNodeId = dup.nodes[0].id;
      this._render();
      this._emitSelection();
      this._emit('prisma-change', { reason: 'pasteNodes', revision: this._graph.revision, graph: this.exportGraph() });
    }
  }

  startInlineRename(nodeId) {
    if (this._readonly || !nodeId) return;
    const card = this.shadowRoot?.querySelector(`.node-card[data-node-id="${CSS.escape(nodeId)}"]`);
    const titleEl = card?.querySelector('.node-title');
    const node = this._graph.getNode(nodeId);
    if (!titleEl || !node) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'node-title-input';
    input.value = node.title;
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (next && next !== node.title) {
        const patch = { title: next };
        if (node.kind === 'function') patch.props = { symbolId: `fn:${next}` };
        else if (node.kind === 'struct' || node.kind === 'enum') patch.props = { _dirty: true };
        this._graph.updateNode(nodeId, patch);
        this._emit('prisma-change', { reason: 'renameNode', nodeId, revision: this._graph.revision, graph: this.exportGraph() });
      }
      this._render();
    };
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { done = true; this._render(); }
    });
    input.addEventListener('blur', commit);
  }

  openQuickAdd(clientPos = null, { connectFrom = null, blockTarget = null } = {}) {
    if (this._readonly) return;
    const vp = this.shadowRoot?.querySelector('.viewport');
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const cx = clientPos ? clientPos.x : rect.left + rect.width / 2 - 120;
    const cy = clientPos ? clientPos.y : rect.top + 80;

    if (this._isBlocklyScope() || blockTarget) {
      const palette = getBlockPaletteForLens(this._graph.lens);
      const items = palette.flatMap((g) =>
        g.items.map((it) => ({ ...it, label: `${it.op} — ${it.label}` }))
      );
      showQuickAddPopover(this.shadowRoot, vp, {
        clientX: cx,
        clientY: cy,
        title: this._graph.lens === 'lithos-pep' ? 'Add PEP rule block' : 'Add statement block',
        items,
        onPick: (picked) => {
          this.addBlockOfKind(picked.op, blockTarget || { parentBlockId: null, slot: 'root', index: -1 });
        },
      });
      return;
    }

    const items = this._creatableKindsForCurrentScope();
    const graphPos = clientPos ? this._screenToGraph(cx, cy) : null;
    showQuickAddPopover(this.shadowRoot, vp, {
      clientX: cx,
      clientY: cy,
      title: connectFrom ? 'Create & connect node' : 'Add node to canvas',
      items,
      onPick: (picked) => {
        const created = this.addNodeOfKind(picked.kind, graphPos);
        if (created && connectFrom) {
          const targetPort = created.inputs?.[0]?.id || 'in';
          this._tryConnectPorts(connectFrom.nodeId, connectFrom.portId, created.id, targetPort);
        }
      },
    });
  }

  _tryConnectPorts(srcNodeId, srcPortId, dstNodeId, dstPortId) {
    if (srcNodeId === dstNodeId) return { ok: false, reason: 'Cannot connect node to itself' };
    const lvl = this._graph.getScopeLevel(this._scopeId);
    if (lvl === 0 && this._graph.lens === 'telos-workspace' && this._graph.wouldCreateCycle(srcNodeId, dstNodeId)) {
      return { ok: false, reason: 'Circular module import rejected' };
    }
    try {
      const dst = this._graph.getNode(dstNodeId);
      const src = this._graph.getNode(srcNodeId);
      let kind = lvl === 0 && this._graph.lens === 'telos-workspace' ? 'import' : lvl === 1 ? 'call' : 'flow';
      let label = kind === 'import' ? `import as ${src?.title || srcNodeId}` : kind === 'call' ? 'calls' : 'link';
      if (this._graph.lens === 'lithos-pep' && src?.kind === 'policy_set' && dst?.kind === 'policy_group') {
        kind = 'enforcing';
        label = 'ENFORCING';
      } else if (this._graph.lens === 'lithos-pep' && src?.kind === 'policy_group' && dst?.kind === 'server') {
        kind = 'deployed';
        label = 'deployed';
      } else if (
        this._graph.lens === 'lithos-pep' &&
        src?.kind === 'operation_pep' &&
        (dst?.kind === 'rule' || dst?.kind === 'obligation')
      ) {
        const op = src.props?.op || 'Open';
        const phase = ['Pre', 'Post', 'Except', 'Finally'].includes(srcPortId) ? srcPortId : 'Pre';
        // Detach any prior Operation PEP edge into this rule so a Policy attaches to one (op, phase)
        for (const existing of Array.from(this._graph.edges.values())) {
          const exSrc = this._graph.getNode(existing.source);
          if (existing.target === dstNodeId && exSrc?.kind === 'operation_pep') {
            this._graph.removeEdge(existing.id, { recordHistory: false });
          }
        }
        const prio = dst.props?.priority ?? 100;
        this._graph.updateNode(
          dstNodeId,
          {
            status: phase === 'Finally' ? 'ACTIVE' : 'ENFORCE',
            badges: [op, phase, `P${prio}`],
            props: { op, phase, attached: true },
          },
          { recordHistory: false }
        );
        kind = `pep-${phase.toLowerCase()}`;
        label = `${phase} · P${prio}`;
      } else if (this._graph.lens === 'lithos-pep' && lvl === 1) {
        kind = 'flow';
        label = 'next';
      }
      const edge = this._graph.addEdge({
        id: `e_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`,
        source: srcNodeId,
        sourcePort: srcPortId,
        target: dstNodeId,
        targetPort: dstPortId,
        label,
        kind,
      });
      this._render();
      this._emit('prisma-connect', { edge, target: dst });
      this._emit('prisma-change', { reason: 'addEdge', edge, revision: this._graph.revision, graph: this.exportGraph() });
      return { ok: true, edge };
    } catch (err) {
      return { ok: false, reason: err.message };
    }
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
    this._contractAudits.clear();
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
    this._selectedNodeIds.clear();
    this._selectedEdgeId = null;
    this._selectedBlockId = null;
    this._pendingWire = null;
    this._contractAudits.clear();
    this._render();
    this.zoomToFit();
    this._emitSelection();
    if (!silent) {
      this._emit('prisma-lens-change', { lens: resolved.id, lensMeta: resolved });
    }
  }

  drillInto(nodeId) {
    if (nodeId === null) {
      this._scopeId = null;
    } else {
      let targetId = nodeId;
      let node = this._graph.getNode(targetId);
      if (node?.kind === 'effective_rule' && node.props?.sourceRuleNodeId) {
        const realNode = this._graph.getNode(node.props.sourceRuleNodeId);
        if (realNode) {
          targetId = realNode.id;
          node = realNode;
        }
      }
      if (!node || !this._graph.canDrillInto(targetId)) return false;
      this._scopeId = targetId;
    }
    this._selectedNodeId = null;
    this._selectedNodeIds.clear();
    this._selectedEdgeId = null;
    this._selectedBlockId = null;
    this._pendingWire = null;
    this._render();
    this.zoomToFit();
    this._emitSelection();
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

  fitToView() {
    return this.zoomToFit();
  }

  autoLayout() {
    this._graph.autoLayout(this._scopeId);
    this._render();
    this.zoomToFit();
    this._emit('prisma-change', { reason: 'autoLayout', revision: this._graph.revision, graph: this.exportGraph() });
  }

  rerender({ fit = false } = {}) {
    this._render();
    if (fit) this.zoomToFit();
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
    if (hasChildNodes) return false;
    if (Array.isArray(scopeNode.blocks) && scopeNode.blocks.length > 0) return true;
    const lvl = this._graph.getScopeLevel(this._scopeId);
    return lvl >= 2 || ['function', 'rule', 'obligation', 'handler'].includes(scopeNode.kind);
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
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this._dragState.moved = true;
        for (const item of this._dragState.items) {
          const nx = this._snapGrid(item.origX + dx, e.altKey);
          const ny = this._snapGrid(item.origY + dy, e.altKey);
          this._graph.moveNode(item.id, nx, ny, { recordHistory: false });
        }
        this._updateCanvasGeometry();
      } else if (this._wireDrag) {
        this._updateWireDragPreview(e);
      } else if (this._marqueeState) {
        this._updateMarquee(e);
      } else if (this._panState) {
        const dx = e.clientX - this._panState.startX;
        const dy = e.clientY - this._panState.startY;
        if (Math.hypot(dx, dy) > 3) this._panState.moved = true;
        this._panX = this._panState.origPanX + dx;
        this._panY = this._panState.origPanY + dy;
        this._applyTransform();
      }
    };
    this._onPointerUp = (e) => {
      if (this._dragState) {
        if (this._dragState.moved) {
          const finalPos = this._dragState.items.map((it) => {
            const cur = this._graph.getNode(it.id);
            return { id: it.id, x: cur?.x ?? it.origX, y: cur?.y ?? it.origY };
          });
          for (const it of this._dragState.items) {
            this._graph.moveNode(it.id, it.origX, it.origY, { recordHistory: false });
          }
          this._graph.moveNodes(finalPos, { recordHistory: true });
          this._emit('prisma-change', { reason: 'moveNodes', revision: this._graph.revision, graph: this.exportGraph() });
        }
        this._dragState = null;
      }
      if (this._wireDrag) {
        this._finishWireDrag(e);
      }
      if (this._marqueeState) {
        this._finishMarquee();
      }
      if (this._panState) {
        const wasClick = !this._panState.moved && this._panState.button === 0 && !this._panState.shiftKey;
        this._panState = null;
        this.shadowRoot?.querySelector('.viewport')?.classList.remove('panning');
        if (wasClick && (this._selectedNodeIds.size > 0 || this._selectedEdgeId || this._pendingWire)) {
          this._selectedNodeIds.clear();
          this._selectedNodeId = null;
          this._selectedEdgeId = null;
          this._pendingWire = null;
          this._render();
          this._emitSelection();
        }
      }
    };
    this._onKeyDown = (e) => {
      if (e.code === 'Space') this._spaceDown = true;
      const active = this.shadowRoot?.activeElement || document.activeElement;
      if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
      if (!this.isConnected) return;
      if (document.querySelector('dialog[open]')) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (this._graph.undo()) {
          e.preventDefault();
          this._render();
          this._emitSelection();
          this._emit('prisma-change', { reason: 'undo', revision: this._graph.revision, graph: this.exportGraph() });
        }
      } else if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        if (this._graph.redo()) {
          e.preventDefault();
          this._render();
          this._emitSelection();
          this._emit('prisma-change', { reason: 'redo', revision: this._graph.revision, graph: this.exportGraph() });
        }
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.openQuickAdd();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        this.duplicateSelection();
      } else if (mod && e.key.toLowerCase() === 'c') {
        if (this._selectedNodeIds.size > 0) this.copySelection();
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (this._clipboard) {
          e.preventDefault();
          this.pasteSelection();
        }
      } else if (mod && e.key.toLowerCase() === 'a' && !this._isBlocklyScope()) {
        if (this.shadowRoot?.activeElement) {
          e.preventDefault();
          this.selectAll();
        }
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (this._selectedNodeIds.size > 0 || this._selectedEdgeId || this._selectedBlockId) {
          e.preventDefault();
          this.deleteSelection();
        }
      } else if (!mod && e.key === 'F2' && this._selectedNodeId && !this._isBlocklyScope()) {
        e.preventDefault();
        this.startInlineRename(this._selectedNodeId);
      } else if (!mod && e.key === 'Enter' && this._selectedNodeId && !this._isBlocklyScope()) {
        if (this._graph.canDrillInto(this._selectedNodeId)) {
          e.preventDefault();
          this.drillInto(this._selectedNodeId);
        }
      } else if (!mod && e.key === 'Escape') {
        closeFloatingMenus(this.shadowRoot);
        if (this._pendingWire) {
          this._pendingWire = null;
          this._render();
        } else if (this._selectedNodeIds.size > 0 || this._selectedEdgeId || this._selectedBlockId) {
          this.clearSelection();
        } else if (this._scopeId) {
          this.zoomUp();
        }
      } else if (!mod && e.key.toLowerCase() === 'v' && !this._isBlocklyScope()) {
        this.setToolMode('select');
      } else if (!mod && e.key.toLowerCase() === 'h' && !this._isBlocklyScope()) {
        this.setToolMode('pan');
      } else if (!mod && e.key.toLowerCase() === 'f' && !this._isBlocklyScope()) {
        this.zoomToFit();
      } else if (!mod && e.key.toLowerCase() === 'l' && !this._isBlocklyScope()) {
        this._graph.autoLayout(this._scopeId);
        this._render();
        this.zoomToFit();
        this._emit('prisma-change', { reason: 'autoLayout', revision: this._graph.revision, graph: this.exportGraph() });
      }
    };
    this._onKeyUp = (e) => {
      if (e.code === 'Space') this._spaceDown = false;
    };
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
  }

  _unbindGlobalListeners() {
    if (this._onPointerMove) window.removeEventListener('pointermove', this._onPointerMove);
    if (this._onPointerUp) window.removeEventListener('pointerup', this._onPointerUp);
    if (this._onKeyDown) window.removeEventListener('keydown', this._onKeyDown);
    if (this._onKeyUp) window.removeEventListener('keyup', this._onKeyUp);
  }

  _updateWireDragPreview(e) {
    const wd = this._wireDrag;
    const svg = this.shadowRoot?.querySelector('.edges-layer');
    const vp = this.shadowRoot?.querySelector('.viewport');
    if (!wd || !svg || !vp) return;

    const pt = this._screenToGraph(e.clientX, e.clientY);
    let targetX = pt.x;
    let targetY = pt.y;
    let snapped = null;
    let invalidReason = '';

    this.shadowRoot.querySelectorAll('.port.snap-valid, .port.snap-invalid').forEach((el) => {
      el.classList.remove('snap-valid', 'snap-invalid');
    });
    const scopeNodes = this._graph.getChildren(this._scopeId);
    let bestDist = 28 / Math.max(0.4, this._zoom);
    for (const n of scopeNodes) {
      for (const p of n.inputs || []) {
        const pos = this._portPosition(n, 'in', p.id);
        const d = Math.hypot(pos.x - pt.x, pos.y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          snapped = { nodeId: n.id, portId: p.id, x: pos.x, y: pos.y };
        }
      }
    }
    if (snapped) {
      targetX = snapped.x;
      targetY = snapped.y;
      const lvl = this._graph.getScopeLevel(this._scopeId);
      if (snapped.nodeId === wd.nodeId) invalidReason = 'Self-loop not allowed';
      else if (lvl === 0 && this._graph.lens === 'telos-workspace' && this._graph.wouldCreateCycle(wd.nodeId, snapped.nodeId)) {
        invalidReason = 'Circular module import';
      }
      const pEl = this.shadowRoot.querySelector(
        `.port[data-port-dir="in"][data-port-node="${CSS.escape(snapped.nodeId)}"][data-port-id="${CSS.escape(snapped.portId)}"]`
      );
      if (pEl) pEl.classList.add(invalidReason ? 'snap-invalid' : 'snap-valid');
    }
    wd.snapped = snapped;
    wd.invalidReason = invalidReason;

    let pathEl = svg.querySelector('.wire-preview');
    if (!pathEl) {
      pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      pathEl.setAttribute('class', 'wire-preview');
      svg.appendChild(pathEl);
    }
    pathEl.setAttribute('class', invalidReason ? 'wire-preview invalid' : 'wire-preview');
    const dx = Math.max(48, Math.abs(targetX - wd.startGraphX) * 0.45);
    pathEl.setAttribute(
      'd',
      `M ${wd.startGraphX} ${wd.startGraphY} C ${wd.startGraphX + dx} ${wd.startGraphY}, ${targetX - dx} ${targetY}, ${targetX} ${targetY}`
    );

    let tip = vp.querySelector('.wire-tooltip');
    if (invalidReason) {
      if (!tip) {
        tip = document.createElement('div');
        tip.className = 'wire-tooltip';
        vp.appendChild(tip);
      }
      const vpRect = vp.getBoundingClientRect();
      tip.textContent = invalidReason;
      tip.style.left = `${e.clientX - vpRect.left + 12}px`;
      tip.style.top = `${e.clientY - vpRect.top - 28}px`;
    } else if (tip) {
      tip.remove();
    }
  }

  _finishWireDrag(e) {
    const wd = this._wireDrag;
    this._wireDrag = null;
    this.shadowRoot?.querySelector('.wire-preview')?.remove();
    this.shadowRoot?.querySelector('.wire-tooltip')?.remove();
    this.shadowRoot?.querySelectorAll('.port.snap-valid, .port.snap-invalid').forEach((el) => {
      el.classList.remove('snap-valid', 'snap-invalid');
    });
    if (!wd) return;
    if (wd.snapped && !wd.invalidReason) {
      this._tryConnectPorts(wd.nodeId, wd.portId, wd.snapped.nodeId, wd.snapped.portId);
      return;
    }
    if (Math.hypot(e.clientX - wd.startClientX, e.clientY - wd.startClientY) > 28 && !wd.invalidReason) {
      this.openQuickAdd({ x: e.clientX, y: e.clientY }, { connectFrom: { nodeId: wd.nodeId, portId: wd.portId } });
    }
  }

  _updateMarquee(e) {
    const ms = this._marqueeState;
    const vp = this.shadowRoot?.querySelector('.viewport');
    if (!ms || !vp) return;
    const vpRect = vp.getBoundingClientRect();
    const x1 = Math.min(ms.startClientX, e.clientX) - vpRect.left;
    const y1 = Math.min(ms.startClientY, e.clientY) - vpRect.top;
    const w = Math.abs(e.clientX - ms.startClientX);
    const h = Math.abs(e.clientY - ms.startClientY);
    ms.rect = { x1, y1, x2: x1 + w, y2: y1 + h };
    if (!ms.el) {
      ms.el = document.createElement('div');
      ms.el.className = 'marquee-box';
      vp.appendChild(ms.el);
    }
    ms.el.style.left = `${x1}px`;
    ms.el.style.top = `${y1}px`;
    ms.el.style.width = `${w}px`;
    ms.el.style.height = `${h}px`;
  }

  _finishMarquee() {
    const ms = this._marqueeState;
    this._marqueeState = null;
    if (ms?.el) ms.el.remove();
    if (!ms?.rect || (ms.rect.x2 - ms.rect.x1 < 6 && ms.rect.y2 - ms.rect.y1 < 6)) return;

    const gx1 = (ms.rect.x1 - this._panX) / this._zoom;
    const gy1 = (ms.rect.y1 - this._panY) / this._zoom;
    const gx2 = (ms.rect.x2 - this._panX) / this._zoom;
    const gy2 = (ms.rect.y2 - this._panY) / this._zoom;

    const next = ms.additive ? new Set(this._selectedNodeIds) : new Set();
    for (const n of this._graph.getChildren(this._scopeId)) {
      const overlaps = n.x + n.width >= gx1 && n.x <= gx2 && n.y + n.height >= gy1 && n.y <= gy2;
      if (overlaps) next.add(n.id);
    }
    this._selectedNodeIds = next;
    this._selectedNodeId = Array.from(next)[0] ?? null;
    this._selectedEdgeId = null;
    this._render();
    this._emitSelection();
  }

  _portPosition(node, dir, portId) {
    const list = dir === 'in' ? node.inputs : node.outputs;
    const idx = Math.max(0, list.findIndex((p) => p.id === portId));
    const count = Math.max(1, list.length);
    if (node.kind === 'operation_pep' && dir === 'out') {
      const y = node.y + Math.round(44 + ((idx + 0.5) / count) * (node.height - 54));
      return { x: node.x + node.width, y };
    }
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
          : edge.kind === 'enforcing'
            ? ' edge-enforcing'
            : edge.kind === 'shadow'
              ? ' edge-shadow'
              : edge.kind === 'deployed'
                ? ' edge-deployed'
                : edge.kind === 'pep-pre'
                  ? ' edge-pep-pre'
                  : edge.kind === 'pep-post'
                    ? ' edge-pep-post'
                    : edge.kind === 'pep-except'
                      ? ' edge-pep-except'
                      : edge.kind === 'pep-finally'
                        ? ' edge-pep-finally'
                        : edge.kind === 'type_ref'
                          ? ' edge-type'
                          : edge.kind === 'call'
                            ? ' edge-call'
                            : '';
    const labelW = Math.max(44, edge.label.length * 7 + 16);
    const labelSvg = edge.label
      ? `<g class="edge-label-group" data-edge-label="${this._esc(edge.id)}">
           <rect class="edge-label-bg${kindCls}" x="${midX - labelW / 2}" y="${midY - 10}" width="${labelW}" height="20" rx="6" />
           <text class="edge-label-text" x="${midX}" y="${midY}">${this._esc(edge.label)}</text>
         </g>`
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
    return renderBlocklyEditorHtml({
      scopeNode,
      lens,
      selectedBlockId: this._selectedBlockId,
      diagnostics: this._diagnostics,
      exprMode: this._blocklyExprMode,
    });
  }

  _renderInspector(lens) {
    return renderInspectorHtml({
      graph: this._graph,
      lens,
      scopeId: this._scopeId,
      selectedNodeIds: this._selectedNodeIds,
      selectedEdgeId: this._selectedEdgeId,
      selectedBlockId: this._selectedBlockId,
      diagnostics: this._diagnostics,
    });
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

    const diagNodeNames = new Set(
      (this._diagnostics || []).map((d) => d.module || '').filter(Boolean)
    );
    const diagNodeIds = new Set(
      (this._diagnostics || []).map((d) => d.nodeId || '').filter(Boolean)
    );
    const pepPhaseColors = {
      Pre: '#a855f7',
      Post: '#06b6d4',
      Except: '#f59e0b',
      Finally: '#10b981',
    };
    const nodesHtml = scopeNodes
      .map((n) => {
        const kindMeta = lens.nodeKinds[n.kind] || { color: lens.accent, icon: '◆' };
        const sel = this._selectedNodeIds.has(n.id) ? ' selected' : '';
        const liveCls = this._highlightedNodes.has(n.id) ? ' cdc-live' : '';
        const devInfo = this._activeDevNodes.get(n.id) || null;
        const devCls = devInfo ? ' active-dev' : '';
        const devReasonAttr = devInfo ? ` data-dev-reason="${this._esc(devInfo.reason || 'editing')}"` : '';
        const devBadgeHtml = devInfo
          ? `<span class="active-dev-badge" data-dev-reason="${this._esc(devInfo.reason || 'editing')}" title="${this._esc(devInfo.detail || 'Module under active development')}"><span class="active-dev-dot" aria-hidden="true"></span>${this._esc(devInfo.label || 'IN DEV')}</span>`
          : '';
        const diagCls = diagNodeNames.has(n.title) || diagNodeIds.has(n.id) ? ' has-diag' : '';
        const unattachedCls =
          (n.kind === 'rule' || n.kind === 'obligation') && n.props?.attached === false ? ' unattached-rule' : '';
        const statusTone = n.status === 'proving' ? ' tone-proving' : '';
        const drillable = this._graph.canDrillInto(n.id);
        const isOpPep = n.kind === 'operation_pep';
        const inPorts = n.inputs
          .map((p, idx) => {
            const topPct = ((idx + 1) / (n.inputs.length + 1)) * 100;
            return `<span class="port port-in" title="in: ${this._esc(p.label)} (${this._esc(p.dataType)})" data-port-dir="in" data-port-node="${this._esc(n.id)}" data-port-id="${this._esc(p.id)}" style="top:calc(${topPct}% - 6px)"></span>`;
          })
          .join('');
        const outPorts = n.outputs
          .map((p, idx) => {
            const topStyle = isOpPep
              ? `top:${Math.round(44 + ((idx + 0.5) / Math.max(1, n.outputs.length)) * (n.height - 54) - 6)}px`
              : `top:calc(${((idx + 1) / (n.outputs.length + 1)) * 100}% - 6px)`;
            const wiring =
              this._pendingWire &&
              this._pendingWire.nodeId === n.id &&
              this._pendingWire.portId === p.id
                ? ' wiring'
                : '';
            const pepCls = isOpPep ? ' pep-port' : '';
            const pepColorStyle = isOpPep && pepPhaseColors[p.id] ? `;--pep-port-c:${pepPhaseColors[p.id]}` : '';
            return `<span class="port port-out${wiring}${pepCls}" title="out: ${this._esc(p.label)} (${this._esc(p.dataType)})" data-port-dir="out" data-port-node="${this._esc(n.id)}" data-port-id="${this._esc(p.id)}" style="${topStyle}${pepColorStyle}"></span>`;
          })
          .join('');
        const pepPortLabelsHtml = isOpPep
          ? `<div class="pep-port-list">${n.outputs
              .map(
                (p) =>
                  `<span class="pep-port-tag" style="--pep-port-c:${pepPhaseColors[p.id] || '#94a3b8'}">${this._esc(p.label)}</span>`
              )
              .join('')}</div>`
          : '';

        const audit = n.kind === 'function' ? this._contractAudits.get(n.id) || null : null;
        const strengthPill = audit ? this._formatStrengthPill(audit) : null;
        const strengthBadgeHtml = strengthPill
          ? `<span class="badge strength-pill ${strengthPill.toneCls}" data-contract-strength="${this._esc(strengthPill.strength)}" title="${this._esc(strengthPill.reason || strengthPill.label)}">${this._esc(strengthPill.label)}</span>`
          : '';
        const visibleBadges = strengthPill ? n.badges.slice(0, 2) : n.badges.slice(0, 3);

        return `
          <div class="node-card${sel}${liveCls}${devCls}${diagCls}${unattachedCls}" data-node-id="${this._esc(n.id)}"${devReasonAttr}
               style="left:${n.x}px;top:${n.y}px;width:${n.width}px;height:${n.height}px;--node-color:${this._esc(kindMeta.color)}">
            ${inPorts}${outPorts}${pepPortLabelsHtml}
            <div class="node-header">
              <div class="node-title-wrap">
                <span class="node-icon">${this._esc(kindMeta.icon)}</span>
                <span class="node-title" title="${this._esc(n.title)}">${this._esc(n.title)}</span>
              </div>
              ${devBadgeHtml || (n.status ? `<span class="node-status${statusTone}">${this._esc(n.status)}</span>` : '')}
            </div>
            <div class="node-body">
              <div class="node-subtitle" title="${this._esc(n.subtitle)}">${this._esc(n.subtitle)}</div>
              <div class="badge-row">
                ${visibleBadges.map((b) => `<span class="badge">${this._esc(b)}</span>`).join('')}
                ${strengthBadgeHtml}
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

    const emptyScopeHtml =
      !isBlockly && this._scopeId !== null && scopeNodes.length === 0
        ? (() => {
            const cur = this._currentScopeNode();
            const creatable = this._readonly ? [] : this._creatableKindsForCurrentScope().slice(0, 3);
            const heading = cur ? `Empty ${cur.kind}: ${cur.title}` : 'Empty scope';
            const sub = this._readonly
              ? 'This scope currently contains no child nodes.'
              : 'Drag a node from the left palette, double-click the canvas, or add one below.';
            return `<div class="empty-scope-overlay">
              <div class="empty-scope-card">
                <div class="empty-scope-title">${this._esc(heading)}</div>
                <div class="empty-scope-sub">${this._esc(sub)}</div>
                <div class="empty-scope-actions">
                  ${creatable.map((k) => `<button type="button" class="btn btn-primary" data-empty-add-kind="${this._esc(k.kind)}">+ ${this._esc(k.label)}</button>`).join('')}
                  <button type="button" class="btn" data-empty-up="1">← Back Up</button>
                </div>
              </div>
            </div>`;
          })()
        : '';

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
        </div>
        ${emptyScopeHtml}`;

    const shellClass = this._inspectorOpen ? 'shell mobile-inspector-open' : 'shell inspector-closed';

    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="${shellClass}" style="--prisma-lens-accent:${this._esc(lens.accent)}">
        <header class="topbar">
          <div class="topbar-left">
            <span class="lens-pill"><span class="lens-dot"></span>${this._esc(lens.name)}</span>
            ${this._scopeId !== null ? `<button type="button" class="btn" data-action="zoom-up" title="Back to parent level (Esc / Browser Back)">← Back</button>` : ''}
            <nav class="breadcrumbs" aria-label="Hierarchy Breadcrumbs">${crumbsHtml}</nav>
            <span class="vpl-badge">L${scopeLevel} · ${this._esc(levelMeta.vplStyle)}</span>
          </div>
          <div class="topbar-right">
            ${
              !this._readonly && !isBlockly
                ? `<div class="tool-seg" role="group" aria-label="Canvas mode">
                     <button type="button" class="${this._toolMode === 'pan' ? 'active' : ''}" data-action="mode-pan" title="Pan Canvas (H) — Shift+drag for box select">Pan</button>
                     <button type="button" class="${this._toolMode === 'select' ? 'active' : ''}" data-action="mode-select" title="Box Select / Marquee (V)">Select</button>
                   </div>
                   <button class="btn btn-primary" data-action="quick-add" title="Add node (Ctrl+K)">+ Add</button>`
                : ''
            }
            ${!isBlockly ? `<button class="btn" data-action="auto-layout" title="Auto-layout (L)">Layout</button>` : ''}
            <button class="btn" data-action="undo" ${this._graph.canUndo() ? '' : 'disabled'} title="Undo (Ctrl+Z)">Undo</button>
            <button class="btn" data-action="redo" ${this._graph.canRedo() ? '' : 'disabled'} title="Redo (Ctrl+Y)">Redo</button>
            ${!isBlockly ? `<button class="btn" data-action="zoom-fit" title="Zoom to fit (F)">Fit</button>` : ''}
            ${!this.hasAttribute('hide-inspector') ? `<button class="btn" data-action="toggle-inspector">${this._inspectorOpen ? 'Hide Inspector' : 'Inspector'}</button>` : ''}
          </div>
        </header>

        <main class="viewport${!isBlockly ? (this._toolMode === 'pan' ? ' mode-pan' : ' mode-select') : ''}" tabindex="0">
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
    this._emit('prisma-inspect-render', {
      scopeId: this._scopeId,
      level: scopeLevel,
      selectedNodeIds: Array.from(this._selectedNodeIds),
      selectedEdgeId: this._selectedEdgeId,
      selectedBlockId: this._selectedBlockId,
    });
  }

  _wireDomEvents() {
    const root = this.shadowRoot;
    const vp = root.querySelector('.viewport');

    root.querySelectorAll('[data-crumb-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.getAttribute('data-crumb-id');
        this.drillInto(cid ? cid : null);
      });
    });

    root.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-action');
        if (act === 'quick-add') {
          this.openQuickAdd();
        } else if (act === 'mode-select') {
          this.setToolMode('select');
        } else if (act === 'mode-pan') {
          this.setToolMode('pan');
        } else if (act === 'auto-layout') {
          this._graph.autoLayout(this._scopeId);
          this._render();
          this.zoomToFit();
          this._emit('prisma-change', { reason: 'autoLayout', revision: this._graph.revision, graph: this.exportGraph() });
        } else if (act === 'undo') {
          if (this._graph.undo()) {
            this._render();
            this._emitSelection();
            this._emit('prisma-change', { reason: 'undo', revision: this._graph.revision, graph: this.exportGraph() });
          }
        } else if (act === 'redo') {
          if (this._graph.redo()) {
            this._render();
            this._emitSelection();
            this._emit('prisma-change', { reason: 'redo', revision: this._graph.revision, graph: this.exportGraph() });
          }
        } else if (act === 'zoom-fit') {
          this.zoomToFit();
        } else if (act === 'zoom-up') {
          this.zoomUp();
        } else if (act === 'toggle-inspector') {
          this._inspectorOpen = !this._inspectorOpen;
          this._render();
        }
      });
    });

    if (this._isBlocklyScope()) {
      const shell = root.querySelector('.blockly-shell');
      wireBlocklyEditorEvents(shell, {
        graph: this._graph,
        scopeNodeId: this._scopeId,
        onSelectBlock: (blkId) => {
          this._selectedBlockId = blkId;
          this._render();
          this._emitSelection();
        },
        onMutate: (reason, opts = {}) => {
          if (opts.reselectBlock !== undefined) this._selectedBlockId = opts.reselectBlock;
          this._render();
          this._emitSelection();
          if (reason !== 'toggle-collapse' && reason !== 'cancel-inline') {
            this._emit('prisma-change', { reason, revision: this._graph.revision, graph: this.exportGraph() });
          }
        },
        onZoomUp: () => this.zoomUp(),
        onSetExprMode: (mode) => this.setBlocklyExprMode(mode),
        onShowQuickPicker: ({ x, y, parentBlockId, slot }) => {
          this.openQuickAdd({ x, y }, { blockTarget: { parentBlockId, slot, index: -1 } });
        },
      });
    }

    const inspEl = root.querySelector('.inspector');
    if (inspEl && this._inspectorOpen) {
      wireInspectorEvents(inspEl, {
        graph: this._graph,
        lens: getLens(this._graph.lens),
        scopeId: this._scopeId,
        selectedNodeIds: this._selectedNodeIds,
        selectedEdgeId: this._selectedEdgeId,
        selectedBlockId: this._selectedBlockId,
        onMutate: (reason) => {
          this._render();
          this._emit('prisma-change', { reason, revision: this._graph.revision, graph: this.exportGraph() });
        },
        onDrill: (nid) => this.drillInto(nid),
        onDuplicateSelection: () => this.duplicateSelection(),
        onDeleteSelection: () => this.deleteSelection(),
      });
    }

    root.querySelectorAll('[data-empty-add-kind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const kind = btn.getAttribute('data-empty-add-kind');
        if (kind) this.addNodeOfKind(kind, { x: 120, y: 100 });
      });
    });
    root.querySelectorAll('[data-empty-up]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.zoomUp();
      });
    });

    root.querySelectorAll('[data-drill-btn]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.drillInto(btn.getAttribute('data-drill-btn'));
      });
    });

    root.querySelectorAll('.port').forEach((portEl) => {
      portEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (this._readonly) return;
        const dir = portEl.getAttribute('data-port-dir');
        const nodeId = portEl.getAttribute('data-port-node');
        const portId = portEl.getAttribute('data-port-id');
        if (dir === 'out') {
          const node = this._graph.getNode(nodeId);
          if (!node) return;
          const pos = this._portPosition(node, 'out', portId);
          this._wireDrag = {
            nodeId,
            portId,
            startGraphX: pos.x,
            startGraphY: pos.y,
            startClientX: e.clientX,
            startClientY: e.clientY,
            snapped: null,
            invalidReason: '',
          };
        }
      });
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
          this._tryConnectPorts(this._pendingWire.nodeId, this._pendingWire.portId, nodeId, portId);
          this._pendingWire = null;
          this._render();
        }
      });
    });

    root.querySelectorAll('[data-edge-label]').forEach((lblEl) => {
      lblEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      lblEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const eid = lblEl.getAttribute('data-edge-label');
        const edge = eid ? this._graph.edges.get(eid) : null;
        if (!edge) return;
        this._selectedEdgeId = eid;
        this._selectedNodeIds.clear();
        this._selectedNodeId = null;
        if (
          !this._readonly &&
          this._graph.lens === 'lithos-pep' &&
          (edge.kind === 'enforcing' || edge.kind === 'shadow')
        ) {
          const nextMode = edge.kind === 'shadow' ? 'enforcing' : 'shadow';
          this._graph.updateEdge(eid, {
            kind: nextMode,
            label: nextMode === 'shadow' ? 'SHADOW' : 'ENFORCING',
          });
          this._emit('prisma-change', { reason: 'toggleEdgeMode', edgeId: eid, revision: this._graph.revision, graph: this.exportGraph() });
        }
        this._render();
        this._emitSelection();
      });
    });

    root.querySelectorAll('[data-edge-hit]').forEach((pathEl) => {
      pathEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      pathEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const eid = pathEl.getAttribute('data-edge-hit');
        this._selectedEdgeId = eid;
        this._selectedNodeIds.clear();
        this._selectedNodeId = null;
        this._render();
        this._emitSelection();
      });
      pathEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this._readonly || !vp) return;
        const eid = pathEl.getAttribute('data-edge-hit');
        this._selectedEdgeId = eid;
        this._selectedNodeIds.clear();
        this._selectedNodeId = null;
        this._render();
        this._emitSelection();
        showContextMenu(root, vp, {
          clientX: e.clientX,
          clientY: e.clientY,
          items: [
            { label: 'Delete Wire', shortcut: 'Del', danger: true, onSelect: () => this.deleteSelection() },
          ],
        });
      });
    });

    root.querySelectorAll('.boundary-stub').forEach((stubEl) => {
      stubEl.addEventListener('pointerdown', (e) => e.stopPropagation());
      stubEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetScope = stubEl.getAttribute('data-jump-scope');
        const targetNode = stubEl.getAttribute('data-jump-node');
        if (!targetNode) return;
        this.drillInto(targetScope || null);
        this._selectedNodeIds = new Set([targetNode]);
        this._selectedNodeId = targetNode;
        this._render();
        this._emitSelection();
        this.highlightNode(targetNode, 1800);
      });
    });

    root.querySelectorAll('.node-card[data-node-id]').forEach((card) => {
      const nodeId = card.getAttribute('data-node-id');
      card.addEventListener('pointerdown', (e) => {
        if (e.button === 2) return;
        if (e.target.closest('.port') || e.target.closest('.drill-hint') || e.target.closest('input')) return;
        e.stopPropagation();
        closeFloatingMenus(root);
        const node = this._graph.getNode(nodeId);
        if (!node) return;

        let selChanged = false;
        if (e.shiftKey) {
          if (this._selectedNodeIds.has(nodeId)) this._selectedNodeIds.delete(nodeId);
          else this._selectedNodeIds.add(nodeId);
          this._selectedNodeId = this._selectedNodeIds.has(nodeId) ? nodeId : Array.from(this._selectedNodeIds)[0] ?? null;
          selChanged = true;
        } else if (!this._selectedNodeIds.has(nodeId)) {
          this._selectedNodeIds = new Set([nodeId]);
          this._selectedNodeId = nodeId;
          selChanged = true;
        } else {
          this._selectedNodeId = nodeId;
        }
        this._selectedEdgeId = null;

        if (selChanged) {
          this._render();
          this._emitSelection();
        }
        if (!this._readonly && e.button === 0) {
          const dragIds = this._selectedNodeIds.has(nodeId) ? Array.from(this._selectedNodeIds) : [nodeId];
          this._dragState = {
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
            items: dragIds
              .map((id) => {
                const n = this._graph.getNode(id);
                return n ? { id, origX: n.x, origY: n.y } : null;
              })
              .filter(Boolean),
          };
        }
      });

      card.querySelector('.node-title')?.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.startInlineRename(nodeId);
      });

      card.addEventListener('dblclick', (e) => {
        if (e.target.closest('.node-title') || e.target.closest('input')) return;
        e.stopPropagation();
        this.drillInto(nodeId);
      });

      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this._readonly || !vp) return;
        if (!this._selectedNodeIds.has(nodeId)) {
          this._selectedNodeIds = new Set([nodeId]);
          this._selectedNodeId = nodeId;
          this._selectedEdgeId = null;
          this._render();
          this._emitSelection();
        }
        const canDrill = this._graph.canDrillInto(nodeId);
        const isDev = this.isNodeActiveDev(nodeId);
        showContextMenu(root, vp, {
          clientX: e.clientX,
          clientY: e.clientY,
          items: [
            ...(canDrill ? [{ label: 'Drill Into', shortcut: 'Enter', onSelect: () => this.drillInto(nodeId) }] : []),
            {
              label: isDev ? 'Clear Active Dev Highlight' : 'Mark as Active Dev',
              onSelect: () => {
                if (isDev) {
                  this.clearNodeActiveDev(nodeId);
                  this._emit('prisma-active-dev-change', { nodeId, active: false, activeDevNodes: this.activeDevNodes });
                } else {
                  this.markNodeActiveDev(nodeId, { reason: 'editing', label: 'IN DEV', detail: 'Pinned as active development', pinned: true });
                  this._emit('prisma-active-dev-change', { nodeId, active: true, activeDevNodes: this.activeDevNodes });
                }
              },
            },
            { label: 'Rename', shortcut: 'F2', onSelect: () => this.startInlineRename(nodeId) },
            { label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: () => this.duplicateSelection() },
            {
              label: 'Disconnect Wires',
              onSelect: () => {
                if (this._graph.disconnectNode(nodeId) > 0) {
                  this._render();
                  this._emit('prisma-change', { reason: 'disconnectNode', nodeId, revision: this._graph.revision, graph: this.exportGraph() });
                }
              },
            },
            { separator: true },
            { label: 'Delete', shortcut: 'Del', danger: true, onSelect: () => this.deleteSelection() },
          ],
        });
      });
    });

    if (vp && !this._isBlocklyScope()) {
      vp.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.node-card') || e.target.closest('.prisma-float-menu') || e.target.closest('[data-edge-hit]') || e.target.closest('[data-edge-label]') || e.target.closest('.empty-scope-card')) return;
        closeFloatingMenus(root);

        const wantPan = e.button === 1 || this._spaceDown || (e.button === 0 && this._toolMode === 'pan' && !e.shiftKey);
        if (wantPan) {
          e.preventDefault();
          this._panState = {
            startX: e.clientX,
            startY: e.clientY,
            origPanX: this._panX,
            origPanY: this._panY,
            moved: false,
            button: e.button,
            shiftKey: e.shiftKey,
          };
          vp.classList.add('panning');
          return;
        }
        if (e.button === 0) {
          if (!e.shiftKey && (this._selectedNodeIds.size > 0 || this._selectedEdgeId || this._pendingWire)) {
            this._selectedNodeIds.clear();
            this._selectedNodeId = null;
            this._selectedEdgeId = null;
            this._pendingWire = null;
            this._render();
            this._emitSelection();
          }
          this._marqueeState = {
            startClientX: e.clientX,
            startClientY: e.clientY,
            additive: e.shiftKey,
            el: null,
            rect: null,
          };
        }
      });

      vp.addEventListener('dblclick', (e) => {
        if (e.target.closest('.node-card') || e.target.closest('.prisma-float-menu') || e.target.closest('[data-edge-label]') || e.target.closest('[data-edge-hit]')) return;
        this.openQuickAdd({ x: e.clientX, y: e.clientY });
      });

      vp.addEventListener('contextmenu', (e) => {
        if (e.target.closest('.node-card') || e.target.closest('[data-edge-hit]')) return;
        e.preventDefault();
        if (this._readonly) return;
        const kinds = this._creatableKindsForCurrentScope();
        const graphPos = this._screenToGraph(e.clientX, e.clientY);
        showContextMenu(root, vp, {
          clientX: e.clientX,
          clientY: e.clientY,
          items: [
            ...kinds.map((k) => ({
              label: `Add ${k.label}`,
              icon: k.icon,
              color: k.color,
              onSelect: () => this.addNodeOfKind(k.kind, graphPos),
            })),
            { separator: true },
            { label: 'Quick Add…', shortcut: 'Ctrl+K', onSelect: () => this.openQuickAdd({ x: e.clientX, y: e.clientY }) },
            { label: 'Paste', shortcut: 'Ctrl+V', disabled: !this._clipboard, onSelect: () => this.pasteSelection() },
            { separator: true },
            {
              label: 'Auto-Layout',
              shortcut: 'L',
              onSelect: () => {
                this._graph.autoLayout(this._scopeId);
                this._render();
                this.zoomToFit();
                this._emit('prisma-change', { reason: 'autoLayout', revision: this._graph.revision, graph: this.exportGraph() });
              },
            },
            { label: 'Zoom to Fit', shortcut: 'F', onSelect: () => this.zoomToFit() },
          ],
        });
      });

      vp.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types?.includes('application/x-prisma-node-kind')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      });
      vp.addEventListener('drop', (e) => {
        const kind = e.dataTransfer?.getData('application/x-prisma-node-kind');
        if (!kind) return;
        e.preventDefault();
        const graphPos = this._screenToGraph(e.clientX, e.clientY);
        this.addNodeOfKind(kind, graphPos);
      });

      vp.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const rect = vp.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const oldZoom = this._zoom;
          const nextZoom = Math.max(0.25, Math.min(2.5, oldZoom * (e.deltaY < 0 ? 1.09 : 0.91)));
          const gx = (mx - this._panX) / oldZoom;
          const gy = (my - this._panY) / oldZoom;
          this._zoom = Number(nextZoom.toFixed(3));
          this._panX = Math.round(mx - gx * this._zoom);
          this._panY = Math.round(my - gy * this._zoom);
          this._applyTransform();
        },
        { passive: false }
      );
    }
  }
}

export function definePrismaCanvas(tagName = 'prisma-canvas') {
  if (typeof customElements !== 'undefined' && !customElements.get(tagName)) {
    customElements.define(tagName, PrismaCanvas);
  }
  return PrismaCanvas;
}

definePrismaCanvas();
