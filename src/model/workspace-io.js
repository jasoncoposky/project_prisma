/**
 * Hybrid Workspace I/O client for Prisma Live Studio and standalone <prisma-canvas>.
 *
 * - Bridge mode: Talks to `server/studio-bridge.mjs` (`/api/workspace/*`) to discover,
 *   open, create, atomically save, and Z3-verify real Telos workspaces on disk.
 * - Standalone mode: Seamlessly falls back to browser File System Access API (or
 *   `<input type="file">` + Blob download) for `.prisma.json` files with zero server.
 */

import { PrismaGraph } from './graph.js';
import { telosWorkspaceToPrismaGraph, prismaGraphToTelosWorkspace } from './telos-codec.js';

export class WorkspaceSession {
  constructor({ apiBase = '' } = {}) {
    this.apiBase = apiBase.replace(/\/+$/, '');
    this.bridgeAvailable = false;
    this.bridgeInfo = null;
    this.mode = 'none'; // 'none' | 'bridge-telos' | 'browser-json' | 'sample' | 'live-cdc'
    this.dir = '';
    this.name = '';
    this.fileHandle = null;
    this.savedRevision = 0;
  }

  async detectBridge() {
    try {
      const res = await fetch(`${this.apiBase}/api/studio/health`, {
        headers: { accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = await res.json();
      if (info && info.ok) {
        this.bridgeAvailable = true;
        this.bridgeInfo = info;
        return info;
      }
    } catch {
      // Standalone mode (static file:// or no bridge)
    }
    this.bridgeAvailable = false;
    this.bridgeInfo = null;
    return null;
  }

  isOpen() {
    return this.mode !== 'none';
  }

  isDirty(graph) {
    if (!this.isOpen() || !graph) return false;
    return graph.revision !== this.savedRevision;
  }

  markSaved(graph) {
    this.savedRevision = graph ? graph.revision : 0;
  }

  async discoverWorkspaces(maxDepth = 3) {
    if (!this.bridgeAvailable) return [];
    const res = await fetch(`${this.apiBase}/api/workspaces/discover?maxDepth=${maxDepth}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Discovery failed');
    return data.workspaces || [];
  }

  async openLocalWorkspace(dir) {
    if (!this.bridgeAvailable) {
      throw new Error('Studio Bridge is not running. Start `npm run studio` to open local Telos workspaces.');
    }
    const res = await fetch(`${this.apiBase}/api/workspace/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Failed to open workspace (${res.status})`);
    }
    const graph = telosWorkspaceToPrismaGraph(data.workspace);
    this.mode = 'bridge-telos';
    this.dir = data.workspace.dir;
    this.name = graph.title;
    this.fileHandle = null;
    this.savedRevision = graph.revision;
    return { graph, workspace: data.workspace };
  }

  async createLocalWorkspace({ dir, name, starterModule = 'main' }) {
    if (!this.bridgeAvailable) {
      throw new Error('Studio Bridge is not running.');
    }
    const res = await fetch(`${this.apiBase}/api/workspace/new`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir, name, starterModule }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Failed to create workspace (${res.status})`);
    }
    const graph = telosWorkspaceToPrismaGraph(data.workspace);
    this.mode = 'bridge-telos';
    this.dir = data.workspace.dir;
    this.name = graph.title;
    this.fileHandle = null;
    this.savedRevision = graph.revision;
    return { graph, workspace: data.workspace };
  }

  createStandaloneWorkspace({ name = 'Untitled Workspace', lens = 'telos-workspace' }) {
    const graph = new PrismaGraph({ lens, title: name });
    this.mode = 'browser-json';
    this.dir = '';
    this.name = name;
    this.fileHandle = null;
    this.savedRevision = graph.revision;
    return { graph };
  }

  async openBrowserFile() {
    if (typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function') {
      const [handle] = await window.showOpenFilePicker({
        types: [
          {
            description: 'Prisma Graph JSON',
            accept: { 'application/json': ['.json', '.prisma.json'] },
          },
        ],
      });
      const file = await handle.getFile();
      const text = await file.text();
      const graph = PrismaGraph.fromJSON(text);
      this.mode = 'browser-json';
      this.dir = '';
      this.name = graph.title || file.name;
      this.fileHandle = handle;
      this.savedRevision = graph.revision;
      return { graph, filename: file.name };
    }

    // Fallback: hidden <input type="file">
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,.prisma.json,application/json';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return reject(new Error('Cancelled'));
        try {
          const text = await file.text();
          const graph = PrismaGraph.fromJSON(text);
          this.mode = 'browser-json';
          this.dir = '';
          this.name = graph.title || file.name;
          this.fileHandle = null;
          this.savedRevision = graph.revision;
          resolve({ graph, filename: file.name });
        } catch (err) {
          reject(err);
        }
      });
      input.click();
    });
  }

  async saveWorkspace(graph, { saveAs = false } = {}) {
    if (this.mode === 'bridge-telos' && this.bridgeAvailable && this.dir && !saveAs) {
      const payload = prismaGraphToTelosWorkspace(graph);
      const res = await fetch(`${this.apiBase}/api/workspace/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          dir: this.dir,
          manifest: payload.manifest,
          modules: payload.modules,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'Save validation failed',
          diagnostics: data.diagnostics || [],
        };
      }
      this.savedRevision = graph.revision;
      return { ok: true, savedFiles: data.savedFiles || [], diagnostics: [] };
    }

    // Browser JSON save
    const jsonText = JSON.stringify(graph.toJSON(), null, 2) + '\n';
    const suggestedName = `${(graph.title || 'workspace').replace(/[^a-zA-Z0-9_-]+/g, '_')}.prisma.json`;

    if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
      let handle = !saveAs ? this.fileHandle : null;
      if (!handle) {
        handle = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description: 'Prisma Graph JSON', accept: { 'application/json': ['.prisma.json', '.json'] } }],
        });
        this.fileHandle = handle;
      }
      const writable = await handle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      this.savedRevision = graph.revision;
      return { ok: true, savedFiles: [handle.name], diagnostics: [] };
    }

    // Fallback download
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.savedRevision = graph.revision;
    return { ok: true, savedFiles: [suggestedName], diagnostics: [] };
  }

  async verifyWorkspace() {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !this.dir) {
      return { ok: false, error: 'Z3 verification requires an open local Telos workspace via Studio Bridge.', diagnostics: [] };
    }
    const res = await fetch(`${this.apiBase}/api/workspace/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir: this.dir }),
    });
    const data = await res.json();
    return data;
  }

  async explainWorkspace({
    module = '',
    fn = '',
    includePrivate = true,
    withMutations = false,
    maxExamples = undefined,
    maxRejected = undefined,
    maxMutants = undefined,
    forceRefresh = false,
  } = {}) {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !this.dir) {
      return { ok: false, error: 'Contract Audit requires an open local Telos workspace via Studio Bridge.' };
    }
    const body = {
      workspaceDir: this.dir,
      includePrivate: Boolean(includePrivate),
      withMutations: Boolean(withMutations),
    };
    if (module) body.module = module;
    if (fn) body.fn = fn;
    if (maxExamples !== undefined) body.maxExamples = maxExamples;
    if (maxRejected !== undefined) body.maxRejected = maxRejected;
    if (maxMutants !== undefined) body.maxMutants = maxMutants;
    if (forceRefresh) body.forceRefresh = true;

    const res = await fetch(`${this.apiBase}/api/explain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok && data.ok !== false) {
      return { ok: false, error: data.error || `Explain failed (HTTP ${res.status})` };
    }
    return data;
  }

  async explainWorkspaceSummary({
    module = '',
    includePrivate = false,
    withMutations = false,
    maxExamples = undefined,
    maxRejected = undefined,
    maxMutants = undefined,
    forceRefresh = false,
    signal = undefined,
  } = {}) {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !this.dir) {
      return { ok: false, error: 'Workspace Audit requires an open local Telos workspace via Studio Bridge.' };
    }
    const body = {
      workspaceDir: this.dir,
      includePrivate: Boolean(includePrivate),
      withMutations: Boolean(withMutations),
    };
    if (module) body.module = module;
    if (maxExamples !== undefined) body.maxExamples = maxExamples;
    if (maxRejected !== undefined) body.maxRejected = maxRejected;
    if (maxMutants !== undefined) body.maxMutants = maxMutants;
    if (forceRefresh) body.forceRefresh = true;

    const fetchInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    };
    if (signal) fetchInit.signal = signal;

    const res = await fetch(`${this.apiBase}/api/explain/workspace`, fetchInit);
    const data = await res.json();
    if (!res.ok && data.ok !== false) {
      return { ok: false, error: data.error || `Workspace explain failed (HTTP ${res.status})` };
    }
    return data;
  }

  async pinTest({ module, testSexpr }) {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !this.dir) {
      return { ok: false, error: 'Pinning tests requires an open local Telos workspace via Studio Bridge.' };
    }
    const res = await fetch(`${this.apiBase}/api/pin-test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceDir: this.dir,
        module,
        testSexpr,
      }),
    });
    const data = await res.json();
    if (!res.ok && data.ok !== false) {
      return { ok: false, error: data.error || `Pin test failed (HTTP ${res.status})` };
    }
    return data;
  }

  async getWorkspaceSpecular({ dir = this.dir, signal = undefined } = {}) {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !dir) {
      return { ok: false, error: 'Specular discovery requires an open local Telos workspace via Studio Bridge.' };
    }
    const fetchInit = {
      method: 'GET',
      headers: { accept: 'application/json' },
    };
    if (signal) fetchInit.signal = signal;
    const res = await fetch(
      `${this.apiBase}/api/workspace/specular?dir=${encodeURIComponent(dir)}`,
      fetchInit
    );
    const data = await res.json();
    if (!res.ok && data.ok !== false) {
      return { ok: false, error: data.error || `Specular discovery failed (HTTP ${res.status})` };
    }
    return data;
  }

  async runSpecularCheck({ specPath, cfgPath, workers = 2, timeoutSec = 60, signal = undefined } = {}) {
    if (this.mode !== 'bridge-telos' || !this.bridgeAvailable || !this.dir) {
      return { ok: false, error: 'Specular model checking requires an open local Telos workspace via Studio Bridge.' };
    }
    const fetchInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ specPath, cfgPath, workers, timeoutSec }),
    };
    if (signal) fetchInit.signal = signal;
    const res = await fetch(`${this.apiBase}/api/workspace/specular/check`, fetchInit);
    const data = await res.json();
    if (!res.ok && data.ok !== false) {
      return { ok: false, error: data.error || `Specular TLC check failed (HTTP ${res.status})` };
    }
    return data;
  }

  closeWorkspace() {
    this.mode = 'none';
    this.dir = '';
    this.name = '';
    this.fileHandle = null;
    this.savedRevision = 0;
  }
}
