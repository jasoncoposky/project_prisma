/**
 * Headless Chrome visual & DOM verification harness for <prisma-canvas>.
 * Uses file:// + --allow-file-access-from-files (zero network port / sandbox issues)
 * to verify ESM module execution, Shadow DOM custom element rendering, and visual
 * screenshots across desktop (1280x800) and mobile (375x812) viewports.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const OUT_DIR = process.env.PRISMA_SCREENSHOT_DIR || path.join(ROOT, 'tmp');
fs.mkdirSync(OUT_DIR, { recursive: true });
const CHROME_PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-chrome-'));

const baseUrl = pathToFileURL(path.join(ROOT, 'demo', 'index.html')).href;
const chromeBin = process.env.CHROME_BIN || 'google-chrome';

const commonFlags = [
  '--headless=new',
  `--user-data-dir=${CHROME_PROFILE}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--allow-file-access-from-files',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--hide-scrollbars',
  '--virtual-time-budget=2000',
];

const scenarios = [
  { name: 'lithos_pep_desktop', query: '?lens=lithos-pep', width: 1280, height: 800 },
  { name: 'lithos_pep_blockly_l2', query: '?lens=lithos-pep&drill=rule:deny-public-pii', width: 1280, height: 800 },
  { name: 'telos_workspace_desktop', query: '?lens=telos-workspace', width: 1280, height: 800 },
  { name: 'lithos_pep_mobile', query: '?lens=lithos-pep', width: 375, height: 812 },
];

try {
  // 1. DOM sanity check verifying ESM script ran and rendered lens tabs + <prisma-canvas>
  const { stdout: domOut } = await execFileAsync(
    chromeBin,
    [...commonFlags, '--dump-dom', `${baseUrl}?lens=lithos-pep`],
    { encoding: 'utf8', timeout: 20000 }
  );
  assert.ok(domOut.includes('<prisma-canvas'), 'DOM missing <prisma-canvas> element');
  assert.ok(domOut.includes('Lithos PEP'), 'ESM script did not populate Lithos PEP lens tab');
  assert.ok(domOut.includes('Telos Workspace'), 'ESM script did not populate Telos Workspace lens tab');
  assert.ok(domOut.includes('Dendron Active Objects'), 'ESM script did not populate Dendron lens tab');
  assert.ok(domOut.includes('MorpheKVG Property Graph'), 'ESM script did not populate MorpheKVG lens tab');
  console.log('[PASS] DOM check verified <prisma-canvas> mount and all 4 ESM lens tabs');

  // 2. Visual screenshots across desktop, Blockly L2 drill-down, Telos DAG, and mobile
  for (const sc of scenarios) {
    const pngPath = path.join(OUT_DIR, `${sc.name}.png`);
    await execFileAsync(
      chromeBin,
      [
        ...commonFlags,
        `--window-size=${sc.width},${sc.height}`,
        `--screenshot=${pngPath}`,
        `${baseUrl}${sc.query}`,
      ],
      { timeout: 20000 }
    );
    const stat = fs.statSync(pngPath);
    assert.ok(stat.size > 5000, `Screenshot ${sc.name}.png unexpectedly small (${stat.size} bytes)`);
    console.log(`[PASS] Captured ${pngPath} (${stat.size} bytes, ${sc.width}x${sc.height})`);
  }
} finally {
  fs.rmSync(CHROME_PROFILE, { recursive: true, force: true });
}
