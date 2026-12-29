// ===================================================================
// VIEW-ONLY PROTECTED PDF READER (/reader.html)
// Progressive PDF.js canvas rendering (instant first-page open, zero download/print)
// ===================================================================

const SLUG_ALIAS = { 'practise-sets': 'quant' };
const VALID_MODULES = new Set(['quant', 'verbal', 'algebra', 'lrdi', 'exam-toolkit', 'practise-sets']);

function getActiveSlug() {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('module') || 'quant').trim().toLowerCase();
  const mapped = SLUG_ALIAS[raw] || raw;
  return VALID_MODULES.has(mapped) ? mapped : 'quant';
}

function highlightActiveNav(slug) {
  document.querySelectorAll('.module-nav-btn[data-module]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-module') === slug);
  });
}

function installDownloadDeterrents() {
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    return false;
  });

  document.addEventListener('dragstart', (e) => {
    if (e.target && (e.target.closest('.reader-stage') || e.target.tagName === 'CANVAS')) {
      e.preventDefault();
    }
  });

  document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && ['s', 'p', 'u'].includes(key)) {
      e.preventDefault();
      return false;
    }
    if (mod && e.shiftKey && key === 's') {
      e.preventDefault();
    }
  });
}

function setupReaderThemeToggle() {
  const btn = document.getElementById('btn-theme-toggle');
  const SUN_SVG = '<svg class="lucide-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>';
  const MOON_SVG = '<svg class="lucide-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  function getDeviceTheme() {
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }

  function applyTheme(theme, persist) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    if (btn) {
      btn.innerHTML = next === 'dark' ? SUN_SVG : MOON_SVG;
      btn.setAttribute('aria-label', next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      btn.title = next === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    }
    if (persist) {
      try { localStorage.setItem('ipmat_theme', next); } catch (e) {}
    }
  }

  let initial = null;
  try { initial = localStorage.getItem('ipmat_theme'); } catch (e) {}
  applyTheme((initial === 'dark' || initial === 'light') ? initial : getDeviceTheme(), false);

  if (btn) {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark', true);
    });
  }
}

async function initReader() {
  setupReaderThemeToggle();
  installDownloadDeterrents();

  const slug = getActiveSlug();
  highlightActiveNav(slug);

  const elTitle = document.getElementById('reader-module-title');
  const elSub = document.getElementById('reader-module-subtitle');
  const elStatusCard = document.getElementById('reader-status-card');
  const elEmptyHead = document.getElementById('reader-empty-heading');
  const elEmptyDesc = document.getElementById('reader-empty-desc');
  const elCanvasStack = document.getElementById('reader-canvas-stack');
  const elPageReadout = document.getElementById('reader-page-readout');
  const elZoomReadout = document.getElementById('reader-zoom-readout');
  const btnPrev = document.getElementById('btn-page-prev');
  const btnNext = document.getElementById('btn-page-next');
  const btnZoomOut = document.getElementById('btn-zoom-out');
  const btnZoomIn = document.getElementById('btn-zoom-in');

  let meta = null;
  try {
    const res = await fetch(`/api/study/pdf-meta/${encodeURIComponent(slug)}`);
    meta = await res.json();
  } catch (err) {
    meta = null;
  }

  if (!meta || !meta.success) {
    if (elTitle) elTitle.textContent = 'Module Not Found';
    if (elEmptyHead) elEmptyHead.textContent = 'Section Unavailable';
    if (elEmptyDesc) elEmptyDesc.textContent = 'Please select one of the five study books from the header above.';
    return;
  }

  document.title = `${meta.title} — View-Only | IPMAT PrepCore`;
  if (elTitle) elTitle.textContent = meta.title;
  if (elSub) elSub.textContent = meta.subtitle;

  if (!meta.configured) {
    if (elEmptyHead) elEmptyHead.textContent = `${meta.title} — Ready for PDF Link`;
    if (elEmptyDesc) {
      elEmptyDesc.textContent =
        'This view-only PDF container is ready. Once your PDF link or file is connected to this module, every page will load directly inside this protected reader without download or print controls.';
    }
    return;
  }

  try {
    if (elEmptyHead) elEmptyHead.textContent = `Loading ${meta.title}...`;
    if (elEmptyDesc) elEmptyDesc.textContent = 'Preparing protected document pages...';

    const pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

    const streamRes = await fetch(`/api/study/pdf-stream/${encodeURIComponent(slug)}`, {
      headers: { 'X-Reader-Client': 'ipmat-view' }
    });

    if (!streamRes.ok) {
      const errData = await streamRes.json().catch(() => null);
      if (errData && errData.useFallbackEmbed && meta.fallbackEmbedUrl) {
        renderSandboxedFallback(meta.fallbackEmbedUrl);
        return;
      }
      throw new Error('Could not load PDF stream');
    }

    const pdfBytes = await streamRes.arrayBuffer();
    const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;

    elStatusCard.classList.add('hidden');
    elCanvasStack.classList.remove('hidden');
    elCanvasStack.innerHTML = '';

    let zoomScale = 1.0;
    let currentPage = 1;
    let renderGeneration = 0;
    const totalPages = pdfDoc.numPages;

    const firstPage = await pdfDoc.getPage(1);
    const defaultVp = firstPage.getViewport({ scale: 1 });
    const aspectRatio = defaultVp.height / defaultVp.width;

    const pageFrames = [];
    for (let p = 1; p <= totalPages; p++) {
      const frame = document.createElement('div');
      frame.className = 'reader-page-frame';
      frame.dataset.page = String(p);

      const canvas = document.createElement('canvas');
      canvas.className = 'reader-page-canvas';
      const shield = document.createElement('div');
      shield.className = 'reader-shield';

      frame.appendChild(canvas);
      frame.appendChild(shield);
      elCanvasStack.appendChild(frame);
      pageFrames.push({ pageNum: p, frame, canvas, renderedGen: 0, rendering: false });
    }

    function sizePlaceholders() {
      const stageWidth = Math.max(280, Math.min(860, elCanvasStack.clientWidth - 8));
      const targetW = Math.floor(stageWidth * zoomScale);
      const targetH = Math.floor(targetW * aspectRatio);
      for (const item of pageFrames) {
        if (item.renderedGen !== renderGeneration) {
          item.canvas.style.width = `${targetW}px`;
          item.canvas.style.height = `${targetH}px`;
        }
      }
    }

    async function renderSinglePage(item, gen) {
      if (gen !== renderGeneration) return;
      if (item.renderedGen === gen || item.rendering) return;
      item.rendering = true;
      try {
        const page = await pdfDoc.getPage(item.pageNum);
        if (gen !== renderGeneration) return;
        const stageWidth = Math.max(280, Math.min(860, elCanvasStack.clientWidth - 8));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = (stageWidth / baseViewport.width) * zoomScale;
        const viewport = page.getViewport({ scale: fitScale });

        item.canvas.width = Math.floor(viewport.width * dpr);
        item.canvas.height = Math.floor(viewport.height * dpr);
        item.canvas.style.width = `${Math.floor(viewport.width)}px`;
        item.canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = item.canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        await page.render({ canvasContext: ctx, viewport }).promise;
        item.renderedGen = gen;
      } finally {
        item.rendering = false;
      }
    }

    async function renderPriorityPages() {
      renderGeneration += 1;
      const gen = renderGeneration;
      sizePlaceholders();
      updateControls();

      // Render current viewport neighborhood immediately (instant startup)
      const start = Math.max(1, currentPage - 1);
      const end = Math.min(totalPages, currentPage + 3);
      for (let p = start; p <= end; p++) {
        await renderSinglePage(pageFrames[p - 1], gen);
      }

      // Queue remaining pages gently in the background so scrolling stays instant
      const remaining = pageFrames.filter((item) => item.renderedGen !== gen);
      for (const item of remaining) {
        if (gen !== renderGeneration) return;
        await renderSinglePage(item, gen);
      }
    }

    // Prioritize visible pages via IntersectionObserver + update scroll page readout
    if (typeof IntersectionObserver !== 'undefined') {
      const obs = new IntersectionObserver((entries) => {
        let topVisiblePage = null;
        for (const entry of entries) {
          const pNum = parseInt(entry.target.dataset.page || '0', 10);
          if (entry.isIntersecting && pNum > 0) {
            renderSinglePage(pageFrames[pNum - 1], renderGeneration);
            if (topVisiblePage === null || pNum < topVisiblePage) {
              topVisiblePage = pNum;
            }
          }
        }
        if (topVisiblePage !== null && topVisiblePage !== currentPage) {
          currentPage = topVisiblePage;
          updateControls();
        }
      }, { rootMargin: '600px 0px', threshold: 0.15 });

      pageFrames.forEach((item) => obs.observe(item.frame));
    }

    function updateControls() {
      elPageReadout.textContent = `Page ${currentPage} / ${totalPages}`;
      elZoomReadout.textContent = `${Math.round(zoomScale * 100)}%`;
      btnPrev.disabled = currentPage <= 1;
      btnNext.disabled = currentPage >= totalPages;
      btnZoomOut.disabled = zoomScale <= 0.7;
      btnZoomIn.disabled = zoomScale >= 1.8;
    }

    btnPrev.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage -= 1;
        pageFrames[currentPage - 1].frame.scrollIntoView({ block: 'start' });
        updateControls();
      }
    });

    btnNext.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage += 1;
        pageFrames[currentPage - 1].frame.scrollIntoView({ block: 'start' });
        updateControls();
      }
    });

    btnZoomOut.addEventListener('click', () => {
      if (zoomScale > 0.7) {
        zoomScale = Math.round((zoomScale - 0.15) * 100) / 100;
        renderPriorityPages();
      }
    });

    btnZoomIn.addEventListener('click', () => {
      if (zoomScale < 1.8) {
        zoomScale = Math.round((zoomScale + 0.15) * 100) / 100;
        renderPriorityPages();
      }
    });

    await renderPriorityPages();
  } catch (err) {
    if (elEmptyHead) elEmptyHead.textContent = 'Unable to Display Document';
    if (elEmptyDesc) {
      elEmptyDesc.textContent = 'Check that the linked PDF URL is publicly readable and points directly to a PDF file.';
    }
  }

  function renderSandboxedFallback(embedUrl) {
    elStatusCard.classList.add('hidden');
    elCanvasStack.classList.remove('hidden');
    elCanvasStack.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.src = embedUrl;
    frame.className = 'reader-fallback-iframe';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    elCanvasStack.appendChild(frame);
  }
}

document.addEventListener('DOMContentLoaded', initReader);
