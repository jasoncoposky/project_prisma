import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  formatTelosType,
  parseTelosType,
  formatTelosExpr,
  parseTelosExpr,
  telosWorkspaceToPrismaGraph,
  prismaGraphToTelosWorkspace,
  createStarterTelosModule,
} from '../src/model/telos-codec.js';

const TELOS_BIN = process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos';
const STDLIB_DIR = '/home/darkfell/dev/project_telos/stdlib';

test('formatTelosType and parseTelosType round-trip all IR v10 types', () => {
  const cases = [
    'i32',
    'i64',
    'u8',
    'u32',
    'u64',
    'bool',
    'void',
    'str_z',
    { kind: 'slice', elem: 'u8' },
    { kind: 'mut_slice', elem: 'u8' },
    { kind: 'vec', elem: 'u8' },
    { kind: 'ref', elem: { kind: 'struct', name: 'BytesBTree' } },
    { kind: 'mut_ref', elem: { kind: 'vec', elem: 'u8' } },
    { kind: 'result', ok: 'u64', err: 'i32' },
    { kind: 'stack_buf', elem: 'u8', len: 24 },
  ];
  for (const t of cases) {
    const str = formatTelosType(t);
    const back = parseTelosType(str);
    assert.deepEqual(back, t, `type round-trip failed for ${str}`);
  }
});

test('formatTelosExpr and parseTelosExpr round-trip S-expr and raw JSON', () => {
  const exprs = [
    { kind: 'lit_i64', value: 42 },
    { kind: 'lit_bool', value: true },
    { kind: 'var', name: 'count' },
    {
      kind: 'binary',
      op: 'add',
      lhs: { kind: 'var', name: 'a' },
      rhs: { kind: 'lit_i64', value: 1 },
    },
    {
      kind: 'call',
      callee_id: 'fn:helper',
      args: [{ kind: 'var', name: 'x' }, { kind: 'lit_i32', value: 7 }],
    },
    {
      kind: 'field_get',
      base: { kind: 'deref', operand: { kind: 'var', name: 't' } },
      field_name: 'entries',
    },
  ];
  for (const e of exprs) {
    const s = formatTelosExpr(e);
    const back = parseTelosExpr(s);
    assert.deepEqual(back, e, `expr round-trip failed for ${s}`);
  }

  // Raw JSON passthrough
  const exotic = { kind: 'bit_unary', op: 'bit_popcnt', operand: { kind: 'var', name: 'x' } };
  assert.deepEqual(parseTelosExpr(JSON.stringify(exotic)), exotic);
});

test('lossless round-trip of real project_telos/stdlib workspace through telos fmt & Z3 verify', {
  skip: !fs.existsSync(TELOS_BIN) || !fs.existsSync(STDLIB_DIR),
}, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(STDLIB_DIR, 'telos.workspace.json'), 'utf8'));
  const modules = manifest.modules.map((m) => {
    const absPath = path.join(STDLIB_DIR, m.path);
    const jsonText = execFileSync(TELOS_BIN, ['fmt', '--input', absPath, '--to', 'json'], {
      encoding: 'utf8',
    });
    return { name: m.name, relPath: m.path, irJson: JSON.parse(jsonText) };
  });

  // 1. Telos IR JSON -> PrismaGraph
  const graph = telosWorkspaceToPrismaGraph({ dir: STDLIB_DIR, manifest, modules });
  assert.equal(graph.lens, 'telos-workspace');
  const rootMods = graph.getChildren(null);
  assert.equal(rootMods.length, 3);
  assert.ok(graph.getEdgesForScope(null).length >= 2, 'expected import edges between stdlib modules');

  // Verify nested Blockly tree for btree_lower_bound
  const lbNode = Array.from(graph.nodes.values()).find((n) => n.title === 'btree_lower_bound');
  assert.ok(lbNode, 'missing btree_lower_bound function node');
  const lbTree = graph.getBlockTree(lbNode.id);
  const whileBlk = lbTree.find((b) => b.op === 'WHILE');
  assert.ok(whileBlk && whileBlk.slots?.body?.length >= 2, 'WHILE block should have nested body');
  const nestedIf = whileBlk.slots.body.find((b) => b.op === 'IF');
  assert.ok(nestedIf && nestedIf.slots?.then?.length >= 1 && nestedIf.slots?.else?.length >= 1,
    'IF inside WHILE should have nested THEN and ELSE slots');

  // 2. Add a brand-new visually authored function inside telos_bytes
  const bytesMod = rootMods.find((m) => m.title === 'telos_bytes');
  graph.addNode({
    id: `${bytesMod.id}::fn:visual_add`,
    parentId: bytesMod.id,
    level: 1,
    kind: 'function',
    title: 'visual_add',
    props: {
      symbolId: 'fn:visual_add',
      visibility: 'public',
      exportC: false,
      params: [
        { name: 'a', type: 'i64' },
        { name: 'b', type: 'i64' },
      ],
      retType: 'i64',
      effects: [],
      requires: ['(gte (var a) (i64 0))', '(lte (var a) (i64 1000))', '(gte (var b) (i64 0))', '(lte (var b) (i64 1000))'],
      ensures: ['(gte (var result) (i64 0))'],
      decreases: '',
    },
    blocks: [
      {
        id: 'b_ret_sum',
        op: 'RETURN',
        color: '#10b981',
        fields: { value: '(add (var a) (var b))' },
        args: ['(add (var a) (var b))'],
        _dirty: true,
      },
    ],
  });

  // 3. PrismaGraph -> Telos IR JSON -> telos fmt --to sexpr -> temp dir -> telos ws verify!
  const outWs = prismaGraphToTelosWorkspace(graph);
  assert.equal(outWs.modules.length, 3);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-roundtrip-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'telos.workspace.json'),
      JSON.stringify(outWs.manifest, null, 2) + '\n'
    );
    for (const mod of outWs.modules) {
      const sexpr = execFileSync(TELOS_BIN, ['fmt', '--input', '-', '--to', 'sexpr'], {
        input: JSON.stringify(mod.irJson),
        encoding: 'utf8',
      });
      assert.ok(sexpr.includes(`(module "${mod.name}"`));
      fs.writeFileSync(path.join(tmpDir, mod.relPath), sexpr);
    }

    const verifyOut = execFileSync(TELOS_BIN, ['ws', 'verify', '--dir', tmpDir], {
      encoding: 'utf8',
    });
    const jsonStart = verifyOut.indexOf('{');
    const report = JSON.parse(verifyOut.slice(jsonStart));
    assert.equal(report.ok, true, `Z3 verify failed: ${JSON.stringify(report.diagnostics)}`);
    assert.equal(report.diagnostics.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createStarterTelosModule emits valid IR v10 module', {
  skip: !fs.existsSync(TELOS_BIN),
}, () => {
  const ir = createStarterTelosModule('hello_mod');
  const sexpr = execFileSync(TELOS_BIN, ['fmt', '--input', '-', '--to', 'sexpr'], {
    input: JSON.stringify(ir),
    encoding: 'utf8',
  });
  assert.ok(sexpr.includes('(module "hello_mod"'));
  assert.ok(sexpr.includes('fn:main'));
});
