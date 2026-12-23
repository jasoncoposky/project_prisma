# Project Prisma (`<prisma-canvas>`)

**Standalone, zero-dependency ESM Multi-Lens Web Component for hierarchical graph visualization and visual programming across the Morphe · Lithos · Dendron · Telos ecosystem.**

Project Prisma renders and manipulates graphs across **three semantic zoom levels**, blending **AVS Express boxes-and-lines** at the architecture level, **typed flow cards** at the module/group level, and **Blockly-style structured AST blocks** at the leaf rule/function level—all inside an encapsulated Shadow DOM Web Component that drops into any web app with zero bundler or framework lock-in.

---

## Built-In Lenses

| Lens ID | Level 0 (`boxes-and-lines`) | Level 1 (`flow-cards`) | Level 2 (`blockly-ast`) |
| :--- | :--- | :--- | :--- |
| **`lithos-pep`** | Policy Sets & Policy Groups (`deny-overrides`, `permit-overrides`, `first-applicable`) | Rule Evaluation Pipeline & Obligations | Structured Rule Predicate AST (`ALL_OF`, `MATCH_ATTR`, `RETURN_EFFECT`) |
| **`telos-workspace`** | Multi-Module Telos DAG (e.g., Morphe 8-module Waves 1–4) | Verified Functions, Generics `<T>` & Z3 Contracts | Verified CFG / Contract Blocks (`REQUIRES`, `WHILE_INV`, `SLICE_COPY`, `ENSURES`) |
| **`dendron-active`** | Active Object Mesh & Lock-Free Ring Channels | Mailbox Ports & Zero-Copy Lenses | Handler State Machine & Lens Projections |
| **`morphe-kvg`** | Federated Sharded Property Graph Topology | Vertex Neighborhood | Zero-Copy Morphe Binary Field Layout |

---

## Quick Start (Zero Build Step)

### 1. Drop Into Any HTML Page or Web App

```html
<script type="module" src="./src/index.js"></script>

<prisma-canvas id="editor" lens="lithos-pep" style="height: 640px;"></prisma-canvas>

<script type="module">
  import { SAMPLE_DATASETS } from './src/index.js';
  const canvas = document.getElementById('editor');
  canvas.setGraph(SAMPLE_DATASETS['lithos-pep']);

  canvas.addEventListener('prisma-change', (e) => {
    console.log('Graph mutated:', e.detail.reason, e.detail.graph);
  });
  canvas.addEventListener('prisma-drill', (e) => {
    console.log('Semantic zoom level:', e.detail.level, e.detail.scopeId);
  });
</script>
```

### 2. Run the Standalone Demo & Verification Suites

```bash
npm test              # Node native unit tests (PrismaGraph, layout, undo/redo, lenses)
npm run verify:browser # Headless Chrome DOM + visual screenshot suite (desktop & mobile)
npm run demo          # Serves standalone demo at http://localhost:4173
```

---

## Programmatic API & Events

### Methods on `<prisma-canvas>`
- `setGraph(graphOrJson)` — Load a canonical `PrismaGraph` JSON object or instance.
- `exportGraph()` — Export the current canonical JSON graph (lossless round-trip).
- `setLens(lensId, { loadSample })` — Switch active lens (built-in or registered via `registerLens(...)`).
- `drillInto(nodeId | null)` / `zoomUp()` — Navigate hierarchical semantic zoom levels.
- `setZoom(scale)` / `zoomToFit()` — Control viewport zoom & auto-framing.

### Standard DOM `CustomEvent`s (`bubbles: true, composed: true`)
- `prisma-select`: `{ nodeId, node }`
- `prisma-drill`: `{ scopeId, level, breadcrumbs }`
- `prisma-change`: `{ reason, graph, ... }`
- `prisma-connect`: `{ edge }`
- `prisma-lens-change`: `{ lens, lensMeta }`

---

## Ecosystem Architecture

| Component | Legacy / Repo Name | Role in the Stack |
| :--- | :--- | :--- |
| **Morphe** | `lite3-cpp` | Telos-verified, zero-copy mutable B-tree binary format |
| **MorpheKV** | `L3KV` | Persistent geo-distributed key-value store with direct WAL |
| **MorpheKVG** | `l3kvg` | Federated sharded property graph mesh |
| **Dendron** | `project_dendron` | Zero-allocation active-data compute substrate & Active Objects |
| **Insight** | `project_insight` | Generalized code indexer, CFG/DFG/SDG static analysis & C++ migration bridge |
| **Lithos** | `project_lithos` | Split-plane data management control plane & PEP policy sets |
| **Telos** | `project_telos` | Proof-carrying AST-to-LLVM 18 synthesis compiler & Z3 verifier |
| **Prisma** | `project_prisma` | Standalone ESM multi-lens `<prisma-canvas>` Web Component (this repo) |
