#!/usr/bin/env node
/**
 * Zero-dependency Node 20+ Studio Bridge Server for Project Prisma.
 *
 * Capabilities:
 *  - Serves static project_prisma files (/ -> demo/studio.html)
 *  - Sandboxed local Telos workspace discovery, open, new, atomic non-destructive save,
 *    and Z3 verification via the real `telos` CLI (`fmt`, `ws verify`).
 *  - Transparent SSE/HTTP proxy for `/api/cdc/*` to `morphe_cdc_relay`.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createStarterTelosModule } from '../src/model/telos-codec.js';
import { summarizeWorkspaceAudit } from '../src/model/audit-summary.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SKIP_SCAN_DIRS = new Set([
  '.git', '.telos_ws', 'node_modules', 'build', 'build-debug', 'build-ninja', 'tmp', 'dist', 'target',
]);

function execFilePromise(cmd, args, { input = null, cwd = undefined, timeout = 60000, env = undefined } = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, cwd, timeout, env },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          errnoCode: err && typeof err.code === 'string' ? err.code : '',
          stdout: stdout || '',
          stderr: stderr || '',
          error: err ? err.message : '',
        });
      }
    );
    if (input !== null && child.stdin) {
      child.stdin.write(input);
      child.stdin.end();
    }
  });
}

function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error(`Invalid JSON body: ${e.message}`));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(payload);
}

/**
 * Resolves `targetPath` strictly inside `realRoot`. Blocks `..` traversal and symlinks
 * pointing outside `realRoot`. Supports creating new directories whose deepest existing
 * ancestor must live inside `realRoot`.
 */
function resolveSafePath(realRoot, targetPath, { allowMissing = false } = {}) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    return { ok: false, status: 400, error: 'Missing path' };
  }
  if (targetPath.includes('\0')) {
    return { ok: false, status: 400, error: 'Invalid path' };
  }
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(realRoot, targetPath);

  const isInside = (p) => p === realRoot || p.startsWith(realRoot + path.sep);

  if (!isInside(candidate)) {
    return { ok: false, status: 403, error: `Path outside allowed root: ${targetPath}` };
  }

  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (!isInside(realTarget)) {
      return { ok: false, status: 403, error: `Symlink escapes allowed root: ${targetPath}` };
    }
    return { ok: true, resolved: realTarget };
  }

  if (!allowMissing) {
    return { ok: false, status: 404, error: `Path does not exist: ${targetPath}` };
  }

  // Walk up to nearest existing ancestor and verify its realpath is inside realRoot
  let ancestor = path.dirname(candidate);
  const tailParts = [path.basename(candidate)];
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) {
      return { ok: false, status: 403, error: 'Invalid path ancestor' };
    }
    tailParts.unshift(path.basename(ancestor));
    ancestor = parent;
  }
  const realAncestor = fs.realpathSync(ancestor);
  if (!isInside(realAncestor)) {
    return { ok: false, status: 403, error: `Parent directory escapes allowed root` };
  }
  const finalResolved = path.join(realAncestor, ...tailParts);
  if (!isInside(finalResolved)) {
    return { ok: false, status: 403, error: 'Resolved path escapes allowed root' };
  }
  return { ok: true, resolved: finalResolved };
}

function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function discoverWorkspaces(realRoot, maxDepth = 3) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    const manifestPath = path.join(dir, 'telos.workspace.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        found.push({
          name: m.workspace_name || path.basename(dir),
          dir,
          relPath: path.relative(realRoot, dir) || '.',
          moduleCount: Array.isArray(m.modules) ? m.modules.length : 0,
          format: m.default_format || 'sexpr',
        });
      } catch {
        // skip unreadable manifest
      }
    }
    if (depth === maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (SKIP_SCAN_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      walk(path.join(dir, ent.name), depth + 1);
    }
  };
  walk(realRoot, 0);
  found.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return found;
}

function extractJsonObject(text) {
  const idx = text.indexOf('{');
  if (idx < 0) return null;
  try {
    return JSON.parse(text.slice(idx));
  } catch {
    return null;
  }
}

function validateTestSexpr(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'Missing testSexpr string' };
  const trimmed = raw.trim();
  if (!trimmed || !/^\(test(?:\s|$)/.test(trimmed) || !trimmed.endsWith(')')) {
    return { ok: false, error: 'testSexpr must be a single (test ...) S-expression' };
  }
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < trimmed.length; ++i) {
    const ch = trimmed[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === ';') {
      while (i < trimmed.length && trimmed[i] !== '\n') ++i;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return { ok: false, error: 'Unbalanced parentheses in testSexpr' };
      if (depth === 0 && i !== trimmed.length - 1) {
        return { ok: false, error: 'testSexpr must contain exactly one top-level (test ...) form' };
      }
    }
  }
  if (inStr || depth !== 0) {
    return { ok: false, error: 'Unterminated string or unbalanced parentheses in testSexpr' };
  }
  return { ok: true, value: trimmed };
}

function findModuleClosingParenIndex(src) {
  let depth = 0;
  let inStr = false;
  let escaped = false;
  let seenOpen = false;
  for (let i = 0; i < src.length; ++i) {
    const ch = src[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === ';') {
      while (i < src.length && src[i] !== '\n') ++i;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '(') {
      depth += 1;
      seenOpen = true;
    } else if (ch === ')') {
      depth -= 1;
      if (seenOpen && depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function extractTestIdFromSexpr(testSexpr) {
  const m = testSexpr.match(/^\(test\s+"((?:[^"\\]|\\.)*)"/);
  return m ? m[1] : null;
}

function clampOptionalInt(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function hasExecutableInPath(binName) {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir, binName);
    try {
      if (!fs.statSync(full).isFile()) continue;
      fs.accessSync(full, fs.constants.X_OK);
      return true;
    } catch {
      // keep searching PATH
    }
  }
  return false;
}

function computeSpecularSignature(specPath, cfgPath) {
  const specsDir = path.dirname(specPath);
  const parts = [];
  const record = (label, filePath) => {
    try {
      const st = fs.statSync(filePath, { bigint: true });
      if (st.isFile()) {
        parts.push(`${label}:${st.mtimeNs}:${st.size}`);
      } else {
        parts.push(`${label}:nonfile`);
      }
    } catch {
      parts.push(`${label}:missing`);
    }
  };
  record(`cfg:${path.basename(cfgPath)}`, cfgPath);
  try {
    const entries = fs.readdirSync(specsDir, { withFileTypes: true });
    const tlaNames = entries
      .filter((e) => e.name.endsWith('.tla'))
      .map((e) => e.name)
      .sort();
    for (const name of tlaNames) {
      record(`tla:${name}`, path.join(specsDir, name));
    }
  } catch {
    record(`tla:${path.basename(specPath)}`, specPath);
  }
  return parts.join('|');
}

function resolveDefaultDendronDir(realRoot, realStatic) {
  if (process.env.DENDRON_ROOT) return path.resolve(process.env.DENDRON_ROOT);
  const candidates = [
    path.resolve(realRoot, 'project_dendron'),
    path.resolve(realRoot, '..', 'project_dendron'),
    path.resolve(realStatic, '..', 'project_dendron'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function listSpecularProtocols(realRoot, specsDir, getCachedResult) {
  const dirSafe = resolveSafePath(realRoot, specsDir);
  if (!dirSafe.ok) return [];
  let dirStat;
  try {
    dirStat = fs.statSync(dirSafe.resolved);
  } catch {
    return [];
  }
  if (!dirStat.isDirectory()) return [];

  let entries;
  try {
    entries = fs.readdirSync(dirSafe.resolved, { withFileTypes: true });
  } catch {
    return [];
  }

  const protocols = [];
  for (const ent of entries) {
    if (!ent.name.endsWith('.tla')) continue;
    const name = ent.name.slice(0, -4);
    if (!name || name.endsWith('Trace') || name.endsWith('TraceData')) continue;

    const specSafe = resolveSafePath(realRoot, path.join(dirSafe.resolved, ent.name));
    const cfgSafe = resolveSafePath(realRoot, path.join(dirSafe.resolved, `${name}.cfg`));
    if (!specSafe.ok || !cfgSafe.ok) continue;

    try {
      if (!fs.statSync(specSafe.resolved).isFile() || !fs.statSync(cfgSafe.resolved).isFile()) {
        continue;
      }
    } catch {
      continue;
    }

    let hasTraceSpec = false;
    let traceSpecPath = null;
    const traceTlaSafe = resolveSafePath(realRoot, path.join(dirSafe.resolved, `${name}Trace.tla`));
    const traceCfgSafe = resolveSafePath(realRoot, path.join(dirSafe.resolved, `${name}Trace.cfg`));
    if (traceTlaSafe.ok && traceCfgSafe.ok) {
      try {
        if (fs.statSync(traceTlaSafe.resolved).isFile() && fs.statSync(traceCfgSafe.resolved).isFile()) {
          hasTraceSpec = true;
          traceSpecPath = traceTlaSafe.resolved;
        }
      } catch {
        // ignore unreadable trace spec
      }
    }

    protocols.push({
      name,
      specPath: specSafe.resolved,
      cfgPath: cfgSafe.resolved,
      hasTraceSpec,
      traceSpecPath,
      lastResult: typeof getCachedResult === 'function' ? getCachedResult(specSafe.resolved, cfgSafe.resolved) : null,
    });
  }

  protocols.sort((a, b) => a.name.localeCompare(b.name));
  return protocols;
}

function findSpecularSpecsForDir(realRoot, resolvedDir) {
  const isInside = (p) => p === realRoot || p.startsWith(realRoot + path.sep);
  const checkCandidate = (repoCandidate) => {
    const specsCandidate = path.join(repoCandidate, 'specs', 'tla');
    const safeSpecs = resolveSafePath(realRoot, specsCandidate);
    if (!safeSpecs.ok) return null;
    try {
      if (fs.statSync(safeSpecs.resolved).isDirectory()) {
        return { repoDir: repoCandidate, specsDir: safeSpecs.resolved };
      }
    } catch {
      return null;
    }
    return null;
  };

  const direct = checkCandidate(resolvedDir);
  if (direct) return direct;

  const parentDir = path.dirname(resolvedDir);
  if (parentDir !== resolvedDir && isInside(parentDir)) {
    const parentMatch = checkCandidate(parentDir);
    if (parentMatch) return parentMatch;
  }

  return { repoDir: resolvedDir, specsDir: null };
}

function discoverSpecularRepos(realRoot, maxDepth = 3, getCachedResult = null) {
  const found = [];
  const seenSpecsDirs = new Set();

  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    const specsCandidate = path.join(dir, 'specs', 'tla');
    if (fs.existsSync(specsCandidate)) {
      const specsSafe = resolveSafePath(realRoot, specsCandidate);
      if (specsSafe.ok && !seenSpecsDirs.has(specsSafe.resolved)) {
        try {
          if (fs.statSync(specsSafe.resolved).isDirectory()) {
            const protocols = listSpecularProtocols(realRoot, specsSafe.resolved, getCachedResult);
            if (protocols.length > 0) {
              seenSpecsDirs.add(specsSafe.resolved);
              const verifiedCount = protocols.filter((p) => p.lastResult?.ok === true).length;
              const failedCount = protocols.filter((p) => p.lastResult && p.lastResult.ok === false).length;
              found.push({
                name: path.basename(dir),
                repoDir: dir,
                relPath: path.relative(realRoot, dir) || '.',
                specsDir: specsSafe.resolved,
                protocolCount: protocols.length,
                verifiedCount,
                failedCount,
                protocols,
              });
            }
          }
        } catch {
          // ignore unreadable specs/tla directory
        }
      }
    }
    if (depth === maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (SKIP_SCAN_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      walk(path.join(dir, ent.name), depth + 1);
    }
  };

  walk(realRoot, 0);
  found.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return found;
}

async function getGitDirtyFiles(wsDir) {
  const dirty = new Map();
  const top = await execFilePromise('git', ['-C', wsDir, 'rev-parse', '--show-toplevel'], { timeoutMs: 3000 });
  if (!top.ok) return dirty;
  const repoRoot = top.stdout.trim();
  if (!repoRoot) return dirty;
  const st = await execFilePromise('git', ['-C', wsDir, 'status', '--porcelain', '--untracked-files=all', '--', '.'], { timeoutMs: 3000 });
  if (!st.ok) return dirty;
  for (const rawLine of st.stdout.split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const code = rawLine.slice(0, 2).trim() || 'M';
    let rel = rawLine.slice(3).trim();
    const arrow = rel.indexOf(' -> ');
    if (arrow >= 0) rel = rel.slice(arrow + 4).trim();
    if (rel.startsWith('"') && rel.endsWith('"')) {
      try { rel = JSON.parse(rel); } catch {}
    }
    const abs = path.resolve(repoRoot, rel);
    dirty.set(abs, code);
  }
  return dirty;
}

export function createStudioBridgeServer({
  rootDir = path.resolve(process.cwd(), '..'),
  staticDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  telosBin = process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos',
  cdcRelayUrl = process.env.PRISMA_CDC_RELAY || 'http://127.0.0.1:8090',
  cdcPubEndpoint = process.env.TELOS_CDC_PUB_ENDPOINT || '',
  dendronDir = undefined,
  specularScript = undefined,
} = {}) {
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const realStatic = fs.realpathSync(path.resolve(staticDir));
  const resolvedDendronDir = dendronDir
    ? path.resolve(dendronDir)
    : resolveDefaultDendronDir(realRoot, realStatic);
  const resolvedSpecularScript = specularScript
    ? path.resolve(specularScript)
    : path.join(resolvedDendronDir, 'tools', 'specular', 'specular_run.py');

  // LRU-bounded in-memory per-spec cache & concurrency guard for Specular TLC checks
  const SPECULAR_CACHE_MAX = 256;
  const MAX_CONCURRENT_SPECULAR_CHECKS = 2;
  const specularCache = new Map();
  const inFlightSpecularSpecs = new Set();

  function getSpecularCache(specPath, cfgPath) {
    if (!specularCache.has(specPath)) return null;
    const entry = specularCache.get(specPath);
    const currentSig = computeSpecularSignature(specPath, cfgPath);
    if (!entry || entry.cfgPath !== cfgPath || entry.sig !== currentSig) {
      specularCache.delete(specPath);
      return null;
    }
    specularCache.delete(specPath);
    specularCache.set(specPath, entry);
    return entry.result;
  }

  function setSpecularCache(specPath, cfgPath, sig, result) {
    if (specularCache.has(specPath)) specularCache.delete(specPath);
    specularCache.set(specPath, { sig, cfgPath, result, cachedAt: Date.now() });
    while (specularCache.size > SPECULAR_CACHE_MAX) {
      const oldestKey = specularCache.keys().next().value;
      specularCache.delete(oldestKey);
    }
  }

  function isSpecularAvailable() {
    if (!fs.existsSync(resolvedSpecularScript)) return false;
    const jarPath = path.join(path.dirname(resolvedSpecularScript), 'cache', 'tla2tools.jar');
    return (
      fs.existsSync(jarPath) &&
      hasExecutableInPath('java') &&
      hasExecutableInPath('python3')
    );
  }

  // In-memory LRU cache for POST /api/explain and POST /api/explain/workspace responses
  const EXPLAIN_CACHE_MAX = 128;
  const explainCache = new Map();
  let explainGlobalEpoch = 0;
  const explainDirEpochs = new Map();

  function getExplainEpoch(wsDir) {
    return `${explainGlobalEpoch}:${explainDirEpochs.get(wsDir) || 0}`;
  }

  function makeExplainCacheKey(
    wsDir,
    { mode = 'explain', moduleName, fnName, includePrivate, withMutations, maxExamples, maxRejected, maxMutants }
  ) {
    return JSON.stringify([
      mode || 'explain',
      wsDir,
      moduleName || '',
      fnName || '',
      Boolean(includePrivate),
      Boolean(withMutations),
      maxExamples ?? '',
      maxRejected ?? '',
      maxMutants ?? '',
    ]);
  }

  function getExplainCache(key) {
    if (!explainCache.has(key)) return null;
    const entry = explainCache.get(key);
    explainCache.delete(key);
    explainCache.set(key, entry);
    return entry.payload;
  }

  function setExplainCache(key, wsDir, payload) {
    if (explainCache.has(key)) explainCache.delete(key);
    explainCache.set(key, { wsDir, payload, cachedAt: Date.now() });
    while (explainCache.size > EXPLAIN_CACHE_MAX) {
      const oldestKey = explainCache.keys().next().value;
      explainCache.delete(oldestKey);
    }
  }

  function invalidateExplainCache(wsDir = null) {
    if (!wsDir) {
      explainGlobalEpoch += 1;
      explainCache.clear();
      return;
    }
    explainDirEpochs.set(wsDir, (explainDirEpochs.get(wsDir) || 0) + 1);
    for (const [k, entry] of Array.from(explainCache.entries())) {
      if (entry.wsDir === wsDir) {
        explainCache.delete(k);
      }
    }
  }

  async function handleExplainRoute(req, res, { mode = 'explain' } = {}) {
    try {
      const body = await readJsonBody(req);
      const rawDir = body.workspaceDir ?? body.dir;
      const safe = resolveSafePath(realRoot, rawDir);
      if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });

      const wsDir = safe.resolved;
      const manifestPath = path.join(wsDir, 'telos.workspace.json');
      if (!fs.existsSync(manifestPath)) {
        return sendJson(res, 404, { ok: false, error: `No telos.workspace.json found in ${wsDir}` });
      }

      const isWorkspace = mode === 'workspace';
      const allowFnFilter = !isWorkspace;
      const moduleName = typeof body.module === 'string' ? body.module.trim() : '';
      const fnName = allowFnFilter && typeof body.fn === 'string' ? body.fn.trim() : '';
      const includePrivate = Boolean(body.includePrivate);
      const withMutations = Boolean(body.withMutations);
      const forceRefresh = Boolean(body.forceRefresh);
      const maxExamples = clampOptionalInt(body.maxExamples, 0, 64);
      const maxRejected = clampOptionalInt(body.maxRejected, 0, 64);
      const explicitMaxMutants = clampOptionalInt(body.maxMutants, 1, 128);
      const maxMutants = explicitMaxMutants !== null ? explicitMaxMutants : (isWorkspace && withMutations ? 8 : null);

      const cacheKey = makeExplainCacheKey(wsDir, {
        mode,
        moduleName,
        fnName,
        includePrivate,
        withMutations,
        maxExamples,
        maxRejected,
        maxMutants,
      });
      if (!forceRefresh) {
        const cached = getExplainCache(cacheKey);
        if (cached) {
          return sendJson(res, 200, { ...cached, cached: true });
        }
      }

      const reqEpoch = getExplainEpoch(wsDir);
      const args = ['ws', 'explain', '--dir', wsDir];
      if (moduleName) args.push('--module', moduleName);
      if (fnName) args.push('--fn', fnName);
      if (includePrivate) args.push('--include-private');
      if (withMutations) args.push('--with-mutations');
      if (maxExamples !== null) args.push('--max-examples', String(maxExamples));
      if (maxRejected !== null) args.push('--max-rejected', String(maxRejected));
      if (maxMutants !== null) args.push('--max-mutants', String(maxMutants));
      args.push('--json');

      const run = await execFilePromise(telosBin, args, {
        timeout: withMutations ? (isWorkspace ? 300000 : 180000) : 120000,
      });
      const parsed = extractJsonObject(run.stdout) || extractJsonObject(run.stderr);
      if (!parsed) {
        return sendJson(res, 500, {
          ok: false,
          error: `telos ws explain produced non-JSON output: ${(run.stderr || run.stdout || run.error).slice(0, 500)}`,
        });
      }
      if (!parsed.ok) {
        const errMsg = String(parsed.error || 'telos ws explain failed');
        const status = /not found|unknown|invalid/i.test(errMsg) ? 400 : 500;
        return sendJson(res, status, { ok: false, ...parsed, error: errMsg });
      }

      const responsePayload = isWorkspace
        ? { ok: true, ...parsed, summary: summarizeWorkspaceAudit(Array.isArray(parsed.functions) ? parsed.functions : []) }
        : { ok: true, ...parsed };
      if (getExplainEpoch(wsDir) === reqEpoch) {
        setExplainCache(cacheKey, wsDir, responsePayload);
      }
      return sendJson(res, 200, { ...responsePayload, cached: false });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  async function openWorkspace(wsDir) {
    const manifestPath = path.join(wsDir, 'telos.workspace.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, status: 404, error: `No telos.workspace.json found in ${wsDir}` };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const gitDirtyMap = await getGitDirtyFiles(wsDir);
    const modules = [];
    for (const modEntry of manifest.modules || []) {
      const modCheck = resolveSafePath(wsDir, modEntry.path);
      if (!modCheck.ok) {
        return { ok: false, status: 400, error: `Invalid module path '${modEntry.path}': ${modCheck.error}` };
      }
      const rawText = fs.readFileSync(modCheck.resolved, 'utf8');
      let mtimeMs = null;
      try {
        mtimeMs = Math.trunc(fs.statSync(modCheck.resolved).mtimeMs);
      } catch {}
      const fmt = await execFilePromise(telosBin, ['fmt', '--input', modCheck.resolved, '--to', 'json']);
      if (!fmt.ok) {
        return {
          ok: false,
          status: 422,
          error: `Failed to parse module '${modEntry.name}': ${fmt.stderr || fmt.stdout || fmt.error}`,
        };
      }
      const irJson = JSON.parse(fmt.stdout);
      const gitStatus = gitDirtyMap.get(modCheck.resolved) || '';
      modules.push({
        name: modEntry.name,
        relPath: modEntry.path,
        mtimeMs,
        gitDirty: Boolean(gitStatus),
        gitStatus,
        irJson,
        rawSexpr: rawText,
      });
    }
    return {
      ok: true,
      status: 200,
      workspace: { dir: wsDir, manifest, modules },
    };
  }

  const activeWatchers = new Set();

  function snapshotWorkspaceFiles(wsDir) {
    const entries = [];
    const fileMap = new Map();
    const modPathToName = new Map();
    const watchDirs = new Set([wsDir]);
    const manifestPath = path.join(wsDir, 'telos.workspace.json');
    const seenFiles = new Set();

    const recordFile = (absPath, modName = null) => {
      const rel = path.relative(wsDir, absPath);
      if (modName) modPathToName.set(rel, modName);
      if (seenFiles.has(absPath)) return;
      seenFiles.add(absPath);
      try {
        const st = fs.statSync(absPath);
        if (st.isFile()) {
          const sig = `${Math.trunc(st.mtimeMs)}:${st.size}`;
          fileMap.set(rel, sig);
          entries.push(`${rel}:${sig}`);
        }
      } catch {
        // file removed or mid-rename
      }
    };

    if (fs.existsSync(manifestPath)) {
      recordFile(manifestPath);
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        for (const mod of m.modules || []) {
          if (!mod || typeof mod.path !== 'string') continue;
          const modCheck = resolveSafePath(wsDir, mod.path, { allowMissing: true });
          if (modCheck.ok) {
            const parentDir = path.dirname(modCheck.resolved);
            if (fs.existsSync(parentDir)) watchDirs.add(parentDir);
            recordFile(modCheck.resolved, mod.name || path.basename(mod.path, '.telos'));
          }
        }
      } catch {
        // manifest may be mid-write; mtime/size change still captured above
      }
    }

    const modulesDir = path.join(wsDir, 'modules');
    if (fs.existsSync(modulesDir)) {
      watchDirs.add(modulesDir);
    }

    for (const dir of watchDirs) {
      try {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (ent.isFile() && ent.name.endsWith('.telos')) {
            recordFile(path.join(dir, ent.name), path.basename(ent.name, '.telos'));
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }

    entries.sort();
    return { fingerprint: entries.join('\n'), watchDirs, fileMap, modPathToName };
  }

  function handleWorkspaceWatch(req, res, wsDir) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'access-control-allow-origin': '*',
    });
    res.flushHeaders?.();

    let closed = false;
    let debounceTimer = null;
    let inFlight = false;
    let rerunRequested = false;
    const dirWatchers = new Map();

    const sendEvent = (eventName, payload) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    let lastSnap = snapshotWorkspaceFiles(wsDir);
    sendEvent('ready', { ok: true, dir: wsDir, fingerprint: lastSnap.fingerprint });

    const syncFsWatchers = (watchDirs) => {
      for (const [dir, w] of dirWatchers.entries()) {
        if (!watchDirs.has(dir)) {
          try { w.close(); } catch {}
          dirWatchers.delete(dir);
        }
      }
      for (const dir of watchDirs) {
        if (dirWatchers.has(dir) || !fs.existsSync(dir)) continue;
        try {
          const watcher = fs.watch(dir, { persistent: false }, (_evType, filename) => {
            if (filename && String(filename).startsWith('.')) return;
            scheduleCheck();
          });
          watcher.on('error', () => {
            try { watcher.close(); } catch {}
            dirWatchers.delete(dir);
          });
          dirWatchers.set(dir, watcher);
        } catch {
          // fallback polling interval still covers this directory
        }
      }
    };

    const runCheck = async () => {
      if (closed) return;
      if (inFlight) {
        rerunRequested = true;
        return;
      }
      const nextSnap = snapshotWorkspaceFiles(wsDir);
      syncFsWatchers(nextSnap.watchDirs);
      if (nextSnap.fingerprint === lastSnap.fingerprint) return;

      inFlight = true;
      const prevSnap = lastSnap;
      lastSnap = nextSnap;
      const changedModules = [];
      for (const [rel, sig] of nextSnap.fileMap.entries()) {
        if (prevSnap.fileMap.get(rel) !== sig) {
          const modName = nextSnap.modPathToName.get(rel);
          if (modName && !changedModules.includes(modName)) {
            changedModules.push(modName);
          }
        }
      }
      try {
        invalidateExplainCache(wsDir);
        const result = await openWorkspace(wsDir);
        if (closed) return;
        if (result.ok) {
          sendEvent('workspace_changed', {
            ok: true,
            dir: wsDir,
            fingerprint: nextSnap.fingerprint,
            changedModules,
            updatedAt: Date.now(),
            workspace: result.workspace,
          });
        } else {
          sendEvent('workspace_error', {
            ok: false,
            dir: wsDir,
            fingerprint: nextSnap.fingerprint,
            error: result.error,
          });
        }
      } catch (err) {
        if (!closed) {
          sendEvent('workspace_error', {
            ok: false,
            dir: wsDir,
            error: err.message,
          });
        }
      } finally {
        inFlight = false;
        if (rerunRequested && !closed) {
          rerunRequested = false;
          scheduleCheck();
        }
      }
    };

    const scheduleCheck = () => {
      if (closed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        runCheck();
      }, 180);
    };

    syncFsWatchers(lastSnap.watchDirs);
    const pollTimer = setInterval(() => {
      const nextSnap = snapshotWorkspaceFiles(wsDir);
      syncFsWatchers(nextSnap.watchDirs);
      if (nextSnap.fingerprint !== lastSnap.fingerprint) {
        scheduleCheck();
      }
    }, 1000);
    const pingTimer = setInterval(() => {
      if (!closed && !res.writableEnded) res.write(': ping\n\n');
    }, 20000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      for (const w of dirWatchers.values()) {
        try { w.close(); } catch {}
      }
      dirWatchers.clear();
      activeWatchers.delete(cleanup);
      if (!res.writableEnded) {
        try { res.end(); } catch {}
      }
    };

    activeWatchers.add(cleanup);
    req.on('close', cleanup);
    res.on('close', cleanup);
  }

  function proxyCdc(req, res) {
    const upstream = new URL(req.url, cdcRelayUrl);
    const fwdHeaders = { ...req.headers, host: upstream.host, connection: 'close' };
    if (req.method === 'GET' || req.method === 'HEAD') {
      delete fwdHeaders['content-length'];
      delete fwdHeaders['transfer-encoding'];
    }
    const proxyReq = http.request(
      upstream,
      {
        method: req.method,
        agent: false,
        headers: fwdHeaders,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, {
          ...proxyRes.headers,
          'access-control-allow-origin': '*',
        });
        res.flushHeaders?.();
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        sendJson(res, 502, { ok: false, error: `CDC relay unreachable (${cdcRelayUrl}): ${err.message}` });
      } else {
        res.end();
      }
    });
    req.on('close', () => proxyReq.destroy());
    if (req.method === 'GET' || req.method === 'HEAD') {
      proxyReq.end();
    } else {
      req.pipe(proxyReq);
    }
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type, last-event-id',
      });
      res.end();
      return;
    }

    // Transparent SSE/HTTP proxy for MorpheKVG CDC relay
    if (pathname.startsWith('/api/cdc/')) {
      proxyCdc(req, res);
      return;
    }

    // Studio Bridge health (served at both /api/studio/health and /api/health)
    if (req.method === 'GET' && (pathname === '/api/studio/health' || pathname === '/api/health')) {
      sendJson(res, 200, {
        ok: true,
        version: '0.2.0',
        rootDir: realRoot,
        telosBin,
        telosAvailable: fs.existsSync(telosBin),
        dendronDir: resolvedDendronDir,
        specularScript: resolvedSpecularScript,
        specularAvailable: isSpecularAvailable(),
        cdcRelayUrl,
      });
      return;
    }

    // Discover local Telos workspaces under rootDir
    if (req.method === 'GET' && pathname === '/api/workspaces/discover') {
      const maxDepth = Math.min(5, Math.max(1, Number.parseInt(urlObj.searchParams.get('maxDepth') || '3', 10) || 3));
      const workspaces = discoverWorkspaces(realRoot, maxDepth);
      sendJson(res, 200, { ok: true, rootDir: realRoot, workspaces });
      return;
    }

    // Discover Specular TLA+/TLC protocols for a workspace or its parent repo
    if (req.method === 'GET' && pathname === '/api/workspace/specular') {
      const dirParam = urlObj.searchParams.get('dir') || '';
      const safe = resolveSafePath(realRoot, dirParam);
      if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });
      try {
        if (!fs.statSync(safe.resolved).isDirectory()) {
          return sendJson(res, 400, { ok: false, error: `Not a directory: ${dirParam}` });
        }
      } catch {
        return sendJson(res, 404, { ok: false, error: `Path does not exist: ${dirParam}` });
      }
      const { repoDir, specsDir } = findSpecularSpecsForDir(realRoot, safe.resolved);
      const protocols = specsDir ? listSpecularProtocols(realRoot, specsDir, getSpecularCache) : [];
      sendJson(res, 200, {
        ok: true,
        repoDir,
        specsDir,
        specularAvailable: isSpecularAvailable(),
        protocols,
      });
      return;
    }

    // Run Specular TLC model check (Loop B) on a validated .tla/.cfg pair
    if (req.method === 'POST' && pathname === '/api/workspace/specular/check') {
      try {
        const body = await readJsonBody(req);
        const validateSpecularFile = (rawPath, expectedExt, label) => {
          if (typeof rawPath !== 'string' || !rawPath.trim()) {
            return { ok: false, status: 400, error: `Missing ${label}` };
          }
          const preSafe = resolveSafePath(realRoot, rawPath, { allowMissing: true });
          if (!preSafe.ok) return preSafe;
          if (path.extname(preSafe.resolved).toLowerCase() !== expectedExt) {
            return { ok: false, status: 400, error: `${label} must have a ${expectedExt} extension` };
          }
          const exactSafe = resolveSafePath(realRoot, rawPath);
          if (!exactSafe.ok) return exactSafe;
          if (path.extname(exactSafe.resolved).toLowerCase() !== expectedExt) {
            return { ok: false, status: 400, error: `${label} must have a ${expectedExt} extension` };
          }
          try {
            if (!fs.statSync(exactSafe.resolved).isFile()) {
              return { ok: false, status: 400, error: `${label} must be a regular file` };
            }
          } catch {
            return { ok: false, status: 404, error: `${label} does not exist` };
          }
          return exactSafe;
        };

        const specSafe = validateSpecularFile(body.specPath, '.tla', 'specPath');
        if (!specSafe.ok) return sendJson(res, specSafe.status, { ok: false, error: specSafe.error });
        const cfgSafe = validateSpecularFile(body.cfgPath, '.cfg', 'cfgPath');
        if (!cfgSafe.ok) return sendJson(res, cfgSafe.status, { ok: false, error: cfgSafe.error });

        const specDir = path.dirname(specSafe.resolved);
        const cfgDir = path.dirname(cfgSafe.resolved);
        const protocol = path.basename(specSafe.resolved, path.extname(specSafe.resolved));
        const cfgStem = path.basename(cfgSafe.resolved, path.extname(cfgSafe.resolved));
        if (specDir !== cfgDir || protocol !== cfgStem) {
          return sendJson(res, 400, {
            ok: false,
            error: 'specPath and cfgPath must reside in the same directory with matching stem names',
          });
        }

        if (!isSpecularAvailable()) {
          return sendJson(res, 503, {
            ok: false,
            error: 'Specular TLC runner is unavailable (requires specular_run.py, tla2tools.jar, java, and python3).',
          });
        }

        if (inFlightSpecularSpecs.has(specSafe.resolved)) {
          return sendJson(res, 409, {
            ok: false,
            error: `TLC model check already in progress for ${protocol}`,
          });
        }
        if (inFlightSpecularSpecs.size >= MAX_CONCURRENT_SPECULAR_CHECKS) {
          return sendJson(res, 429, {
            ok: false,
            error: `Too many concurrent TLC checks (limit: ${MAX_CONCURRENT_SPECULAR_CHECKS})`,
          });
        }

        const workers = clampOptionalInt(body.workers, 1, 8) ?? 2;
        const timeoutSec = clampOptionalInt(body.timeoutSec, 5, 120) ?? 30;
        const sigBefore = computeSpecularSignature(specSafe.resolved, cfgSafe.resolved);

        inFlightSpecularSpecs.add(specSafe.resolved);
        try {
          const startedAt = Date.now();
          const run = await execFilePromise(
            'python3',
            [
              resolvedSpecularScript,
              '--mode',
              'check',
              '--spec',
              specSafe.resolved,
              '--cfg',
              cfgSafe.resolved,
              '--workers',
              String(workers),
              '--timeout',
              String(timeoutSec),
            ],
            { timeout: (timeoutSec + 10) * 1000 }
          );
          const elapsedMs = Math.max(0, Date.now() - startedAt);

          if (run.errnoCode === 'ENOENT') {
            return sendJson(res, 503, {
              ok: false,
              error: `python3 runtime not found: ${run.error}`,
            });
          }

          const parsed = extractJsonObject(run.stdout) || extractJsonObject(run.stderr);
          if (!parsed) {
            const errMsg = `specular_run.py produced non-JSON output: ${(run.stderr || run.stdout || run.error).slice(0, 500)}`;
            const errResult = {
              ok: false,
              verdict: 'ERROR',
              states_generated: 0,
              distinct_states: 0,
              depth: 0,
              elapsed_ms: elapsedMs,
              violated_invariant: '',
              error: errMsg,
            };
            return sendJson(res, 500, { ok: false, protocol, result: errResult, error: errMsg });
          }

          const verdict = String(parsed.verdict || (parsed.ok ? 'PASS' : 'ERROR'));
          const passed = verdict === 'PASS' && run.code === 0;
          const result = {
            ok: passed,
            verdict: passed ? 'PASS' : (verdict === 'PASS' ? 'ERROR' : verdict),
            states_generated: Number(parsed.states_generated) || 0,
            distinct_states: Number(parsed.distinct_states) || 0,
            depth: Number(parsed.depth) || 0,
            elapsed_ms: Number.isFinite(Number(parsed.elapsed_ms)) ? Number(parsed.elapsed_ms) : elapsedMs,
            violated_invariant: typeof parsed.violated_invariant === 'string' ? parsed.violated_invariant : '',
            error:
              typeof parsed.error === 'string'
                ? parsed.error
                : passed || verdict === 'VIOLATION'
                  ? ''
                  : (run.stderr || run.error || '').slice(0, 500),
          };
          if (computeSpecularSignature(specSafe.resolved, cfgSafe.resolved) === sigBefore) {
            setSpecularCache(specSafe.resolved, cfgSafe.resolved, sigBefore, result);
          }
          return sendJson(res, 200, {
            ok: result.ok,
            protocol,
            result,
          });
        } finally {
          inFlightSpecularSpecs.delete(specSafe.resolved);
        }
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Unified Vertical (Telos) + Horizontal (Specular TLA+/TLC) verification inventory
    if (req.method === 'GET' && pathname === '/api/verification/summary') {
      const maxDepth = Math.min(5, Math.max(1, Number.parseInt(urlObj.searchParams.get('maxDepth') || '3', 10) || 3));
      const workspaces = discoverWorkspaces(realRoot, maxDepth);
      const repos = discoverSpecularRepos(realRoot, maxDepth, getSpecularCache);
      const allProtocols = [];
      for (const repo of repos) {
        for (const proto of repo.protocols) {
          allProtocols.push({
            repo: repo.name,
            repoDir: repo.repoDir,
            ...proto,
          });
        }
      }
      const verifiedCount = allProtocols.filter((p) => p.lastResult?.ok === true).length;
      const failedCount = allProtocols.filter((p) => p.lastResult && p.lastResult.ok === false).length;
      const uncheckedCount = allProtocols.length - verifiedCount - failedCount;

      sendJson(res, 200, {
        ok: true,
        rootDir: realRoot,
        telosAvailable: fs.existsSync(telosBin),
        specularAvailable: isSpecularAvailable(),
        vertical: {
          workspaceCount: workspaces.length,
          moduleCount: workspaces.reduce((acc, w) => acc + (Number(w.moduleCount) || 0), 0),
          workspaces,
        },
        horizontal: {
          repoCount: repos.length,
          protocolCount: allProtocols.length,
          verifiedCount,
          failedCount,
          uncheckedCount,
          repos,
          protocols: allProtocols,
        },
      });
      return;
    }

    // Watch local workspace directory for live SSE auto-reload
    if (req.method === 'GET' && pathname === '/api/workspace/watch') {
      const dirParam = urlObj.searchParams.get('dir') || '';
      const safe = resolveSafePath(realRoot, dirParam);
      if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });
      handleWorkspaceWatch(req, res, safe.resolved);
      return;
    }

    // Open existing workspace
    if (req.method === 'POST' && pathname === '/api/workspace/open') {
      try {
        const body = await readJsonBody(req);
        const safe = resolveSafePath(realRoot, body.dir);
        if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });
        const result = await openWorkspace(safe.resolved);
        return sendJson(res, result.status, result.ok ? { ok: true, workspace: result.workspace } : { ok: false, error: result.error });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Create new workspace
    if (req.method === 'POST' && pathname === '/api/workspace/new') {
      try {
        const body = await readJsonBody(req);
        const safe = resolveSafePath(realRoot, body.dir, { allowMissing: true });
        if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });

        const wsName = String(body.name || path.basename(safe.resolved)).trim() || 'telos_app';
        const starterName = String(body.starterModule || 'main').trim() || 'main';
        const starterIr = createStarterTelosModule(starterName, 'main');
        const fmt = await execFilePromise(telosBin, ['fmt', '--input', '-', '--to', 'sexpr'], {
          input: JSON.stringify(starterIr),
        });
        if (!fmt.ok) {
          return sendJson(res, 500, { ok: false, error: `telos fmt failed: ${fmt.stderr || fmt.stdout}` });
        }

        fs.mkdirSync(safe.resolved, { recursive: true });
        const relPath = `${starterName}.telos`;
        const manifest = {
          schema_version: 1,
          workspace_name: wsName,
          default_format: 'sexpr',
          modules: [{ name: starterName, path: relPath }],
        };
        writeFileAtomic(path.join(safe.resolved, 'telos.workspace.json'), JSON.stringify(manifest, null, 2) + '\n');
        writeFileAtomic(path.join(safe.resolved, relPath), fmt.stdout);
        invalidateExplainCache(safe.resolved);

        const opened = await openWorkspace(safe.resolved);
        return sendJson(res, opened.status, opened.ok ? { ok: true, workspace: opened.workspace } : { ok: false, error: opened.error });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Atomic, non-destructive Save
    if (req.method === 'POST' && pathname === '/api/workspace/save') {
      try {
        const body = await readJsonBody(req);
        const safe = resolveSafePath(realRoot, body.dir, { allowMissing: true });
        if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });

        const wsDir = safe.resolved;
        const manifest = body.manifest;
        const modules = Array.isArray(body.modules) ? body.modules : [];
        if (!manifest || typeof manifest !== 'object') {
          return sendJson(res, 400, { ok: false, error: 'Missing manifest object' });
        }

        // Phase 1: Validate & format ALL modules in memory before touching disk!
        const formattedOutputs = [];
        const diagnostics = [];
        for (const mod of modules) {
          const modSafe = resolveSafePath(wsDir, mod.relPath || `${mod.name}.telos`, { allowMissing: true });
          if (!modSafe.ok) {
            diagnostics.push({
              module: mod.name,
              code: 'InvalidPath',
              json_path: '$',
              message: modSafe.error,
            });
            continue;
          }
          const fmt = await execFilePromise(telosBin, ['fmt', '--input', '-', '--to', 'sexpr'], {
            input: JSON.stringify(mod.irJson),
          });
          if (!fmt.ok) {
            const parsedErr = extractJsonObject(fmt.stderr) || extractJsonObject(fmt.stdout);
            if (parsedErr && Array.isArray(parsedErr.diagnostics)) {
              for (const d of parsedErr.diagnostics) {
                diagnostics.push({ module: mod.name, ...d });
              }
            } else {
              diagnostics.push({
                module: mod.name,
                code: 'FormatError',
                json_path: '$',
                message: (fmt.stderr || fmt.stdout || fmt.error || 'telos fmt failed').trim(),
              });
            }
          } else {
            formattedOutputs.push({
              name: mod.name,
              relPath: mod.relPath || `${mod.name}.telos`,
              absPath: modSafe.resolved,
              content: fmt.stdout,
            });
          }
        }

        if (diagnostics.length > 0) {
          return sendJson(res, 422, {
            ok: false,
            error: 'Validation failed; no files were overwritten on disk.',
            diagnostics,
          });
        }

        // Phase 2: Atomic writes
        fs.mkdirSync(wsDir, { recursive: true });
        const savedFiles = [];
        for (const out of formattedOutputs) {
          writeFileAtomic(out.absPath, out.content);
          savedFiles.push(out.relPath);
        }
        writeFileAtomic(path.join(wsDir, 'telos.workspace.json'), JSON.stringify(manifest, null, 2) + '\n');
        savedFiles.push('telos.workspace.json');
        invalidateExplainCache(wsDir);

        return sendJson(res, 200, { ok: true, savedFiles, diagnostics: [] });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Live Z3 verification via `telos ws verify`
    if (req.method === 'POST' && pathname === '/api/workspace/verify') {
      try {
        const body = await readJsonBody(req);
        const safe = resolveSafePath(realRoot, body.dir);
        if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });

        const verifyEnv = cdcPubEndpoint
          ? { ...process.env, TELOS_CDC_PUB_ENDPOINT: cdcPubEndpoint }
          : process.env;
        const run = await execFilePromise(telosBin, ['ws', 'verify', '--dir', safe.resolved], {
          timeout: 120000,
          env: verifyEnv,
        });
        const parsed = extractJsonObject(run.stdout) || extractJsonObject(run.stderr);
        if (!parsed) {
          return sendJson(res, 500, {
            ok: false,
            error: `telos ws verify produced non-JSON output: ${(run.stderr || run.stdout || run.error).slice(0, 500)}`,
            diagnostics: [],
          });
        }
        invalidateExplainCache(safe.resolved);
        return sendJson(res, 200, {
          ok: Boolean(parsed.ok),
          orderedModules: parsed.ordered_module_names || [],
          report: parsed.report || {},
          moduleReports: parsed.module_reports || {},
          diagnostics: parsed.diagnostics || [],
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Human-Intent Contract Audit (`telos ws explain --json`) with in-memory LRU cache
    if (req.method === 'POST' && pathname === '/api/explain') {
      return handleExplainRoute(req, res, { mode: 'explain' });
    }

    // Workspace-wide Contract Audit summary (`telos ws explain --json` + aggregated summary)
    if (req.method === 'POST' && pathname === '/api/explain/workspace') {
      return handleExplainRoute(req, res, { mode: 'workspace' });
    }

    // Transactional Pin Current Behavior: inserts (test "test:pin_..." ...), verifies with Z3, rolls back atomically on error
    if (req.method === 'POST' && pathname === '/api/pin-test') {
      try {
        const body = await readJsonBody(req);
        const rawDir = body.workspaceDir ?? body.dir;
        const safe = resolveSafePath(realRoot, rawDir);
        if (!safe.ok) return sendJson(res, safe.status, { ok: false, error: safe.error });

        const wsDir = safe.resolved;
        const moduleName = typeof body.module === 'string' ? body.module.trim() : '';
        if (!moduleName) {
          return sendJson(res, 400, { ok: false, error: 'Missing target module name' });
        }
        const testCheck = validateTestSexpr(body.testSexpr ?? body.suggested_test_sexpr);
        if (!testCheck.ok) {
          return sendJson(res, 400, { ok: false, error: testCheck.error });
        }
        const trimmedTest = testCheck.value;

        const manifestPath = path.join(wsDir, 'telos.workspace.json');
        if (!fs.existsSync(manifestPath)) {
          return sendJson(res, 404, { ok: false, error: `No telos.workspace.json found in ${wsDir}` });
        }
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const modEntry = (manifest.modules || []).find((m) => m && m.name === moduleName);
        if (!modEntry || !modEntry.path) {
          return sendJson(res, 404, { ok: false, error: `Module '${moduleName}' not found in workspace manifest` });
        }
        const modSafe = resolveSafePath(wsDir, modEntry.path);
        if (!modSafe.ok) {
          return sendJson(res, modSafe.status, { ok: false, error: modSafe.error });
        }
        const modPath = modSafe.resolved;
        const origContent = fs.readFileSync(modPath, 'utf8');

        const testId = extractTestIdFromSexpr(trimmedTest);
        let patchedContent = origContent;
        let alreadyPinned = false;

        if (origContent.trimStart().startsWith('{')) {
          // JSON module format
          const ir = JSON.parse(origContent);
          const existingTests = Array.isArray(ir.tests) ? ir.tests : [];
          if (testId && existingTests.some((t) => t && t.id === testId)) {
            alreadyPinned = true;
          } else {
            const wrapper = `(module "${moduleName}" (ir_version ${ir.ir_version || 10}) ${trimmedTest})`;
            const parsedTestFmt = await execFilePromise(telosBin, ['fmt', '--input', '-', '--to', 'json'], {
              input: wrapper,
            });
            if (!parsedTestFmt.ok) {
              return sendJson(res, 422, {
                ok: false,
                error: `Invalid testSexpr: ${(parsedTestFmt.stderr || parsedTestFmt.stdout || parsedTestFmt.error).trim()}`,
              });
            }
            const parsedWrapper = JSON.parse(parsedTestFmt.stdout);
            const newTestObj = Array.isArray(parsedWrapper.tests) ? parsedWrapper.tests[0] : null;
            if (!newTestObj) {
              return sendJson(res, 422, { ok: false, error: 'testSexpr did not parse into a valid Telos test block' });
            }
            ir.tests = [...existingTests, newTestObj];
            patchedContent = JSON.stringify(ir, null, 2) + '\n';
          }
        } else {
          // S-expr module format: preserve comments & existing formatting by inserting before final module ')'
          if (testId && origContent.includes(`(test "${testId}"`)) {
            alreadyPinned = true;
          } else {
            const closeIdx = findModuleClosingParenIndex(origContent);
            if (closeIdx < 0) {
              return sendJson(res, 422, { ok: false, error: `Could not locate closing ')' in module '${moduleName}'` });
            }
            const before = origContent.slice(0, closeIdx).replace(/\s*$/, '');
            const after = origContent.slice(closeIdx);
            patchedContent = `${before}\n\n  ${trimmedTest}\n${after}`;
          }
        }

        // Phase 1: Validate syntax/IR via `telos fmt --to json` before touching disk
        const fmtCheck = await execFilePromise(telosBin, ['fmt', '--input', '-', '--to', 'json'], {
          input: patchedContent,
        });
        if (!fmtCheck.ok) {
          return sendJson(res, 422, {
            ok: false,
            rolledBack: false,
            error: `Pinned test failed syntax validation: ${(fmtCheck.stderr || fmtCheck.stdout || fmtCheck.error).trim()}`,
          });
        }
        const validatedIr = JSON.parse(fmtCheck.stdout);

        // Phase 2: Atomic write + Z3 verification with atomic rollback on any failure
        if (!alreadyPinned) {
          writeFileAtomic(modPath, patchedContent);
        }
        const verifyEnv = cdcPubEndpoint
          ? { ...process.env, TELOS_CDC_PUB_ENDPOINT: cdcPubEndpoint }
          : process.env;
        const verifyRun = await execFilePromise(telosBin, ['ws', 'verify', '--dir', wsDir], {
          timeout: 120000,
          env: verifyEnv,
        });
        const verifyParsed = extractJsonObject(verifyRun.stdout) || extractJsonObject(verifyRun.stderr);
        if (!verifyRun.ok || !verifyParsed || !verifyParsed.ok) {
          if (!alreadyPinned) {
            writeFileAtomic(modPath, origContent);
          }
          return sendJson(res, 422, {
            ok: false,
            rolledBack: !alreadyPinned,
            error: `Verification failed after pinning test; changes rolled back.`,
            diagnostics: verifyParsed?.diagnostics || [],
          });
        }

        invalidateExplainCache(wsDir);
        return sendJson(res, 200, {
          ok: true,
          alreadyPinned,
          module: moduleName,
          relPath: modEntry.path,
          testId,
          testSexpr: trimmedTest,
          tests: Array.isArray(validatedIr.tests) ? validatedIr.tests : [],
          report: verifyParsed.report || {},
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Static file serving for project_prisma
    if (req.method === 'GET' || req.method === 'HEAD') {
      const rel = pathname === '/' ? 'demo/studio.html' : pathname.replace(/^\/+/, '');
      const fileCheck = resolveSafePath(realStatic, rel);
      if (!fileCheck.ok || !fs.statSync(fileCheck.resolved).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(fileCheck.resolved).toLowerCase();
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        fs.createReadStream(fileCheck.resolved).pipe(res);
      }
      return;
    }

    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  });

  server.on('close', () => {
    for (const cleanup of Array.from(activeWatchers)) cleanup();
  });

  return server;
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const port = Number.parseInt(getArg('--port', '4174'), 10) || 4174;
  const host = getArg('--host', '127.0.0.1');
  const rootDir = getArg('--root', path.resolve(process.cwd(), '..'));
  const telosBin = getArg('--telos-bin', process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos');
  const cdcRelayUrl = getArg('--cdc', process.env.PRISMA_CDC_RELAY || 'http://127.0.0.1:8090');
  const cdcPubEndpoint = getArg('--cdc-pub', process.env.TELOS_CDC_PUB_ENDPOINT || '');

  const server = createStudioBridgeServer({ rootDir, telosBin, cdcRelayUrl, cdcPubEndpoint });
  server.listen(port, host, () => {
    console.log(`Prisma Interactive Studio: http://${host}:${port}/demo/studio.html`);
    console.log(`  Workspace root: ${fs.realpathSync(path.resolve(rootDir))}`);
    console.log(`  Telos CLI:      ${telosBin}`);
    console.log(`  CDC Relay:      ${cdcRelayUrl}`);
    if (cdcPubEndpoint) console.log(`  Telos CDC Pub:  ${cdcPubEndpoint}`);
  });
}
