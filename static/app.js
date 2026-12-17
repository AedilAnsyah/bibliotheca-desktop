/* ==========================================================================
   BIBLIOTHECA — Desktop Library App & Full-Size 3D Paper Flipbook Engine
   ========================================================================== */

(() => {
  'use strict';

  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/static/vendor/pdf.worker.min.js';
  }

  // ========================================================================
  // PERSISTENCE (localStorage)
  // ========================================================================
  const STORAGE_KEY = 'bibliotheca_domestica_v2';

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('bibliotheca_domestica_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          progress: parsed.progress || {},
          favorites: parsed.favorites || {},
          bookmarks: parsed.bookmarks || {},
          prefs: Object.assign(
            { tone: 'classic', sound: true, singlePage: false, view: 'shelf', pinHud: false },
            parsed.prefs || {}
          ),
        };
      }
    } catch (_) {}
    return {
      progress: {},
      favorites: {},
      bookmarks: {},
      prefs: { tone: 'classic', sound: true, singlePage: false, view: 'shelf', pinHud: false },
    };
  }

  const store = loadStore();

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  // ========================================================================
  // STATE
  // ========================================================================
  const state = {
    catalog: null,
    books: [],
    booksById: new Map(),
    langFilter: 'all',
    catFilter: 'all',
    searchQuery: '',
    sortBy: 'category',
    viewMode: store.prefs.view === 'list' ? 'list' : 'shelf',
    activeSheetBook: null,
  };

  const reader = {
    isOpen: false,
    book: null,
    pdfDoc: null,
    totalPages: 0,
    currentPage: 1,
    pageFlip: null,
    pageNodes: [],
    rendered: new Map(),
    rendering: new Set(),
    pageWidth: 520,
    pageHeight: 740,
    aspectRatio: 0.69,
    zoom: 1.0,
    panX: 0,
    panY: 0,
    isPanning: false,
    panStartX: 0,
    panStartY: 0,
    hudTimer: null,
    sessionToken: 0,
  };

  // ========================================================================
  // PROCEDURAL PAPER-FLIP SOUND (Web Audio API — 100% Offline)
  // ========================================================================
  let audioCtx = null;

  function playPageFlipSound() {
    if (!store.prefs.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const duration = 0.25;
      const sr = audioCtx.sampleRate;
      const len = Math.floor(sr * duration);
      const buffer = audioCtx.createBuffer(1, len, sr);
      const data = buffer.getChannelData(0);

      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        const t = i / len;
        const env = Math.sin(Math.PI * t) * (0.65 + 0.35 * Math.sin(Math.PI * t * 2.4));
        data[i] = (b0 + b1 + b2 + w * 0.14) * env * 0.5;
      }

      const src = audioCtx.createBufferSource();
      src.buffer = buffer;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(1.15, now);
      filter.frequency.setValueAtTime(920, now);
      filter.frequency.exponentialRampToValueAtTime(2150, now + 0.11);
      filter.frequency.exponentialRampToValueAtTime(720, now + duration);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(audioCtx.destination);
      src.start(now);
      src.stop(now + duration);
    } catch (_) {}
  }

  // ========================================================================
  // DOM REFERENCES
  // ========================================================================
  const $ = (id) => document.getElementById(id);

  const els = {
    sidebar: $('sidebar'),
    btnToggleSidebar: $('btn-toggle-sidebar'),
    countAll: $('count-all'),
    countId: $('count-id'),
    countEn: $('count-en'),
    countReading: $('count-reading'),
    countFav: $('count-fav'),
    sidebarCategories: $('sidebar-categories'),
    btnChooseFolder: $('btn-choose-folder'),
    btnRescan: $('btn-rescan'),

    searchInput: $('search-input'),
    searchClear: $('search-clear'),
    resultsSummary: $('results-summary'),
    sortSelect: $('sort-select'),
    continueSection: $('continue-section'),
    continueStrip: $('continue-strip'),
    booksContainer: $('books-container'),

    // Editorial Side Sheet
    sheetBackdrop: $('sheet-backdrop'),
    bookSheet: $('book-sheet'),
    sheetKicker: $('sheet-kicker'),
    sheetClose: $('sheet-close'),
    sheetCover: $('sheet-cover'),
    sheetBadges: $('sheet-badges'),
    sheetTitle: $('sheet-title'),
    sheetAuthor: $('sheet-author'),
    sheetSpecs: $('sheet-specs'),
    sheetOpenBtn: $('sheet-open-btn'),
    sheetOpenLabel: $('sheet-open-label'),
    sheetFavBtn: $('sheet-fav-btn'),
    sheetProgressBox: $('sheet-progress-box'),
    sheetProgressText: $('sheet-progress-text'),
    sheetProgressFill: $('sheet-progress-fill'),
    sheetResetProgress: $('sheet-reset-progress'),
    sheetThemes: $('sheet-themes'),
    sheetSynSection: $('sheet-syn-section'),
    sheetSynopsis: $('sheet-synopsis'),
    sheetWhySection: $('sheet-why-section'),
    sheetWhy: $('sheet-why'),
    sheetCompareSection: $('sheet-compare-section'),
    sheetCompare: $('sheet-compare'),

    // Reader Desk
    readerOverlay: $('reader-overlay'),
    readerTopbar: $('reader-topbar'),
    readerBottombar: $('reader-bottombar'),
    readerBack: $('reader-back'),
    readerTitle: $('reader-title'),
    readerAuthor: $('reader-author'),
    btnLayout: $('btn-layout'),
    layoutLabel: $('layout-label'),
    btnTone: $('btn-tone'),
    toneLabel: $('tone-label'),
    btnSound: $('btn-sound'),
    soundLabel: $('sound-label'),
    btnBookmark: $('btn-bookmark'),
    bookmarkLabel: $('bookmark-label'),
    btnBookmarksList: $('btn-bookmarks-list'),
    bookmarksCount: $('bookmarks-count'),
    btnPinHud: $('btn-pin-hud'),
    btnFullscreen: $('btn-fullscreen'),
    bookmarksPopover: $('bookmarks-popover'),
    bookmarksClose: $('bookmarks-close'),
    bookmarksItems: $('bookmarks-items'),

    deskViewport: $('desk-viewport'),
    readerLoader: $('reader-loader'),
    loaderText: $('loader-text'),
    bookPanLayer: $('book-pan-layer'),
    bookStage: $('book-stage'),
    flipbookMount: $('flipbook-mount'),
    deskPrevArrow: $('desk-prev-arrow'),
    deskNextArrow: $('desk-next-arrow'),

    btnFirstPage: $('btn-first-page'),
    btnPrevPage: $('btn-prev-page'),
    btnNextPage: $('btn-next-page'),
    btnLastPage: $('btn-last-page'),
    pageInput: $('page-input'),
    pageTotal: $('page-total'),
    pageSlider: $('page-slider'),
    btnZoomOut: $('btn-zoom-out'),
    btnZoomReset: $('btn-zoom-reset'),
    btnZoomIn: $('btn-zoom-in'),

    toast: $('toast'),
  };

  // ========================================================================
  // UTILITIES
  // ========================================================================
  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2400);
  }

  function formatSize(bytes) {
    if (!bytes) return '—';
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ========================================================================
  // CATALOG LOADING & SIDEBAR
  // ========================================================================
  async function loadCatalog(rescan = false) {
    try {
      const resp = await fetch(rescan ? '/api/rescan' : '/api/books', {
        method: rescan ? 'POST' : 'GET',
      });
      if (!resp.ok) throw new Error('Gagal memuat katalog');
      const data = await resp.json();
      applyCatalogData(data);
      if (rescan) showToast(`Koleksi diperbarui: ${data.total} buku.`);
    } catch (err) {
      els.resultsSummary.textContent = err.message;
    }
  }

  function applyCatalogData(data) {
    state.catalog = data;
    state.books = data.books || [];
    state.booksById = new Map(state.books.map((b) => [b.id, b]));

    els.countAll.textContent = data.total;
    els.countId.textContent = data.idCount;
    els.countEn.textContent = data.enCount;

    renderSidebarCategories(data.categories || []);
    updateCounts();
    renderContinueStrip();
    renderBooks();
  }

  function updateCounts() {
    const readingCount = Object.keys(store.progress).filter((id) => state.booksById.has(id)).length;
    const favCount = Object.keys(store.favorites).filter((id) => store.favorites[id] && state.booksById.has(id)).length;
    els.countReading.textContent = readingCount;
    els.countFav.textContent = favCount;
  }

  function renderSidebarCategories(categories) {
    const allBtn = `
      <button class="nav-item ${state.catFilter === 'all' ? 'active' : ''}" data-cat="all">
        <span class="cat-num-badge">—</span>
        <span class="nav-text">Semua Rak</span>
        <span class="nav-count">${state.books.length}</span>
      </button>`;

    const items = categories.map((c) => {
      const numStr = String(c.num).padStart(2, '0');
      const total = (c.idCount || 0) + (c.enCount || 0);
      const active = String(state.catFilter) === String(c.num) ? 'active' : '';
      return `
        <button class="nav-item ${active}" data-cat="${c.num}" title="${escapeHtml(c.name)}">
          <span class="cat-num-badge">${numStr}</span>
          <span class="nav-text">${escapeHtml(c.name)}</span>
          <span class="nav-count">${total}</span>
        </button>`;
    });

    els.sidebarCategories.innerHTML = allBtn + items.join('');
    els.sidebarCategories.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.catFilter = btn.dataset.cat;
        els.sidebarCategories.querySelectorAll('[data-cat]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderBooks();
        $('library-scroll').scrollTop = 0;
      });
    });
  }

  function renderContinueStrip() {
    const entries = Object.entries(store.progress)
      .filter(([id]) => state.booksById.has(id))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, 8);

    if (!entries.length || state.searchQuery.trim() || state.langFilter !== 'all' || state.catFilter !== 'all') {
      els.continueSection.classList.add('hidden');
      return;
    }

    els.continueSection.classList.remove('hidden');
    els.continueStrip.innerHTML = entries
      .map(([id, prog]) => {
        const b = state.booksById.get(id);
        const pct = prog.total ? Math.min(100, Math.round((prog.page / prog.total) * 100)) : 0;
        return `
          <div class="continue-card" data-open-id="${b.id}">
            <div class="continue-thumb">
              <img src="/cover/${b.id}" loading="lazy" alt="${escapeHtml(b.title)}" onerror="this.remove();" />
            </div>
            <div class="continue-meta">
              <div class="continue-title">${escapeHtml(b.title)}</div>
              <div class="continue-sub">Hal. ${prog.page} dari ${prog.total || '?'} · ${pct}%</div>
              <div class="mini-progress-track"><div class="mini-progress-fill" style="width:${pct}%"></div></div>
            </div>
          </div>`;
      })
      .join('');

    els.continueStrip.querySelectorAll('.continue-card').forEach((card) => {
      card.addEventListener('click', () => {
        const book = state.booksById.get(card.dataset.openId);
        if (book) openReader(book);
      });
    });
  }

  function getFilteredBooks() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.books.filter((b) => {
      if (state.langFilter === 'id' && b.language !== 'id') return false;
      if (state.langFilter === 'en' && b.language !== 'en') return false;
      if (state.langFilter === 'reading' && !store.progress[b.id]) return false;
      if (state.langFilter === 'favorites' && !store.favorites[b.id]) return false;
      if (state.catFilter !== 'all' && String(b.categoryNum) !== String(state.catFilter)) return false;
      if (q) {
        const themesStr = (b.themes || []).join(' ');
        const hay = `${b.title} ${b.author} ${b.year} ${b.categoryName} ${b.synopsis || b.description} ${themesStr} ${b.whyRead || ''} ${b.compareNote || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list];
    switch (state.sortBy) {
      case 'title':
        list.sort((a, b) => a.title.localeCompare(b.title, 'id'));
        break;
      case 'author':
        list.sort((a, b) => a.author.localeCompare(b.author, 'id') || a.title.localeCompare(b.title, 'id'));
        break;
      case 'reading-order':
        list.sort((a, b) => (a.readingOrder || 9999) - (b.readingOrder || 9999) || a.title.localeCompare(b.title, 'id'));
        break;
      case 'year-desc':
        list.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
        break;
      case 'year-asc':
        list.sort((a, b) => (parseInt(a.year, 10) || 9999) - (parseInt(b.year, 10) || 9999));
        break;
      case 'recent':
        list.sort((a, b) => ((store.progress[b.id]?.updatedAt) || 0) - ((store.progress[a.id]?.updatedAt) || 0));
        break;
      default:
        list.sort((a, b) => a.categoryNum - b.categoryNum || a.title.localeCompare(b.title, 'id'));
    }
    return list;
  }

  function bookTileHtml(b) {
    const hasProg = !!store.progress[b.id];
    return `
      <article class="book-tile" data-book-id="${b.id}">
        <div class="book-jacket-stage">
          <div class="book-jacket" style="background: linear-gradient(155deg, ${b.palette.bg} 0%, ${b.palette.spine} 100%);">
            <img class="book-jacket-img" src="/cover/${b.id}" loading="lazy" alt="${escapeHtml(b.title)}"
              onerror="this.parentElement.classList.add('no-cover'); this.remove();" />
            <div class="book-fallback-cover">
              <div class="fallback-title">${escapeHtml(b.title)}</div>
              <div class="fallback-author">${escapeHtml(b.author)}</div>
            </div>
            ${hasProg ? '<div class="tile-ribbon" title="Sedang dibaca"></div>' : ''}
            <button class="tile-quick-btn" data-quick-open="${b.id}">Baca Sekarang</button>
          </div>
        </div>
        <div class="tile-caption">
          <h3 class="tile-title" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</h3>
          <div class="tile-meta">
            <span class="tile-author">${escapeHtml(b.author)}</span>
            <span class="tile-lang ${b.language}">${b.language.toUpperCase()}</span>
          </div>
        </div>
      </article>`;
  }

  function listRowHtml(b) {
    const prog = store.progress[b.id];
    const snippet = b.synopsis || b.description || '';
    return `
      <article class="list-row" data-book-id="${b.id}">
        <div class="list-thumb">
          <img src="/cover/${b.id}" loading="lazy" alt="${escapeHtml(b.title)}" onerror="this.remove();" />
        </div>
        <div class="list-main">
          <h3 class="list-title">${escapeHtml(b.title)}</h3>
          <div class="list-sub">${escapeHtml(b.author)}${b.year ? ` · ${escapeHtml(b.year)}` : ''} · ${escapeHtml(b.categoryName)}</div>
          ${snippet ? `<p class="list-snippet">${escapeHtml(snippet)}</p>` : ''}
        </div>
        <div class="list-right">
          ${prog ? `<span class="list-pill">Hal. ${prog.page}/${prog.total || '?'}</span>` : ''}
          <span class="list-pill">${b.language.toUpperCase()}</span>
          <span class="list-pill">${formatSize(b.sizeBytes)}</span>
        </div>
      </article>`;
  }

  function renderBooks() {
    renderContinueStrip();
    const books = getFilteredBooks();
    els.resultsSummary.textContent = `${books.length} jilid`;

    if (!books.length) {
      els.booksContainer.innerHTML = `<div class="empty-state">Tidak ada jilid yang cocok di rak ini.</div>`;
      return;
    }

    if (state.viewMode === 'list') {
      els.booksContainer.innerHTML = `<div class="catalog-list">${books.map(listRowHtml).join('')}</div>`;
    } else if (state.sortBy === 'category' && state.catFilter === 'all') {
      const grouped = new Map();
      for (const b of books) {
        if (!grouped.has(b.categoryNum)) {
          grouped.set(b.categoryNum, { num: b.categoryNum, name: b.categoryName, items: [] });
        }
        grouped.get(b.categoryNum).items.push(b);
      }
      const sections = [];
      for (const g of grouped.values()) {
        sections.push(`
          <section class="shelf-group">
            <div class="shelf-header">
              <span class="shelf-num">${String(g.num).padStart(2, '0')}</span>
              <h2 class="shelf-title">${escapeHtml(g.name)}</h2>
              <span class="shelf-count">${g.items.length} jilid</span>
            </div>
            <div class="books-grid">${g.items.map(bookTileHtml).join('')}</div>
          </section>`);
      }
      els.booksContainer.innerHTML = sections.join('');
    } else {
      els.booksContainer.innerHTML = `<div class="books-grid">${books.map(bookTileHtml).join('')}</div>`;
    }

    els.booksContainer.querySelectorAll('[data-quick-open]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const book = state.booksById.get(btn.dataset.quickOpen);
        if (book) openReader(book);
      });
    });

    els.booksContainer.querySelectorAll('[data-book-id]').forEach((card) => {
      card.addEventListener('click', () => {
        const book = state.booksById.get(card.dataset.bookId);
        if (book) openBookSheet(book);
      });
    });
  }

  // ========================================================================
  // EDITORIAL RIGHT-SIDE BOOK SHEET
  // ========================================================================
  function openBookSheet(book) {
    state.activeSheetBook = book;
    els.sheetKicker.textContent = `Rak ${String(book.categoryNum).padStart(2, '0')} · ${book.categoryName}`;

    els.sheetCover.style.background = `linear-gradient(155deg, ${book.palette.bg} 0%, ${book.palette.spine} 100%)`;
    els.sheetCover.innerHTML = `<img src="/cover/${book.id}" alt="${escapeHtml(book.title)}" onerror="this.remove();" />`;

    const badges = [`<span class="sheet-badge">${escapeHtml(book.languageLabel)}</span>`];
    if (book.readingLevelLabel) {
      badges.push(`<span class="sheet-badge muted">${escapeHtml(book.readingLevelLabel)}</span>`);
    }
    els.sheetBadges.innerHTML = badges.join('');

    els.sheetTitle.textContent = book.title;
    els.sheetAuthor.textContent = book.author;

    const specs = [];
    if (book.year) specs.push(`<span>Terbit ${escapeHtml(book.year)}</span>`);
    specs.push(`<span>${formatSize(book.sizeBytes)}</span>`);
    if (book.readingOrder) specs.push(`<span>Urutan Baca #${book.readingOrder}</span>`);
    els.sheetSpecs.innerHTML = specs.join('<span>·</span>');

    const prog = store.progress[book.id];
    if (prog && prog.total) {
      const pct = Math.min(100, Math.round((prog.page / prog.total) * 100));
      els.sheetProgressText.textContent = `Halaman ${prog.page} dari ${prog.total} (${pct}%)`;
      els.sheetProgressFill.style.width = `${pct}%`;
      els.sheetProgressBox.classList.remove('hidden');
      els.sheetOpenLabel.textContent = `Lanjutkan (Hal. ${prog.page})`;
    } else {
      els.sheetProgressBox.classList.add('hidden');
      els.sheetOpenLabel.textContent = 'Buka di Meja Baca';
    }

    els.sheetFavBtn.classList.toggle('active', !!store.favorites[book.id]);

    if (book.themes && book.themes.length) {
      els.sheetThemes.innerHTML = book.themes.map((t) => `<span class="theme-chip">${escapeHtml(t)}</span>`).join('');
      els.sheetThemes.classList.remove('hidden');
    } else {
      els.sheetThemes.classList.add('hidden');
    }

    const syn = book.synopsis || book.description;
    if (syn) {
      els.sheetSynopsis.textContent = syn;
      els.sheetSynSection.classList.remove('hidden');
    } else {
      els.sheetSynSection.classList.add('hidden');
    }

    if (book.whyRead) {
      els.sheetWhy.textContent = book.whyRead;
      els.sheetWhySection.classList.remove('hidden');
    } else {
      els.sheetWhySection.classList.add('hidden');
    }

    if (book.compareNote) {
      els.sheetCompare.textContent = book.compareNote;
      els.sheetCompareSection.classList.remove('hidden');
    } else {
      els.sheetCompareSection.classList.add('hidden');
    }

    els.sheetBackdrop.classList.remove('hidden');
    els.bookSheet.classList.remove('hidden');
  }

  function closeBookSheet() {
    els.sheetBackdrop.classList.add('hidden');
    els.bookSheet.classList.add('hidden');
    state.activeSheetBook = null;
  }

  // ========================================================================
  // FULL-SIZE WALNUT DESK 3D PAPER FLIPBOOK READER
  // ========================================================================
  const TONES = [
    { key: 'classic', label: 'Krem Klasik' },
    { key: 'original', label: 'Putih Asli' },
    { key: 'night', label: 'Malam Hangat' },
  ];

  function applyReaderPrefsUI() {
    const toneObj = TONES.find((t) => t.key === store.prefs.tone) || TONES[0];
    els.readerOverlay.dataset.tone = toneObj.key;
    els.toneLabel.textContent = toneObj.label;

    els.layoutLabel.textContent = store.prefs.singlePage ? '1 Halaman' : '2 Halaman';
    els.btnLayout.classList.toggle('active', store.prefs.singlePage);

    els.soundLabel.textContent = store.prefs.sound ? 'Suara' : 'Hening';
    els.btnSound.classList.toggle('active', store.prefs.sound);

    els.btnPinHud.classList.toggle('active', !!store.prefs.pinHud);
    if (store.prefs.pinHud) {
      els.readerOverlay.classList.remove('hud-hidden');
      clearTimeout(reader.hudTimer);
    }
  }

  function wakeHud(autoHideDelay = 2600) {
    if (!reader.isOpen) return;
    els.readerOverlay.classList.remove('hud-hidden');
    clearTimeout(reader.hudTimer);
    if (!store.prefs.pinHud) {
      reader.hudTimer = setTimeout(() => {
        if (reader.isOpen && els.bookmarksPopover.classList.contains('hidden') && document.activeElement !== els.pageInput) {
          els.readerOverlay.classList.add('hud-hidden');
        }
      }, autoHideDelay);
    }
  }

  function clearRenderedCache() {
    for (const item of reader.rendered.values()) {
      if (item.url) URL.revokeObjectURL(item.url);
    }
    reader.rendered.clear();
    reader.rendering.clear();
  }

  function destroyFlipbook() {
    if (reader.pageFlip) {
      try { reader.pageFlip.destroy(); } catch (_) {}
      reader.pageFlip = null;
    }
    els.flipbookMount.innerHTML = '';
    reader.pageNodes = [];
    clearRenderedCache();
  }

  function resetPan() {
    reader.panX = 0;
    reader.panY = 0;
    els.bookPanLayer.style.transform = 'translate3d(0, 0, 0)';
  }

  async function openReader(book, forceStartPage = null) {
    closeBookSheet();
    reader.sessionToken += 1;
    const token = reader.sessionToken;

    reader.isOpen = true;
    reader.book = book;
    reader.zoom = 1.0;
    resetPan();
    els.btnZoomReset.textContent = '100%';
    els.bookStage.style.transform = 'scale(1)';
    els.deskViewport.classList.remove('zoomed');

    els.readerTitle.textContent = book.title;
    els.readerAuthor.textContent = book.author;
    applyReaderPrefsUI();
    updateBookmarksUI();

    els.readerOverlay.classList.remove('hidden');
    els.bookPanLayer.classList.add('hidden');
    els.readerLoader.classList.remove('hidden');
    els.loaderText.textContent = `Membuka "${book.title}"...`;
    wakeHud(3500);

    destroyFlipbook();
    if (reader.pdfDoc) {
      try { await reader.pdfDoc.destroy(); } catch (_) {}
      reader.pdfDoc = null;
    }

    try {
      const loadingTask = pdfjsLib.getDocument({
        url: `/pdf/${book.id}`,
        rangeChunkSize: 65536 * 4,
        disableAutoFetch: true,
        disableStream: false,
      });

      const pdfDoc = await loadingTask.promise;
      if (token !== reader.sessionToken) {
        pdfDoc.destroy();
        return;
      }

      reader.pdfDoc = pdfDoc;
      reader.totalPages = pdfDoc.numPages;

      const firstPage = await pdfDoc.getPage(1);
      if (token !== reader.sessionToken) return;
      const vp1 = firstPage.getViewport({ scale: 1 });
      const rawAspect = vp1.width / vp1.height;
      reader.aspectRatio = Math.max(0.56, Math.min(0.95, rawAspect));

      const saved = store.progress[book.id];
      const startPage = forceStartPage
        ? Math.max(1, Math.min(forceStartPage, reader.totalPages))
        : (saved && saved.page >= 1 && saved.page <= reader.totalPages ? saved.page : 1);

      reader.currentPage = startPage;
      els.pageTotal.textContent = reader.totalPages;
      els.pageInput.max = reader.totalPages;
      els.pageSlider.max = reader.totalPages;

      await buildFlipbookInstance(startPage, token);
    } catch (err) {
      if (token !== reader.sessionToken) return;
      els.loaderText.textContent = `Gagal membuka PDF (${err.message || 'berkas rusak / terenkripsi'}).`;
    }
  }

  // Maximizes physical book reading area (~94% of viewport height, NO artificial 780px cap!)
  function computeBookDimensions() {
    const vpW = window.innerWidth;
    const vpH = window.innerHeight;
    const single = store.prefs.singlePage || vpW < 760;

    // Leave only minimal breathing margin around the wooden desk (HUD floats cleanly over edge)
    const availH = Math.max(400, vpH - (store.prefs.pinHud ? 128 : 34));
    const availW = Math.max(320, vpW - 104);

    let pageH = Math.floor(availH);
    let pageW = Math.round(pageH * reader.aspectRatio);

    const maxPageW = single ? availW : Math.floor(availW / 2);
    if (pageW > maxPageW) {
      pageW = maxPageW;
      pageH = Math.round(pageW / reader.aspectRatio);
    }

    reader.pageWidth = Math.max(260, pageW);
    reader.pageHeight = Math.max(360, pageH);
    return { pageW: reader.pageWidth, pageH: reader.pageHeight, single };
  }

  async function buildFlipbookInstance(startPage, token) {
    destroyFlipbook();
    const { pageW, pageH, single } = computeBookDimensions();

    const mountWidth = single ? pageW : pageW * 2;
    els.flipbookMount.style.width = `${mountWidth}px`;
    els.flipbookMount.style.height = `${pageH}px`;

    const flipEl = document.createElement('div');
    flipEl.className = 'flipbook-canvas-host';
    els.flipbookMount.appendChild(flipEl);

    const frag = document.createDocumentFragment();
    const nodes = [];
    for (let p = 1; p <= reader.totalPages; p++) {
      const div = document.createElement('div');
      div.className = 'book-page' + (p === 1 ? ' hard-cover' : '');
      if (p === 1 || p === reader.totalPages) {
        div.dataset.density = 'hard';
      }
      div.dataset.pdfPage = String(p);
      div.innerHTML = `
        <div class="page-content-wrap">
          <div class="page-placeholder">Halaman ${p}</div>
          <img class="page-img hidden" alt="Halaman ${p}" draggable="false" />
        </div>`;
      nodes.push(div);
      frag.appendChild(div);
    }
    flipEl.appendChild(frag);
    reader.pageNodes = nodes;

    const initialList = getPagesAround(startPage);
    await Promise.all(initialList.slice(0, 3).map((p) => renderPdfPage(p, token)));
    if (token !== reader.sessionToken) return;

    const pf = new St.PageFlip(flipEl, {
      width: pageW,
      height: pageH,
      size: 'fixed',
      usePortrait: single,
      showCover: !single,
      startPage: startPage - 1,
      drawShadow: true,
      maxShadowOpacity: 0.52,
      flippingTime: 620,
      autoSize: false,
      showPageCorners: true,
      mobileScrollSupport: false,
      clickEventForward: true,
      useMouseEvents: true,
    });

    pf.loadFromHTML(nodes);

    pf.on('flip', (ev) => {
      const newPage = (ev.data || 0) + 1;
      reader.currentPage = newPage;
      playPageFlipSound();
      syncPageControls();
      persistProgress();
      scheduleSurroundingRenders(newPage, token);
    });

    reader.pageFlip = pf;
    reader.currentPage = startPage;

    els.readerLoader.classList.add('hidden');
    els.bookPanLayer.classList.remove('hidden');
    syncPageControls();
    persistProgress();
    scheduleSurroundingRenders(startPage, token);
  }

  function getPagesAround(centerPage) {
    return [centerPage, centerPage + 1, centerPage - 1, centerPage + 2, centerPage - 2, centerPage + 3]
      .filter((p) => p >= 1 && p <= reader.totalPages);
  }

  function scheduleSurroundingRenders(centerPage, token) {
    getPagesAround(centerPage).forEach((p) => renderPdfPage(p, token));

    for (const [p, entry] of reader.rendered.entries()) {
      if (Math.abs(p - centerPage) > 10) {
        if (entry.url) URL.revokeObjectURL(entry.url);
        reader.rendered.delete(p);
        const node = reader.pageNodes[p - 1];
        if (node) {
          const img = node.querySelector('.page-img');
          const ph = node.querySelector('.page-placeholder');
          if (img) { img.src = ''; img.classList.add('hidden'); }
          if (ph) ph.classList.remove('hidden');
        }
      }
    }
  }

  async function renderPdfPage(pageNum, token) {
    if (!reader.pdfDoc || token !== reader.sessionToken) return;
    if (pageNum < 1 || pageNum > reader.totalPages) return;

    const scaleTag = reader.zoom > 1.2 ? 'hi' : 'std';
    const existing = reader.rendered.get(pageNum);
    if (existing && existing.scaleTag === scaleTag) return;
    if (reader.rendering.has(pageNum)) return;

    reader.rendering.add(pageNum);
    try {
      const page = await reader.pdfDoc.getPage(pageNum);
      if (token !== reader.sessionToken) return;

      const baseVp = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1.5, 2);
      const zoomBoost = reader.zoom > 1.2 ? Math.min(reader.zoom, 2.0) : 1;
      let scale = (reader.pageWidth / baseVp.width) * dpr * zoomBoost;
      if (baseVp.height * scale > 2600) {
        scale = 2600 / baseVp.height;
      }

      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport }).promise;
      if (token !== reader.sessionToken) return;

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob || token !== reader.sessionToken) return;

      const blobUrl = URL.createObjectURL(blob);
      const prev = reader.rendered.get(pageNum);
      if (prev && prev.url) URL.revokeObjectURL(prev.url);
      reader.rendered.set(pageNum, { url: blobUrl, scaleTag });

      const node = reader.pageNodes[pageNum - 1];
      if (node) {
        const img = node.querySelector('.page-img');
        const ph = node.querySelector('.page-placeholder');
        if (img) {
          img.src = blobUrl;
          img.classList.remove('hidden');
        }
        if (ph) ph.classList.add('hidden');
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch (_) {
    } finally {
      reader.rendering.delete(pageNum);
    }
  }

  function syncPageControls() {
    els.pageInput.value = reader.currentPage;
    els.pageSlider.value = reader.currentPage;

    const bookId = reader.book?.id;
    const bms = (bookId && store.bookmarks[bookId]) || [];
    const isBookmarked = bms.includes(reader.currentPage);
    els.btnBookmark.classList.toggle('active', isBookmarked);
    els.bookmarkLabel.textContent = isBookmarked ? 'Ditandai' : 'Tandai';
    els.bookmarksCount.textContent = bms.length;
  }

  function persistProgress() {
    if (!reader.book || !reader.totalPages) return;
    store.progress[reader.book.id] = {
      page: reader.currentPage,
      total: reader.totalPages,
      updatedAt: Date.now(),
    };
    saveStore();
    updateCounts();
  }

  function goToPage(targetPage) {
    if (!reader.pageFlip) return;
    const p = Math.max(1, Math.min(reader.totalPages, targetPage));
    reader.pageFlip.turnToPage(p - 1);
    reader.currentPage = p;
    syncPageControls();
    persistProgress();
    scheduleSurroundingRenders(p, reader.sessionToken);
  }

  function setZoom(newZoom) {
    const z = Math.max(0.8, Math.min(2.4, Math.round(newZoom * 100) / 100));
    reader.zoom = z;
    els.bookStage.style.transform = `scale(${z})`;
    els.btnZoomReset.textContent = `${Math.round(z * 100)}%`;
    els.deskViewport.classList.toggle('zoomed', z > 1.05);
    if (z <= 1.02) resetPan();
    if (z > 1.2 && reader.isOpen) {
      scheduleSurroundingRenders(reader.currentPage, reader.sessionToken);
    }
  }

  function toggleBookmarkCurrent() {
    if (!reader.book) return;
    const id = reader.book.id;
    const list = store.bookmarks[id] ? [...store.bookmarks[id]] : [];
    const idx = list.indexOf(reader.currentPage);
    if (idx >= 0) {
      list.splice(idx, 1);
      showToast(`Penanda halaman ${reader.currentPage} dihapus.`);
    } else {
      list.push(reader.currentPage);
      list.sort((a, b) => a - b);
      showToast(`Halaman ${reader.currentPage} ditandai.`);
    }
    store.bookmarks[id] = list;
    saveStore();
    syncPageControls();
    updateBookmarksUI();
  }

  function updateBookmarksUI() {
    const id = reader.book?.id;
    const list = (id && store.bookmarks[id]) || [];
    els.bookmarksCount.textContent = list.length;
    if (!list.length) {
      els.bookmarksItems.innerHTML = `<p style="text-align:center;color:#7a6b59;font-size:0.82rem;padding:14px 6px;margin:0;">Belum ada halaman ditandai.</p>`;
      return;
    }
    els.bookmarksItems.innerHTML = list
      .map(
        (p) => `
          <div class="bm-item" data-bm-page="${p}">
            <span>Halaman ${p}</span>
            <button class="bm-del" data-bm-del="${p}" title="Hapus">Hapus</button>
          </div>`
      )
      .join('');

    els.bookmarksItems.querySelectorAll('[data-bm-page]').forEach((el) => {
      el.addEventListener('click', () => {
        goToPage(parseInt(el.dataset.bmPage, 10));
        els.bookmarksPopover.classList.add('hidden');
      });
    });
    els.bookmarksItems.querySelectorAll('[data-bm-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = parseInt(btn.dataset.bmDel, 10);
        store.bookmarks[id] = (store.bookmarks[id] || []).filter((x) => x !== p);
        saveStore();
        syncPageControls();
        updateBookmarksUI();
      });
    });
  }

  async function toggleFullscreen() {
    try {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.toggle_fullscreen) {
        await window.pywebview.api.toggle_fullscreen();
        return;
      }
      if (!document.fullscreenElement) {
        await els.readerOverlay.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (_) {}
  }

  async function closeReader() {
    reader.sessionToken += 1;
    reader.isOpen = false;
    clearTimeout(reader.hudTimer);
    destroyFlipbook();
    if (reader.pdfDoc) {
      try { await reader.pdfDoc.destroy(); } catch (_) {}
      reader.pdfDoc = null;
    }
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch (_) {}
    }
    els.bookmarksPopover.classList.add('hidden');
    els.readerOverlay.classList.add('hidden');
    els.readerOverlay.classList.remove('hud-hidden');
    renderBooks();
  }

  // ========================================================================
  // EVENTS
  // ========================================================================
  els.btnToggleSidebar.addEventListener('click', () => {
    els.sidebar.classList.toggle('collapsed');
  });

  document.querySelectorAll('.sidebar [data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.langFilter = btn.dataset.lang;
      document.querySelectorAll('.sidebar [data-lang]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderBooks();
      $('library-scroll').scrollTop = 0;
    });
  });

  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    els.searchClear.classList.toggle('hidden', !state.searchQuery);
    renderBooks();
  });

  els.searchClear.addEventListener('click', () => {
    els.searchInput.value = '';
    state.searchQuery = '';
    els.searchClear.classList.add('hidden');
    renderBooks();
    els.searchInput.focus();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sortBy = els.sortSelect.value;
    renderBooks();
  });

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.viewMode);
    btn.addEventListener('click', () => {
      state.viewMode = btn.dataset.view;
      store.prefs.view = state.viewMode;
      saveStore();
      document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderBooks();
    });
  });

  els.btnRescan.addEventListener('click', () => loadCatalog(true));

  els.btnChooseFolder.addEventListener('click', async () => {
    try {
      let chosen = null;
      if (window.pywebview && window.pywebview.api && window.pywebview.api.choose_folder) {
        chosen = await window.pywebview.api.choose_folder();
      } else {
        chosen = window.prompt('Masukkan path folder koleksi PDF:', state.catalog?.libraryRoot || '');
      }
      if (!chosen) return;
      const resp = await fetch('/api/library-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: chosen }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Gagal mengganti folder');
      applyCatalogData(data);
      showToast(`Folder koleksi diganti (${data.total} buku).`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Side Sheet events
  els.sheetClose.addEventListener('click', closeBookSheet);
  els.sheetBackdrop.addEventListener('click', closeBookSheet);
  els.sheetOpenBtn.addEventListener('click', () => {
    if (state.activeSheetBook) openReader(state.activeSheetBook);
  });
  els.sheetFavBtn.addEventListener('click', () => {
    const b = state.activeSheetBook;
    if (!b) return;
    store.favorites[b.id] = !store.favorites[b.id];
    saveStore();
    updateCounts();
    els.sheetFavBtn.classList.toggle('active', !!store.favorites[b.id]);
    showToast(store.favorites[b.id] ? 'Ditambahkan ke favorit.' : 'Dihapus dari favorit.');
  });
  els.sheetResetProgress.addEventListener('click', () => {
    const b = state.activeSheetBook;
    if (!b) return;
    delete store.progress[b.id];
    saveStore();
    updateCounts();
    openReader(b, 1);
  });

  // Reader HUD controls
  els.readerBack.addEventListener('click', closeReader);

  els.btnTone.addEventListener('click', () => {
    const idx = TONES.findIndex((t) => t.key === store.prefs.tone);
    store.prefs.tone = TONES[(idx + 1) % TONES.length].key;
    saveStore();
    applyReaderPrefsUI();
    wakeHud();
  });

  els.btnLayout.addEventListener('click', () => {
    store.prefs.singlePage = !store.prefs.singlePage;
    saveStore();
    applyReaderPrefsUI();
    if (reader.isOpen && reader.pdfDoc) {
      buildFlipbookInstance(reader.currentPage, reader.sessionToken);
    }
    wakeHud();
  });

  els.btnSound.addEventListener('click', () => {
    store.prefs.sound = !store.prefs.sound;
    saveStore();
    applyReaderPrefsUI();
    if (store.prefs.sound) playPageFlipSound();
    wakeHud();
  });

  els.btnPinHud.addEventListener('click', () => {
    store.prefs.pinHud = !store.prefs.pinHud;
    saveStore();
    applyReaderPrefsUI();
    if (reader.isOpen && reader.pdfDoc) {
      buildFlipbookInstance(reader.currentPage, reader.sessionToken);
    }
  });

  els.btnBookmark.addEventListener('click', () => { toggleBookmarkCurrent(); wakeHud(); });
  els.btnBookmarksList.addEventListener('click', () => {
    els.bookmarksPopover.classList.toggle('hidden');
    wakeHud(6000);
  });
  els.bookmarksClose.addEventListener('click', () => els.bookmarksPopover.classList.add('hidden'));
  els.btnFullscreen.addEventListener('click', toggleFullscreen);

  // Page navigation
  const prevAction = () => reader.pageFlip && reader.pageFlip.flipPrev('bottom');
  const nextAction = () => reader.pageFlip && reader.pageFlip.flipNext('bottom');

  els.deskPrevArrow.addEventListener('click', prevAction);
  els.deskNextArrow.addEventListener('click', nextAction);
  els.btnPrevPage.addEventListener('click', prevAction);
  els.btnNextPage.addEventListener('click', nextAction);
  els.btnFirstPage.addEventListener('click', () => goToPage(1));
  els.btnLastPage.addEventListener('click', () => goToPage(reader.totalPages));

  els.pageInput.addEventListener('change', () => {
    const val = parseInt(els.pageInput.value, 10);
    if (!Number.isNaN(val)) goToPage(val);
  });
  els.pageSlider.addEventListener('change', () => {
    const val = parseInt(els.pageSlider.value, 10);
    if (!Number.isNaN(val)) goToPage(val);
  });

  // Zoom controls + Ctrl+Wheel + Double-click + Drag-to-Pan
  els.btnZoomIn.addEventListener('click', () => { setZoom(reader.zoom + 0.15); wakeHud(); });
  els.btnZoomOut.addEventListener('click', () => { setZoom(reader.zoom - 0.15); wakeHud(); });
  els.btnZoomReset.addEventListener('click', () => { setZoom(1.0); wakeHud(); });

  els.deskViewport.addEventListener('wheel', (e) => {
    if (!reader.isOpen) return;
    if (e.ctrlKey) {
      e.preventDefault();
      setZoom(reader.zoom + (e.deltaY < 0 ? 0.12 : -0.12));
      wakeHud();
    }
  }, { passive: false });

  els.deskViewport.addEventListener('dblclick', (e) => {
    if (!reader.isOpen) return;
    if (e.target.closest('button')) return;
    setZoom(reader.zoom > 1.1 ? 1.0 : 1.45);
  });

  els.deskViewport.addEventListener('mousedown', (e) => {
    if (!reader.isOpen || reader.zoom <= 1.05) return;
    if (e.target.closest('button')) return;
    reader.isPanning = true;
    reader.panStartX = e.clientX - reader.panX;
    reader.panStartY = e.clientY - reader.panY;
    els.deskViewport.classList.add('panning');
  });

  window.addEventListener('mousemove', (e) => {
    if (!reader.isOpen) return;
    if (reader.isPanning) {
      reader.panX = e.clientX - reader.panStartX;
      reader.panY = e.clientY - reader.panStartY;
      els.bookPanLayer.style.transform = `translate3d(${reader.panX}px, ${reader.panY}px, 0)`;
      return;
    }
    if (e.clientY < 72 || e.clientY > window.innerHeight - 72) {
      wakeHud(2600);
    }
  });

  window.addEventListener('mouseup', () => {
    if (reader.isPanning) {
      reader.isPanning = false;
      els.deskViewport.classList.remove('panning');
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (!reader.isOpen) {
      if (e.key === 'Escape' && !els.bookSheet.classList.contains('hidden')) {
        closeBookSheet();
      } else if (e.key === '/' && document.activeElement !== els.searchInput) {
        e.preventDefault();
        els.searchInput.focus();
      }
      return;
    }
    if (e.target.tagName === 'INPUT') return;

    if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      nextAction();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevAction();
    } else if (e.key === 'Escape') {
      closeReader();
    } else if (e.key === '+' || e.key === '=') {
      setZoom(reader.zoom + 0.15);
      wakeHud();
    } else if (e.key === '-') {
      setZoom(reader.zoom - 0.15);
      wakeHud();
    } else if (e.key === '0') {
      setZoom(1.0);
      wakeHud();
    } else if (e.key.toLowerCase() === 'b') {
      toggleBookmarkCurrent();
      wakeHud();
    } else if (e.key.toLowerCase() === 'f') {
      toggleFullscreen();
    }
  });

  let resizeTimer = null;
  function handleDeskResize() {
    if (!reader.isOpen || !reader.pdfDoc) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      buildFlipbookInstance(reader.currentPage, reader.sessionToken);
    }, 240);
  }
  window.addEventListener('resize', handleDeskResize);
  document.addEventListener('fullscreenchange', handleDeskResize);

  loadCatalog(false);
})();
