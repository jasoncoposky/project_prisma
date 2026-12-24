# Prisma Interactive Studio & Human Authoring UX Design Spec

**Date:** 2026-12-24  
**Repository:** `project_prisma` (`/home/darkfell/dev/project_prisma`)  
**Status:** Approved Design (Pending Final Spec Review)

---

## 1. Goal & Scope

Enable a human developer to author, inspect, verify, save, and close entire projects top-down — **Workspace (L0) → Module (L1) → Function AST / Blockly (L2)** — inside Prisma Live Studio without requiring an AI agent, while preserving:
- `<prisma-canvas>` as a standalone, zero-dependency Web Component usable in LithOS PEP, Dendron, MorpheKVG, or static pages.
- Real-time MorpheKVG CDC streaming so human edits and agent edits coexist in the same Studio workbench.
- 100% lossless round-tripping with Telos IR v10 (`.telos` S-expr + `telos.workspace.json`) and live Z3 verification (`telos ws verify`) via the existing `telos` CLI binary — zero duplicated S-expr parsing in JavaScript.

---

## 2. Architecture (Option 1 — Hybrid Local Bridge + Standalone Browser I/O)

### 2.1 High-Level Component Boundaries

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Browser: Prisma Live Studio (demo/studio.html + src/live/studio.js)        │
│                                                                            │
│  ┌──────────────────────┐  ┌────────────────────────────────────────────┐  │
│  │ Workspace Shell      │  │ <prisma-canvas> (Zero-Dep Web Component)   │  │
│  │ - New/Open/Save/     │  │ - L0/L1 Canvas (pan/zoom/marquee/ports)    │  │
│  │   Verify/Close       │  │ - L2 Nested Blockly Editor (C-blocks)      │  │
│  │ - Outline + Palette  │  │ - Context Menu + Quick-Add (Ctrl+K)        │  │
│  │ - Tabbed Inspector / │  │ - Transactional Undo/Redo + Multi-Select   │  │
│  │   CDC & Diagnostics  │  │ - Standalone .prisma.json File I/O         │  │
│  └──────────┬───────────┘  └──────────────────────┬─────────────────────┘  │
└─────────────┼─────────────────────────────────────┼────────────────────────┘
              │ HTTP JSON (/api/workspace/*)        │ SSE (/api/cdc/stream)
              ▼                                     ▼
┌───────────────────────────────────────────────────┴────────────────────────┐
│ Zero-Dep Node Studio Bridge (server/studio-bridge.mjs, Node 20+)           │
│  - Serves static project_prisma assets                                     │
│  - Proxies /api/cdc/* to morphe_cdc_relay (default http://127.0.0.1:8090)  │
│  - Workspace discovery & sandboxed disk I/O (--root allowlist)             │
│  - Invokes `telos fmt --to json|sexpr` & `telos ws verify`                 │
└────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 File Modularization Plan

To keep each unit focused, testable, and under ~500 lines, split the current monolithic `src/components/prisma-canvas.js` (1,600 lines) into:

| Module | Single Responsibility |
|---|---|
| `src/model/graph.js` | Canonical `PrismaGraph` model: L0/L1 nodes & edges, nested L2 statement tree mutations (`insertBlock`, `updateBlock`, `moveBlock`, `wrapBlock`, `removeBlock`), multi-select batch move/delete/duplicate/copy-paste, cycle checks, layered DAG auto-layout, transactional undo/redo, dirty revision counter. |
| `src/model/telos-codec.js` | Lossless bidirectional conversion between Telos IR v10 JSON (`telos fmt --to json`) + `telos.workspace.json` and `PrismaGraph`, including human-readable S-expr/expression formatting & parsing for inline L2 editing and raw IR passthrough for untouched constructs. |
| `src/model/workspace-io.js` | Hybrid storage client: auto-detects Studio Bridge (`/api/studio/health`) for real disk Telos workspaces (`discover`, `open`, `create`, `save`, `verify`, `close`), and seamlessly falls back to browser File System Access API / `<input type="file">` + download for `.prisma.json` in standalone mode. |
| `src/components/blockly-editor.js` | Level-2 Nested Blockly view: pinned Contract & Proof header ribbon, recursive C-block scope containers (`IF`/`THEN`/`ELSE`, `WHILE`, `MATCH`/`ARM`, `WITH_LOCK`), continuous colored left scope rails, collapsible bodies, drag-and-drop insertion/reordering across scopes, inline slot editors, and Z3 diagnostic highlighting by `json_path`. |
| `src/components/inspector-panel.js` | Interactive property editor for L0 Module, L1 Function/Struct/Enum/Extern, L2 Statement Block, Edge, and generic lens `props` (LithOS PEP, MorpheKVG). |
| `src/components/context-menu.js` | Right-click context menu and searchable Quick-Add popover (`Ctrl+K`, double-click canvas, or wire drop on empty canvas). |
| `src/components/prisma-canvas.js` | Custom Element orchestrator (`<prisma-canvas>`): Shadow DOM styles, L0/L1 SVG+HTML canvas, pan/zoom/marquee, magnetic port wiring, keyboard shortcuts, public API & custom events (`prisma-select`, `prisma-drill`, `prisma-change`, `prisma-connect`, `prisma-dirty`). |
| `src/live/studio.js` + `demo/studio.html` + `src/live/studio.css` | Studio shell: clean header with Workspace controls + compact CDC popover, collapsible left rail (Workspace Outline + Context-Sensitive Node/Block Palette), center `<prisma-canvas>`, collapsible right rail (Inspector tab + Live CDC & Z3 Diagnostics tab), and Welcome / Empty state. |
| `server/studio-bridge.mjs` | Zero-dependency Node 20+ HTTP server implementing `/api/studio/health`, `/api/workspaces/discover`, `/api/workspace/{open,new,save,verify,close}`, static serving, and transparent `/api/cdc/*` proxy. |

---

## 3. Workspace Lifecycle & Bridge API

### 3.1 User Flows
1. **New Workspace (`Ctrl+Shift+N`)**:
   - Opens modal: Workspace name, target directory (bridge mode, under allowed `--root`), lens (`telos-workspace`, `lithos-pep`, `morphe-kvg`), optional starter module (`main` with a starter verified `fn:main`).
   - Bridge mode writes `telos.workspace.json` + starter `.telos` file atomically and opens it.
   - Standalone mode creates a clean in-memory `PrismaGraph` ready for `.prisma.json` export.
2. **Open Workspace (`Ctrl+O`)**:
   - Bridge mode lists discovered local Telos workspaces (scanning `--root` up to depth 3 for `telos.workspace.json`, e.g., `project_telos/stdlib`, `libconveyor`, `morphe_core`) plus a manual directory path input and a "Open `.prisma.json` file…" option.
   - Standalone mode opens the browser file picker for `.prisma.json`.
   - If the current workspace has unsaved changes, prompts `Save & Open`, `Discard & Open`, or `Cancel`.
3. **Save (`Ctrl+S`) & Save As**:
   - Tracks `dirty` state via `PrismaGraph.revision !== savedRevision`. Displays a subtle amber `• Unsaved` badge next to the workspace title.
   - Bridge mode encodes every modified module via `telos-codec.js` → validates & formats via `telos fmt --input - --to sexpr` → writes each `.telos` file and `telos.workspace.json` atomically (`tmp` + `rename`). If any module fails `telos fmt` syntax/schema validation, **no files on disk are overwritten**, and the exact diagnostic is displayed inline on the offending node/block.
   - Standalone mode writes to the active `FileSystemFileHandle` (if granted) or downloads `<workspace>.prisma.json`.
4. **Verify (`Ctrl+Shift+V`, Bridge Mode)**:
   - Saves dirty changes (or prompts) and invokes `telos ws verify --dir <path>`.
   - Maps returned diagnostics (`module`, `json_path`, `code`, `message`) directly onto L0 modules, L1 functions, and L2 statement blocks; updates `verified` / `error` badges and proof summary counters (`vc_checks_passed`, `loops_proved`, `slice_bounds_proved`).
5. **Close Workspace (`Ctrl+W`)**:
   - Prompts if dirty (`Save & Close`, `Discard & Close`, `Cancel`), clears graph state, resets breadcrumbs/selection, and shows a clean **Welcome State** with quick actions (`New Workspace`, `Open Local Workspace`, `Open .prisma.json`, `Load Sample`).

### 3.2 Studio Bridge HTTP Endpoints (`server/studio-bridge.mjs`)

All filesystem routes validate that resolved `path.resolve(target)` stays strictly inside the server's configured `--root` allowlist (defaulting to `/home/darkfell/dev`); any `..` escape or symlink outside `--root` returns `403 Forbidden`.

| Method & Path | Request | Response |
|---|---|---|
| `GET /api/studio/health` | — | `{ ok, version, rootDir, telosBin, cdcRelayUrl }` |
| `GET /api/workspaces/discover` | `?maxDepth=3` | `{ ok, workspaces: [{ name, dir, relPath, moduleCount, format }] }` |
| `POST /api/workspace/open` | `{ dir }` | `{ ok, workspace: { dir, manifest, modules: [{ name, relPath, irJson, rawSexpr }] } }` |
| `POST /api/workspace/new` | `{ dir, name, starterModule? }` | `{ ok, workspace: { ... } }` |
| `POST /api/workspace/save` | `{ dir, manifest, modules: [{ name, relPath, irJson }], deletedModules?: string[] }` | `{ ok, savedFiles, diagnostics }` |
| `POST /api/workspace/verify` | `{ dir }` | `{ ok, report, moduleReports, diagnostics }` |
| `GET /api/cdc/*` | Proxied | Transparent SSE/HTTP proxy to `morphe_cdc_relay` |

*(Note: Workspace **Close** is stateless on the bridge — it cleanly resets browser state after confirming unsaved changes, so closing a tab never leaves stale locks on disk.)*

---

## 4. L0 & L1 Node Creation, Wiring & Inspector

### 4.1 Node Creation (4 Entry Points)
1. **Context-Sensitive Left Palette**: Drag any card onto the canvas (dropped at cursor, snapped to 16px grid) or click to insert at viewport center:
   - L0 (`telos-workspace`): `Module`
   - L1 (`telos-workspace`): `Function`, `Struct`, `Enum`, `Extern`
   - Other Lenses: Reads `lens.nodeKinds` dynamically (e.g., LithOS `Policy Set`, `Policy Group`, `Rule`, `Condition`, `Action`).
2. **Double-Click Empty Canvas / Quick-Add (`Ctrl+K` or `A`)**: Searchable popover anchored at cursor/center listing valid kinds for the current scope.
3. **Right-Click Context Menu**:
   - Empty canvas: `Add <Kind>`, `Paste`, `Auto-Layout (L)`, `Zoom to Fit (F)`.
   - Node: `Drill Into (Enter)`, `Rename (F2)`, `Duplicate (Ctrl+D)`, `Disconnect Wires`, `Delete (Del)`.
   - Edge: `Edit Label`, `Delete Wire (Del)`.
4. **Smart Wire Drop-to-Create**: Dragging from an output port and dropping on empty canvas opens Quick-Add filtered to compatible target kinds and wires the newly created node automatically.

### 4.2 Selection, Manipulation & Navigation
- **Mode & Gestures**:
  - `V` (Select mode, default): Left-drag on empty canvas draws a **marquee selection box**; `Space+Drag` or Middle-Mouse drag pans.
  - `H` (Pan mode): Left-drag pans; `Shift+Drag` still draws a marquee box.
  - Mouse wheel zooms smoothly toward cursor (`0.25x` – `2.5x`).
- **Multi-Select**: `Shift+Click` toggles node membership; group-dragging moves all selected nodes together on a 16px grid (`Alt` disables snap) and pushes a single undo frame on pointer-up.
- **Inline Rename (`F2` or double-click node title)**: Edits title in place without opening modals; updates symbol IDs and dependent references cleanly.
- **Clipboard & History**: `Ctrl+D` duplicate, `Ctrl+C`/`Ctrl+V` copy/paste (preserving internal edges among copied nodes), `Delete`/`Backspace` remove, `Ctrl+Z` / `Ctrl+Shift+Z` (`Ctrl+Y`) undo/redo.
- **Scope Navigation**: Double-click node body or press `Enter` to drill down; click breadcrumb or press `Escape` to zoom up.

### 4.3 Port Wiring Semantics
- Live Bézier preview curve snaps magnetically within 24px of valid input ports (emerald highlight = valid; rose highlight + tooltip = rejected self-loop, duplicate wire, or cycle).
- **L0 wire (`Module A → Module B`)**: Adds `(import "ModuleB" (as "<alias>"))` to Module A (rejects circular imports).
- **L1 wire (`Fn A → Fn B`)**: Records a `CALLS` edge; clicking a wire opens the Edge Inspector (`label`, `kind`, `Delete Wire`).

### 4.4 Live Interactive Inspector (Right Rail — Tab 1)
Always accessible (removing `hide-inspector` from Studio; `<prisma-canvas>` exposes `inspector-slot` or emits selection updates to Studio's tabbed right rail):
- **Module (L0)**: Module name, IR version badge, default format, imports list (`+ Add Import` / remove), Z3 status summary.
- **Function (L1)**: Name, visibility (`public`/`private`), `export_c` checkbox, **Parameters editor** (add/remove/reorder name + Telos type), **Return type**, **Effects checkboxes** (`read_mem`, `write_mem`, `alloc`, `io`, `thread`, `ffi`), and **Contracts** (`requires`, `ensures`, `decreases`).
- **Struct / Enum (L1)**: Name, visibility, **Fields / Variants list** (add/remove/reorder name + type).
- **Extern (L1)**: C symbol name, parameter types, return type, effects.
- **Generic / Non-Telos Lens**: Automatically renders typed controls for `node.props`.

---

## 5. L2 Nested Blockly Editor & Telos IR Round-Trip

### 5.1 True Nested C-Block Hierarchy
Level-2 abandons flat cards in favor of recursive **nested C-block DOM containers** driven by a recursive tree of statement blocks:

```
┌─ Contract & Proof Ribbon ──────────────────────────────────────────────────┐
│ fn btree_lower_bound(t: ref<BytesBTree>, key: slice<u8>) -> i64  [Z3 ✓]    │
│ effects: [read_mem]   ensures: [result >= 0] [result <= vec_len(...)] [+ ] │
└────────────────────────────────────────────────────────────────────────────┘
  ┌─ LET  lo : i64 = 0 ──────────────────────────────────────────── [↑ ↓ ×] ─┐
  ┌─ LET  hi : i64 = vec_len(t.entries) ─────────────────────────── [↑ ↓ ×] ─┐
  ┌─ ▾ WHILE  (lo < hi) && (steps > 0)   [inv: 4] [dec: steps] ──── [↑ ↓ ×] ─┐
  │█ ┌─ LET  mid : i64 = lo + ((hi - lo) >> 1) ─────────────────────────────┐│
  │█ ┌─ ▾ IF  (mid < lo) || (mid >= hi) ────────────────────────────────────┐│
  │█ │█ THEN                                                                ││
  │█ │█  ┌─ SET  hi = lo ──────────────────────────────────────────────────┐││
  │█ │█ ELSE                                                                ││
  │█ │█  ┌─ LET  c : i32 = slice_cmp(...) ─────────────────────────────────┐││
  │█ │█  └─ + Add block to ELSE ───────────────────────────────────────────┘││
  │█ └──────────────────────────────────────────────────────────────────────┘│
  │█ └─ + Add block to WHILE ────────────────────────────────────────────────┘
  └──────────────────────────────────────────────────────────────────────────┘
  ┌─ RETURN  lo ─────────────────────────────────────────────────── [↑ ↓ ×] ─┐
  └─ + Add block ────────────────────────────────────────────────────────────┘
```

- **Continuous Colored Scope Rails**: Each container (`IF`=indigo, `WHILE`=cyan, `MATCH`=violet, `WITH_LOCK`=amber) renders a 3px solid vertical rail along the left edge of its indented child container and a bottom closing cap so nested scopes are immediately scannable.
- **Collapsible Scopes**: Clicking the chevron (`▾`/`▸`) collapses any container into a single summary line (`WHILE (lo < hi) { 3 blocks }`).
- **Inline Z3 Diagnostics**: Verification errors/warnings matching a block's `json_path` (e.g. `$.functions[2].body[3]`) outline that exact block in rose and attach a compact diagnostic banner directly underneath it.

### 5.2 Block Creation & Manipulation (L2)
- **Statement Palette (Left Rail at L2)**:
  - *Bindings & Memory*: `Let`, `Set (Assign)`, `Field Set`, `Deref Set`, `Slice / Vec Set`
  - *Control Flow*: `If / Else`, `While`, `Match`, `Return`
  - *Calls & Concurrency*: `Call Statement`, `With Lock`, `Thread Sleep`, `Raw IR Stmt`
- **Add / Nest / Reorder**:
  - Drag from Palette or from any existing block's grip handle into any **drop slot** (before/after any sibling, or inside `THEN`, `ELSE`, `WHILE`, `ARM`, or `WITH_LOCK` bodies). A crisp 2px signal-blue insertion indicator highlights the exact drop target.
  - Every scope body ends with a compact **`+ Add block`** button opening the quick statement picker so keyboard/mouse-click users never have to drag.
  - Hover/focus toolbar on every block: `Move Up (Alt+↑)`, `Move Down (Alt+↓)`, `Duplicate (Ctrl+D)`, `Wrap in IF`, `Wrap in WHILE`, `Delete (Del)`.
- **Inline & Inspector Editing**:
  - Click any pill (variable name, type, condition, expression, return value) to edit inline or in the Right-Rail Block Inspector.
  - Expressions display in clean readable Telos S-expr form (e.g. `(add (var i) (i64 1))`) and accept either Telos S-expr syntax (parsed by `src/model/telos-codec.js` for all common expressions: vars, literals, binary/unary ops, calls, field/deref/borrow, casts, ok/err, slice/vec ops) OR raw Telos IR JSON (`{ "kind": ... }`) for any exotic IR v10 node, with full validation via `telos fmt` on Save.

### 5.3 Lossless Telos IR v10 JSON ↔ Prisma Graph Codec (`src/model/telos-codec.js`)
- **Nested Block Data Model**: Each L2 block has `{ id, kind, summary, collapsed?, fields, children?: { then?, else?, body?, arms?: [{ tag, binding, blocks }] }, rawIr?: object }`.
  - Backward compatibility: `blockly-editor.js` also auto-upgrades flat `{ depth, kind, label }` blocks (such as existing live CDC snapshots or sample datasets) into a nested display tree seamlessly!
- **Round-Trip Guarantee**:
  - When a module is opened via `telos fmt --to json`, every struct, enum, extern, function, contract, and statement preserves its exact IR JSON payload.
  - Editing a specific node/block updates only that node's IR JSON; untouched statements, generics, tests, and advanced IR v10 expressions pass straight through unchanged to `telos fmt --to sexpr`.

---

## 6. Testing & Visual Verification Plan

1. **Node Unit Tests (`tests/graph.test.js`, `tests/telos-codec.test.js`, `tests/studio-bridge.test.js`)**:
   - Multi-select move/delete/duplicate/copy-paste + undo/redo invariants.
   - Nested L2 block tree mutations (`insert`, `reparent` across scopes, `wrap`, `move`, `remove`, cycle guard preventing dropping a block into its own descendant).
   - **Real Stdlib Round-Trip Test**: Load `/home/darkfell/dev/project_telos/stdlib/{telos_bytes,telos_hashmap,telos_btree}.telos` via `telos fmt --to json` → `telosWorkspaceToPrismaGraph` → `prismaGraphToTelosWorkspace` → `telos fmt --to sexpr` → `telos ws verify` and assert **0 diagnostics**!
   - **Bridge Security & API Tests**: `discover`, `new`, `open`, `save`, `verify`, malformed input non-destructive rejection, and `403` on path traversal (`../`).
2. **Playwright Headless Browser E2E & Visual Verification (`tests/browser_verify.mjs`)**:
   - Full human top-down walkthrough without any agent:
     1. Launch `studio-bridge.mjs` against a temp workspace root.
     2. Open Studio → click **New Workspace** → verify L0 canvas renders.
     3. Create a new **Module** via palette/Quick-Add → rename → drill into L1.
     4. Create a **Struct** and **Function** → edit parameters/fields in Inspector → wire edge → drill into L2.
     5. Add a **Let**, a nested **IF / THEN / ELSE**, a **WHILE** loop with invariant/decreases, and **Return** → verify real DOM nesting & scope rails → Save (`Ctrl+S`) → Verify with Z3 → confirm green verified badge → Close Workspace → Reopen and verify full persistence!
   - Capture desktop (`1440×900`) and mobile (`390×844`) screenshots at L0, L1, and L2 nested Blockly and visually inspect them for alignment, contrast, truncation, and accessibility compliance (WCAG 2.2 keyboard navigation & focus).
