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

  closeWorkspace() {
    this.mode = 'none';
    this.dir = '';
    this.name = '';
    this.fileHandle = null;
    this.savedRevision = 0;
  }
}
