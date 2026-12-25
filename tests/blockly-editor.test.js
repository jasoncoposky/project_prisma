import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCK_PALETTE,
  createBlockTemplate,
  renderBlocklyEditorHtml,
} from '../src/components/blockly-editor.js';
import { getLens } from '../src/lenses/index.js';

test('BLOCK_PALETTE and createBlockTemplate create valid structured statements', () => {
  assert.ok(BLOCK_PALETTE.length >= 3, 'expected categorized statement palette');
  const ops = ['LET', 'SET', 'IF', 'WHILE', 'MATCH', 'RETURN', 'CALL', 'FIELD_SET', 'SLICE_SET', 'WITH_LOCK', 'RAW'];
  for (const op of ops) {
    const b = createBlockTemplate(op);
    assert.ok(b.id, `missing id for ${op}`);
    assert.equal(b.op, op);
    assert.ok(b.color, `missing color for ${op}`);
  }
  const ifBlk = createBlockTemplate('IF');
  assert.ok(Array.isArray(ifBlk.slots.then) && Array.isArray(ifBlk.slots.else));
  const whBlk = createBlockTemplate('WHILE');
  assert.ok(Array.isArray(whBlk.slots.body));
});

test('renderBlocklyEditorHtml renders true nested C-blocks, scope rails, contract ribbon, and diagnostics', () => {
  const scopeNode = {
    id: 'mod:bt::fn:lower_bound',
    title: 'btree_lower_bound',
    subtitle: '(t: ref<BytesBTree>, key: slice<u8>) -> i64',
    status: 'VERIFIED',
    props: {
      visibility: 'public',
      params: [
        { name: 't', type: 'ref<struct:BytesBTree>' },
        { name: 'key', type: 'slice<u8>' },
      ],
      retType: 'i64',
      effects: ['read_mem'],
      requires: ['(gte (slice_len (var key)) (i64 0))'],
      ensures: ['(gte (var result) (i64 0))'],
      decreases: '',
    },
    blocks: [
      {
        id: 'b_while',
        op: 'WHILE',
        color: '#06b6d4',
        fields: { cond: '(lt (var lo) (var hi))', invariants: ['(gte (var lo) (i64 0))'], decreases: '(var steps)' },
        args: ['(lt (var lo) (var hi))'],
        jsonPath: '$.functions[0].body[0]',
        slots: {
          body: [
            {
              id: 'b_if',
              op: 'IF',
              color: '#6366f1',
              fields: { cond: '(lt (var c) (i32 0))' },
              args: ['(lt (var c) (i32 0))'],
              jsonPath: '$.functions[0].body[0].body[0]',
              slots: {
                then: [
                  { id: 'b_set1', op: 'SET', color: '#0ea5e9', fields: { name: 'lo', value: '(add (var mid) (i64 1))' }, args: ['lo', '= (add (var mid) (i64 1))'], jsonPath: '$.functions[0].body[0].body[0].then_body[0]' },
                ],
                else: [
                  { id: 'b_set2', op: 'SET', color: '#0ea5e9', fields: { name: 'hi', value: '(var mid)' }, args: ['hi', '= (var mid)'], jsonPath: '$.functions[0].body[0].body[0].else_body[0]' },
                ],
              },
            },
          ],
        },
      },
    ],
  };

  const html = renderBlocklyEditorHtml({
    scopeNode,
    lens: getLens('telos-workspace'),
    selectedBlockId: 'b_if',
    diagnostics: [
      { code: 'LoopTermination', json_path: '$.functions[0].body[0]', message: 'Could not prove decreases' },
    ],
  });

  // Contract & Proof Ribbon
  assert.ok(html.includes('contract-ribbon'), 'missing contract-ribbon');
  assert.ok(html.includes('read_mem'), 'missing effect chip');
  assert.ok(html.includes('ensures'), 'missing ensures chip');

  // True nested C-block DOM structure (IF nested inside WHILE's .cblock-children!)
  assert.ok(html.includes('data-block-id="b_while"'), 'missing WHILE container');
  assert.ok(html.includes('cblock-rail'), 'missing continuous scope rail');
  assert.ok(html.includes('cblock-children'), 'missing nested child scope container');
  assert.ok(html.includes('data-slot="then"') && html.includes('data-slot="else"'), 'missing THEN and ELSE slots');
  assert.ok(html.includes('LoopTermination'), 'missing inline Z3 diagnostic banner on matching json_path');

  // Collapsed container omits expanded body and renders summary pill
  scopeNode.blocks[0].collapsed = true;
  const collapsedHtml = renderBlocklyEditorHtml({
    scopeNode,
    lens: getLens('telos-workspace'),
    selectedBlockId: null,
    diagnostics: [],
  });
  assert.ok(collapsedHtml.includes('data-collapsed="true"'));
  assert.ok(!collapsedHtml.includes('data-block-id="b_set1"'), 'collapsed body should hide nested children');
});

test('renderBlocklyEditorHtml renders nested visual expression reporter blocks for single-return functions (e.g. fn:is_valid_id)', () => {
  const scopeNode = {
    id: 'mod:morphekvg_labels::fn:is_valid_id',
    title: 'morphekvg_labels_is_valid_id',
    subtitle: '(label_id: u32) -> bool',
    status: 'LOADED',
    props: {
      visibility: 'public',
      params: [{ name: 'label_id', type: 'u32' }],
      retType: 'bool',
      effects: [],
      requires: [],
      ensures: [],
    },
    blocks: [
      {
        id: 'b_ret',
        op: 'RETURN',
        color: '#10b981',
        fields: { value: '(and (gte (var label_id) (u32 1)) (lte (var label_id) (u32 65535)))' },
        args: ['(and (gte (var label_id) (u32 1)) (lte (var label_id) (u32 65535)))'],
        rawIr: {
          kind: 'return',
          value: {
            kind: 'binary',
            op: 'and',
            lhs: {
              kind: 'binary',
              op: 'gte',
              lhs: { kind: 'var', name: 'label_id' },
              rhs: { kind: 'lit_u32', value: 1 },
            },
            rhs: {
              kind: 'binary',
              op: 'lte',
              lhs: { kind: 'var', name: 'label_id' },
              rhs: { kind: 'lit_u32', value: 65535 },
            },
          },
        },
      },
    ],
  };

  const visualHtml = renderBlocklyEditorHtml({
    scopeNode,
    lens: getLens('telos-workspace'),
    exprMode: 'visual',
  });
  assert.ok(visualHtml.includes('blk-expr-slot'), 'missing visual expression slot');
  assert.ok(visualHtml.includes('bx-logic'), 'missing logic reporter block');
  assert.ok(visualHtml.includes('bx-cmp'), 'missing comparison reporter block');
  assert.ok(visualHtml.includes('bx-var'), 'missing variable reporter block');
  assert.ok(visualHtml.includes('bx-lit'), 'missing literal reporter block');
  assert.ok(visualHtml.includes('>AND<'), 'missing AND operator chip');
  assert.ok(visualHtml.includes('>≥<') && visualHtml.includes('>≤<'), 'missing math comparison glyphs');
  assert.ok(visualHtml.includes('data-blockly-expr-mode="visual"'), 'missing visual/sexpr mode toggle');

  const sexprHtml = renderBlocklyEditorHtml({
    scopeNode,
    lens: getLens('telos-workspace'),
    exprMode: 'sexpr',
  });
  assert.ok(!sexprHtml.includes('bx-logic'), 'sexpr mode should not render visual reporter blocks');
  assert.ok(sexprHtml.includes('(and (gte (var label_id) (u32 1)) (lte (var label_id) (u32 65535)))'));
});
