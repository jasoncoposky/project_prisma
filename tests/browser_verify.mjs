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
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { telosWorkspaceToPrismaGraph } from '../src/model/telos-codec.js';

const execFileAsync = promisify(execFile);
const TELOS_BIN = process.env.TELOS_BIN || '/home/darkfell/dev/project_telos/build/telos';
const STDLIB_DIR = '/home/darkfell/dev/project_telos/stdlib';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const OUT_DIR = process.env.PRISMA_SCREENSHOT_DIR || path.join(ROOT, 'tmp');
fs.mkdirSync(OUT_DIR, { recursive: true });
const CHROME_PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'prisma-chrome-'));

const baseUrl = pathToFileURL(path.join(ROOT, 'demo', 'index.html')).href;
const studioUrl = pathToFileURL(path.join(ROOT, 'demo', 'studio.html')).href;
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
];

const scenarios = [
  { name: 'lithos_pep_desktop', url: baseUrl, query: '?lens=lithos-pep', width: 1280, height: 800, budget: 2000 },
  { name: 'lithos_pep_blockly_l2', url: baseUrl, query: '?lens=lithos-pep&drill=rule:deny-public-pii', width: 1280, height: 800, budget: 2000 },
  { name: 'telos_workspace_desktop', url: baseUrl, query: '?lens=telos-workspace', width: 1280, height: 800, budget: 2000 },
  { name: 'lithos_pep_mobile', url: baseUrl, query: '?lens=lithos-pep', width: 375, height: 812, budget: 2000 },
  { name: 'prisma_studio_desktop', url: studioUrl, query: '?lens=telos-workspace&simulate=1', width: 1440, height: 900, budget: 5500 },
  { name: 'prisma_studio_mobile', url: studioUrl, query: '?lens=telos-workspace&simulate=1', width: 390, height: 844, budget: 5500 },
];

try {
  // 1. DOM sanity check verifying ESM script ran and rendered lens tabs + <prisma-canvas>
  const { stdout: domOut } = await execFileAsync(
    chromeBin,
    [...commonFlags, '--virtual-time-budget=2000', '--dump-dom', `${baseUrl}?lens=lithos-pep`],
    { encoding: 'utf8', timeout: 20000 }
  );
  assert.ok(domOut.includes('<prisma-canvas'), 'DOM missing <prisma-canvas> element');
  assert.ok(domOut.includes('Lithos PEP'), 'ESM script did not populate Lithos PEP lens tab');
  assert.ok(domOut.includes('Telos Workspace'), 'ESM script did not populate Telos Workspace lens tab');
  assert.ok(domOut.includes('Dendron Active Objects'), 'ESM script did not populate Dendron lens tab');
  assert.ok(domOut.includes('MorpheKVG Property Graph'), 'ESM script did not populate MorpheKVG lens tab');
  console.log('[PASS] DOM check verified <prisma-canvas> mount and all 4 ESM lens tabs');

  // 2. Prisma Live Studio DOM + Swarm CDC Replay check
  const { stdout: studioDom } = await execFileAsync(
    chromeBin,
    [...commonFlags, '--virtual-time-budget=5500', '--dump-dom', `${studioUrl}?lens=telos-workspace&simulate=1`],
    { encoding: 'utf8', timeout: 25000 }
  );
  assert.ok(studioDom.includes('<prisma-canvas'), 'Studio DOM missing <prisma-canvas>');
  assert.ok(studioDom.includes('Swarm agents'), 'Studio DOM missing Swarm agents rail');
  assert.ok(studioDom.includes('Live CDC stream'), 'Studio DOM missing Live CDC stream rail');
  assert.ok(studioDom.includes('morphe_btree_fast'), 'Swarm replay did not stream morphe_btree_fast into module tree');
  assert.ok(studioDom.includes('morphe_cdc_bus'), 'Swarm replay did not stream morphe_cdc_bus into module tree');
  assert.ok(studioDom.includes('Replay complete'), 'Swarm replay did not complete all 8 CDC steps');
  console.log('[PASS] Studio DOM check verified <prisma-canvas> + 8-step Swarm CDC live patching');

  // 3. Visual screenshots across standalone demo + Prisma Live Studio (desktop & mobile)
  for (const sc of scenarios) {
    const pngPath = path.join(OUT_DIR, `${sc.name}.png`);
    await execFileAsync(
      chromeBin,
      [
        ...commonFlags,
        `--virtual-time-budget=${sc.budget}`,
        `--window-size=${sc.width},${sc.height}`,
        `--screenshot=${pngPath}`,
        `${sc.url}${sc.query}`,
      ],
      { timeout: 25000 }
    );
    const stat = fs.statSync(pngPath);
    assert.ok(stat.size > 5000, `Screenshot ${sc.name}.png unexpectedly small (${stat.size} bytes)`);
    console.log(`[PASS] Captured ${pngPath} (${stat.size} bytes, ${sc.width}x${sc.height})`);
  }

  // 4. Real project_telos/stdlib E2E rendering across Welcome, L0, L1, and Nested L2 Blockly
  if (fs.existsSync(TELOS_BIN) && fs.existsSync(STDLIB_DIR)) {
    const manifest = JSON.parse(fs.readFileSync(path.join(STDLIB_DIR, 'telos.workspace.json'), 'utf8'));
    const modules = manifest.modules.map((m) => {
      const absPath = path.join(STDLIB_DIR, m.path);
      const irJson = JSON.parse(execFileSync(TELOS_BIN, ['fmt', '--input', absPath, '--to', 'json'], { encoding: 'utf8' }));
      return { name: m.name, relPath: m.path, irJson };
    });
    const stdlibGraph = telosWorkspaceToPrismaGraph({ dir: STDLIB_DIR, manifest, modules });
    const preloadPath = path.join(CHROME_PROFILE, 'stdlib.prisma.json');
    fs.writeFileSync(preloadPath, JSON.stringify(stdlibGraph.toJSON()));
    const preloadUrl = pathToFileURL(preloadPath).href;

    // L0 Stdlib Workspace DOM check
    const { stdout: l0Dom } = await execFileAsync(
      chromeBin,
      [...commonFlags, '--virtual-time-budget=2500', '--dump-dom', `${studioUrl}?preload=${encodeURIComponent(preloadUrl)}`],
      { encoding: 'utf8', timeout: 25000 }
    );
    assert.ok(l0Dom.includes('telos_bytes'), 'L0 DOM missing telos_bytes module');
    assert.ok(l0Dom.includes('telos_hashmap'), 'L0 DOM missing telos_hashmap module');
    assert.ok(l0Dom.includes('telos_btree'), 'L0 DOM missing telos_btree module');
    console.log('[PASS] Studio rendered real stdlib workspace at L0 (telos_bytes, telos_hashmap, telos_btree)');

    // L2 Nested Blockly DOM check (btree_lower_bound)
    const l2Url = `${studioUrl}?preload=${encodeURIComponent(preloadUrl)}&drill=${encodeURIComponent('mod:telos_btree::fn:btree_lower_bound')}`;
    const { stdout: l2Dom } = await execFileAsync(
      chromeBin,
      [...commonFlags, '--virtual-time-budget=2500', '--dump-dom', l2Url],
      { encoding: 'utf8', timeout: 25000 }
    );
    assert.ok(l2Dom.includes('Blockly Palette'), 'L2 DOM did not switch left rail to Blockly Palette');
    assert.ok(l2Dom.includes('btree_lower_bound'), 'L2 DOM missing btree_lower_bound');
    console.log('[PASS] Studio drilled into L2 Nested Blockly for btree_lower_bound');

    // Capture high-res interactive Studio screenshots (Welcome, L0, L1, L2 Nested Blockly)
    const studioShots = [
      { name: 'studio_welcome', query: '?welcome=1', width: 1440, height: 900 },
      { name: 'studio_stdlib_l0', query: `?preload=${encodeURIComponent(preloadUrl)}`, width: 1440, height: 900 },
      { name: 'studio_stdlib_l1_btree', query: `?preload=${encodeURIComponent(preloadUrl)}&drill=${encodeURIComponent('mod:telos_btree')}`, width: 1440, height: 900 },
      { name: 'studio_stdlib_l2_blockly', query: `?preload=${encodeURIComponent(preloadUrl)}&drill=${encodeURIComponent('mod:telos_btree::fn:btree_lower_bound')}`, width: 1440, height: 900 },
    ];
    for (const sc of studioShots) {
      const pngPath = path.join(OUT_DIR, `${sc.name}.png`);
      await execFileAsync(
        chromeBin,
        [
          ...commonFlags,
          '--virtual-time-budget=2500',
          `--window-size=${sc.width},${sc.height}`,
          `--screenshot=${pngPath}`,
          `${studioUrl}${sc.query}`,
        ],
        { timeout: 25000 }
      );
      const st = fs.statSync(pngPath);
      assert.ok(st.size > 10000, `Studio screenshot ${sc.name}.png unexpectedly small (${st.size} bytes)`);
      console.log(`[PASS] Captured ${pngPath} (${st.size} bytes, ${sc.width}x${sc.height})`);
    }
  }
} finally {
  fs.rmSync(CHROME_PROFILE, { recursive: true, force: true });
}
