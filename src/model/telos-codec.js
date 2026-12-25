/**
 * Lossless bidirectional codec between Telos IR v10 JSON (`telos fmt --to json`)
 * + `telos.workspace.json` and the hierarchical `PrismaGraph` model.
 *
 * Zero external dependencies. Untouched IR statements, generics, globals, and tests
 * pass through intact via `rawIr` / `_rawExtras` so human visual edits never lose
 * compiler metadata or advanced IR v10 constructs.
 */

import { PrismaGraph, genBlockId } from './graph.js';

function deepClone(v) {
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
}

// ============================================================================
// Type formatting & parsing (Telos IR v10 JSON <-> concise readable string)
// ============================================================================

const PRIMITIVE_TYPES = new Set([
  'i8', 'i16', 'i32', 'i64',
  'u8', 'u16', 'u32', 'u64',
  'f32', 'f64', 'bool', 'void', 'str_z', 'never',
]);

export function formatTelosType(t) {
  if (t == null) return 'void';
  if (typeof t === 'string') return t;
  if (typeof t !== 'object') return String(t);
  switch (t.kind) {
    case 'slice': return `slice<${formatTelosType(t.elem)}>`;
    case 'mut_slice': return `mut_slice<${formatTelosType(t.elem)}>`;
    case 'vec': return `vec<${formatTelosType(t.elem)}>`;
    case 'ref': return `ref<${formatTelosType(t.elem)}>`;
    case 'mut_ref': return `mut_ref<${formatTelosType(t.elem)}>`;
    case 'box': return `box<${formatTelosType(t.elem)}>`;
    case 'own': return `own<${formatTelosType(t.elem)}>`;
    case 'arc': return `arc<${formatTelosType(t.elem)}>`;
    case 'mutex': return `mutex<${formatTelosType(t.elem)}>`;
    case 'rwlock': return `rwlock<${formatTelosType(t.elem)}>`;
    case 'atomic': return `atomic<${formatTelosType(t.elem)}>`;
    case 'buf': return `buf<${formatTelosType(t.elem)}>`;
    case 'stack_buf': return `stack_buf<${formatTelosType(t.elem)}, ${t.len}>`;
    case 'result': return `result<${formatTelosType(t.ok)}, ${formatTelosType(t.err)}>`;
    case 'struct': return `struct:${t.name}`;
    case 'enum': return `enum:${t.name}`;
    case 'type_param': return t.name;
    default: return JSON.stringify(t);
  }
}

function splitTopLevelCommas(str) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < str.length; ++i) {
    const ch = str[i];
    if (ch === '<' || ch === '(' || ch === '[') ++depth;
    else if (ch === '>' || ch === ')' || ch === ']') --depth;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parseTelosType(raw) {
  if (raw && typeof raw === 'object') return deepClone(raw);
  const s = String(raw ?? '').trim();
  if (!s) return 'void';
  if (s.startsWith('{')) return JSON.parse(s);
  if (PRIMITIVE_TYPES.has(s)) return s;
  if (s.startsWith('struct:')) return { kind: 'struct', name: s.slice(7).trim() };
  if (s.startsWith('enum:')) return { kind: 'enum', name: s.slice(5).trim() };

  const lt = s.indexOf('<');
  if (lt > 0 && s.endsWith('>')) {
    const head = s.slice(0, lt).trim();
    const inner = s.slice(lt + 1, -1).trim();
    const args = splitTopLevelCommas(inner);
    if (
      ['slice', 'mut_slice', 'vec', 'ref', 'mut_ref', 'box', 'own', 'arc', 'mutex', 'rwlock', 'atomic', 'buf'].includes(head) &&
      args.length === 1
    ) {
      return { kind: head, elem: parseTelosType(args[0]) };
    }
    if (head === 'result' && args.length === 2) {
      return { kind: 'result', ok: parseTelosType(args[0]), err: parseTelosType(args[1]) };
    }
    if (head === 'stack_buf' && args.length === 2) {
      return { kind: 'stack_buf', elem: parseTelosType(args[0]), len: Number.parseInt(args[1], 10) || 0 };
    }
  }
  return { kind: 'struct', name: s };
}

// ============================================================================
// Expression formatting & S-expr / JSON parsing
// ============================================================================

const BINARY_OP_SEXPR = {
  add: 'add', sub: 'sub', mul: 'mul', div: 'div', rem: '%',
  eq: 'eq', neq: 'neq', lt: 'lt', lte: 'lte', gt: 'gt', gte: 'gte',
  and: 'and', or: 'or',
  bit_and: '&', bit_or: '|', bit_xor: '^', shl: '<<', shr: '>>',
};

const SEXPR_TO_BINARY_OP = {
  add: 'add', sub: 'sub', mul: 'mul', div: 'div', '%': 'rem', rem: 'rem',
  eq: 'eq', neq: 'neq', lt: 'lt', lte: 'lte', gt: 'gt', gte: 'gte',
  and: 'and', or: 'or',
  '&': 'bit_and', bit_and: 'bit_and', '|': 'bit_or', bit_or: 'bit_or',
  '^': 'bit_xor', bit_xor: 'bit_xor', '<<': 'shl', shl: 'shl', '>>': 'shr', shr: 'shr',
};

const UNARY_OPS = new Set(['neg', 'not', 'bit_not', 'bit_ctz', 'bit_clz', 'bit_popcnt', 'bit_bswap']);

export function formatTelosExpr(e) {
  if (e == null) return '';
  if (typeof e === 'string') return e;
  switch (e.kind) {
    case 'lit_bool': return `(bool ${e.value ? 'true' : 'false'})`;
    case 'lit_i32': return `(i32 ${e.value})`;
    case 'lit_i64': return `(i64 ${e.value})`;
    case 'lit_u32': return `(u32 ${e.value})`;
    case 'lit_u64': return `(u64 ${e.value})`;
    case 'lit_f64': return `(f64 ${e.value})`;
    case 'lit_str_z': return `(str_z ${JSON.stringify(e.value ?? '')})`;
    case 'var': return `(var ${e.name})`;
    case 'unary': return `(${e.op} ${formatTelosExpr(e.operand)})`;
    case 'binary': {
      const head = BINARY_OP_SEXPR[e.op] || e.op;
      return `(${head} ${formatTelosExpr(e.lhs)} ${formatTelosExpr(e.rhs)})`;
    }
    case 'call': {
      const args = (e.args || []).map(formatTelosExpr);
      return args.length
        ? `(call ${JSON.stringify(e.callee_id)} ${args.join(' ')})`
        : `(call ${JSON.stringify(e.callee_id)})`;
    }
    case 'field_get': return `(field ${formatTelosExpr(e.base)} ${e.field_name})`;
    case 'deref': return `(deref ${formatTelosExpr(e.operand)})`;
    case 'borrow': return `(borrow ${e.var_name})`;
    case 'borrow_mut': return `(borrow_mut ${e.var_name})`;
    case 'cast': return `(cast ${formatTelosType(e.target_type)} ${formatTelosExpr(e.operand)})`;
    case 'bitcast': return `(bitcast ${formatTelosType(e.target_type)} ${formatTelosExpr(e.operand)})`;
    case 'ok': return `(ok ${formatTelosType(e.ok_type)} ${formatTelosType(e.err_type)} ${formatTelosExpr(e.value)})`;
    case 'err': return `(err ${formatTelosType(e.ok_type)} ${formatTelosType(e.err_type)} ${formatTelosExpr(e.value)})`;
    case 'slice_len': return `(slice_len ${formatTelosExpr(e.slice)})`;
    case 'slice_index': return `(slice_index ${formatTelosExpr(e.slice)} ${formatTelosExpr(e.index)})`;
    case 'slice_load_u16':
      return `(${e.big_endian ? 'slice_load_u16_be' : 'slice_load_u16_le'} ${formatTelosExpr(e.slice)} ${formatTelosExpr(e.offset)})`;
    case 'slice_load_le':
      return `(slice_load_${formatTelosType(e.target_type)}_le ${formatTelosExpr(e.slice)} ${formatTelosExpr(e.offset)})`;
    case 'slice_load_be':
      return `(slice_load_${formatTelosType(e.target_type)}_be ${formatTelosExpr(e.slice)} ${formatTelosExpr(e.offset)})`;
    case 'slice_eq': return `(slice_eq ${formatTelosExpr(e.a)} ${formatTelosExpr(e.b)})`;
    case 'slice_cmp': return `(slice_cmp ${formatTelosExpr(e.a)} ${formatTelosExpr(e.b)})`;
    case 'strz_as_slice': return `(strz_as_slice ${formatTelosExpr(e.str)})`;
    case 'vec_len': return `(vec_len ${formatTelosExpr(e.vec)})`;
    case 'vec_as_slice': return `(vec_as_slice ${formatTelosExpr(e.vec)})`;
    case 'vec_borrow': return `(vec_borrow ${formatTelosExpr(e.vec)} ${formatTelosExpr(e.index)})`;
    case 'vec_new': return `(vec_new ${formatTelosType(e.elem_type)})`;
    case 'struct_init': {
      const vals = (e.field_values || []).map(formatTelosExpr);
      return vals.length
        ? `(struct_init ${JSON.stringify(e.type_name)} ${vals.join(' ')})`
        : `(struct_init ${JSON.stringify(e.type_name)})`;
    }
    default: return JSON.stringify(e);
  }
}

function tokenizeSexpr(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { ++i; continue; }
    if (ch === '(' || ch === ')') { tokens.push(ch); ++i; continue; }
    if (ch === '"') {
      let j = i + 1;
      let val = '';
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) {
          const esc = src[j + 1];
          val += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
          j += 2;
        } else {
          val += src[j++];
        }
      }
      tokens.push({ str: val });
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < src.length && !/[\s()]/.test(src[j])) ++j;
    tokens.push(src.slice(i, j));
    i = j;
  }
  return tokens;
}

function parseSexprNode(tokens, pos) {
  const tok = tokens[pos.i++];
  if (tok === '(') {
    const list = [];
    while (pos.i < tokens.length && tokens[pos.i] !== ')') {
      list.push(parseSexprNode(tokens, pos));
    }
    if (tokens[pos.i] === ')') pos.i++;
    return list;
  }
  return tok;
}

function atomStr(node) {
  if (node && typeof node === 'object' && 'str' in node) return node.str;
  return String(node ?? '');
}

function sexprAstToIrExpr(node) {
  if (!Array.isArray(node)) {
    if (node && typeof node === 'object' && 'str' in node) {
      return { kind: 'lit_str_z', value: node.str };
    }
    const s = String(node ?? '').trim();
    if (s === 'true' || s === 'false') return { kind: 'lit_bool', value: s === 'true' };
    if (/^-?\d+$/.test(s)) return { kind: 'lit_i64', value: Number(s) };
    return { kind: 'var', name: s };
  }
  if (node.length === 0) return { kind: 'lit_i64', value: 0 };
  const head = atomStr(node[0]);
  if (head === 'bool') return { kind: 'lit_bool', value: atomStr(node[1]) === 'true' };
  if (head === 'i32') return { kind: 'lit_i32', value: Number(atomStr(node[1])) };
  if (head === 'i64') return { kind: 'lit_i64', value: Number(atomStr(node[1])) };
  if (head === 'u32') return { kind: 'lit_u32', value: Number(atomStr(node[1])) };
  if (head === 'u64') return { kind: 'lit_u64', value: Number(atomStr(node[1])) };
  if (head === 'f64') return { kind: 'lit_f64', value: Number(atomStr(node[1])) };
  if (head === 'str_z') return { kind: 'lit_str_z', value: atomStr(node[1]) };
  if (head === 'var') return { kind: 'var', name: atomStr(node[1]) };
  if (head === 'borrow') return { kind: 'borrow', var_name: atomStr(node[1]) };
  if (head === 'borrow_mut') return { kind: 'borrow_mut', var_name: atomStr(node[1]) };
  if (head === 'deref') return { kind: 'deref', operand: sexprAstToIrExpr(node[1]) };
  if (head === 'field') return { kind: 'field_get', base: sexprAstToIrExpr(node[1]), field_name: atomStr(node[2]) };
  if (head === 'cast') return { kind: 'cast', target_type: parseTelosType(atomStr(node[1])), operand: sexprAstToIrExpr(node[2]) };
  if (head === 'bitcast') return { kind: 'bitcast', target_type: parseTelosType(atomStr(node[1])), operand: sexprAstToIrExpr(node[2]) };
  if (head === 'slice_load_u16_le' || head === 'slice_load_u16_be') {
    return { kind: 'slice_load_u16', big_endian: head.endsWith('_be'), slice: sexprAstToIrExpr(node[1]), offset: sexprAstToIrExpr(node[2]) };
  }
  if (/^slice_load_(u32|u64|i32|i64|f32|f64)_(le|be)$/.test(head)) {
    const [, ty, end] = head.match(/^slice_load_([^_]+)_(le|be)$/);
    return { kind: end === 'be' ? 'slice_load_be' : 'slice_load_le', target_type: ty, slice: sexprAstToIrExpr(node[1]), offset: sexprAstToIrExpr(node[2]) };
  }
  if (head === 'ok' || head === 'err') {
    return {
      kind: head,
      ok_type: parseTelosType(atomStr(node[1])),
      err_type: parseTelosType(atomStr(node[2])),
      value: sexprAstToIrExpr(node[3]),
    };
  }
  if (head === 'call') {
    return {
      kind: 'call',
      callee_id: atomStr(node[1]),
      args: node.slice(2).map(sexprAstToIrExpr),
    };
  }
  if (head === 'struct_init') {
    return {
      kind: 'struct_init',
      type_name: atomStr(node[1]),
      field_values: node.slice(2).map(sexprAstToIrExpr),
    };
  }
  if (head === 'slice_len') return { kind: 'slice_len', slice: sexprAstToIrExpr(node[1]) };
  if (head === 'slice_index') return { kind: 'slice_index', slice: sexprAstToIrExpr(node[1]), index: sexprAstToIrExpr(node[2]) };
  if (head === 'slice_eq') return { kind: 'slice_eq', a: sexprAstToIrExpr(node[1]), b: sexprAstToIrExpr(node[2]) };
  if (head === 'slice_cmp') return { kind: 'slice_cmp', a: sexprAstToIrExpr(node[1]), b: sexprAstToIrExpr(node[2]) };
  if (head === 'strz_as_slice') return { kind: 'strz_as_slice', str: sexprAstToIrExpr(node[1]) };
  if (head === 'vec_len') return { kind: 'vec_len', vec: sexprAstToIrExpr(node[1]) };
  if (head === 'vec_as_slice') return { kind: 'vec_as_slice', vec: sexprAstToIrExpr(node[1]) };
  if (head === 'vec_borrow') return { kind: 'vec_borrow', vec: sexprAstToIrExpr(node[1]), index: sexprAstToIrExpr(node[2]) };
  if (head === 'vec_new') return { kind: 'vec_new', elem_type: parseTelosType(atomStr(node[1])) };
  if (UNARY_OPS.has(head)) return { kind: 'unary', op: head, operand: sexprAstToIrExpr(node[1]) };
  if (SEXPR_TO_BINARY_OP[head]) {
    return {
      kind: 'binary',
      op: SEXPR_TO_BINARY_OP[head],
      lhs: sexprAstToIrExpr(node[1]),
      rhs: sexprAstToIrExpr(node[2]),
    };
  }
  throw new Error(`Unsupported S-expr expression head '${head}' (use raw JSON {...} for exotic IR nodes)`);
}

export function parseTelosExpr(raw) {
  if (raw && typeof raw === 'object') return deepClone(raw);
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (s.startsWith('{')) return JSON.parse(s);
  const tokens = tokenizeSexpr(s);
  if (tokens.length === 0) return null;
  const ast = parseSexprNode(tokens, { i: 0 });
  return sexprAstToIrExpr(ast);
}

// ============================================================================
// Statement <-> Nested Blockly Block conversion
// ============================================================================

const STMT_COLORS = {
  LET: '#38bdf8',
  SET: '#0ea5e9',
  IF: '#6366f1',
  WHILE: '#06b6d4',
  MATCH: '#a855f7',
  RETURN: '#10b981',
  CALL: '#f59e0b',
  FIELD_SET: '#14b8a6',
  DEREF_SET: '#14b8a6',
  SLICE_SET: '#ec4899',
  SLICE_STORE: '#ec4899',
  SLICE_COPY: '#ec4899',
  VEC_SET: '#ec4899',
  WITH_LOCK: '#f59e0b',
  RAW: '#64748b',
};

export function irStmtToBlock(stmt, jsonPath = '', idPrefix = 'blk') {
  const id = genBlockId(idPrefix);
  if (!stmt || typeof stmt !== 'object') {
    return { id, op: 'RAW', color: STMT_COLORS.RAW, args: ['<empty>'], fields: { rawJson: '{}' }, slots: null, jsonPath, rawIr: stmt };
  }
  switch (stmt.kind) {
    case 'let': {
      const tStr = formatTelosType(stmt.type);
      const initStr = formatTelosExpr(stmt.init);
      return {
        id, op: 'LET', color: STMT_COLORS.LET,
        args: [`${stmt.name} : ${tStr}`, `= ${initStr}`],
        fields: { name: stmt.name, type: tStr, init: initStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'assign': {
      const vStr = formatTelosExpr(stmt.value);
      return {
        id, op: 'SET', color: STMT_COLORS.SET,
        args: [stmt.name, `= ${vStr}`],
        fields: { name: stmt.name, value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'if': {
      const cStr = formatTelosExpr(stmt.cond);
      return {
        id, op: 'IF', color: STMT_COLORS.IF,
        args: [cStr],
        fields: { cond: cStr },
        slots: {
          then: (stmt.then_body || []).map((s, i) => irStmtToBlock(s, `${jsonPath}.then_body[${i}]`, 't')),
          else: (stmt.else_body || []).map((s, i) => irStmtToBlock(s, `${jsonPath}.else_body[${i}]`, 'e')),
        },
        jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'while': {
      const cStr = formatTelosExpr(stmt.cond);
      const invs = (stmt.invariants || []).map(formatTelosExpr);
      const dec = stmt.decreases ? formatTelosExpr(stmt.decreases) : '';
      return {
        id, op: 'WHILE', color: STMT_COLORS.WHILE,
        args: [cStr, ...(dec ? [`decreases ${dec}`] : [])],
        fields: { cond: cStr, invariants: invs, decreases: dec },
        slots: {
          body: (stmt.body || []).map((s, i) => irStmtToBlock(s, `${jsonPath}.body[${i}]`, 'w')),
        },
        jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'match': {
      const scr = formatTelosExpr(stmt.scrutinee);
      return {
        id, op: 'MATCH', color: STMT_COLORS.MATCH,
        args: [scr],
        fields: { scrutinee: scr },
        slots: {
          arms: (stmt.arms || []).map((arm, ai) => ({
            id: genBlockId(`arm${ai}`),
            tag: arm.variant_name || 'Ok',
            binding: arm.bind_name || '_',
            body: (arm.body || []).map((s, i) => irStmtToBlock(s, `${jsonPath}.arms[${ai}].body[${i}]`, 'a')),
          })),
        },
        jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'return': {
      const vStr = stmt.value != null ? formatTelosExpr(stmt.value) : '';
      return {
        id, op: 'RETURN', color: STMT_COLORS.RETURN,
        args: vStr ? [vStr] : ['void'],
        fields: { value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'expr': {
      const eStr = formatTelosExpr(stmt.expr);
      return {
        id, op: 'CALL', color: STMT_COLORS.CALL,
        args: [eStr],
        fields: { expr: eStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'field_set': {
      const vStr = formatTelosExpr(stmt.value);
      return {
        id, op: 'FIELD_SET', color: STMT_COLORS.FIELD_SET,
        args: [`${stmt.var_name}.${stmt.field_name}`, `= ${vStr}`],
        fields: { var_name: stmt.var_name, field_name: stmt.field_name, value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'deref_assign': {
      const vStr = formatTelosExpr(stmt.value);
      return {
        id, op: 'DEREF_SET', color: STMT_COLORS.DEREF_SET,
        args: [`*${stmt.var_name}`, `= ${vStr}`],
        fields: { var_name: stmt.var_name, value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'slice_set': {
      const iStr = formatTelosExpr(stmt.index);
      const vStr = formatTelosExpr(stmt.value);
      return {
        id, op: 'SLICE_SET', color: STMT_COLORS.SLICE_SET,
        args: [`${stmt.var_name}[${iStr}]`, `= ${vStr}`],
        fields: { var_name: stmt.var_name, index: iStr, value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'slice_store_u16':
    case 'slice_store_le':
    case 'slice_store_be': {
      const ofsStr = formatTelosExpr(stmt.offset);
      const valStr = formatTelosExpr(stmt.value);
      const ty = stmt.kind === 'slice_store_u16' ? 'u16' : formatTelosType(stmt.value_type || 'u32');
      const end = stmt.kind === 'slice_store_be' || stmt.big_endian ? 'BE' : 'LE';
      return {
        id, op: 'SLICE_STORE', color: STMT_COLORS.SLICE_STORE,
        args: [`${stmt.var_name}[${ofsStr}]`, `(${ty} ${end}) = ${valStr}`],
        fields: { var_name: stmt.var_name, offset: ofsStr, value: valStr, value_type: ty, endian: end, kind: stmt.kind },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'slice_copy': {
      const dstStr = formatTelosExpr(stmt.dst);
      const dOfsStr = formatTelosExpr(stmt.dst_ofs);
      const srcStr = formatTelosExpr(stmt.src);
      const sOfsStr = formatTelosExpr(stmt.src_ofs);
      const lenStr = formatTelosExpr(stmt.len);
      return {
        id, op: 'SLICE_COPY', color: STMT_COLORS.SLICE_COPY,
        args: [`${dstStr}[${dOfsStr}]`, `← ${srcStr}[${sOfsStr}]`, `len ${lenStr}`],
        fields: { dst: dstStr, dst_ofs: dOfsStr, src: srcStr, src_ofs: sOfsStr, len: lenStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'vec_set': {
      const vecStr = formatTelosExpr(stmt.vec);
      const iStr = formatTelosExpr(stmt.index);
      const vStr = formatTelosExpr(stmt.value);
      return {
        id, op: 'VEC_SET', color: STMT_COLORS.VEC_SET,
        args: [`${vecStr}[${iStr}]`, `= ${vStr}`],
        fields: { vec: vecStr, index: iStr, value: vStr },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
    case 'with_lock':
    case 'with_read_lock':
    case 'with_write_lock': {
      const mStr = formatTelosExpr(stmt.mutex || stmt.rwlock);
      return {
        id, op: stmt.kind.toUpperCase(), color: STMT_COLORS.WITH_LOCK,
        args: [mStr, `as ${stmt.guard_name || 'guard'}`],
        fields: { mutex: mStr, guard_name: stmt.guard_name || 'guard', kind: stmt.kind },
        slots: {
          body: (stmt.body || []).map((s, i) => irStmtToBlock(s, `${jsonPath}.body[${i}]`, 'lk')),
        },
        jsonPath, rawIr: deepClone(stmt),
      };
    }
    default: {
      const rawJson = JSON.stringify(stmt);
      return {
        id, op: String(stmt.kind || 'RAW').toUpperCase(), color: STMT_COLORS.RAW,
        args: [rawJson.length > 72 ? rawJson.slice(0, 69) + '…' : rawJson],
        fields: { rawJson },
        slots: null, jsonPath, rawIr: deepClone(stmt),
      };
    }
  }
}

export function blockToIrStmt(block) {
  if (!block) throw new Error('Null block');
  const op = String(block.op || 'RAW').toUpperCase();

  // For containers, always recurse into child slots so nested child edits propagate cleanly!
  if (op === 'IF') {
    const cond = !block._dirty && block.rawIr?.cond
      ? deepClone(block.rawIr.cond)
      : parseTelosExpr(block.fields?.cond || '(bool true)');
    return {
      kind: 'if',
      cond,
      then_body: (block.slots?.then || []).map(blockToIrStmt),
      else_body: (block.slots?.else || []).map(blockToIrStmt),
    };
  }
  if (op === 'WHILE') {
    const cond = !block._dirty && block.rawIr?.cond
      ? deepClone(block.rawIr.cond)
      : parseTelosExpr(block.fields?.cond || '(bool false)');
    const invariants = !block._dirty && Array.isArray(block.rawIr?.invariants)
      ? deepClone(block.rawIr.invariants)
      : (Array.isArray(block.fields?.invariants) ? block.fields.invariants : [])
          .filter((s) => String(s).trim())
          .map(parseTelosExpr);
    const decreases = !block._dirty && block.rawIr?.decreases
      ? deepClone(block.rawIr.decreases)
      : block.fields?.decreases?.trim()
        ? parseTelosExpr(block.fields.decreases)
        : undefined;
    const out = { kind: 'while', cond, invariants, body: (block.slots?.body || []).map(blockToIrStmt) };
    if (decreases !== undefined) out.decreases = decreases;
    return out;
  }
  if (op === 'MATCH') {
    const scrutinee = !block._dirty && block.rawIr?.scrutinee
      ? deepClone(block.rawIr.scrutinee)
      : parseTelosExpr(block.fields?.scrutinee || '(var x)');
    return {
      kind: 'match',
      scrutinee,
      arms: (block.slots?.arms || []).map((a) => ({
        variant_name: a.tag || 'Ok',
        bind_name: a.binding || '_',
        body: (a.body || []).map(blockToIrStmt),
      })),
    };
  }
  if (op === 'WITH_LOCK' || op === 'WITH_READ_LOCK' || op === 'WITH_WRITE_LOCK') {
    const kind = block.fields?.kind || op.toLowerCase();
    const base = !block._dirty && block.rawIr ? deepClone(block.rawIr) : { kind };
    if (block._dirty || !block.rawIr) {
      const targetExpr = parseTelosExpr(block.fields?.mutex || '(var m)');
      if (kind === 'with_lock') base.mutex = targetExpr;
      else base.rwlock = targetExpr;
      base.guard_name = block.fields?.guard_name || 'guard';
    }
    base.body = (block.slots?.body || []).map(blockToIrStmt);
    return base;
  }

  // Non-container untouched block: lossless passthrough!
  if (!block._dirty && block.rawIr && typeof block.rawIr === 'object') {
    return deepClone(block.rawIr);
  }

  const f = block.fields || {};
  switch (op) {
    case 'LET':
      return {
        kind: 'let',
        name: String(f.name || 'tmp').trim(),
        type: parseTelosType(f.type || 'i64'),
        init: parseTelosExpr(f.init || '(i64 0)'),
      };
    case 'SET':
      return {
        kind: 'assign',
        name: String(f.name || 'x').trim(),
        value: parseTelosExpr(f.value || '(i64 0)'),
      };
    case 'RETURN': {
      const v = String(f.value ?? '').trim();
      if (!v || v === 'void') return { kind: 'return' };
      return { kind: 'return', value: parseTelosExpr(v) };
    }
    case 'CALL':
      return { kind: 'expr', expr: parseTelosExpr(f.expr || '(call "fn:noop")') };
    case 'FIELD_SET':
      return {
        kind: 'field_set',
        var_name: String(f.var_name || 's').trim(),
        field_name: String(f.field_name || 'val').trim(),
        value: parseTelosExpr(f.value || '(i64 0)'),
      };
    case 'DEREF_SET':
      return {
        kind: 'deref_assign',
        var_name: String(f.var_name || 'p').trim(),
        value: parseTelosExpr(f.value || '(i64 0)'),
      };
    case 'SLICE_SET':
      return {
        kind: 'slice_set',
        var_name: String(f.var_name || 'buf').trim(),
        index: parseTelosExpr(f.index || '(i64 0)'),
        value: parseTelosExpr(f.value || '(i64 0)'),
      };
    case 'SLICE_STORE': {
      const kind = f.kind || (f.value_type === 'u16' ? 'slice_store_u16' : f.endian === 'BE' ? 'slice_store_be' : 'slice_store_le');
      if (kind === 'slice_store_u16') {
        return {
          kind: 'slice_store_u16',
          big_endian: f.endian === 'BE',
          var_name: String(f.var_name || 'dst').trim(),
          offset: parseTelosExpr(f.offset || '(i64 0)'),
          value: parseTelosExpr(f.value || '(u32 0)'),
        };
      }
      return {
        kind,
        value_type: parseTelosType(f.value_type || 'u32'),
        var_name: String(f.var_name || 'dst').trim(),
        offset: parseTelosExpr(f.offset || '(i64 0)'),
        value: parseTelosExpr(f.value || '(u32 0)'),
      };
    }
    case 'SLICE_COPY':
      return {
        kind: 'slice_copy',
        dst: parseTelosExpr(f.dst || '(var dst)'),
        dst_ofs: parseTelosExpr(f.dst_ofs || '(i64 0)'),
        src: parseTelosExpr(f.src || '(var src)'),
        src_ofs: parseTelosExpr(f.src_ofs || '(i64 0)'),
        len: parseTelosExpr(f.len || '(i64 0)'),
      };
    case 'VEC_SET':
      return {
        kind: 'vec_set',
        vec: parseTelosExpr(f.vec || '(var v)'),
        index: parseTelosExpr(f.index || '(i64 0)'),
        value: parseTelosExpr(f.value || '(i64 0)'),
      };
    default:
      if (f.rawJson) return JSON.parse(f.rawJson);
      if (block.rawIr) return deepClone(block.rawIr);
      throw new Error(`Cannot serialize block op '${op}' without rawJson`);
  }
}

// ============================================================================
// Call extraction helper for L1 CALLS edges
// ============================================================================

function collectExprCallees(expr, out) {
  if (!expr || typeof expr !== 'object') return;
  if (expr.kind === 'call' && expr.callee_id) out.add(expr.callee_id);
  for (const val of Object.values(expr)) {
    if (Array.isArray(val)) val.forEach((v) => collectExprCallees(v, out));
    else if (val && typeof val === 'object') collectExprCallees(val, out);
  }
}

function collectStmtCallees(stmts, out) {
  for (const s of stmts || []) {
    if (!s || typeof s !== 'object') continue;
    for (const [k, v] of Object.entries(s)) {
      if (k === 'then_body' || k === 'else_body' || k === 'body') {
        collectStmtCallees(v, out);
      } else if (k === 'arms' && Array.isArray(v)) {
        v.forEach((a) => collectStmtCallees(a.body, out));
      } else if (Array.isArray(v)) {
        v.forEach((x) => collectExprCallees(x, out));
      } else if (v && typeof v === 'object') {
        collectExprCallees(v, out);
      }
    }
  }
}

// ============================================================================
// Workspace IR JSON <-> PrismaGraph
// ============================================================================

export function telosWorkspaceToPrismaGraph({ dir = '', manifest = {}, modules = [] }) {
  const wsName = manifest.workspace_name || 'Telos Workspace';
  const graph = new PrismaGraph({
    lens: 'telos-workspace',
    title: wsName,
    meta: {
      dir,
      manifest: deepClone(manifest),
      sourceKind: 'telos-workspace',
    },
  });

  const modIdByName = new Map();
  const fnNodeIdByModAndSym = new Map();

  // Pass 1: Create L0 Module nodes and L1 Struct/Enum/Extern/Function nodes
  for (const modEntry of modules) {
    const ir = modEntry.irJson || {};
    const modName = ir.module_name || modEntry.name;
    const modNodeId = `mod:${modName}`;
    modIdByName.set(modName, modNodeId);

    const fnCount = (ir.functions || []).length;
    const structCount = (ir.structs || []).length;
    const rawExtras = {};
    if (Array.isArray(ir.globals) && ir.globals.length) rawExtras.globals = deepClone(ir.globals);
    if (Array.isArray(ir.tests) && ir.tests.length) rawExtras.tests = deepClone(ir.tests);

    graph.addNode(
      {
        id: modNodeId,
        parentId: null,
        level: 0,
        kind: 'module',
        title: modName,
        subtitle: `ir_v${ir.ir_version || 10} · ${fnCount} fn · ${structCount} struct`,
        status: 'LOADED',
        badges: [`ir_v${ir.ir_version || 10}`, `${fnCount} fns`],
        inputs: [{ id: 'in', label: 'imports', dataType: 'TelosIR' }],
        outputs: [{ id: 'out', label: 'exports', dataType: 'TelosIR' }],
        props: {
          irVersion: ir.ir_version || 10,
          relPath: modEntry.relPath || `${modName}.telos`,
          format: manifest.default_format || 'sexpr',
          imports: deepClone(ir.imports || []),
          mtimeMs: typeof modEntry.mtimeMs === 'number' ? modEntry.mtimeMs : null,
          gitDirty: Boolean(modEntry.gitDirty),
          gitStatus: modEntry.gitStatus || '',
          _rawExtras: rawExtras,
        },
        blocks: [],
      },
      { recordHistory: false }
    );

    // L1 Structs
    for (const st of ir.structs || []) {
      const sid = `${modNodeId}::struct:${st.name}`;
      graph.addNode(
        {
          id: sid,
          parentId: modNodeId,
          level: 1,
          kind: 'struct',
          title: st.name,
          subtitle: `struct · ${(st.fields || []).length} fields`,
          status: (st.visibility || 'private').toUpperCase(),
          badges: [st.visibility || 'private', 'struct'],
          inputs: [{ id: 'in', label: 'type_in', dataType: 'Type' }],
          outputs: [{ id: 'out', label: 'type_out', dataType: st.name }],
          props: {
            visibility: st.visibility || 'private',
            fields: (st.fields || []).map((f) => ({ name: f.name, type: formatTelosType(f.type) })),
            _rawStruct: deepClone(st),
          },
          blocks: [],
        },
        { recordHistory: false }
      );
    }

    // L1 Enums
    for (const en of ir.enums || []) {
      const eid = `${modNodeId}::enum:${en.name}`;
      graph.addNode(
        {
          id: eid,
          parentId: modNodeId,
          level: 1,
          kind: 'enum',
          title: en.name,
          subtitle: `enum · ${(en.variants || []).length} variants`,
          status: (en.visibility || 'private').toUpperCase(),
          badges: [en.visibility || 'private', 'enum'],
          inputs: [{ id: 'in', label: 'type_in', dataType: 'Type' }],
          outputs: [{ id: 'out', label: 'type_out', dataType: en.name }],
          props: {
            visibility: en.visibility || 'private',
            variants: (en.variants || []).map((v) => ({
              name: v.name,
              payload: v.payload ? formatTelosType(v.payload) : '',
            })),
            _rawEnum: deepClone(en),
          },
          blocks: [],
        },
        { recordHistory: false }
      );
    }

    // L1 Externs
    for (const ext of ir.externs || []) {
      const extId = `${modNodeId}::${ext.id || `ext:${ext.name}`}`;
      fnNodeIdByModAndSym.set(`${modName}::${ext.id}`, extId);
      graph.addNode(
        {
          id: extId,
          parentId: modNodeId,
          level: 1,
          kind: 'extern',
          title: ext.name || ext.id,
          subtitle: `extern C -> ${formatTelosType(ext.ret_type)}`,
          status: 'FFI',
          badges: ['extern', ...(ext.effects || [])],
          inputs: [{ id: 'in', label: 'callers', dataType: 'Call' }],
          outputs: [{ id: 'out', label: 'ret', dataType: formatTelosType(ext.ret_type) }],
          props: {
            symbolId: ext.id || `ext:${ext.name}`,
            params: (ext.params || []).map((p, pi) => ({
              name: p.name || `arg${pi}`,
              type: formatTelosType(p.type || p),
            })),
            retType: formatTelosType(ext.ret_type),
            effects: deepClone(ext.effects || []),
            _rawExtern: deepClone(ext),
          },
          blocks: [],
        },
        { recordHistory: false }
      );
    }

    // L1 Functions + L2 Nested Blockly Tree
    (ir.functions || []).forEach((fn, fnIdx) => {
      const fnNodeId = `${modNodeId}::${fn.id}`;
      fnNodeIdByModAndSym.set(`${modName}::${fn.id}`, fnNodeId);
      const params = (fn.params || []).map((p) => ({ name: p.name, type: formatTelosType(p.type) }));
      const retType = formatTelosType(fn.ret_type);
      const sig = `(${params.map((p) => `${p.name}: ${p.type}`).join(', ')}) -> ${retType}`;
      const blocks = (fn.body || []).map((st, si) =>
        irStmtToBlock(st, `$.functions[${fnIdx}].body[${si}]`, `f${fnIdx}s${si}`)
      );
      const badges = [fn.visibility || 'private'];
      if (fn.export_c) badges.push('export_c');
      if (fn.decreases) badges.push('recursive');
      if ((fn.effects || []).length === 0) badges.push('pure');
      else badges.push(...fn.effects.slice(0, 2));

      graph.addNode(
        {
          id: fnNodeId,
          parentId: modNodeId,
          level: 1,
          kind: 'function',
          title: fn.name || fn.id,
          subtitle: sig.length > 44 ? sig.slice(0, 41) + '…' : sig,
          status: 'LOADED',
          badges,
          inputs: [{ id: 'in', label: 'callers', dataType: 'Call' }],
          outputs: [{ id: 'out', label: 'callees', dataType: retType }],
          props: {
            symbolId: fn.id,
            visibility: fn.visibility || 'private',
            exportC: Boolean(fn.export_c),
            params,
            retType,
            effects: deepClone(fn.effects || []),
            requires: (fn.requires || []).map(formatTelosExpr),
            ensures: (fn.ensures || []).map(formatTelosExpr),
            decreases: fn.decreases ? formatTelosExpr(fn.decreases) : '',
            _rawFnMeta: {
              type_params: fn.type_params ? deepClone(fn.type_params) : undefined,
              requiresRaw: deepClone(fn.requires || []),
              ensuresRaw: deepClone(fn.ensures || []),
              decreasesRaw: fn.decreases ? deepClone(fn.decreases) : undefined,
            },
          },
          blocks,
        },
        { recordHistory: false }
      );
    });
  }

  // Pass 2: Wire L0 module import edges & L1 CALLS edges
  for (const modEntry of modules) {
    const ir = modEntry.irJson || {};
    const modName = ir.module_name || modEntry.name;
    const modNodeId = modIdByName.get(modName);
    const aliasToMod = new Map();
    for (const imp of ir.imports || []) {
      const targetModName = imp.module_name || imp.module;
      const alias = imp.alias || targetModName;
      aliasToMod.set(alias, targetModName);
      const targetModId = modIdByName.get(targetModName);
      if (targetModId && targetModId !== modNodeId) {
        try {
          graph.addEdge(
            {
              id: `imp:${modName}->${targetModName}`,
              source: targetModId,
              sourcePort: 'out',
              target: modNodeId,
              targetPort: 'in',
              label: `import as ${alias}`,
              kind: 'import',
            },
            { recordHistory: false }
          );
        } catch {
          // ignore duplicate edge
        }
      }
    }

    for (const fn of ir.functions || []) {
      const srcNodeId = fnNodeIdByModAndSym.get(`${modName}::${fn.id}`);
      if (!srcNodeId) continue;
      const callees = new Set();
      collectStmtCallees(fn.body, callees);
      for (const calleeId of callees) {
        let dstNodeId = null;
        if (calleeId.includes('::')) {
          const idx = calleeId.indexOf('::');
          const alias = calleeId.slice(0, idx);
          const sym = calleeId.slice(idx + 2);
          const targetMod = aliasToMod.get(alias) || alias;
          dstNodeId = fnNodeIdByModAndSym.get(`${targetMod}::${sym}`);
        } else {
          dstNodeId = fnNodeIdByModAndSym.get(`${modName}::${calleeId}`);
        }
        if (dstNodeId && dstNodeId !== srcNodeId) {
          try {
            graph.addEdge(
              {
                id: `call:${srcNodeId}->${dstNodeId}`,
                source: srcNodeId,
                sourcePort: 'out',
                target: dstNodeId,
                targetPort: 'in',
                label: 'calls',
                kind: 'call',
              },
              { recordHistory: false }
            );
          } catch {
            // ignore duplicate
          }
        }
      }
    }
  }

  // Auto-layout L0 and every L1 module scope cleanly
  graph.autoLayout(null, { recordHistory: false });
  for (const modNode of graph.getChildren(null)) {
    graph.autoLayout(modNode.id, { recordHistory: false });
  }
  graph.revision = 0;
  return graph;
}

export function prismaGraphToTelosWorkspace(graph) {
  const baseManifest = graph.meta?.manifest && typeof graph.meta.manifest === 'object'
    ? deepClone(graph.meta.manifest)
    : {};
  const rootModules = graph.getChildren(null).filter((n) => n.kind === 'module');
  const modNameById = new Map(rootModules.map((m) => [m.id, m.title]));

  const manifestModules = [];
  const outModules = [];

  for (const modNode of rootModules) {
    const modName = modNode.title.trim() || 'module';
    const relPath = modNode.props?.relPath || `${modName}.telos`;
    manifestModules.push({ name: modName, path: relPath });

    // Rebuild imports from L0 incoming import edges + existing aliases
    const existingAliases = new Map();
    for (const imp of modNode.props?.imports || []) {
      existingAliases.set(imp.module_name || imp.module, imp.alias || imp.module_name || imp.module);
    }
    const importList = [];
    const seenImp = new Set();
    for (const edge of graph.edges.values()) {
      if (edge.target === modNode.id && modNameById.has(edge.source)) {
        const depName = modNameById.get(edge.source);
        if (depName && depName !== modName && !seenImp.has(depName)) {
          seenImp.add(depName);
          importList.push({
            module_name: depName,
            alias: existingAliases.get(depName) || depName,
          });
        }
      }
    }
    // Preserve any explicitly added imports in props.imports that aren't represented as edges
    for (const imp of modNode.props?.imports || []) {
      const depName = imp.module_name || imp.module;
      if (depName && !seenImp.has(depName) && !Array.from(modNameById.values()).includes(depName)) {
        seenImp.add(depName);
        importList.push({ module_name: depName, alias: imp.alias || depName });
      }
    }

    const children = graph.getChildren(modNode.id);
    const structs = [];
    const enums = [];
    const externs = [];
    const functions = [];

    for (const child of children) {
      if (child.kind === 'struct') {
        const sObj = child.props?._rawStruct && !child.props?._dirty
          ? deepClone(child.props._rawStruct)
          : {
              name: child.title,
              visibility: child.props?.visibility || 'public',
              fields: (child.props?.fields || []).map((f) => ({
                name: f.name,
                type: parseTelosType(f.type),
              })),
            };
        sObj.name = child.title;
        structs.push(sObj);
      } else if (child.kind === 'enum') {
        const eObj = child.props?._rawEnum && !child.props?._dirty
          ? deepClone(child.props._rawEnum)
          : {
              name: child.title,
              visibility: child.props?.visibility || 'public',
              variants: (child.props?.variants || []).map((v) => {
                const vo = { name: v.name };
                if (v.payload && String(v.payload).trim()) {
                  vo.payload = parseTelosType(v.payload);
                }
                return vo;
              }),
            };
        eObj.name = child.title;
        enums.push(eObj);
      } else if (child.kind === 'extern') {
        const extObj = child.props?._rawExtern && !child.props?._dirty
          ? deepClone(child.props._rawExtern)
          : {
              id: child.props?.symbolId || `ext:${child.title}`,
              name: child.title,
              params: (child.props?.params || []).map((p) => ({
                name: p.name,
                type: parseTelosType(p.type),
              })),
              ret_type: parseTelosType(child.props?.retType || 'void'),
              effects: deepClone(child.props?.effects || ['ffi']),
            };
        externs.push(extObj);
      } else if (child.kind === 'function') {
        const p = child.props || {};
        const rawMeta = p._rawFnMeta || {};
        const reqList = !p._contractsDirty && Array.isArray(rawMeta.requiresRaw)
          ? deepClone(rawMeta.requiresRaw)
          : (p.requires || []).filter((x) => String(x).trim()).map(parseTelosExpr);
        const ensList = !p._contractsDirty && Array.isArray(rawMeta.ensuresRaw)
          ? deepClone(rawMeta.ensuresRaw)
          : (p.ensures || []).filter((x) => String(x).trim()).map(parseTelosExpr);
        const decExpr = !p._contractsDirty && rawMeta.decreasesRaw !== undefined
          ? deepClone(rawMeta.decreasesRaw)
          : p.decreases && String(p.decreases).trim()
            ? parseTelosExpr(p.decreases)
            : undefined;

        const fnObj = {
          id: p.symbolId || `fn:${child.title}`,
          name: child.title,
          export_c: Boolean(p.exportC),
          visibility: p.visibility || 'public',
          params: (p.params || []).map((param) => ({
            name: param.name,
            type: parseTelosType(param.type),
          })),
          ret_type: parseTelosType(p.retType || 'i64'),
          effects: deepClone(p.effects || []),
          requires: reqList,
          ensures: ensList,
          body: graph.getBlockTree(child.id).map(blockToIrStmt),
        };
        if (rawMeta.type_params) fnObj.type_params = deepClone(rawMeta.type_params);
        if (decExpr !== undefined) fnObj.decreases = decExpr;
        functions.push(fnObj);
      }
    }

    const irJson = {
      ir_version: Number(modNode.props?.irVersion) || 10,
      module_name: modName,
    };
    if (importList.length > 0) irJson.imports = importList;
    if (structs.length > 0) irJson.structs = structs;
    if (enums.length > 0) irJson.enums = enums;
    if (modNode.props?._rawExtras?.globals) irJson.globals = deepClone(modNode.props._rawExtras.globals);
    irJson.externs = externs;
    irJson.functions = functions;
    if (modNode.props?._rawExtras?.tests) irJson.tests = deepClone(modNode.props._rawExtras.tests);
    else irJson.tests = [];

    outModules.push({ name: modName, relPath, irJson });
  }

  const manifest = {
    schema_version: baseManifest.schema_version || 1,
    workspace_name: graph.title || baseManifest.workspace_name || 'telos_workspace',
    default_format: baseManifest.default_format || 'sexpr',
    modules: manifestModules,
    ...(baseManifest.dependencies ? { dependencies: baseManifest.dependencies } : {}),
    ...(baseManifest.build ? { build: baseManifest.build } : {}),
  };

  return { manifest, modules: outModules };
}

export function createStarterTelosModule(moduleName = 'main_mod', fnName = 'main') {
  return {
    ir_version: 10,
    module_name: moduleName,
    externs: [],
    functions: [
      {
        id: `fn:${fnName}`,
        name: fnName,
        export_c: true,
        visibility: 'public',
        params: [],
        ret_type: 'i64',
        effects: [],
        requires: [],
        ensures: [{ kind: 'binary', op: 'eq', lhs: { kind: 'var', name: 'result' }, rhs: { kind: 'lit_i64', value: 0 } }],
        body: [{ kind: 'return', value: { kind: 'lit_i64', value: 0 } }],
      },
    ],
    tests: [],
  };
}
