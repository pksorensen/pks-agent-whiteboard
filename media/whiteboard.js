// @ts-check
(function () {
  const vscode = acquireVsCodeApi();

  const viewport = document.getElementById('viewport');
  const world = document.getElementById('world');
  const hint = document.getElementById('hint');
  const zoomReadout = document.getElementById('zoom-readout');

  /** @type {Map<string, { el: HTMLElement, card: any }>} */
  const nodes = new Map();

  // ---- pan/zoom state ----
  let pan = { x: 0, y: 0 };
  let zoom = 1;
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 3;

  function applyTransform() {
    world.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
    zoomReadout.textContent = Math.round(zoom * 100) + '%';
  }

  // ---- world <-> screen coordinate helpers ----
  function screenToWorld(sx, sy) {
    const rect = viewport.getBoundingClientRect();
    return {
      x: (sx - rect.left - pan.x) / zoom,
      y: (sy - rect.top - pan.y) / zoom,
    };
  }

  // ---- pan: drag empty space ----
  let panning = null;
  viewport.addEventListener('mousedown', (e) => {
    if (e.target !== viewport && e.target !== world) return;
    panning = { startX: e.clientX, startY: e.clientY, originPan: { ...pan } };
    viewport.classList.add('panning');
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!panning) return;
    pan.x = panning.originPan.x + (e.clientX - panning.startX);
    pan.y = panning.originPan.y + (e.clientY - panning.startY);
    applyTransform();
  });
  window.addEventListener('mouseup', () => {
    if (!panning) return;
    panning = null;
    viewport.classList.remove('panning');
  });

  // ---- zoom: ctrl/cmd + wheel ----
  viewport.addEventListener(
    'wheel',
    (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const wp = screenToWorld(e.clientX, e.clientY);
      const factor = Math.exp(-e.deltaY * 0.0015);
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
      // keep cursor over the same world point
      const rect = viewport.getBoundingClientRect();
      pan.x = e.clientX - rect.left - wp.x * next;
      pan.y = e.clientY - rect.top - wp.y * next;
      zoom = next;
      applyTransform();
    },
    { passive: false },
  );

  // ---- card drag from header ----
  let dragging = null;
  function startCardDrag(el, e) {
    const id = el.dataset.id;
    const card = nodes.get(id)?.card;
    if (!card) return;
    dragging = {
      id,
      el,
      startMouse: screenToWorld(e.clientX, e.clientY),
      startCard: { x: card.x, y: card.y },
    };
    el.classList.add('dragging');
    e.preventDefault();
    e.stopPropagation();
  }
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const card = nodes.get(dragging.id)?.card;
    if (!card) return;
    card.x = dragging.startCard.x + (w.x - dragging.startMouse.x);
    card.y = dragging.startCard.y + (w.y - dragging.startMouse.y);
    dragging.el.style.left = card.x + 'px';
    dragging.el.style.top = card.y + 'px';
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    const card = nodes.get(dragging.id)?.card;
    dragging.el.classList.remove('dragging');
    if (card) {
      vscode.postMessage({ type: 'move', id: card.id, x: card.x, y: card.y, w: card.w, h: card.h });
    }
    dragging = null;
  });

  // ---- card resize from corner ----
  let resizing = null;
  function startResize(el, e) {
    const id = el.dataset.id;
    const card = nodes.get(id)?.card;
    if (!card) return;
    resizing = {
      id,
      el,
      startMouse: screenToWorld(e.clientX, e.clientY),
      startSize: { w: card.w, h: card.h },
    };
    e.preventDefault();
    e.stopPropagation();
  }
  window.addEventListener('mousemove', (e) => {
    if (!resizing) return;
    const w = screenToWorld(e.clientX, e.clientY);
    const card = nodes.get(resizing.id)?.card;
    if (!card) return;
    card.w = Math.max(120, resizing.startSize.w + (w.x - resizing.startMouse.x));
    card.h = Math.max(80, resizing.startSize.h + (w.y - resizing.startMouse.y));
    resizing.el.style.width = card.w + 'px';
    resizing.el.style.height = card.h + 'px';
  });
  window.addEventListener('mouseup', () => {
    if (!resizing) return;
    const card = nodes.get(resizing.id)?.card;
    if (card) {
      vscode.postMessage({ type: 'move', id: card.id, x: card.x, y: card.y, w: card.w, h: card.h });
    }
    resizing = null;
  });

  // ---- helpers ----
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function basename(p) {
    if (!p) return '';
    const ix = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return ix >= 0 ? p.slice(ix + 1) : p;
  }

  // ---- modal (fullscreen) ----
  function openImageModal(src) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<button class="close" aria-label="Close">×</button><img src="${esc(src)}" />`;
    m.addEventListener('click', () => m.remove());
    document.body.appendChild(m);
  }
  function openDrawioModal(xml) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<button class="close" aria-label="Close">×</button>
      <iframe src="https://embed.diagrams.net/?embed=1&proto=json&ui=atlas&libraries=1&spin=1"></iframe>`;
    const closeBtn = m.querySelector('.close');
    closeBtn.addEventListener('click', () => m.remove());
    document.body.appendChild(m);
    const iframe = m.querySelector('iframe');
    const onMsg = (ev) => {
      if (ev.source !== iframe.contentWindow) return;
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      if (data.event === 'init') {
        iframe.contentWindow.postMessage(JSON.stringify({ action: 'load', xml }), '*');
      }
    };
    window.addEventListener('message', onMsg);
    m.addEventListener('click', (e) => {
      if (e.target === m) {
        window.removeEventListener('message', onMsg);
        m.remove();
      }
    });
  }

  // ---- card rendering ----
  function makeCard(card) {
    const el = document.createElement('article');
    el.className = `card ${card.kind}${card.kind === 'postit' ? ' color-' + (card.color || 'yellow') : ''}`;
    el.dataset.id = card.id;
    el.style.left = card.x + 'px';
    el.style.top = card.y + 'px';
    el.style.width = card.w + 'px';
    el.style.height = card.h + 'px';

    const title =
      card.kind === 'image' ? basename(card.path)
      : card.title || (card.kind === 'postit' ? 'Note' : 'Diagram');

    const header = document.createElement('header');
    header.innerHTML = `<span class="title">${esc(title)}</span>
      <span class="actions">${card.kind === 'drawio' ? '<button class="open-drawio" title="Open">⛶</button>' : ''}<button class="close" title="Remove">×</button></span>`;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      startCardDrag(el, e);
    });
    el.appendChild(header);

    const body = document.createElement('div');
    body.className = 'body';

    if (card.kind === 'image') {
      const img = document.createElement('img');
      img.src = card.src ?? '';
      img.alt = card.caption ?? title;
      img.loading = 'lazy';
      body.appendChild(img);
      body.addEventListener('click', (e) => {
        // Click → open file in editor; shift-click → in-webview fullscreen
        if (e.shiftKey) openImageModal(card.src ?? '');
        else vscode.postMessage({ type: 'open', path: card.path });
      });
    } else if (card.kind === 'postit') {
      const ta = document.createElement('textarea');
      ta.value = card.text ?? '';
      ta.addEventListener('mousedown', (e) => e.stopPropagation());
      ta.addEventListener('change', () => {
        card.text = ta.value;
        vscode.postMessage({ type: 'edit', id: card.id, text: ta.value });
      });
      body.appendChild(ta);
    } else if (card.kind === 'drawio') {
      const loading = document.createElement('div');
      loading.className = 'loading';
      loading.textContent = 'Loading drawio…';
      body.appendChild(loading);
      const iframe = document.createElement('iframe');
      iframe.src = 'https://embed.diagrams.net/?embed=1&proto=json&ui=atlas&chrome=0&spin=1';
      iframe.addEventListener('load', () => loading.remove());
      body.appendChild(iframe);
      const onMsg = (ev) => {
        if (ev.source !== iframe.contentWindow) return;
        let data;
        try { data = JSON.parse(ev.data); } catch { return; }
        if (data.event === 'init') {
          iframe.contentWindow.postMessage(JSON.stringify({ action: 'load', xml: card.xml }), '*');
        }
      };
      window.addEventListener('message', onMsg);
      el._drawioListener = onMsg;
    }
    el.appendChild(body);

    const resize = document.createElement('div');
    resize.className = 'resize';
    resize.addEventListener('mousedown', (e) => startResize(el, e));
    el.appendChild(resize);

    header.querySelector('.close').addEventListener('click', (e) => {
      e.stopPropagation();
      vscode.postMessage({ type: 'remove', id: card.id });
    });
    const drawioBtn = header.querySelector('.open-drawio');
    if (drawioBtn) {
      drawioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openDrawioModal(card.xml);
      });
    }

    return el;
  }

  function addCard(card) {
    const existing = nodes.get(card.id);
    if (existing) {
      // replace (used for /update)
      teardown(existing);
      existing.el.remove();
      nodes.delete(card.id);
    }
    const el = makeCard(card);
    world.appendChild(el);
    nodes.set(card.id, { el, card });
    syncHint();
  }

  function teardown(node) {
    if (node.el._drawioListener) {
      window.removeEventListener('message', node.el._drawioListener);
    }
  }

  function moveCard(id, x, y, w, h) {
    const node = nodes.get(id);
    if (!node) return;
    node.card.x = x;
    node.card.y = y;
    node.el.style.left = x + 'px';
    node.el.style.top = y + 'px';
    if (typeof w === 'number') {
      node.card.w = w;
      node.el.style.width = w + 'px';
    }
    if (typeof h === 'number') {
      node.card.h = h;
      node.el.style.height = h + 'px';
    }
  }

  function removeCard(id) {
    const node = nodes.get(id);
    if (!node) return;
    teardown(node);
    node.el.remove();
    nodes.delete(id);
    syncHint();
  }

  function resetAll(cards) {
    for (const [, n] of nodes) teardown(n);
    world.innerHTML = '';
    nodes.clear();
    for (const c of cards) addCard(c);
    syncHint();
  }

  function syncHint() {
    hint.classList.toggle('hidden', nodes.size > 0);
  }

  window.addEventListener('message', (event) => {
    const m = event.data;
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'card') addCard(m.card);
    else if (m.type === 'reset') resetAll(m.cards ?? []);
    else if (m.type === 'removed') removeCard(m.id);
    else if (m.type === 'moved') moveCard(m.id, m.x, m.y, m.w, m.h);
  });

  applyTransform();
  syncHint();
})();
