# Prisma Interactive Studio — User Guide

This guide covers every visual element, badge, boundary stub, wire style, navigation gesture, keyboard shortcut, and authoring workflow in **Prisma Interactive Studio** (`demo/studio.html` + `server/studio-bridge.mjs`).

---

## 1. Sample Mode vs. Local Disk Workspaces

When Prisma Studio launches at `http://<host>:4174/demo/studio.html`, the mode badge next to the workspace name in the top bar shows what you are looking at:

| Mode Tag | Source | Save to Disk | Verify with Z3 |
| :--- | :--- | :---: | :---: |
| **`Sample`** | Built-in in-memory showcase dataset (modeled on Morphe Waves 1–4, LithOS PEP, Dendron, or MorpheKVG) | Downloads JSON | Disabled *(no disk `.telos` workspace)* |
| **`Local Telos`** | Real `.telos` workspace directory opened or created via `studio-bridge.mjs` (e.g., `morphe_telos`, `conveyor_telos`, `telos_stdlib`) | Lossless write to `.telos` + `telos.workspace.json` | Enabled — runs real `telos ws verify` |
| **`Browser JSON`** | Standalone `.prisma.json` file loaded in the browser | Downloads `.prisma.json` | Disabled |
| **`Live CDC`** | Live event stream from `morphe_cdc_relay` | Read/inspect live agent mutations | Triggered by agent/CLI |

> **Why is `Verify Z3` greyed out on startup?**
> On first load without `?open=<dir>`, Studio displays the in-memory `Sample` dataset. Click **Open** (`Ctrl+O`) and select one of the discovered local Telos workspaces (such as `morphe_telos`, `conveyor_telos`, or `telos_stdlib`)—or click **New** (`Ctrl+Shift+N`) to create one—and **Verify Z3** activates immediately.

---

## 2. Three Semantic Zoom Levels

Prisma organizes every Telos workspace into three drillable levels:

1. **Level 0 — Workspace Architecture (`boxes-and-lines`)**
   - Each card is a `.telos` module declared in `telos.workspace.json`.
   - Edges represent module `(import ...)` dependencies flowing left-to-right from dependencies to dependents.
   - Double-click any module card (or click **`Drill ↘`** or press `Enter`) to enter Level 1.
2. **Level 1 — Module Internals (`flow-cards`)**
   - Shows every `function`, `generic_fn`, `struct`, `enum`, `extern` (C-FFI binding), and `global` inside the module.
   - Edges show internal `CALLS` and `TYPE` relationships, flanked by synthetic cross-module and C-ABI boundary stubs (see Section 4).
   - Double-click any `function` / `generic_fn` card (or click **`Drill ↘`**) to enter Level 2.
3. **Level 2 — Nested Blockly AST (`blockly-ast`)**
   - Displays the function's **Contract & Proof Ribbon** (`params`, `ret`, `effects`, `requires`, `ensures`, `decreases`) pinned above a structured statement editor.
   - Compound control-flow statements (**`IF` / `THEN` / `ELSE`**, **`WHILE`** with invariants & decreases, **`MATCH` / `ARM`**, **`WITH_LOCK` / `WITH_RLOCK` / `WITH_WLOCK`**) render as indented C-blocks with continuous colored scope rails.
   - Click any inline expression pill to edit it directly, drag blocks by their `⋮⋮` handle to reorder or move across scopes, or click **`+ Add block`** inside any scope.

---

## 3. Badges & Status Legend

Every card header displays a **status badge** on the top right and **metadata chips** along the bottom:

### Status Badges (Top Right of Card)

| Badge | Where It Appears | Meaning |
| :--- | :--- | :--- |
| **`LOADED`** | Modules & functions opened from disk | Parsed cleanly from `.telos` source on disk; Z3 verification has not been run yet in this Studio session. Click **Verify Z3** (`Ctrl+Shift+V`) to prove it. |
| **`VERIFIED`** / **`PROVEN`** | Modules & functions | Passed `telos ws verify` with zero typecheck, borrow, concurrency, or Z3 verification-condition failures. |
| **`ERROR`** | Modules & functions | Failed `telos ws verify`; open the **Live / Diagnostics** tab in the right dock and click any diagnostic to jump directly to the failing function and block. |
| **`PUBLIC`** | `struct`, `enum`, `global` | Declared `(vis public)` — other modules in the workspace may import and reference this symbol. |
| **`PRIVATE`** | `struct`, `enum`, `global` | Declared `(vis private)` — visible only within its defining module. |
| **`EXT`** | Dashed cross-module stub cards (L1 left/right edges) | Synthetic boundary reference to a function or type defined in **another module**. Click the card to jump straight to that symbol in its home module (`JUMP ↗`). |
| **`C-ABI`** | Dashed **`C-ABI Host (extern "C")`** stub card | Synthetic boundary node representing external C/C++/OS callers entering this module's exported C-ABI functions. |
| **`FFI`** | `extern` declaration cards | External C library function binding (`(extern ...)`), linked via `-l`/`-L`/`--pkg-config` or `manifest.build.link_*`. |

### Common Footer Chips
- **`EXPORT_C`** — Function is marked `(export_c true)` and exported in the generated C11/C++20 `.h` header and static/shared library ABI.
- **`PURE`** / **`READ_MEM`** / **`WRITE_MEM`** / **`ALLOC`** / **`LOCK`** / **`THREAD`** / **`FFI`** — Telos effect capabilities enforced transitively by `TelosTypeChecker`.
- **`REPR C`** — Struct uses C-compatible field layout (`(repr c)`) for direct FFI interop.
- **`GENERIC <T>`** — Polymorphic function/struct monomorphized at compile time with zero runtime overhead.
- **`JUMP ↗`** — Indicates a clickable cross-module boundary stub that navigates to the referenced symbol's module.

---

## 4. Synthetic Boundary Stubs (`C-ABI Host` & `EXT`)

When you drill into a Level-1 module, Prisma automatically synthesizes **dashed boundary cards** on the left and right edges so no legitimate entry point or cross-module call looks orphaned:

- **Left Edge — `C-ABI Host (extern "C")`**:
  - Appears automatically whenever a module exports `(export_c true)` functions that have no internal or cross-module Telos caller (for example, `morphe_set_entry` / `morphe_erase_key` in `morphe_btree_write`, `conveyor_write` in `conveyor_api`, or `main`).
  - Visually represents the external C/C++ caller, FFI host, or OS entry point invoking those public library symbols.
- **Left Edge — Incoming `EXT` Stubs (`caller in <mod>` / `type in <mod>`)**:
  - Functions in *other* Telos modules that call into this module, or imported types (`struct`/`enum`) referenced by this module.
- **Right Edge — Outgoing `EXT` Stubs (`in <mod>`)**:
  - Functions in *other* Telos modules called by functions in this module.

> **Note:** Synthetic boundary stubs are visual navigation aids only—they are never written to `.telos` files and do not create extra symbols in the compiler.

---

## 5. Wire / Edge Styles

| Wire Appearance | Meaning |
| :--- | :--- |
| **Solid slate / accent line** | L0 module `(import ...)` dependency or generic flow edge |
| **Solid indigo line (`CALLS`)** | Internal function-to-function call within the current module |
| **Solid cyan line (`TYPE`)** | Struct/enum type reference used by a function signature or body |
| **Dashed slate line** | Cross-module boundary call or type reference connected to an `EXT` stub |
| **Dashed amber line** | Public C-ABI entry edge from `C-ABI Host (extern "C")` into an `(export_c true)` function, or **`SHADOW`** dry-run policy binding in `lithos-pep` |
| **Solid green line (`ENFORCING`)** | Active fail-closed PolicySet → PolicyGroup binding in `lithos-pep` (click label to toggle `ENFORCING ↔ SHADOW`) |

---

## 6. Mouse, Trackpad & Keyboard Controls

### Canvas Navigation (L0 & L1)
| Action | Control |
| :--- | :--- |
| **Pan canvas** | **Left-drag** on empty canvas (default `Pan` mode), **Middle-drag**, or **`Space` + drag** |
| **Zoom (cursor-centered)** | **Mouse wheel** / trackpad scroll |
| **Zoom to fit** | **`F`** or click **Fit** |
| **Auto-layout (left-to-right DAG)** | **`L`** or click **Layout** |
| **Select node / edge** | **Left-click** node card or wire |
| **Multi-select toggle** | **`Shift` + click** nodes |
| **Marquee box select** | **`Shift` + drag** on empty canvas, or switch toolbar to **Select (`V`)** |
| **Switch Pan / Box Select mode** | **`H`** (Pan) · **`V`** (Select) |
| **Deselect** | Plain left-click on empty canvas, or **`Esc`** |

### Hierarchical Drill-Down & History
| Action | Control |
| :--- | :--- |
| **Drill into module / function** | **Double-click** card body, click **`Drill ↘`**, select + **`Enter`**, or click in the left **Workspace Outline** |
| **Go to previous screen** | **Browser Back / Forward** buttons (also mouse side buttons, `Alt+←` / `Alt+→`, trackpad swipe) |
| **Go up one hierarchy level** | Click **`← Back`** next to breadcrumbs, click any **breadcrumb**, or press **`Esc`** (when nothing is selected) |
| **Jump across modules** | Click any dashed **`EXT`** (`JUMP ↗`) boundary stub |

### Editing & Workspace Shortcuts
| Action | Control |
| :--- | :--- |
| **Inline rename node** | **Double-click** the node title or select + **`F2`** |
| **Quick-Add node** | **`Ctrl/Cmd + K`**, **double-click** empty canvas, or click **`+ Add`** |
| **Context menu (Add / Drill / Rename / Disconnect / Delete)** | **Right-click** empty canvas, node card, or wire |
| **Wire two ports** | **Drag** from an output port (right dot) to an input port (left dot); dropping on empty space opens Quick-Add & auto-wires |
| **Add node from palette** | **Drag** an item from the left **Palette** onto the canvas, or click it |
| **Duplicate / Copy / Paste** | **`Ctrl/Cmd + D`** · **`Ctrl/Cmd + C`** · **`Ctrl/Cmd + V`** |
| **Delete selection** | **`Delete`** or **`Backspace`** |
| **Undo / Redo** | **`Ctrl/Cmd + Z`** · **`Ctrl/Cmd + Y`** (or **`Ctrl/Cmd + Shift + Z`**) |
| **New / Open / Save / Verify Z3** | **`Ctrl/Cmd + Shift + N`** · **`Ctrl/Cmd + O`** · **`Ctrl/Cmd + S`** · **`Ctrl/Cmd + Shift + V`** |

---

## 7. Top-Down Authoring Workflow (Human or Agent)

1. **Create or Open a Local Workspace**: Click **New** (`Ctrl+Shift+N`) or **Open** (`Ctrl+O`) and pick a workspace directory under the bridge root.
2. **Design Architecture at L0**: Drag **Module** cards onto the canvas, rename them (`F2`), and drag wires from output ports to input ports to create `(import ...)` dependencies (circular imports are blocked live with a red snap tooltip).
3. **Define Module Contracts & Symbols at L1**: Double-click a module to drill in; add `Function`, `Struct`, `Enum`, `Extern`, or `Global` nodes from the palette; edit parameters, return types, visibility (`public`/`private`), `(export_c true)`, and effects in the right **Inspector**.
4. **Author Verified Logic at L2**: Double-click a function to open the nested Blockly editor; add `requires`/`ensures` clauses in the Inspector/ribbon, drag `LET`, `IF`, `WHILE` (with `invariant` + `decreases`), `MATCH`, `SET`, `CALL`, and `RETURN` blocks into place, and click pills to edit expressions inline.
5. **Save & Verify with Z3**: Press `Ctrl+S` to write canonical `.telos` S-expressions losslessly to disk, then press `Ctrl+Shift+V` (**Verify Z3**) to run `telos ws verify`. Green `VERIFIED` badges confirm zero VCs failed; any diagnostic appears in the **Live / Diagnostics** tab and jumps directly to the offending block when clicked.

---

## 8. Live Agent CDC Streaming (`morphe_cdc_relay`)

Click the **Offline / Live** pill in the top right to open the **Live MorpheKVG CDC Stream** popover:
- Enter your `morphe_cdc_relay` SSE URL (defaults to `/api/cdc/stream`, proxied automatically by `studio-bridge.mjs --cdc http://127.0.0.1:8090`).
- Click **Connect stream** to watch AI agents create modules, patch functions, and update verification badges in real time with green live-highlight pulses (without polluting your local undo stack).
- Click **Simulate swarm** to replay the built-in 8-step Telos agent swarm session offline.
