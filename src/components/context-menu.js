/**
 * Lightweight, zero-dependency Right-Click Context Menu and Searchable Quick-Add
 * Popover for <prisma-canvas> (works seamlessly inside Shadow DOM or light DOM).
 */

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function closeFloatingMenus(hostRoot) {
  if (!hostRoot) return;
  hostRoot.querySelectorAll('.prisma-float-menu').forEach((el) => el.remove());
}

function clampToViewport(x, y, width, height, containerRect) {
  const relX = x - containerRect.left;
  const relY = y - containerRect.top;
  const maxX = Math.max(8, containerRect.width - width - 10);
  const maxY = Math.max(8, containerRect.height - height - 10);
  return {
    left: Math.max(8, Math.min(relX, maxX)),
    top: Math.max(8, Math.min(relY, maxY)),
  };
}

export function showContextMenu(hostRoot, containerEl, { clientX, clientY, items = [] }) {
  closeFloatingMenus(hostRoot);
  if (!items.length) return;

  const menu = document.createElement('div');
  menu.className = 'prisma-float-menu ctx-menu';
  menu.setAttribute('role', 'menu');

  for (const item of items) {
    if (item.separator) {
      const hr = document.createElement('div');
      hr.className = 'ctx-sep';
      menu.appendChild(hr);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `ctx-item${item.danger ? ' danger' : ''}`;
    btn.disabled = Boolean(item.disabled);
    btn.setAttribute('role', 'menuitem');
    btn.innerHTML = `
      <span class="ctx-label">${item.icon ? `<span class="ctx-icon" style="color:${esc(item.color || 'inherit')}">${esc(item.icon)}</span>` : ''}${esc(item.label)}</span>
      ${item.shortcut ? `<kbd class="ctx-kbd">${esc(item.shortcut)}</kbd>` : ''}
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFloatingMenus(hostRoot);
      item.onSelect?.();
    });
    menu.appendChild(btn);
  }

  containerEl.appendChild(menu);
  const cRect = containerEl.getBoundingClientRect();
  const mRect = menu.getBoundingClientRect();
  const pos = clampToViewport(clientX, clientY, mRect.width || 210, mRect.height || 220, cRect);
  menu.style.left = `${pos.left}px`;
  menu.style.top = `${pos.top}px`;

  const onOutside = (e) => {
    if (!menu.contains(e.target)) {
      closeFloatingMenus(hostRoot);
      document.removeEventListener('pointerdown', onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
}

export function showQuickAddPopover(hostRoot, containerEl, { clientX, clientY, title = 'Add to canvas', items = [], onPick }) {
  closeFloatingMenus(hostRoot);
  if (!items.length) return;

  const pop = document.createElement('div');
  pop.className = 'prisma-float-menu quick-add-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', title);

  pop.innerHTML = `
    <div class="qa-head">
      <input type="search" class="qa-search" placeholder="${esc(title)}…" autocomplete="off" spellcheck="false" />
    </div>
    <div class="qa-list" role="listbox"></div>
  `;

  const input = pop.querySelector('.qa-search');
  const listEl = pop.querySelector('.qa-list');
  let activeIndex = 0;
  let filtered = [...items];

  const renderList = () => {
    listEl.innerHTML = '';
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="qa-empty">No matching items</div>`;
      return;
    }
    if (activeIndex >= filtered.length) activeIndex = 0;
    filtered.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `qa-item${idx === activeIndex ? ' active' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === activeIndex ? 'true' : 'false');
      btn.innerHTML = `
        <span class="qa-dot" style="background:${esc(item.color || '#6366f1')}"></span>
        <span class="qa-meta">
          <span class="qa-name">${esc(item.label)}</span>
          ${item.desc ? `<span class="qa-desc">${esc(item.desc)}</span>` : ''}
        </span>
      `;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeFloatingMenus(hostRoot);
        onPick?.(item);
      });
      listEl.appendChild(btn);
    });
  };

  renderList();
  containerEl.appendChild(pop);

  const cRect = containerEl.getBoundingClientRect();
  const pRect = pop.getBoundingClientRect();
  const pos = clampToViewport(clientX, clientY, pRect.width || 256, Math.min(pRect.height || 300, 320), cRect);
  pop.style.left = `${pos.left}px`;
  pop.style.top = `${pos.top}px`;

  input.focus();
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    filtered = !q
      ? [...items]
      : items.filter(
          (it) =>
            String(it.label || '').toLowerCase().includes(q) ||
            String(it.desc || '').toLowerCase().includes(q) ||
            String(it.kind || it.op || '').toLowerCase().includes(q)
        );
    activeIndex = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      closeFloatingMenus(hostRoot);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length) {
        activeIndex = (activeIndex + 1) % filtered.length;
        renderList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length) {
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        renderList();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[activeIndex]) {
        const picked = filtered[activeIndex];
        closeFloatingMenus(hostRoot);
        onPick?.(picked);
      }
    }
  });

  const onOutside = (e) => {
    if (!pop.contains(e.target)) {
      closeFloatingMenus(hostRoot);
      document.removeEventListener('pointerdown', onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
}
