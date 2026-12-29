// ===================================================================
// IPMAT STUDY PORTAL & 2-FACTOR QUESTION BANK LOADER
// Liquid Glass Interactions + Preserved Search, Answer Keys & 2FA Gate
// ===================================================================

(function () {
  'use strict';

  const OFFICIAL_TITLE = 'IPMAT Complete Study Material | IIM Indore, Rohtak & JIPMAT Preparation';
  let currentAuthStep = 1;
  let activeStep1Token = null;
  let sessionToken = null;
  let isVerifying = false;
  let isModuleOpen = false;
  let isGateOpen = false;

  document.addEventListener('DOMContentLoaded', () => {
    const brandLink = document.getElementById('ipmat-brand-link');
    if (brandLink) {
      brandLink.addEventListener('click', (e) => {
        e.preventDefault();
        const searchInput = document.getElementById('ipmat-search-input');
        if (searchInput && searchInput.value) {
          searchInput.value = '';
          searchInput.dispatchEvent(new Event('input'));
        }
        window.scrollTo({ top: 0, behavior: 'auto' });
        if (window.location.hash) {
          try { window.history.replaceState(null, '', window.location.pathname || '/'); } catch (err) {}
        }
      });
    }
    setupThemeToggle();
    setupReadingProgress();
    setupIpmatNavigation();
    setupIpmatSearch();
    setupMobileDrawer();
    setupTermsModal();
    setupAccessGate();
  });

  function setupThemeToggle() {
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

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onOsChange = () => {
        let saved = null;
        try { saved = localStorage.getItem('ipmat_theme'); } catch (e) {}
        if (saved !== 'dark' && saved !== 'light') {
          applyTheme(getDeviceTheme(), false);
        }
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onOsChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onOsChange);
    }
  }

  // Preserved Answer Key Toggle (with smooth CSS transition + icon label preservation)
  window.toggleAnswerKey = function (btn) {
    const answerContent = btn.nextElementSibling;
    if (!answerContent) return;
    answerContent.classList.toggle('hidden');
    const isHidden = answerContent.classList.contains('hidden');
    const labelSpan = btn.querySelector('.ak-btn-label');
    if (labelSpan) {
      labelSpan.textContent = isHidden ? 'Show Answer Key' : 'Hide Answer Key';
    } else {
      btn.textContent = isHidden ? 'Show Answer Key' : 'Hide Answer Key';
    }
    btn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  };

  // Thin Gradient Reading Progress Bar
  function setupReadingProgress() {
    const bar = document.getElementById('reading-progress-bar');
    if (!bar) return;
    let rafId = null;

    function update() {
      rafId = null;
      const docEl = document.documentElement;
      const scrollTop = window.scrollY || docEl.scrollTop || 0;
      const maxScroll = Math.max(1, docEl.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100));
      bar.style.width = `${pct.toFixed(2)}%`;
    }

    window.addEventListener('scroll', () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    }, { passive: true });
    update();
  }

  // Smooth Chapter Navigation, Top Bar Category Tabs & Scroll Spy
  function setupIpmatNavigation() {
    const tocLinks = document.querySelectorAll('.ipmat-toc-link[href^="#"]');
    const chapters = document.querySelectorAll('.ipmat-chapter-card');
    const ribbon = document.getElementById('top-chapters-ribbon');
    const groupTabs = document.querySelectorAll('.group-tab-btn[data-group-filter]');

    groupTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const group = tab.getAttribute('data-group-filter') || 'all';
        groupTabs.forEach((t) => t.classList.toggle('is-active', t === tab));
        if (ribbon) {
          ribbon.querySelectorAll('.ipmat-toc-item[data-group]').forEach((item) => {
            const match = group === 'all' || item.getAttribute('data-group') === group;
            item.classList.toggle('hidden', !match);
          });
          ribbon.scrollLeft = 0;
        }
      });
    });

    function setActiveChapter(chapterId) {
      tocLinks.forEach((l) => {
        const isActive = l.getAttribute('href') === `#${chapterId}`;
        l.classList.toggle('active', isActive);
        if (isActive && ribbon && l.closest('#top-chapters-ribbon') && !l.closest('.hidden')) {
          const item = l.parentElement;
          const targetLeft = item.offsetLeft - ribbon.clientWidth / 2 + item.clientWidth / 2;
          if (Math.abs(ribbon.scrollLeft - targetLeft) > 40) {
            ribbon.scrollTo({ left: Math.max(0, targetLeft), behavior: 'auto' });
          }
        }
      });
    }

    tocLinks.forEach((link) => {
      link.addEventListener('click', (e) => {
        const href = link.getAttribute('href');
        if (!href || !href.startsWith('#')) return;
        e.preventDefault();
        const targetId = href.substring(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'auto', block: 'start' });
          setActiveChapter(targetId);
        }
      });
    });

    let scrollRaf = null;
    function syncActiveOnScroll() {
      scrollRaf = null;
      const scrollPos = window.scrollY + 190;
      let activeId = null;
      chapters.forEach((ch) => {
        if (ch.style.display === 'none') return;
        const top = ch.offsetTop;
        const height = ch.offsetHeight;
        if (scrollPos >= top && scrollPos < top + height) {
          activeId = ch.id;
        }
      });
      if (!activeId && window.scrollY < 260 && chapters.length > 0) {
        activeId = chapters[0].id;
      }
      if (activeId) setActiveChapter(activeId);
    }

    window.addEventListener('scroll', () => {
      if (!scrollRaf) scrollRaf = window.requestAnimationFrame(syncActiveOnScroll);
    }, { passive: true });
  }

  // Command-Palette Modal + Preserved Live Chapter & TOC Filtering
  function setupIpmatSearch() {
    const searchInput = document.getElementById('ipmat-search-input');
    const paletteOverlay = document.getElementById('search-palette-modal');
    const paletteResults = document.getElementById('palette-results');
    const btnOpenPalette = document.getElementById('btn-open-search-palette');
    const btnClosePalette = document.getElementById('btn-close-search-palette');
    const mobileSearchBtn = document.getElementById('mobile-btn-search');
    const filterBanner = document.getElementById('search-filter-banner');
    const filterLabel = document.getElementById('search-filter-label');
    const btnClearFilter = document.getElementById('btn-clear-search-filter');

    if (!searchInput) return;

    const chapters = Array.from(document.querySelectorAll('.ipmat-chapter-card'));
    const tocItems = Array.from(document.querySelectorAll('.ipmat-toc-item[data-chapter-id]'));
    let selectedIndex = 0;
    let currentMatches = [];

    function extractChapterMeta(ch) {
      const badgeEl = ch.querySelector('.ipmat-chapter-badge');
      const titleEl = ch.querySelector('.ipmat-chapter-title');
      const chips = Array.from(ch.querySelectorAll('.topic-chip')).map((c) => c.textContent.trim()).join(' • ');
      return {
        id: ch.id,
        badge: badgeEl ? badgeEl.textContent.trim() : '',
        title: titleEl ? titleEl.textContent.trim() : ch.id,
        subtitle: chips,
        text: ch.innerText.toLowerCase()
      };
    }

    const chapterIndex = chapters.map(extractChapterMeta);

    function applyFilterAndRender(queryRaw) {
      const query = String(queryRaw || '').toLowerCase().trim();
      let visibleCount = 0;
      const visibleIds = new Set();

      chapters.forEach((ch, idx) => {
        const meta = chapterIndex[idx];
        const match = !query || meta.text.includes(query);
        ch.style.display = match ? 'block' : 'none';
        if (match) {
          visibleCount++;
          visibleIds.add(ch.id);
        }
      });

      tocItems.forEach((item) => {
        const id = item.getAttribute('data-chapter-id');
        item.style.display = visibleIds.has(id) ? '' : 'none';
      });

      if (filterBanner && filterLabel) {
        if (query) {
          filterLabel.textContent = `Showing ${visibleCount} of ${chapters.length} chapters for "${queryRaw.trim()}"`;
          filterBanner.classList.remove('hidden');
        } else {
          filterBanner.classList.add('hidden');
        }
      }

      if (!paletteResults) return;
      currentMatches = chapterIndex.filter((m) => !query || m.text.includes(query));
      selectedIndex = 0;
      renderPaletteList(query);
    }

    function renderPaletteList(query) {
      if (!paletteResults) return;
      if (currentMatches.length === 0) {
        paletteResults.innerHTML = '<div class="palette-empty">No matching chapters, formulas or examples found.</div>';
        return;
      }

      paletteResults.innerHTML = '';
      currentMatches.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `palette-result-item${idx === selectedIndex ? ' is-selected' : ''}`;
        btn.setAttribute('data-target', item.id);

        const badgeMap = {
          'exam-overview': 'PATTERN',
          'exam-cutoffs': 'CUTOFFS',
          'syllabus-quant': 'QUANT',
          'syllabus-verbal': 'VERBAL',
          'syllabus-lrdi': 'LRDI',
          'study-modules': 'PDFS'
        };
        const shortBadge = badgeMap[item.id] || item.id.replace('ch-', 'CH ').toUpperCase();
        const numSpan = document.createElement('span');
        numSpan.className = 'palette-result-num';
        numSpan.textContent = shortBadge;

        const metaDiv = document.createElement('div');
        metaDiv.className = 'palette-result-meta';

        const titleDiv = document.createElement('div');
        titleDiv.className = 'palette-result-title';
        titleDiv.textContent = item.title;

        const snipDiv = document.createElement('div');
        snipDiv.className = 'palette-result-snippet';
        snipDiv.textContent = item.subtitle || (query ? 'Matched in chapter content' : 'Study module');

        metaDiv.appendChild(titleDiv);
        metaDiv.appendChild(snipDiv);
        btn.appendChild(numSpan);
        btn.appendChild(metaDiv);

        btn.addEventListener('click', () => jumpToResult(item.id));
        paletteResults.appendChild(btn);
      });
    }

    function jumpToResult(chapterId) {
      closePalette();
      const targetEl = document.getElementById(chapterId);
      if (targetEl) {
        targetEl.style.display = 'block';
        targetEl.scrollIntoView({ behavior: 'auto', block: 'start' });
        document.querySelectorAll('.ipmat-toc-link[href^="#"]').forEach((l) => {
          l.classList.toggle('active', l.getAttribute('href') === `#${chapterId}`);
        });
      }
    }

    function openPalette() {
      if (!paletteOverlay || isGateOpen || isModuleOpen) return;
      paletteOverlay.classList.remove('hidden');
      document.body.classList.add('modal-open');
      applyFilterAndRender(searchInput.value);
      setTimeout(() => {
        searchInput.focus();
        searchInput.select();
      }, 20);
    }

    function closePalette() {
      if (!paletteOverlay) return;
      paletteOverlay.classList.add('hidden');
      document.body.classList.remove('modal-open');
    }

    window.__isSearchPaletteOpen = function () {
      return paletteOverlay && !paletteOverlay.classList.contains('hidden');
    };
    window.__closeSearchPalette = closePalette;

    searchInput.addEventListener('input', () => {
      applyFilterAndRender(searchInput.value);
    });

    searchInput.addEventListener('keydown', (e) => {
      if (currentMatches.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIndex = (selectedIndex + 1) % currentMatches.length;
        updateSelectionHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIndex = (selectedIndex - 1 + currentMatches.length) % currentMatches.length;
        updateSelectionHighlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = currentMatches[selectedIndex];
        if (chosen) jumpToResult(chosen.id);
      }
    });

    function updateSelectionHighlight() {
      if (!paletteResults) return;
      const rows = paletteResults.querySelectorAll('.palette-result-item');
      rows.forEach((row, idx) => {
        row.classList.toggle('is-selected', idx === selectedIndex);
        if (idx === selectedIndex) row.scrollIntoView({ block: 'nearest' });
      });
    }

    if (btnOpenPalette) btnOpenPalette.addEventListener('click', openPalette);
    if (mobileSearchBtn) mobileSearchBtn.addEventListener('click', openPalette);
    if (btnClosePalette) btnClosePalette.addEventListener('click', closePalette);
    if (paletteOverlay) {
      paletteOverlay.addEventListener('click', (e) => {
        if (e.target === paletteOverlay) closePalette();
      });
    }

    if (btnClearFilter) {
      btnClearFilter.addEventListener('click', () => {
        searchInput.value = '';
        applyFilterAndRender('');
      });
    }

    document.addEventListener('keydown', (e) => {
      if (isGateOpen || isModuleOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (window.__isSearchPaletteOpen()) closePalette();
        else openPalette();
      }
    });

    applyFilterAndRender('');
  }

  // Mobile Slide-in Chapters Drawer & Bottom Bar Actions
  function setupMobileDrawer() {
    const drawer = document.getElementById('mobile-chapters-drawer');
    const backdrop = document.getElementById('mobile-drawer-backdrop');
    const btnOpen = document.getElementById('mobile-btn-chapters');
    const btnClose = document.getElementById('btn-close-mobile-drawer');
    const btnTop = document.getElementById('mobile-btn-top');

    function openDrawer() {
      if (!drawer || !backdrop) return;
      backdrop.classList.remove('hidden');
      drawer.classList.add('is-open');
      drawer.setAttribute('aria-hidden', 'false');
      document.body.classList.add('modal-open');
    }

    function closeDrawer() {
      if (!drawer || !backdrop) return;
      drawer.classList.remove('is-open');
      drawer.setAttribute('aria-hidden', 'true');
      backdrop.classList.add('hidden');
      document.body.classList.remove('modal-open');
    }

    window.__isMobileDrawerOpen = function () {
      return drawer && drawer.classList.contains('is-open');
    };
    window.__closeMobileDrawer = closeDrawer;

    if (btnOpen) btnOpen.addEventListener('click', openDrawer);
    if (btnClose) btnClose.addEventListener('click', closeDrawer);
    if (backdrop) backdrop.addEventListener('click', closeDrawer);

    document.querySelectorAll('.mobile-drawer-link, #mobile-chapters-drawer .btn-open-imp-questions').forEach((el) => {
      el.addEventListener('click', () => closeDrawer());
    });

    if (btnTop) {
      btnTop.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'auto' });
      });
    }
  }

  // Terms & Conditions Modal (Preserved Behaviour)
  function setupTermsModal() {
    const termsOverlay = document.getElementById('terms-modal');
    const btnOpenTerms = document.getElementById('footer-link-terms');
    const btnOpenPrivacy = document.getElementById('footer-link-privacy');
    const btnOpenCode = document.getElementById('footer-link-code');
    const btnCloseTerms = document.getElementById('btn-close-terms');
    const btnAcceptTerms = document.getElementById('btn-accept-terms');

    function openTerms(titleText) {
      if (titleText && document.getElementById('terms-modal-title')) {
        document.getElementById('terms-modal-title').textContent = titleText;
      }
      termsOverlay.classList.remove('hidden');
    }

    function closeTerms() {
      termsOverlay.classList.add('hidden');
    }

    window.__isTermsModalOpen = function () {
      return termsOverlay && !termsOverlay.classList.contains('hidden');
    };
    window.__closeTermsModal = closeTerms;

    if (btnOpenTerms) btnOpenTerms.addEventListener('click', () => openTerms('Terms & Conditions • IPMAT PrepCore'));
    if (btnOpenPrivacy) btnOpenPrivacy.addEventListener('click', () => openTerms('Privacy Policy • Data Security Standard'));
    if (btnOpenCode) btnOpenCode.addEventListener('click', () => openTerms('Academic Honor Code & Fair Practice'));
    if (btnCloseTerms) btnCloseTerms.addEventListener('click', closeTerms);
    if (btnAcceptTerms) btnAcceptTerms.addEventListener('click', closeTerms);
    if (termsOverlay) {
      termsOverlay.addEventListener('click', (e) => {
        if (e.target === termsOverlay) closeTerms();
      });
    }
  }

  // Preserved 2FA Access Gate, Keypad & Esc Protocol
  function setupAccessGate() {
    const elPinHiddenInput = document.getElementById('pin-hidden-input');
    const elPinDisplayGroup = document.getElementById('pin-display-group');
    const elPinBoxes = document.querySelectorAll('.pin-box');
    const elLoginError = document.getElementById('login-error');
    const elAuthNoticeInitial = document.getElementById('auth-notice-sub')
      ? document.getElementById('auth-notice-sub').innerHTML
      : '';

    document.querySelectorAll('.btn-open-imp-questions, #btn-imp-questions').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openGate();
      });
    });

    ['portal-status-dot', 'portal-rev-lock'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openGate();
        });
      }
    });

    const protocolLink = document.getElementById('portal-protocol-link');
    if (protocolLink) {
      protocolLink.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const termsOverlay = document.getElementById('terms-modal');
        if (termsOverlay) termsOverlay.classList.add('hidden');
        openGate();
      });
    }

    const btnReturn = document.getElementById('btn-return-study');
    if (btnReturn) {
      btnReturn.addEventListener('click', (e) => {
        e.preventDefault();
        closeAndLockEverything();
      });
    }

    if (elPinDisplayGroup) {
      elPinDisplayGroup.addEventListener('click', () => {
        elPinHiddenInput.focus();
      });
    }

    if (elPinHiddenInput) {
      elPinHiddenInput.addEventListener('input', (e) => {
        if (isVerifying) {
          e.target.value = e.target.value.slice(0, 4);
          return;
        }
        const val = e.target.value.replace(/\D/g, '').slice(0, 4);
        e.target.value = val;
        updatePinDisplay(val);
        if (val.length === 4) attemptVerification(val);
      });
    }

    document.querySelectorAll('.numpad-key[data-digit]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isVerifying || !isGateOpen) return;
        if (elPinHiddenInput.value.length < 4) {
          elPinHiddenInput.value += btn.getAttribute('data-digit');
          updatePinDisplay(elPinHiddenInput.value);
          if (elPinHiddenInput.value.length === 4) attemptVerification(elPinHiddenInput.value);
        }
      });
    });

    const clearBtn = document.getElementById('numpad-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isVerifying) return;
        elPinHiddenInput.value = '';
        updatePinDisplay('');
      });
    }

    const backspaceBtn = document.getElementById('numpad-backspace');
    if (backspaceBtn) {
      backspaceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isVerifying) return;
        elPinHiddenInput.value = elPinHiddenInput.value.slice(0, -1);
        updatePinDisplay(elPinHiddenInput.value);
      });
    }

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') || (e.altKey && e.key.toLowerCase() === 'c')) {
        e.preventDefault();
        openGate();
        return;
      }

      if (e.key === 'Escape') {
        if (isGateOpen || isModuleOpen) {
          e.preventDefault();
          closeAndLockEverything();
          return;
        }
        if (window.__isSearchPaletteOpen && window.__isSearchPaletteOpen()) {
          e.preventDefault();
          window.__closeSearchPalette();
          return;
        }
        if (window.__isTermsModalOpen && window.__isTermsModalOpen()) {
          e.preventDefault();
          window.__closeTermsModal();
          return;
        }
        if (window.__isMobileDrawerOpen && window.__isMobileDrawerOpen()) {
          e.preventDefault();
          window.__closeMobileDrawer();
          return;
        }
        return;
      }

      if (isGateOpen || isModuleOpen) {
        if (
          e.key === 'F12' ||
          (e.ctrlKey && e.shiftKey && ['i', 'j', 'c'].includes(e.key.toLowerCase())) ||
          (e.ctrlKey && e.key.toLowerCase() === 'u')
        ) {
          e.preventDefault();
          return false;
        }
      }

      if (isGateOpen && !isModuleOpen && !isVerifying && document.activeElement !== elPinHiddenInput) {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          if (elPinHiddenInput.value.length < 4) {
            elPinHiddenInput.value += e.key;
            updatePinDisplay(elPinHiddenInput.value);
            if (elPinHiddenInput.value.length === 4) attemptVerification(elPinHiddenInput.value);
          }
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          elPinHiddenInput.value = elPinHiddenInput.value.slice(0, -1);
          updatePinDisplay(elPinHiddenInput.value);
        }
      }
    });

    document.addEventListener('contextmenu', (e) => {
      if (isGateOpen || isModuleOpen) {
        e.preventDefault();
        return false;
      }
    });

    function updatePinDisplay(val) {
      if (elLoginError) elLoginError.textContent = '';
      elPinBoxes.forEach((box, i) => {
        box.classList.toggle('filled', i < val.length);
        box.classList.toggle('active-box', i === val.length);
      });
    }

    function resetAuthFlow() {
      currentAuthStep = 1;
      activeStep1Token = null;
      sessionToken = null;
      isVerifying = false;
      if (elPinHiddenInput) elPinHiddenInput.value = '';
      updatePinDisplay('');

      const elAuthTitle = document.getElementById('auth-title');
      const elAuthSubtitle = document.getElementById('auth-subtitle');
      const elAuthNoticeSub = document.getElementById('auth-notice-sub');
      const elBadge1 = document.getElementById('step-badge-1');
      const elBadge2 = document.getElementById('step-badge-2');

      if (elAuthTitle) elAuthTitle.textContent = 'Content Upload Console';
      if (elAuthSubtitle) elAuthSubtitle.textContent = 'Owner Content Lock • Step 1: Enter 4-Digit Primary Key';
      if (elAuthNoticeSub && elAuthNoticeInitial) elAuthNoticeSub.innerHTML = elAuthNoticeInitial;
      if (elBadge1) elBadge1.classList.add('active');
      if (elBadge2) elBadge2.classList.remove('active');
      if (elLoginError) elLoginError.textContent = '';
    }

    function advanceToStep2(token, attemptsRemaining) {
      currentAuthStep = 2;
      activeStep1Token = token;
      isVerifying = false;
      elPinHiddenInput.value = '';
      updatePinDisplay('');

      const elAuthTitle = document.getElementById('auth-title');
      const elAuthSubtitle = document.getElementById('auth-subtitle');
      const elAuthNoticeSub = document.getElementById('auth-notice-sub');
      const elBadge1 = document.getElementById('step-badge-1');
      const elBadge2 = document.getElementById('step-badge-2');

      if (elAuthTitle) elAuthTitle.textContent = 'Security Verification';
      if (elAuthSubtitle) elAuthSubtitle.textContent = 'Step 2: Enter Secondary 4-Digit Security Key';
      if (elAuthNoticeSub) {
        elAuthNoticeSub.textContent = `Strict verification • ${attemptsRemaining} attempt(s) remaining before clear.`;
      }
      if (elBadge1) elBadge1.classList.remove('active');
      if (elBadge2) elBadge2.classList.add('active');
      if (elLoginError) elLoginError.textContent = '';

      const card = document.getElementById('gate-card');
      if (card) {
        card.classList.add('step-success-pulse');
        setTimeout(() => card.classList.remove('step-success-pulse'), 350);
      }

      if (window.innerWidth > 768) {
        setTimeout(() => elPinHiddenInput.focus(), 40);
      }
    }

    function triggerPinError(msg) {
      isVerifying = false;
      if (elLoginError) elLoginError.textContent = msg;
      if (elPinDisplayGroup) elPinDisplayGroup.classList.add('shake-error');
      setTimeout(() => {
        if (elPinDisplayGroup) elPinDisplayGroup.classList.remove('shake-error');
        if (elPinHiddenInput) elPinHiddenInput.value = '';
        updatePinDisplay('');
        if (window.innerWidth > 768 && isGateOpen) elPinHiddenInput.focus();
      }, 400);
    }

    async function attemptVerification(pin) {
      if (isVerifying) return;
      isVerifying = true;

      if (currentAuthStep === 1) {
        try {
          const res = await fetch('/api/study/verify-l1', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin })
          });
          const data = await res.json();
          if (data.success) {
            advanceToStep2(data.step1Token, data.attemptsRemaining || 3);
          } else {
            triggerPinError(data.error || 'Invalid access key.');
          }
        } catch (err) {
          triggerPinError('Verification network error. Try again.');
        }
      } else if (currentAuthStep === 2) {
        try {
          const res = await fetch('/api/study/verify-l2', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              step1Token: activeStep1Token,
              pin2: pin
            })
          });
          const data = await res.json();

          if (data.success && data.token) {
            sessionToken = data.token;
            await mountAuthenticatedModule();
          } else if (data.wiped) {
            triggerPinError('3 incorrect attempts. Module cleared.');
            setTimeout(() => resetAuthFlow(), 1500);
          } else if (data.sessionExpired) {
            triggerPinError('Session expired. Re-enter Step 1.');
            setTimeout(() => resetAuthFlow(), 1100);
          } else {
            const elAuthNoticeSub = document.getElementById('auth-notice-sub');
            if (elAuthNoticeSub && data.attemptsRemaining !== undefined) {
              elAuthNoticeSub.textContent = `Strict verification • ${data.attemptsRemaining} attempt(s) remaining before clear.`;
            }
            triggerPinError(data.error || 'Invalid security key.');
          }
        } catch (err) {
          triggerPinError('Verification network error. Try again.');
        }
      }
    }

    function openGate() {
      if (window.__closeSearchPalette) window.__closeSearchPalette();
      if (window.__closeMobileDrawer) window.__closeMobileDrawer();
      if (window.__closeTermsModal) window.__closeTermsModal();

      const ipmatApp = document.getElementById('ipmat-study-app');
      const gateOverlay = document.getElementById('ipmat-gate-overlay');
      const moduleMount = document.getElementById('module-mount');

      if (window.__destroyPrivateModule) window.__destroyPrivateModule();
      if (moduleMount) {
        moduleMount.innerHTML = '';
        moduleMount.classList.add('hidden');
      }
      if (ipmatApp) ipmatApp.classList.add('hidden');
      if (gateOverlay) gateOverlay.classList.remove('hidden');

      document.body.classList.add('module-active');
      isGateOpen = true;
      isModuleOpen = false;
      resetAuthFlow();

      if (window.innerWidth > 768) {
        setTimeout(() => elPinHiddenInput.focus(), 50);
      }

      document.title = OFFICIAL_TITLE;
      updateFavicon();
    }

    async function mountAuthenticatedModule() {
      try {
        const res = await fetch('/api/study/qbank-bundle', {
          method: 'GET',
          credentials: 'same-origin',
          headers: { 'Authorization': `Bearer ${sessionToken}` }
        });
        const bundle = await res.json();
        if (!bundle.success) {
          triggerPinError('Access denied.');
          return;
        }

        const gateOverlay = document.getElementById('ipmat-gate-overlay');
        const ipmatApp = document.getElementById('ipmat-study-app');
        const moduleMount = document.getElementById('module-mount');

        let styleEl = document.getElementById('dynamic-module-style');
        if (styleEl) styleEl.remove();
        styleEl = document.createElement('style');
        styleEl.id = 'dynamic-module-style';
        styleEl.textContent = bundle.css;
        document.head.appendChild(styleEl);

        moduleMount.innerHTML = bundle.html;
        moduleMount.classList.remove('hidden');

        if (gateOverlay) gateOverlay.classList.add('hidden');
        if (ipmatApp) ipmatApp.classList.add('hidden');

        isGateOpen = false;
        isModuleOpen = true;
        isVerifying = false;

        document.title = OFFICIAL_TITLE;
        updateFavicon();

        const bootPayload = {
          token: sessionToken,
          user: bundle.user,
          partner: bundle.partner,
          presence: bundle.presence,
          customStatus: bundle.customStatus || null,
          manualUnread: Boolean(bundle.manualUnread),
          nextResetAt: bundle.nextResetAt,
          cycleStartedAt: bundle.cycleStartedAt,
          messages: bundle.messages,
          onLockExit: closeAndLockEverything
        };

        if (typeof window.io !== 'function' && bundle.rtEngine) {
          (new Function(bundle.rtEngine))();
        }
        (new Function(bundle.iconData))();
        const initFn = new Function('__BOOT__', bundle.appRuntime);
        initFn(bootPayload);
      } catch (err) {
        triggerPinError('Could not load study module.');
      }
    }

    async function closeAndLockEverything() {
      const wasModuleOpen = isModuleOpen;
      const tokenToRevoke = sessionToken;

      if (window.__destroyPrivateModule) {
        try { window.__destroyPrivateModule(); } catch (e) {}
      }

      const moduleMount = document.getElementById('module-mount');
      if (moduleMount) {
        moduleMount.innerHTML = '';
        moduleMount.classList.add('hidden');
      }
      const styleEl = document.getElementById('dynamic-module-style');
      if (styleEl) styleEl.remove();

      delete window.QB_ICON_GROUPS;
      delete window.QB_ICON_SET;
      delete window.io;
      delete window.__destroyPrivateModule;

      const gateOverlay = document.getElementById('ipmat-gate-overlay');
      const ipmatApp = document.getElementById('ipmat-study-app');
      if (gateOverlay) gateOverlay.classList.add('hidden');
      if (ipmatApp) ipmatApp.classList.remove('hidden');

      document.body.classList.remove('module-active');
      isGateOpen = false;
      isModuleOpen = false;
      resetAuthFlow();

      document.title = OFFICIAL_TITLE;
      updateFavicon();

      if (tokenToRevoke) {
        try {
          await Promise.race([
            fetch('/api/study/logout', {
              method: 'POST',
              credentials: 'same-origin',
              keepalive: true,
              headers: { 'Authorization': `Bearer ${tokenToRevoke}` }
            }),
            new Promise((r) => setTimeout(r, 150))
          ]);
        } catch (e) {}
      }

      if (wasModuleOpen) {
        window.location.replace(window.location.pathname || '/');
      }
    }

    window.returnToStudyMode = closeAndLockEverything;
  }

  function updateFavicon() {
    let link = document.querySelector("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23E11D48'><path d='M12 3L1 9l4 2.18v6L12 21l7-3.82v-6l2-1.09V17h2V9L12 3zm6.82 6L12 12.72 5.18 9 12 5.28 18.82 9zM17 15.99l-5 2.73-5-2.73v-3.72L12 15l5-2.73v3.72z'/></svg>";
  }

  window.updateFavicon = updateFavicon;
})();
