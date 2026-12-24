# Prisma Interactive Studio & Human Authoring UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform `project_prisma` into a complete top-down human authoring workbench (Workspace L0 → Module L1 → Nested Blockly L2) with Workspace New/Open/Save/Verify/Close backed by a zero-dependency Node bridge to `telos fmt`/`telos ws verify` and standalone `.prisma.json` file fallback.

**Architecture:** Modularize `<prisma-canvas>` into focused zero-dependency ESM modules (`graph.js`, `telos-codec.js`, `workspace-io.js`, `blockly-editor.js`, `inspector-panel.js`, `context-menu.js`, `prisma-canvas.js`) and pair it with a zero-dependency Node 20+ HTTP server (`server/studio-bridge.mjs`) that invokes the real `telos` CLI for lossless IR v10 round-tripping and Z3 verification while proxying `/api/cdc/*` SSE from `morphe_cdc_relay`.

**Architecture Diagram:**

```mermaid
graph TD
    subgraph "Browser (project_prisma)"
        S["Studio Shell (demo/studio.html + src/live/studio.js)"]
        PC["<prisma-canvas> (src/components/prisma-canvas.js)"]
        BE["Nested Blockly Editor (src/components/blockly-editor.js)"]
        IP["Interactive Inspector (src/components/inspector-panel.js)"]
        CM["Context Menu & Quick-Add (src/components/context-menu.js)"]
        GM["PrismaGraph Model (src/model/graph.js)"]
        TC["Telos IR v10 Codec (src/model/telos-codec.js)"]
        WIO["Hybrid Workspace I/O (src/model/workspace-io.js)"]

        S --> PC
        S --> WIO
        PC --> BE
        PC --> IP
        PC --> CM
        PC --> GM
        WIO --> TC
        TC --> GM
    end

    subgraph "Local Host Services"
        SB["Studio Bridge (server/studio-bridge.mjs)"]
        TL["telos CLI (fmt / ws verify)"]
        CDC["morphe_cdc_relay (SSE :8090)"]
        FS["Local Telos Workspaces (*.telos + telos.workspace.json)"]

        WIO -->|"/api/workspace/*"| SB
        S -->|"/api/cdc/stream"| SB
        SB --> TL
        SB --> FS
        SB -->|SSE proxy| CDC
    end
```

**Tech Stack:** Native ES2022 Modules, Web Components (Shadow DOM), Node.js 20+ (`node:http`, `node:fs`, `node:child_process`, `node:test`), `telos` CLI (`fmt`, `ws verify`), Headless Chrome (`google-chrome --headless=new`) for E2E/visual verification.

## Global Constraints
- Zero external npm dependencies in `project_prisma` (pure ESM browser code + Node 20+ stdlib only).
- Preserve 100% backward compatibility for standalone `<prisma-canvas>` in [demo/index.html](file:///home/darkfell/dev/project_prisma/demo/index.html) and all 4 built-in lenses (`lithos-pep`, `telos-workspace`, `dendron-active`, `morphe-kvg`).
- All Studio Bridge filesystem operations must reject path traversal (`..` / symlinks outside `--root`) with HTTP `403`.
- Never overwrite `.telos` files on disk if `telos fmt --to sexpr` rejects the edited IR; always write atomically (`tmp` + `rename`).
- Keep `morphe_cdc_relay` running on port `8090`; Studio Bridge defaults to port `4174` and proxies `/api/cdc/*` to `http://127.0.0.1:8090`.
- All existing and new tests (`npm test` and `npm run verify:browser`) must pass with 0 failures before completion.

---

### Task 1: Extend `PrismaGraph` & Lens Factory for Human Authoring (L0/L1/L2)

**Files:**
- Modify: [src/model/graph.js](file:///home/darkfell/dev/project_prisma/src/model/graph.js)
- Modify: [src/lenses/index.js](file:///home/darkfell/dev/project_prisma/src/lenses/index.js)
- Modify: [tests/graph.test.js](file:///home/darkfell/dev/project_prisma/tests/graph.test.js)

**Interfaces:**
- Consumes: Existing `PrismaGraph` (`addNode`, `updateNode`, `removeNode`, `addEdge`, `removeEdge`, `undo`, `redo`).
- Produces:
  - `graph.revision` (monotonic integer incremented on every mutation, undo, redo)
  - `graph.wouldCreateCycle(sourceId, targetId, scopeParentId)` -> `boolean`
  - `graph.moveNodes(moves, { recordHistory })` -> `void` (single undo frame for group drag)
  - `graph.removeNodes(ids, { recordHistory })` -> `number`
  - `graph.duplicateNodes(ids, { offsetX, offsetY, recordHistory })` -> `{ nodes, edges }`
  - `graph.disconnectNode(id, { recordHistory })` -> `number`
  - `graph.updateEdge(id, patch, { recordHistory })` -> `Edge`
  - Nested L2 block tree helpers on `PrismaGraph`:
    - `graph.getBlockTree(nodeId)` -> `BlockNode[]` (auto-upgrades legacy flat `{ depth, op, args }` arrays into tree form for display while preserving `children`)
    - `graph.insertBlock(nodeId, block, target = { parentBlockId: null, slot: 'body', index: -1 }, { recordHistory })` -> `BlockNode`
    - `graph.updateBlock(nodeId, blockId, patch, { recordHistory })` -> `BlockNode`
    - `graph.moveBlock(nodeId, blockId, target = { parentBlockId: null, slot: 'body', index: -1 }, { recordHistory })` -> `boolean` (rejects moving into own descendant!)
    - `graph.wrapBlock(nodeId, blockId, wrapperKind, { recordHistory })` -> `BlockNode` (`'if'` or `'while'`)
    - `graph.duplicateBlock(nodeId, blockId, { recordHistory })` -> `BlockNode`
    - `graph.removeBlock(nodeId, blockId, { recordHistory })` -> `boolean`
  - `lens.createNodeForKind(kind, parentId, level)` on every lens in [src/lenses/index.js](file:///home/darkfell/dev/project_prisma/src/lenses/index.js) (plus `extern` kind on `telos-workspace`).

- [ ] **Step 1: Write failing tests in [tests/graph.test.js](file:///home/darkfell/dev/project_prisma/tests/graph.test.js)**

Add tests covering:
- `revision` increments on mutation, `undo()`, `redo()`.
- `wouldCreateCycle` detects direct & transitive cycles at L0.
- `moveNodes`, `removeNodes`, `duplicateNodes` (verifying internal edges preserved & single undo restores entire batch), `disconnectNode`, `updateEdge`.
- Nested L2 block tree operations: `insertBlock` into root, into `IF.then`, into `IF.else`, into `WHILE.body`; `moveBlock` across scopes; `moveBlock` into own descendant rejected (`false`); `wrapBlock` with `'if'` and `'while'`; `duplicateBlock`; `removeBlock`; `undo()`/`redo()` restores exact tree; legacy flat `{ depth: 0..2, op, args }` auto-upgrades via `getBlockTree()`.
- `telos-workspace` lens `createNodeForKind('module' | 'function' | 'struct' | 'enum' | 'extern', parentId, level)`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: FAIL (`TypeError: graph.moveNodes is not a function`, etc.).

- [ ] **Step 3: Implement `PrismaGraph` extensions in [src/model/graph.js](file:///home/darkfell/dev/project_prisma/src/model/graph.js) and lens helpers in [src/lenses/index.js](file:///home/darkfell/dev/project_prisma/src/lenses/index.js)**

Key implementation details:
- Track `this.revision = 0`, incrementing in `_bumpRevision()` inside every mutator + `undo()`/`redo()`.
- Canonical nested block shape:
  ```js
  {
    id: 'blk_...',
    op: 'IF' | 'WHILE' | 'MATCH' | 'WITH_LOCK' | 'LET' | 'SET' | 'RETURN' | 'CALL' | 'FIELD_SET' | 'DEREF_SET' | 'SLICE_SET' | 'RAW',
    color: '#6366f1',
    args: ['...'],
    fields: { /* structured editable fields: name, type, init, cond, value, invariants, decreases, target, ... */ },
    collapsed: false,
    slots: { then: [], else: [] } | { body: [] } | { arms: [{ id, tag, binding, body: [] }] } | null,
    jsonPath: '$.functions[0].body[2]',
    rawIr: null, // original Telos IR statement JSON for lossless round-trip
  }
  ```
- Implement recursive `walkSlots(blocks, visitor)` and `findBlockLocation(blocks, blockId)` helpers to keep `insertBlock`, `updateBlock`, `moveBlock`, `wrapBlock`, `duplicateBlock`, `removeBlock` clean and concise.
- Implement `upgradeFlatBlocksToTree(blocks)` so flat CDC/sample blocks with `depth` automatically render as nested containers without mutating legacy schemas unless edited.
- Add `extern` kind to `BUILTIN_LENSES['telos-workspace'].nodeKinds` and `createNodeForKind(kind, parentId, level)` on all 4 lenses (updating `telos-workspace` defaults to `ir_version 10`).

- [ ] **Step 4: Run `npm test` to verify all graph & CDC tests pass**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit Task 1**

```bash
cd /home/darkfell/dev/project_prisma && git add src/model/graph.js src/lenses/index.js tests/graph.test.js
git commit -m "feat(model): add multi-select batch ops, nested L2 block tree mutations, and typed node factories"
```

---

### Task 2: Lossless Telos IR v10 ↔ PrismaGraph Codec (`src/model/telos-codec.js`)

**Files:**
- Create: [src/model/telos-codec.js](file:///home/darkfell/dev/project_prisma/src/model/telos-codec.js)
- Modify: [src/index.js](file:///home/darkfell/dev/project_prisma/src/index.js)
- Create: [tests/telos-codec.test.js](file:///home/darkfell/dev/project_prisma/tests/telos-codec.test.js)

**Interfaces:**
- Consumes: `PrismaGraph` from [src/model/graph.js](file:///home/darkfell/dev/project_prisma/src/model/graph.js).
- Produces:
  - `formatTelosType(irType)` -> `string` and `parseTelosType(str)` -> `IrType` (primitives `i32`/`i64`/`u8`/`u32`/`u64`/`f64`/`bool`/`void`/`str_z`, `vec<T>`, `slice<T>`, `mut_slice<T>`, `ref<T>`, `mut_ref<T>`, `box<T>`, `own<T>`, `result<Ok, Err>`, `stack_buf<T, N>`, `struct:Name`, `enum:Name`, `mod::Name`).
  - `formatTelosExpr(irExpr)` -> `string` (concise S-expr like `(add (var i) (i64 1))`) and `parseTelosExpr(str)` -> `IrExpr` (parses S-expr expressions OR raw `{ "kind": ... }` JSON!).
  - `irStmtToBlock(stmt, jsonPath, idGen)` -> `BlockNode` and `blockToIrStmt(block)` -> `IrStmt` (preserves `rawIr` when untouched; rebuilds cleanly when `block._dirty` or created visually).
  - `telosWorkspaceToPrismaGraph({ dir, manifest, modules })` -> `PrismaGraph` (L0 Modules + import edges; L1 Functions, Structs, Enums, Externs + intra/cross-module `CALLS` edges; L2 nested statement trees + contracts/effects/params in `node.props`).
  - `prismaGraphToTelosWorkspace(graph)` -> `{ manifest, modules: [{ name, relPath, irJson }] }`.
  - `createStarterTelosModule(moduleName, fnName = 'main')` -> `IrModuleJson` (valid Z3-verifiable IR v10 starter module).

- [ ] **Step 1: Write failing round-trip tests in [tests/telos-codec.test.js](file:///home/darkfell/dev/project_prisma/tests/telos-codec.test.js)**

Tests to include:
- `formatTelosType` / `parseTelosType` round-trip for primitives, `slice<u8>`, `mut_ref<vec<u8>>`, `result<u64, i32>`, `struct:BytesBTree`, `stack_buf<u8, 24>`.
- `formatTelosExpr` / `parseTelosExpr` round-trip for literals, vars, binary/unary ops, `call`, `field`, `deref`, `borrow`, `borrow_mut`, `cast`, `ok`/`err`, `struct_init`, `vec_len`, `slice_eq`, raw JSON fallback.
- Real stdlib round-trip test using `/home/darkfell/dev/project_telos/build/telos`:
  1. Convert `telos_bytes.telos`, `telos_hashmap.telos`, `telos_btree.telos` via `telos fmt --to json`.
  2. Build `PrismaGraph` via `telosWorkspaceToPrismaGraph`.
  3. Assert L0 has 3 modules + import edges (`telos_hashmap -> telos_bytes`, `telos_btree -> telos_bytes`), L1 has structs & functions with call edges, L2 of `btree_lower_bound` has nested `WHILE -> IF -> THEN/ELSE` blocks.
  4. Edit a function (add a new `let` + `return` function visually via `PrismaGraph`), convert back via `prismaGraphToTelosWorkspace`, emit `.telos` via `telos fmt --to sexpr`, write into a temp dir, and run `telos ws verify` -> assert `ok: true` and `diagnostics.length === 0`!

- [ ] **Step 2: Run test to verify failure**

Run: `cd /home/darkfell/dev/project_prisma && node --test tests/telos-codec.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement [src/model/telos-codec.js](file:///home/darkfell/dev/project_prisma/src/model/telos-codec.js) and export from [src/index.js](file:///home/darkfell/dev/project_prisma/src/index.js)**

Ensure:
- Every statement kind in Telos IR v10 (`let`, `assign`, `if`, `while`, `match`, `return`, `expr`, `field_set`, `deref_set`, `slice_set`, `vec_set`, `vec_clear`, `vec_truncate`, `slice_fill`, `slice_copy`, `slice_store_u16`, `slice_store_be`, `slice_store_le`, `thread_sleep_ns`, `with_lock`, `with_read_lock`, `with_write_lock`) maps cleanly to a visual block with color, label, structured `fields`, recursive `slots`, and `rawIr` passthrough.
- Untouched `tests`, `globals`, `type_params`, `generic` declarations on each module are preserved in `moduleNode.props._rawExtras` so saving never drops non-visual IR sections.

- [ ] **Step 4: Run tests to verify PASS**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS including full Z3 round-trip of all 3 stdlib modules!

- [ ] **Step 5: Commit Task 2**

```bash
cd /home/darkfell/dev/project_prisma && git add src/model/telos-codec.js src/index.js tests/telos-codec.test.js
git commit -m "feat(codec): add lossless Telos IR v10 <-> PrismaGraph bidirectional codec"
```

---

### Task 3: Zero-Dep Node Studio Bridge & Hybrid Workspace I/O

**Files:**
- Create: [server/studio-bridge.mjs](file:///home/darkfell/dev/project_prisma/server/studio-bridge.mjs)
- Create: [src/model/workspace-io.js](file:///home/darkfell/dev/project_prisma/src/model/workspace-io.js)
- Modify: [package.json](file:///home/darkfell/dev/project_prisma/package.json)
- Modify: [src/index.js](file:///home/darkfell/dev/project_prisma/src/index.js)
- Create: [tests/studio-bridge.test.js](file:///home/darkfell/dev/project_prisma/tests/studio-bridge.test.js)

**Interfaces:**
- Consumes: `telos fmt`, `telos ws verify`, `telosWorkspaceToPrismaGraph`, `prismaGraphToTelosWorkspace`.
- Produces:
  - `createStudioBridgeServer({ rootDir, staticDir, telosBin, cdcRelayUrl })` (exported for tests AND runnable via CLI `node server/studio-bridge.mjs --port 4174 --root /home/darkfell/dev --cdc http://127.0.0.1:8090`).
  - HTTP API:
    - `GET /api/studio/health`
    - `GET /api/workspaces/discover`
    - `POST /api/workspace/open`
    - `POST /api/workspace/new`
    - `POST /api/workspace/save`
    - `POST /api/workspace/verify`
    - `GET /api/cdc/*` (streaming SSE proxy to `morphe_cdc_relay`)
  - `WorkspaceSession` in [src/model/workspace-io.js](file:///home/darkfell/dev/project_prisma/src/model/workspace-io.js): `detectBridge()`, `discoverWorkspaces()`, `openLocalWorkspace(dir)`, `createLocalWorkspace({ dir, name, starterModule })`, `saveWorkspace(graph)`, `verifyWorkspace()`, `openBrowserFile()`, `saveBrowserFile(graph, { saveAs })`, `closeWorkspace()`.

- [ ] **Step 1: Write failing tests in [tests/studio-bridge.test.js](file:///home/darkfell/dev/project_prisma/tests/studio-bridge.test.js)**

Tests to include:
- Spin up `createStudioBridgeServer` on ephemeral port `0` with a temp `rootDir`.
- `GET /api/studio/health` returns `200 { ok: true }`.
- Path traversal (`POST /api/workspace/open` with `{ dir: "/etc" }` or `{ dir: "../outside" }`) returns `403`.
- `POST /api/workspace/new` creates a real workspace on disk (`telos.workspace.json` + `main.telos`), `GET /api/workspaces/discover` finds it, `POST /api/workspace/open` returns decoded IR JSON, `POST /api/workspace/verify` returns `ok: true` with Z3 report.
- `POST /api/workspace/save` with valid IR updates disk atomically; `POST /api/workspace/save` with invalid IR returns `ok: false` + diagnostics AND leaves existing `.telos` file on disk untouched!

- [ ] **Step 2: Run test to verify failure**

Run: `cd /home/darkfell/dev/project_prisma && node --test tests/studio-bridge.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement [server/studio-bridge.mjs](file:///home/darkfell/dev/project_prisma/server/studio-bridge.mjs), [src/model/workspace-io.js](file:///home/darkfell/dev/project_prisma/src/model/workspace-io.js), and update [package.json](file:///home/darkfell/dev/project_prisma/package.json)**

Key implementation details:
- Strict `resolveSafeDir(rootDir, inputPath)` using `path.resolve` + `fs.realpathSync` (on existing parent when creating new dir) to block both `..` and symlink escapes.
- In `/api/workspace/save`: run `telos fmt --input - --to sexpr` on EVERY module first in memory; only after ALL modules format cleanly, write temp files (`<file>.tmp.<pid>.<ts>`) and `fs.renameSync` atomically.
- Update `package.json`: `"studio": "node server/studio-bridge.mjs --port 4174 --root .. --cdc http://127.0.0.1:8090"`.

- [ ] **Step 4: Run `npm test` to verify PASS**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit Task 3**

```bash
cd /home/darkfell/dev/project_prisma && git add server/studio-bridge.mjs src/model/workspace-io.js src/index.js package.json tests/studio-bridge.test.js
git commit -m "feat(bridge): add zero-dep Node Studio bridge for local Telos workspaces and hybrid I/O"
```

---

### Task 4: Nested L2 Blockly Editor (`src/components/blockly-editor.js`)

**Files:**
- Create: [src/components/blockly-editor.js](file:///home/darkfell/dev/project_prisma/src/components/blockly-editor.js)
- Create: [tests/blockly-editor.test.js](file:///home/darkfell/dev/project_prisma/tests/blockly-editor.test.js)

**Interfaces:**
- Consumes: `PrismaGraph` block tree API (`getBlockTree`, `insertBlock`, `updateBlock`, `moveBlock`, `wrapBlock`, `duplicateBlock`, `removeBlock`).
- Produces:
  - `BLOCK_PALETTE` (categorized statement templates: Bindings & Memory, Control Flow, Calls & Concurrency)
  - `createBlockTemplate(kind)` -> `BlockNode`
  - `renderBlocklyEditorHtml({ scopeNode, lens, selectedBlockId, diagnostics, readOnly })` -> `string` (Contract & Proof Ribbon + recursive nested C-block DOM with `.cblock`, `.cblock-rail`, `.cblock-children`, `.drop-slot`, collapse chevrons, inline pills, diagnostic banners)
  - `wireBlocklyEditorEvents(container, { graph, scopeNodeId, onSelectBlock, onMutate, onZoomUp, onEditContract })` -> handles collapse toggle, inline pill edits, drag-and-drop reordering/nesting + palette drop, `+ Add block` inline picker, hover/focus toolbar (`↑`, `↓`, `Dup`, `Wrap IF`, `Wrap WHILE`, `Del`), and keyboard shortcuts (`Alt+ArrowUp/Down`, `Delete`, `Ctrl+D`).

- [ ] **Step 1: Write failing unit tests in [tests/blockly-editor.test.js](file:///home/darkfell/dev/project_prisma/tests/blockly-editor.test.js)**

Tests to include:
- `renderBlocklyEditorHtml` renders nested `.cblock-children` inside `.cblock[data-op="WHILE"]` and separate `THEN`/`ELSE` slot containers inside `.cblock[data-op="IF"]` (not flat sibling cards!).
- Collapsed block renders compact summary pill (`data-collapsed="true"`) and omits expanded children DOM.
- Contract & Proof Ribbon renders signature, effects badges, `requires`/`ensures`/`decreases` chips.
- Diagnostic matching `block.jsonPath` attaches `.block-diag-banner` directly on that block.
- `createBlockTemplate` produces valid structured templates for `LET`, `SET`, `IF`, `WHILE`, `MATCH`, `RETURN`, `CALL`, `FIELD_SET`, `SLICE_SET`, `WITH_LOCK`, `RAW`.

- [ ] **Step 2: Run test to verify failure**

Run: `cd /home/darkfell/dev/project_prisma && node --test tests/blockly-editor.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement [src/components/blockly-editor.js](file:///home/darkfell/dev/project_prisma/src/components/blockly-editor.js)**

Ensure crisp visual hierarchy:
- Colored left scope rail (`border-left: 3px solid var(--cblock-accent)`) with subtle tinted gutter (`rgba(..., 0.05)`) and closing foot cap so 3-4 levels of nesting stay effortlessly legible.
- Dragging a block or palette item onto `.drop-slot[data-parent-block][data-slot][data-index]` highlights a 2px glowing drop line and calls `graph.insertBlock` or `graph.moveBlock`.
- Clicking `+ Add block` opens a compact inline statement picker inside that exact scope slot.
- Clicking any inline editable pill (variable name, type, init/cond/value expression) swaps to a live `<input>` that commits on `Enter`/`blur` and cancels on `Escape`.

- [ ] **Step 4: Run `npm test` to verify PASS**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

```bash
cd /home/darkfell/dev/project_prisma && git add src/components/blockly-editor.js tests/blockly-editor.test.js
git commit -m "feat(blockly): add nested C-block scope editor with rails, drag/drop nesting, and contract ribbon"
```

---

### Task 5: Interactive Property Inspector & Context Menu / Quick-Add

**Files:**
- Create: [src/components/inspector-panel.js](file:///home/darkfell/dev/project_prisma/src/components/inspector-panel.js)
- Create: [src/components/context-menu.js](file:///home/darkfell/dev/project_prisma/src/components/context-menu.js)

**Interfaces:**
- Consumes: `PrismaGraph`, `getLens`, `BLOCK_PALETTE`, `createBlockTemplate`.
- Produces:
  - `renderInspectorHtml({ graph, lens, scopeId, selectedNodeIds, selectedEdgeId, selectedBlockId, diagnostics })` -> `string`
  - `wireInspectorEvents(container, { graph, lens, scopeId, selectedNodeIds, selectedEdgeId, selectedBlockId, onMutate, onDrill, onDeleteSelection })`
  - `showContextMenu(root, { x, y, items })` / `closeContextMenu(root)`
  - `showQuickAddPopover(root, { x, y, title, items, onPick })`

- [ ] **Step 1: Implement [src/components/inspector-panel.js](file:///home/darkfell/dev/project_prisma/src/components/inspector-panel.js)**

Must support:
- **Multi-selection summary** (`N nodes selected` → Align / Auto-Layout / Duplicate / Delete batch actions).
- **L0 Telos Module**: Name, IR version, format (`sexpr`/`json`), Imports list (`+ Add Import` dropdown from sibling modules + remove button), Drill Into button.
- **L1 Telos Function**: Name, visibility (`public`/`private`), `export_c` checkbox, **Parameters list** (`+ Add Param`, name + type input + remove), Return type, Effects toggles (`read_mem`, `write_mem`, `alloc`, `io`, `thread`, `ffi`), Contracts (`requires`, `ensures`, `decreases`), Drill Into Blockly button.
- **L1 Telos Struct / Enum**: Name, visibility, **Fields / Variants list** (`+ Add Field`/`+ Add Variant`, name + type + remove).
- **L1 Telos Extern**: C symbol name, params, return type, effects.
- **L2 Statement Block**: Structured inputs matching `block.op` (`name`, `type`, `init`, `cond`, `value`, `invariants`, `decreases`, `callee`, `args`) + collapsible Raw IR JSON editor.
- **Edge Inspector**: Source → Target summary, label input, kind selector (`import`, `call`, `flow`, `data`), Delete Wire button.
- **Generic Lens (LithOS PEP / Dendron / MorpheKVG)**: Title, subtitle, status, and all `lens.inspectorFields`.

- [ ] **Step 2: Implement [src/components/context-menu.js](file:///home/darkfell/dev/project_prisma/src/components/context-menu.js)**

- Searchable Quick-Add popover with keyboard `ArrowUp`/`ArrowDown`/`Enter`/`Escape` navigation and viewport-edge clamping so it never clips offscreen.
- Right-click context menu with keyboard shortcuts displayed right-aligned (`F2`, `Ctrl+D`, `Del`, `Enter`).

- [ ] **Step 3: Run `npm test` to ensure clean ESM syntax**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS.

- [ ] **Step 4: Commit Task 5**

```bash
cd /home/darkfell/dev/project_prisma && git add src/components/inspector-panel.js src/components/context-menu.js
git commit -m "feat(ui): add adaptive L0/L1/L2/Edge property inspector and quick-add context menus"
```

---

### Task 6: Modularize & Upgrade `<prisma-canvas>` for Full Human Interaction

**Files:**
- Modify: [src/components/prisma-canvas.js](file:///home/darkfell/dev/project_prisma/src/components/prisma-canvas.js)
- Modify: [src/index.js](file:///home/darkfell/dev/project_prisma/src/index.js)

**Interfaces:**
- Consumes: `blockly-editor.js`, `inspector-panel.js`, `context-menu.js`, `PrismaGraph`, `getLens`.
- Produces: Upgraded `<prisma-canvas>` public API:
  - `selectedNodeIds` (Set), `selectedEdgeId`, `selectedBlockId`, `toolMode` (`'select' | 'pan'`), `diagnostics` (Map/Array)
  - `setDiagnostics(diags)`, `addNodeOfKind(kind, pos?)`, `addBlockOfKind(kind, target?)`, `openQuickAdd(screenPos?)`, `selectAll()`, `clearSelection()`, `duplicateSelection()`, `deleteSelection()`, `copySelection()`, `pasteSelection()`, `startInlineRename(nodeId)`
  - Events: `prisma-select` (`{ nodeId, nodeIds, edgeId, blockId, scopeId, level }`), `prisma-drill`, `prisma-change` (`{ reason, revision }`), `prisma-connect`, `prisma-inspect-render` (allows Studio's right-rail Inspector tab to stay live-synced!).

- [ ] **Step 1: Upgrade [src/components/prisma-canvas.js](file:///home/darkfell/dev/project_prisma/src/components/prisma-canvas.js)**

Integrate cleanly:
- Replace inline `_renderBlocklyView` and `_renderInspector` with `blockly-editor.js` and `inspector-panel.js` + complete CSS for nested C-blocks, scope rails, drop-slots, marquee selection rectangle, magnetic port halos, context menu, and quick-add popover.
- Add **Select (`V`) / Pan (`H`)** toolbar toggle, **Marquee box-select** (`Shift+Drag` or Select-mode left-drag on canvas), **`Space+Drag` / Middle-Mouse pan**, **multi-select group drag** with 16px grid snap (`Alt` disables snap).
- Add **Magnetic port snapping** (24px radius, emerald valid / rose invalid + cycle-check tooltip) AND **Smart Wire Drop-to-Create** when releasing a dragged wire on empty canvas!
- Add **Canvas HTML5 drop target** so dragging a node card from Studio's left Palette drops a typed node at exact graph coordinates!
- Add **Inline Rename (`F2` or double-click node title)**, **Right-click context menu** (canvas, node, edge), and full keyboard shortcut handler (`Ctrl+K`/`A`, `Ctrl+D`, `Ctrl+C`/`V`, `Ctrl+Z`/`Y`, `Del`/`Backspace`, `F2`, `L`, `F`, `V`, `H`, `Enter`, `Escape`) — safely ignored whenever focus is inside an `<input>`/`<textarea>`/`<select>`.
- Keep `demo/index.html` working out-of-the-box with built-in Inspector when `hide-inspector` is NOT set.

- [ ] **Step 2: Export new helpers in [src/index.js](file:///home/darkfell/dev/project_prisma/src/index.js) and run `npm test`**

Run: `cd /home/darkfell/dev/project_prisma && npm test`
Expected: PASS.

- [ ] **Step 3: Commit Task 6**

```bash
cd /home/darkfell/dev/project_prisma && git add src/components/prisma-canvas.js src/index.js
git commit -m "feat(canvas): integrate nested Blockly editor, multi-select, marquee, smart wiring, and quick-add"
```

---

### Task 7: Studio Shell Overhaul, Workspace Dialogs, E2E & Visual Verification

**Files:**
- Modify: [demo/studio.html](file:///home/darkfell/dev/project_prisma/demo/studio.html)
- Modify: [src/live/studio.css](file:///home/darkfell/dev/project_prisma/src/live/studio.css)
- Modify: [src/live/studio.js](file:///home/darkfell/dev/project_prisma/src/live/studio.js)
- Modify: [tests/browser_verify.mjs](file:///home/darkfell/dev/project_prisma/tests/browser_verify.mjs)

**Interfaces:**
- Consumes: `WorkspaceSession` (`workspace-io.js`), `<prisma-canvas>`, `BLOCK_PALETTE`, `renderInspectorHtml`/`wireInspectorEvents`, `PrismaCdcClient`.
- Produces: Complete human-first Prisma Live Studio web app with Workspace New/Open/Save/Verify/Close, Welcome State, Left Outline + Draggable Palette, Tabbed Right Rail (Inspector + Live CDC & Diagnostics), and compact CDC popover.

- [ ] **Step 1: Upgrade [demo/studio.html](file:///home/darkfell/dev/project_prisma/demo/studio.html) and [src/live/studio.css](file:///home/darkfell/dev/project_prisma/src/live/studio.css)**

Key UX polish (guided by WCAG 2.2 AA contrast & clean visual hierarchy):
- **Header**: Brand lockup + Active Workspace Pill (name + amber `• Unsaved` badge) + `New` / `Open` / `Save` / `Verify` / `Close` buttons + Lens selector + compact `Live CDC` status pill opening a clean dropdown popover (containing SSE URL, Connect/Disconnect, Pause, Simulate Swarm, Load Sample).
- **Left Rail (collapsible)**:
  - Top section: **Context-Sensitive Palette** (shows draggable L0 Module cards, L1 Function/Struct/Enum/Extern cards, or L2 Blockly Statement cards depending on current zoom level — supports both drag-to-canvas and click-to-add!).
  - Bottom section (growing): **Hierarchical Workspace Outline** (Modules expandable to show Functions/Structs/Enums with proof status dots and `+` quick-add buttons).
- **Center**: `<prisma-canvas id="studioCanvas" lens="telos-workspace" hide-inspector>` + **Welcome / Empty State Overlay** when no workspace is open (`New Workspace`, `Open Local Workspace`, `Open .prisma.json`, `Load Sample`).
- **Right Rail (collapsible, tabbed)**:
  - **Tab 1: Inspector** (default active tab — mounts `renderInspectorHtml` / `wireInspectorEvents` synced with `<prisma-canvas>` selection & edits!).
  - **Tab 2: Diagnostics & Live CDC** (shows Z3 verification report/errors with click-to-jump to offending module/fn/block, plus Swarm Agents & Live MorpheKVG CDC stream + decoded envelope).
- **Accessible Native `<dialog>` Modals**: New Workspace modal, Open Workspace modal (auto-discovered local workspaces list + manual path + `.prisma.json` file button), and Unsaved Changes confirmation modal (`Save`, `Discard`, `Cancel`).

- [ ] **Step 2: Implement Studio controller in [src/live/studio.js](file:///home/darkfell/dev/project_prisma/src/live/studio.js)**

- Auto-detect Studio Bridge on startup (`session.detectBridge()`): if bridge is reachable, show `Local Bridge` badge and enable real `.telos` New/Open/Save/Verify; otherwise operate seamlessly in Standalone Browser mode (`.prisma.json`).
- Wire `Ctrl+S` (Save), `Ctrl+O` (Open), `Ctrl+Shift+N` (New), `Ctrl+Shift+V` (Verify), `Ctrl+W` (Close — button & shortcut), `beforeunload` dirty guard.
- Keep `?simulate=1` and live MorpheKVG CDC SSE working seamlessly (when CDC streams a workspace reset or delta, it updates the Outline, Telemetry, and Inspector live).
- When opening a real workspace via bridge, also support URL query `?open=<dir>` so automated E2E tests and CLI deep links can open any local workspace directly!

- [ ] **Step 3: Upgrade [tests/browser_verify.mjs](file:///home/darkfell/dev/project_prisma/tests/browser_verify.mjs) & Run Full Test + Visual Verification**

Verify both:
1. All existing standalone `demo/index.html` + `?simulate=1` Studio scenarios continue to pass.
2. Live **Studio Bridge E2E test**: start `studio-bridge.mjs` pointing at `/home/darkfell/dev/project_telos/stdlib`, open `http://127.0.0.1:<port>/demo/studio.html?open=/home/darkfell/dev/project_telos/stdlib`, verify DOM renders `telos_bytes`, `telos_hashmap`, `telos_btree`, verify L1 drill into `telos_btree`, verify L2 drill into `fn:btree_lower_bound` renders nested `.cblock[data-op="WHILE"]` containing `.cblock[data-op="IF"]` with `.cblock-rail` and Contract Ribbon, AND capture desktop (`1440×900`) & mobile (`390×844`) screenshots at:
   - Welcome / Empty state
   - L0 Stdlib Workspace (with Palette + Outline + Inspector)
   - L1 `telos_btree` Module (with Structs, Functions, Call edges, Function Inspector)
   - L2 `btree_lower_bound` Nested Blockly C-blocks (with continuous scope rails & Contract/Proof Ribbon)
3. Visually inspect the generated PNG screenshots using `read_file` to verify alignment, readability, scope indentation, and zero overflow/clipping.

Run:
```bash
cd /home/darkfell/dev/project_prisma && npm test && npm run verify:browser
```
Expected: 100% unit tests PASS + 100% browser DOM & screenshot checks PASS.

- [ ] **Step 4: Commit Task 7 & Update Live Studio Process**

```bash
cd /home/darkfell/dev/project_prisma && git add demo/studio.html src/live/studio.css src/live/studio.js tests/browser_verify.mjs
git commit -m "feat(studio): add workspace lifecycle, palette, outline, tabbed inspector, and E2E verification"
```

---

## Self-Review Checklist
- [x] **Spec coverage**: Every requirement in [2026-12-24-prisma-interactive-studio-design.md](file:///home/darkfell/dev/project_prisma/docs/superpowers/specs/2026-12-24-prisma-interactive-studio-design.md) maps to Tasks 1–7 (Workspace New/Open/Save/Verify/Close + standalone `.prisma.json` fallback, Bridge `--root` security + atomic non-destructive save, L0/L1 4-way node creation + multi-select/marquee/group drag/magnetic ports/smart drop-to-create/context menu/quick-add, Interactive Inspector, L2 nested C-block editor with scope rails/collapsible blocks/drag-drop/contract ribbon/Z3 diagnostics, lossless IR v10 round-trip on real `stdlib/`, and browser visual E2E verification).
- [x] **No placeholders**: Every file, exported symbol, endpoint, and test expectation is concrete and consistent.
- [x] **Type/interface consistency**: `PrismaGraph` methods, `telos-codec.js` exports, `studio-bridge.mjs` HTTP routes, and `<prisma-canvas>` events align cleanly across all 7 tasks.
