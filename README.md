<p align="center">
  <img src="prisma-logo.jpg" alt="Project Prisma — Standalone Zero-Dependency ESM Multi-Lens Web Component &amp; Interactive Studio" width="100%" />
</p>

# Project Prisma (`<prisma-canvas>` & Interactive Studio)

**Standalone, zero-dependency ESM Multi-Lens Visual Programming Workbench & `<prisma-canvas>` Web Component for the Morphe · Lithos · Dendron · Telos ecosystem.**

Project Prisma lets **humans and AI agents** visually author, inspect, verify, and build software top-down across **three semantic zoom levels**—blending **AVS Express boxes-and-lines** at the workspace/architecture level (`L0`), **typed flow cards** at the module/group level (`L1`), and **Blockly-style nested C-block structured ASTs** at the function/rule level (`L2`)—all inside a zero-bundler, zero-framework ESM codebase.

---

## Interactive Studio Workbench (`demo/studio.html` + `server/studio-bridge.mjs`)

> **Full User Documentation:** See **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)** for the complete visual notation guide (badges, synthetic boundary stubs, wire colors, mouse/keyboard shortcuts, and top-down authoring walkthrough) or click **`? Legend`** inside Prisma Studio's top bar.

Prisma Studio provides a full human-in-the-loop visual IDE backed directly by real `.telos` files on disk, the `telos` Z3 verifier/compiler CLI, and live MorpheKVG CDC event streams:

### Visual Notation & Quick Controls
- **Status & Visibility Badges**:
  - **`LOADED`** — Parsed from `.telos` on disk; click **Verify Z3** (`Ctrl+Shift+V`) to prove (`VERIFIED` / `ERROR`). *(Note: **Verify Z3** is disabled in in-memory `Sample` mode; click **Open** (`Ctrl+O`) to open a real local workspace such as `morphe_telos`, `conveyor_telos`, or `telos_stdlib`.)*
  - **`PUBLIC`** / **`PRIVATE`** — Telos visibility (`(vis public|private)`) on `struct`, `enum`, and `global` declarations.
  - **`EXT`** (`JUMP ↗`) — Dashed cross-module boundary stub (incoming caller/type on left, outgoing callee on right); click to jump straight to that symbol in its home module.
  - **`C-ABI Host (extern "C")`** (`C-ABI`) — Synthetic dashed left-edge stub wired to `(export_c true)` public library/binary entry points that have no internal Telos caller.
- **Navigation & Editing**:
  - **Left-drag** empty canvas to **pan** (default); **`Shift` + drag** or press **`V`** for marquee box select; **wheel** to zoom; **`F`** to fit; **`L`** to auto-layout.
  - **Double-click** a card (or click **`Drill ↘`**) to drill `L0 → L1 → L2`; use **Browser Back/Forward**, the top-bar **`← Back`** button, breadcrumbs, or **`Esc`** to step back.

### Top-Down Authoring Across 3 Semantic Zoom Levels
- **Level 0 (`boxes-and-lines` — Workspace Architecture)**: Create/rename/delete Telos modules (`telos.workspace.json`), wire `(import ...)` dependency edges directly port-to-port, toggle visibility/metadata, and arrange with multi-select, marquee box selection, snap-to-grid, and auto-layout.
- **Level 1 (`flow-cards` — Module Internals)**: Create and wire `fn`, `struct`, `enum`, `extern`, and `global` declarations inside a module; drag from `out` to `in` ports to inspect/wire call and data-flow edges; see live Z3 proof badges (`Verified`, `Failed`, `Draft`) on every symbol card.
- **Level 2 (`blockly-ast` — Nested C-Block Function Editor)**: Author and edit structured Telos AST statements with **true visual scope indentation**:
  - Compound C-blocks (`IF`, `ELSE`, `WHILE`, `MATCH`, `ARM`, `WITH_LOCK`, `WITH_RLOCK`, `WITH_WLOCK`) render vertical spine rails with nested indented statement slots.
  - Inline-editable contract headers (`REQUIRES`, `ENSURES`, `INVARIANT`, `DECREASES`), `LET`, `SET`, `CALL`, `EXPR`, `RET`, and drop-target insertion indicators for dragging new blocks from the palette or reordering existing statements.
  - Clicking **Edit Source** or switching to the **Raw `.telos`** tab displays lossless S-expression output generated in real time by [`src/model/telos-codec.js`](src/model/telos-codec.js).

### Workspace Lifecycle & Local Bridge (`server/studio-bridge.mjs`)
- **Zero-dependency Node.js HTTP server** bridging the browser Studio to local disk workspaces, `telos` CLI verification/builds, and `morphe_cdc_relay` SSE streams.
- **Welcome Modal & File Operations**: Open any discovered workspace (`telos.workspace.json`), create a brand-new workspace from scratch, add new `.telos` modules, **Save** (losslessly round-tripping graph edits back to `.telos` + `telos.workspace.json`), **Save As**, **Close**, **Verify** (runs real `telos ws verify` with Z3 diagnostics mapped directly onto affected modules/functions), and **Build** (`telos ws build`).
- **Studio Shell Panels**:
  - **Left Dock**: Context-sensitive **Draggable Palette** (auto-switches between L0 Modules, L1 Declarations, and L2 Statement Blocks) + hierarchical **Workspace Outline Tree** with search & click-to-drill navigation.
  - **Center Canvas**: `<prisma-canvas>` with breadcrumb bar, multi-select (`Shift+Click` / marquee drag), context menus (right-click canvas or node), quick-add (`N`), duplicate (`Ctrl/Cmd+D`), delete (`Backspace`/`Delete`), undo/redo (`Ctrl/Cmd+Z` / `Shift+Z`), and zoom-to-fit.
  - **Right Dock**: Tabbed **Inspector** (adaptive L0/L1/L2/Edge property editor), **Audit** (Workspace Contract Audit & **Trusted Computing Base Assumptions** inspector with strength filters, amber/slate `TCB: N` badges, expandable direct/transitive TCB closure, and contract-pinning test synthesis), **Diagnostics** (clickable Z3/typecheck errors that drill straight to the offending function), **Live CDC** (real-time MorpheKVG/agent delta feed), and **Raw `.telos`** S-expression viewer.

#### Bridge HTTP API (`server/studio-bridge.mjs`)

| Method & Path | Description |
| :--- | :--- |
| `GET /api/studio/health` | Bridge health, workspace root, `telos` binary status, and CDC relay upstream |
| `GET /api/workspaces/discover` | Discover all directories containing `telos.workspace.json` under `--root` |
| `POST /api/workspace/open` | Load a workspace directory into a canonical `PrismaGraph` (via `telos-codec.js`) |
| `POST /api/workspace/new` | Scaffold a new Telos workspace directory + initial `.telos` module |
| `POST /api/workspace/save` | Losslessly serialize modified modules & manifest back to `.telos` files on disk |
| `POST /api/workspace/verify` | Execute `telos ws verify` on the workspace and return structured Z3/borrow/typecheck diagnostics |
| `POST /api/explain` | Execute `telos explain --json` on a module/function, returning contract strength, examples/rejections, and direct/transitive TCB assumptions |
| `POST /api/explain/workspace` | Execute `telos ws explain --json` across the entire workspace, returning per-module contract audit rollups and TCB footprint counts |
| `POST /api/pin-test` | Persist a Z3-synthesized witness or rejection case as a pinned Telos unit test |
| `GET /api/cdc/*` | Proxy SSE & replay endpoints from `morphe_cdc_relay` for live agent mutations |

---

## Built-In Lenses

| Lens ID | Level 0 (`boxes-and-lines`) | Level 1 (`flow-cards`) | Level 2 (`blockly-ast`) |
| :--- | :--- | :--- | :--- |
| **`telos-workspace`** | Multi-Module Telos DAG (`telos.workspace.json`, e.g., Telos `stdlib/`, Morphe, `libconveyor`) | Verified Functions, Structs, Externs, Generics `<T>` & Z3 Contracts | Nested C-Block Verified AST (`REQUIRES`, `IF`/`ELSE`, `WHILE`/`INVARIANT`/`DECREASES`, `MATCH`, `WITH_LOCK`, `ENSURES`) |
| **`lithos-pep`** | Policy Sets & Policy Groups (`deny-overrides`, `permit-overrides`, `first-applicable`) | Rule Evaluation Pipeline & Obligations | Structured Rule Predicate AST (`ALL_OF`, `MATCH_ATTR`, `RETURN_EFFECT`) |
| **`dendron-active`** | Active Object Mesh & Lock-Free Ring Channels | Mailbox Ports & Zero-Copy Lenses | Handler State Machine & Lens Projections |
| **`morphe-kvg`** | Federated Sharded Property Graph Topology | Vertex Neighborhood | Zero-Copy Morphe Binary Field Layout |

---

## Quick Start (Zero Build Step)

### 1. Launch Prisma Interactive Studio (Local Authoring + Live Z3 Verification)

```bash
node server/studio-bridge.mjs \
  --host 0.0.0.0 \
  --port 4174 \
  --root /path/to/your/workspaces \
  --telos-bin /path/to/project_telos/build/telos \
  --cdc http://127.0.0.1:8090
```

Or via npm script:

```bash
npm run studio
```

Then open `http://localhost:4174/demo/studio.html`.

### 2. Stream Real-Time MorpheKVG / Telos Agent Deltas (`morphe_cdc_relay`)

Launch `morphe_cdc_relay` (from `l3kvg`) pointing at a MorpheKVG or MorpheKV `ZMQ_PUB` CDC endpoint:

```bash
./l3kvg/build/morphe_cdc_relay \
  --sub-bind tcp://127.0.0.1:5558 \
  --host 0.0.0.0 \
  --port 8090 \
  --static /path/to/project_prisma
```

Pass `--cdc http://127.0.0.1:8090` to `studio-bridge.mjs` (or append `?simulate=1` in the browser to replay the built-in 8-step Telos agent swarm CDC demo offline).

### 3. Embed `<prisma-canvas>` Standalone in Any Web App

```html
<script type="module" src="./src/index.js"></script>

<prisma-canvas id="editor" lens="telos-workspace" style="height: 640px;"></prisma-canvas>

<script type="module">
  import { SAMPLE_DATASETS } from './src/index.js';
  const canvas = document.getElementById('editor');
  canvas.setGraph(SAMPLE_DATASETS['telos-workspace']);

  canvas.addEventListener('prisma-change', (e) => {
    console.log('Graph mutated:', e.detail.reason, e.detail.graph);
  });
  canvas.addEventListener('prisma-drill', (e) => {
    console.log('Semantic zoom level:', e.detail.level, e.detail.scopeId);
  });
</script>
```

---

## Testing & Verification

```bash
npm test               # 35 Node native unit tests (PrismaGraph batch/L2 tree ops, lossless telos-codec + real stdlib Z3 round-trip, Studio Bridge API, Workspace Audit & TCB rollup/rendering, layout, undo/redo, live CDC)
npm run verify:browser # 14 Headless Chrome DOM + visual screenshot verification checks (Welcome, real Telos stdlib L0/L1/L2 nested Blockly, Studio desktop & mobile, Lithos PEP)
npm run demo           # Serves standalone <prisma-canvas> demo at http://localhost:4173/demo/
```

---

## Programmatic API & Module Exports

Package entry points (`package.json` `exports`):
- `@morphe/prisma` (`./src/index.js`) — `<prisma-canvas>` Web Component, `PrismaGraph`, lenses, datasets, and live CDC helpers.
- `@morphe/prisma/model` (`./src/model/graph.js`) — `PrismaGraph` with atomic `batch(label, fn)` undo grouping, multi-node moves/deletes, and recursive L2 block tree CRUD (`addBlock`, `updateBlock`, `moveBlock`, `removeBlock`).
- `@morphe/prisma/codec` (`./src/model/telos-codec.js`) — Lossless `.telos` S-expression parser & emitter (`parseTelosModule`, `emitTelosModule`, `workspaceToPrismaGraph`, `prismaGraphToWorkspaceFiles`) supporting nested statements, contracts, imports, structs, enums, globals, externs, and comments/formatting preservation.
- `@morphe/prisma/workspace-io` (`./src/model/workspace-io.js`) — Client-side workspace lifecycle controller (`WorkspaceController`) coordinating bridge REST calls, dirty tracking, verification diagnostics, and offline fallback.
- `@morphe/prisma/lenses` (`./src/lenses/index.js`) — Built-in lenses and `registerLens(...)`.
- `@morphe/prisma/live` (`./src/live/cdc-client.js`) — Zero-dependency `PrismaCdcClient` SSE client, headless `applyCdcEventToGraph(...)`, and `createSwarmReplayEvents()`.

### Methods on `<prisma-canvas>`
- `setGraph(graphOrJson)` / `exportGraph()` — Load or export canonical `PrismaGraph` JSON.
- `setLens(lensId, { loadSample })` — Switch active lens (built-in or custom).
- `drillInto(nodeId | null)` / `zoomUp()` — Navigate `L0 <-> L1 <-> L2` semantic zoom levels.
- `setZoom(scale)` / `zoomToFit()` — Viewport zoom & auto-framing.
- `setInspectorOpen(bool)` (or `hide-inspector` attribute) — Toggle built-in inspector.
- `highlightNode(nodeId, durationMs)` — Pulse a node touched by live CDC (respects `prefers-reduced-motion`).
- `applyCdcEvent(ev, opts)` — Apply live MorpheKVG/MorpheKV CDC deltas (`node_put`, `node_del`, `edge_put`, `edge_del`, `kv_put`) without polluting user undo history.

### Standard DOM `CustomEvent`s (`bubbles: true, composed: true`)
- `prisma-select`: `{ nodeId, node, selectedIds }`
- `prisma-drill`: `{ scopeId, level, breadcrumbs }`
- `prisma-change`: `{ reason, graph, ... }`
- `prisma-cdc`: `{ event, result, graph }`
- `prisma-connect`: `{ edge }`
- `prisma-lens-change`: `{ lens, lensMeta }`

---

## Ecosystem Architecture

| Component | Legacy / Repo Name | Role in the Stack |
| :--- | :--- | :--- |
| **Morphe** | `lite3-cpp` | Telos-verified, zero-copy mutable B-tree binary format |
| **MorpheKV** | `L3KV` | Persistent geo-distributed key-value store with direct WAL & ZMQ CDC bus |
| **MorpheKVG** | `l3kvg` | Federated sharded property graph mesh & `morphe_cdc_relay` ZMQ-to-SSE bridge |
| **Dendron** | `project_dendron` | Zero-allocation active-data compute substrate & Active Objects |
| **Insight** | `project_insight` | Generalized code indexer, CFG/DFG/SDG static analysis & C++ migration bridge |
| **Lithos** | `project_lithos` | Split-plane data management control plane & PEP policy sets |
| **Telos** | `project_telos` (`v1.0.0 GA`) | Proof-carrying AST-to-LLVM 18 synthesis compiler, Z3 verifier & verified `stdlib/` |
| **Conveyor** | `libconveyor` (`main`, C++ on `cpp`) | 100% pure-Telos zero-copy async I/O buffering runtime (9 Z3-verified modules, 11/11 CTests) |
| **Prisma** | `project_prisma` | Standalone ESM multi-lens `<prisma-canvas>` & Interactive Studio (this repo) |
