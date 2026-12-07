/* =========================================================================
   MERI TAIYARI — PREMIUM STRUCTURED STUDY NOTES MODULE
   Lazy-loads /notes/index.json & /notes/<subjectId>.json on demand.
   Features: Section-grouped textbook layout, color-coded numbered heading
   boxes, quick in-chapter topic jump, global search, and reading controls.
   ========================================================================= */
(function () {
  'use strict';

  const FONT_SCALES = ['sm', 'md', 'lg', 'xl'];
  const STORAGE_FONT_KEY = 'mt_notes_font_scale';
  const STORAGE_LAST_CH_PREFIX = 'mt_notes_last_ch_';
  const NOTES_DATA_VERSION = '20261206k';

  const state = {
    view: 'hub', // 'hub' | 'chapters' | 'reader'
    indexData: null,
    indexError: null,
    subjectCache: new Map(),
    activeSubjectId: null,
    activeChapterIdx: 0,
    groupFilter: 'all',
    hubQuery: '',
    readerQuery: '',
    fontScaleIdx: 1,
    wired: false,
    loadingIndex: false
  };

  try {
    const savedScale = localStorage.getItem(STORAGE_FONT_KEY);
    const idx = FONT_SCALES.indexOf(savedScale);
    if (idx !== -1) state.fontScaleIdx = idx;
  } catch (e) {}

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightText(text, query) {
    const safe = escHtml(text);
    if (!query || query.length < 2) return safe;
    const escapedQ = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safe.replace(new RegExp(`(${escapedQ})`, 'gi'), '<mark class="mt-notes-mark">$1</mark>');
    } catch (e) {
      return safe;
    }
  }

  function getEl(id) {
    return document.getElementById(id);
  }

  function wireEvents() {
    if (state.wired) return;
    state.wired = true;

    const hubSearch = getEl('notes-hub-search');
    if (hubSearch) {
      hubSearch.addEventListener('input', function () {
        state.hubQuery = (this.value || '').trim();
        renderHub();
      });
    }

    const readerSearch = getEl('notes-reader-search');
    if (readerSearch) {
      let timer = null;
      readerSearch.addEventListener('input', function () {
        const val = (this.value || '').trim();
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.readerQuery = val;
          renderActiveChapter();
        }, 140);
      });
    }

    const backBtn = getEl('btn-notes-back');
    if (backBtn) {
      backBtn.addEventListener('click', function () {
        backToHub();
      });
    }

    const chSelect = getEl('notes-chapter-select');
    if (chSelect) {
      chSelect.addEventListener('change', function () {
        const nextIdx = parseInt(this.value, 10);
        if (!Number.isNaN(nextIdx)) {
          selectChapter(nextIdx);
        }
      });
    }

    const prevBtn = getEl('btn-notes-prev-ch');
    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        if (state.activeChapterIdx > 0) {
          selectChapter(state.activeChapterIdx - 1);
        }
      });
    }

    const nextBtn = getEl('btn-notes-next-ch');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        const sub = state.subjectCache.get(state.activeSubjectId);
        if (sub && state.activeChapterIdx < sub.chapters.length - 1) {
          selectChapter(state.activeChapterIdx + 1);
        }
      });
    }

    const decBtn = getEl('btn-notes-font-dec');
    const incBtn = getEl('btn-notes-font-inc');
    if (decBtn) {
      decBtn.addEventListener('click', function () {
        if (state.fontScaleIdx > 0) {
          state.fontScaleIdx--;
          applyFontScale();
        }
      });
    }
    if (incBtn) {
      incBtn.addEventListener('click', function () {
        if (state.fontScaleIdx < FONT_SCALES.length - 1) {
          state.fontScaleIdx++;
          applyFontScale();
        }
      });
    }

    const root = getEl('notes-subjects-root');
    if (root) {
      root.addEventListener('click', function (e) {
        const retryBtn = e.target.closest('[data-notes-retry="index"]');
        if (retryBtn) {
          state.indexError = null;
          renderHub();
          ensureIndexLoaded().then(() => renderHub());
          return;
        }
        const filterBtn = e.target.closest('[data-notes-group-filter]');
        if (filterBtn) {
          state.groupFilter = filterBtn.getAttribute('data-notes-group-filter') || 'all';
          renderHub();
          return;
        }
        const card = e.target.closest('[data-notes-subject]');
        if (!card) return;
        const subId = card.getAttribute('data-notes-subject');
        const chAttr = card.getAttribute('data-notes-chapter');
        const chIdx = chAttr != null ? parseInt(chAttr, 10) : null;
        if (subId) openSubject(subId, Number.isNaN(chIdx) ? null : chIdx);
      });
    }

    const chaptersList = getEl('notes-chapters-list');
    if (chaptersList) {
      chaptersList.addEventListener('click', function (e) {
        const retryBtn = e.target.closest('[data-notes-retry="chapters"]');
        if (retryBtn && state.activeSubjectId) {
          openSubject(state.activeSubjectId, null);
          return;
        }
        const chBtn = e.target.closest('[data-open-ch-idx]');
        if (!chBtn) return;
        const idx = parseInt(chBtn.getAttribute('data-open-ch-idx'), 10);
        if (!Number.isNaN(idx)) openChapter(idx);
      });
    }

    const strip = getEl('notes-chapter-chips');
    if (strip) {
      strip.addEventListener('click', function (e) {
        const btn = e.target.closest('[data-ch-idx]');
        if (!btn) return;
        const idx = parseInt(btn.getAttribute('data-ch-idx'), 10);
        if (!Number.isNaN(idx)) selectChapter(idx);
      });
    }

    // In-chapter topic outline smooth jump & subject retry
    const article = getEl('notes-reader-content');
    if (article) {
      article.addEventListener('click', function (e) {
        const retrySubBtn = e.target.closest('[data-notes-retry="subject"]');
        if (retrySubBtn && state.activeSubjectId) {
          openSubject(state.activeSubjectId, state.activeChapterIdx);
          return;
        }
        const tocBtn = e.target.closest('[data-jump-sec]');
        if (!tocBtn) return;
        const targetId = tocBtn.getAttribute('data-jump-sec');
        const targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl && typeof targetEl.scrollIntoView === 'function') {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    applyFontScale();
  }

  function applyFontScale() {
    const article = getEl('notes-reader-content');
    const scale = FONT_SCALES[state.fontScaleIdx] || 'md';
    if (article) article.setAttribute('data-font-scale', scale);
    try {
      localStorage.setItem(STORAGE_FONT_KEY, scale);
    } catch (e) {}
  }

  function loadJsonViaXhr(url) {
    return new Promise((resolve, reject) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) return;
          if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
            try {
              resolve(JSON.parse(xhr.responseText));
            } catch (parseErr) {
              reject(parseErr);
            }
          } else {
            reject(new Error('XHR ' + xhr.status));
          }
        };
        xhr.onerror = function () {
          reject(new Error('XHR network error'));
        };
        xhr.send();
      } catch (err) {
        reject(err);
      }
    });
  }

  async function loadNotesJson(fileName) {
    if (!/^[a-z0-9_]+\.json$/.test(fileName)) {
      throw new Error('Invalid notes asset name');
    }

    // 1. Android APK Native Asset Bridge (instant, offline-first, bypasses file:// CORS)
    const bridge = window.AndroidNative || window.AndroidInterface;
    if (bridge && typeof bridge.readLocalNotesAsset === 'function') {
      try {
        const raw = bridge.readLocalNotesAsset(fileName);
        if (raw && typeof raw === 'string' && raw.trim().length > 0) {
          return JSON.parse(raw);
        }
      } catch (e) {}
    }

    const isFileProtocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';

    // 2. Under file:// (Android WebView fallback for older APK builds), XHR works with allowFileAccessFromFileURLs
    if (isFileProtocol) {
      const localCandidates = [
        `./notes/${fileName}`,
        `notes/${fileName}`,
        `file:///android_asset/notes/${fileName}`
      ];
      for (const localUrl of localCandidates) {
        try {
          return await loadJsonViaXhr(localUrl);
        } catch (e) {}
      }
    }

    // 3. Standard HTTP/HTTPS web fetch (root-relative first, then relative fallback)
    const webCandidates = [
      `/notes/${fileName}?v=${NOTES_DATA_VERSION}`,
      `./notes/${fileName}?v=${NOTES_DATA_VERSION}`
    ];
    let lastErr = null;
    for (const url of webCandidates) {
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return await resp.json();
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Unable to load ' + fileName);
  }

  async function ensureIndexLoaded() {
    if (state.indexData) return state.indexData;
    if (state.loadingIndex) return null;
    state.loadingIndex = true;
    state.indexError = null;
    try {
      state.indexData = await loadNotesJson('index.json');
      return state.indexData;
    } catch (err) {
      state.indexError = err ? String(err.message || err) : 'Load failed';
      return null;
    } finally {
      state.loadingIndex = false;
    }
  }

  function showNotesView(viewName) {
    state.view = viewName;
    const hubView = getEl('notes-hub-view');
    const chaptersView = getEl('notes-chapters-view');
    const readerView = getEl('notes-reader-view');
    if (hubView) hubView.style.display = viewName === 'hub' ? '' : 'none';
    if (chaptersView) chaptersView.style.display = viewName === 'chapters' ? '' : 'none';
    if (readerView) readerView.style.display = viewName === 'reader' ? '' : 'none';
    const notesTab = document.getElementById('tab-notes');
    const isNotesTabActive = !notesTab || notesTab.classList.contains('active');
    document.body.classList.toggle('notes-reader-active', viewName === 'reader' && isNotesTabActive);
  }

  function renderHub() {
    showNotesView('hub');

    const root = getEl('notes-subjects-root');
    if (!root) return;
    if (!state.indexData || !Array.isArray(state.indexData.subjects)) {
      if (state.indexError) {
        root.innerHTML =
          '<div class="mt-notes-empty">नोट्स सूची लोड करने में समस्या आई।<div style="margin-top:12px;"><button type="button" class="mt-notes-filter-btn active" data-notes-retry="index">पुनः प्रयास करें</button></div></div>';
      } else {
        root.innerHTML = '<div class="mt-notes-loading">नोट्स सूची लोड हो रही है...</div>';
      }
      return;
    }

    const subjects = state.indexData.subjects;
    const totalChapters = subjects.reduce((sum, s) => sum + (s.chapterCount || 0), 0);
    const metaEl = getEl('notes-hub-meta');
    if (metaEl) {
      metaEl.textContent = `${subjects.length} विषय · ${totalChapters} अध्याय · संपूर्ण पाठ्यपुस्तक नोट्स`;
    }

    const q = state.hubQuery.toLowerCase();

    if (q.length >= 2) {
      const subjectMatches = [];
      const chapterMatches = [];
      for (const s of subjects) {
        const hay = `${s.title} ${s.subtitle}`.toLowerCase();
        if (hay.includes(q)) subjectMatches.push(s);
        (s.chapters || []).forEach((ch, ci) => {
          if (ch.title.toLowerCase().includes(q)) {
            chapterMatches.push({ subject: s, chapter: ch, chIdx: ci });
          }
        });
      }

      if (!subjectMatches.length && !chapterMatches.length) {
        root.innerHTML = `<div class="mt-notes-empty">"${escHtml(state.hubQuery)}" से मिलता कोई विषय या अध्याय नहीं मिला।</div>`;
        return;
      }

      let html = '';
      if (subjectMatches.length) {
        html += '<div class="mt-notes-group-section">';
        html += '<div class="mt-notes-group-banner tone-blue"><span class="mt-notes-group-banner-title">मिलते-जुलते विषय</span></div>';
        html += '<div class="mt-notes-grid">';
        html += subjectMatches.map(renderSubjectCard).join('');
        html += '</div></div>';
      }
      if (chapterMatches.length) {
        html += '<div class="mt-notes-group-section">';
        html += `<div class="mt-notes-group-banner tone-teal"><span class="mt-notes-group-banner-title">मिलते-जुलते अध्याय</span><span class="mt-notes-group-banner-meta">${chapterMatches.length} परिणाम</span></div>`;
        html += '<div class="mt-notes-chapter-results">';
        html += chapterMatches.slice(0, 40).map(item => `
          <button type="button" class="mt-notes-chapter-hit" data-notes-subject="${escHtml(item.subject.id)}" data-notes-chapter="${item.chIdx}">
            <div class="mt-notes-hit-title">${highlightText(item.chapter.title, state.hubQuery)}</div>
            <div class="mt-notes-hit-meta">${escHtml(item.subject.title)} · ${item.chapter.blockCount} बिंदु</div>
          </button>
        `).join('');
        html += '</div></div>';
      }
      root.innerHTML = html;
      return;
    }

    const lsaSubs = subjects.filter(s => s.group === 'lsa');
    const gkSubs = subjects.filter(s => s.group === 'gk');

    const gf = state.groupFilter === 'lsa' || state.groupFilter === 'gk' ? state.groupFilter : 'all';
    let html = `
      <div class="mt-notes-filter-bar" role="tablist" aria-label="नोट्स श्रेणी फ़िल्टर">
        <button type="button" role="tab" aria-selected="${gf === 'all'}" class="mt-notes-filter-btn ${gf === 'all' ? 'active' : ''}" data-notes-group-filter="all">सभी (${subjects.length})</button>
        <button type="button" role="tab" aria-selected="${gf === 'lsa'}" class="mt-notes-filter-btn ${gf === 'lsa' ? 'active' : ''}" data-notes-group-filter="lsa">LSA (${lsaSubs.length})</button>
        <button type="button" role="tab" aria-selected="${gf === 'gk'}" class="mt-notes-filter-btn ${gf === 'gk' ? 'active' : ''}" data-notes-group-filter="gk">जीके (${gkSubs.length})</button>
      </div>
    `;

    if (lsaSubs.length && (gf === 'all' || gf === 'lsa')) {
      html += '<div class="mt-notes-group-section">';
      html += `<div class="mt-notes-group-banner tone-blue"><span class="mt-notes-group-banner-title">पशुधन सहायक (LSA) विषय नोट्स</span><span class="mt-notes-group-banner-meta">${lsaSubs.length} विषय</span></div>`;
      html += '<div class="mt-notes-grid">';
      html += lsaSubs.map(renderSubjectCard).join('');
      html += '</div></div>';
    }
    if (gkSubs.length && (gf === 'all' || gf === 'gk')) {
      html += '<div class="mt-notes-group-section">';
      html += `<div class="mt-notes-group-banner tone-teal"><span class="mt-notes-group-banner-title">राजस्थान जीके एवं सामान्य विषय नोट्स</span><span class="mt-notes-group-banner-meta">${gkSubs.length} विषय</span></div>`;
      html += '<div class="mt-notes-grid">';
      html += gkSubs.map(renderSubjectCard).join('');
      html += '</div></div>';
    }
    root.innerHTML = html;
  }

  function renderSubjectCard(s) {
    const toneClass = s.group === 'gk' ? 'tone-teal' : 'tone-blue';
    return `
      <button type="button" class="mt-notes-card ${toneClass}" data-notes-subject="${escHtml(s.id)}">
        <div class="mt-notes-card-index ${toneClass}">${escHtml(s.num)}</div>
        <div class="mt-notes-card-body">
          <div class="mt-notes-card-title">${escHtml(s.title)}</div>
          <div class="mt-notes-card-sub">${escHtml(s.subtitle)}</div>
          <div class="mt-notes-card-meta">${s.chapterCount} अध्याय · ${s.blockCount.toLocaleString('en-IN')} मुख्य बिंदु</div>
        </div>
        <span class="mt-notes-card-arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>
        </span>
      </button>
    `;
  }

  function getSubjectMetaFromIndex(subjectId) {
    if (!state.indexData || !Array.isArray(state.indexData.subjects)) return null;
    return state.indexData.subjects.find(s => s.id === subjectId) || null;
  }

  function renderChaptersList(subjectId, subData) {
    const meta = subData || getSubjectMetaFromIndex(subjectId);
    const titleEl = getEl('notes-chapters-subject-title');
    const metaEl = getEl('notes-chapters-subject-meta');
    const listEl = getEl('notes-chapters-list');
    if (!listEl) return;

    if (!meta || !Array.isArray(meta.chapters) || meta.chapters.length === 0) {
      if (titleEl) titleEl.textContent = 'अध्याय सूची';
      if (metaEl) metaEl.textContent = '';
      listEl.innerHTML = '<div class="mt-notes-loading">अध्याय सूची लोड हो रही है...</div>';
      return;
    }

    const toneClass = meta.group === 'gk' ? 'tone-teal' : 'tone-blue';
    if (titleEl) titleEl.textContent = meta.title;
    if (metaEl) metaEl.textContent = `${meta.chapterCount || meta.chapters.length} अध्याय · ${(meta.blockCount || 0).toLocaleString('en-IN')} मुख्य बिंदु`;

    listEl.innerHTML = meta.chapters
      .map((ch, idx) => {
        const numLabel = String(idx + 1).padStart(2, '0');
        const cleanTitle = String(ch.title || '').replace(/^अध्याय\s*[-–—:]?\s*\d+\s*[:\-–—.]?\s*/i, '').trim() || ch.title;
        const pts = ch.blockCount != null ? ch.blockCount : (Array.isArray(ch.blocks) ? ch.blocks.length : 0);
        return `
          <button type="button" class="mt-notes-chapter-row ${toneClass}" data-open-ch-idx="${idx}" role="listitem">
            <span class="mt-notes-chapter-num ${toneClass}">${numLabel}</span>
            <span class="mt-notes-chapter-row-body">
              <span class="mt-notes-chapter-row-title">${escHtml(cleanTitle)}</span>
              <span class="mt-notes-chapter-row-meta">अध्याय ${idx + 1} · ${pts} अध्ययन बिंदु</span>
            </span>
            <span class="mt-notes-card-arrow" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>
            </span>
          </button>
        `;
      })
      .join('');
  }

  async function ensureSubjectLoaded(subjectId) {
    let sub = state.subjectCache.get(subjectId);
    if (sub) return sub;
    sub = await loadNotesJson(`${subjectId}.json`);
    state.subjectCache.set(subjectId, sub);
    return sub;
  }

  async function openSubject(subjectId, explicitChIdx) {
    wireEvents();
    state.activeSubjectId = subjectId;
    state.readerQuery = '';

    // Direct jump into a specific chapter (e.g. from Hub chapter search)
    if (typeof explicitChIdx === 'number' && explicitChIdx >= 0) {
      await openChapter(explicitChIdx);
      return;
    }

    // Show numbered vertical chapters list first
    showNotesView('chapters');
    const cached = state.subjectCache.get(subjectId);
    renderChaptersList(subjectId, cached);
    window.scrollTo(0, 0);

    try {
      history.pushState({ screen: 'notes-chapters', subjectId }, '');
    } catch (e) {}

    // Preload subject JSON in background so tapping any chapter opens instantly
    if (!cached) {
      try {
        const sub = await ensureSubjectLoaded(subjectId);
        if (state.activeSubjectId === subjectId && state.view === 'chapters') {
          renderChaptersList(subjectId, sub);
        }
      } catch (err) {
        if (!getSubjectMetaFromIndex(subjectId) && state.view === 'chapters') {
          const listEl = getEl('notes-chapters-list');
          if (listEl) {
            listEl.innerHTML =
              '<div class="mt-notes-empty">अध्याय सूची लोड नहीं हो सकी।<div style="margin-top:12px;"><button type="button" class="mt-notes-filter-btn active" data-notes-retry="chapters">पुनः प्रयास करें</button></div></div>';
          }
        }
      }
    }
  }

  async function openChapter(chIdx) {
    wireEvents();
    const subjectId = state.activeSubjectId;
    if (!subjectId) return;

    state.activeChapterIdx = chIdx;
    state.readerQuery = '';

    showNotesView('reader');
    const article = getEl('notes-reader-content');
    const pager = getEl('notes-chapter-pager');
    if (pager) pager.style.display = 'none';

    let sub = state.subjectCache.get(subjectId);
    if (!sub) {
      if (article) article.innerHTML = '<div class="mt-notes-loading">अध्याय के नोट्स लोड हो रहे हैं...</div>';
      try {
        sub = await ensureSubjectLoaded(subjectId);
      } catch (err) {
        if (article) {
          article.innerHTML =
            '<div class="mt-notes-empty">इस अध्याय के नोट्स लोड नहीं हो सके।<div style="margin-top:12px;"><button type="button" class="mt-notes-filter-btn active" data-notes-retry="subject">पुनः प्रयास करें</button></div></div>';
        }
        return;
      }
    }

    const safeIdx = chIdx >= 0 && chIdx < sub.chapters.length ? chIdx : 0;
    state.activeChapterIdx = safeIdx;

    try {
      localStorage.setItem(STORAGE_LAST_CH_PREFIX + subjectId, String(safeIdx));
    } catch (e) {}

    try {
      history.pushState({ screen: 'notes-reader', subjectId, chIdx: safeIdx }, '');
    } catch (e) {}

    renderActiveChapter();
    window.scrollTo(0, 0);
  }

  function selectChapter(idx) {
    const sub = state.subjectCache.get(state.activeSubjectId);
    if (!sub || idx < 0 || idx >= sub.chapters.length) return;
    state.activeChapterIdx = idx;
    state.readerQuery = '';

    try {
      localStorage.setItem(STORAGE_LAST_CH_PREFIX + state.activeSubjectId, String(idx));
    } catch (e) {}

    renderActiveChapter();
    window.scrollTo(0, 0);
  }

  // Fixed 4-tier textbook color hierarchy:
  // Level 0 (Chapter Banner) = Black
  // Level 1 (Main Heading)   = Blue
  // Level 2 (Sub-Heading)    = Green (inside Blue)
  // Level 3 (Sub-Sub-Heading)= Yellow (inside Green)

  // Preserve the document's exact native numbering & hierarchy without mixing auto-numbers
  function parseHeadingMeta(rawText) {
    const text = String(rawText || '').trim();

    // 1. Sub-headings: lowercase Roman (i), (ii), (iii)... / lowercase alpha (a), (b)... / Hindi (क), (ख), (अ), (ब)
    let m = text.match(/^\(([ivxlcdm]{1,5})\)\s*[:.\-–]?\s*(.+)$/i);
    if (m && m[1] === m[1].toLowerCase()) {
      return { kind: 'sub', badge: m[1], title: m[2].trim() };
    }
    m = text.match(/^([ivxlcdm]{1,4})[.)]\s+(.+)$/);
    if (m && m[1] === m[1].toLowerCase() && /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/.test(m[1])) {
      return { kind: 'sub', badge: m[1], title: m[2].trim() };
    }
    m = text.match(/^\(([a-z]|[क-हअ-औ])\)\s*[:.\-–]?\s*(.+)$/);
    if (m) {
      return { kind: 'sub', badge: m[1], title: m[2].trim() };
    }
    m = text.match(/^([a-z]|[क-हअ-औ])[.)]\s+(.+)$/);
    if (m) {
      return { kind: 'sub', badge: m[1], title: m[2].trim() };
    }

    // 2. Uppercase letter / Roman headings: (A), (B), A., B., (I), (II), I., II., III., IV.
    m = text.match(/^\(([A-Z]|I|II|III|IV|V|VI|VII|VIII|IX|X)\)\s*[:.\-–]?\s*(.+)$/);
    if (m) {
      return { kind: 'upper', badge: m[1], title: m[2].trim() };
    }
    m = text.match(/^(I|II|III|IV|V|VI|VII|VIII|IX|X)[.)]\s+(.+)$/);
    if (m) {
      return { kind: 'upper', badge: m[1], title: m[2].trim() };
    }
    m = text.match(/^([A-Z])[.)]\s+(.+)$/);
    if (m) {
      return { kind: 'upper', badge: m[1], title: m[2].trim() };
    }

    // 3. Numbered headings: 1., 2., (1), (2)
    m = text.match(/^\(?(\d{1,3})\)?[.)]\s*(.+)$/);
    if (m && m[2].trim().length >= 2) {
      return { kind: 'num', badge: m[1], title: m[2].trim() };
    }

    // 4. Unnumbered main topic heading (never invent fake sequential numbers)
    return { kind: 'unnum', badge: '', title: text };
  }

  function isInlineSubHeadline(blk) {
    if (!blk || (blk.t !== 'b' && blk.t !== 'p')) return false;
    const raw = String(blk.v || '').trim();
    if (!raw || raw.length > 90) return false;
    if (!/[:：]\s*-?$/.test(raw)) return false;
    if (/[।?!]/.test(raw)) return false;
    return true;
  }

  function renderBodyBlocks(blocks, query, depth) {
    const levelDepth = depth || 1;
    const miniLevelClass = levelDepth >= 2 ? 'level-yellow' : 'level-green';
    const htmlParts = [];
    let i = 0;
    while (i < blocks.length) {
      const blk = blocks[i];
      if (!blk || blk.t === 'qa') {
        i++;
        continue;
      }
      if (isInlineSubHeadline(blk)) {
        const cleanSubHead = String(blk.v || '').trim().replace(/\s*[:：]\s*-?$/, '').trim();
        htmlParts.push(`<div class="mt-notes-mini-subhead ${miniLevelClass}">${highlightText(cleanSubHead, query)}</div>`);
        i++;
        continue;
      }
      if (blk.t === 'b') {
        const items = [];
        while (i < blocks.length && blocks[i].t === 'b' && !isInlineSubHeadline(blocks[i])) {
          items.push(`<li class="mt-notes-bullet-item"><span class="mt-notes-bullet-dot" aria-hidden="true"></span><span>${highlightText(blocks[i].v, query)}</span></li>`);
          i++;
        }
        if (items.length) {
          htmlParts.push(`<ul class="mt-notes-bullet-list">${items.join('')}</ul>`);
        }
        continue;
      }
      if (blk.t === 'kv') {
        const rows = [];
        while (i < blocks.length && blocks[i].t === 'kv') {
          rows.push(`<div class="mt-notes-kv-row"><div class="mt-notes-kv-key">${highlightText(blocks[i].k, query)}</div><div class="mt-notes-kv-val"><span class="mt-notes-explain-dot" aria-hidden="true"></span><span>${highlightText(blocks[i].v, query)}</span></div></div>`);
          i++;
        }
        htmlParts.push(`<div class="mt-notes-kv-group">${rows.join('')}</div>`);
        continue;
      }
      if (blk.t === 'tbl') {
        if (Array.isArray(blk.rows) && blk.rows.length) {
          const head = blk.rows[0];
          const body = blk.rows.slice(1);
          const headHtml = `<thead><tr>${head.map(c => `<th>${highlightText(c, query)}</th>`).join('')}</tr></thead>`;
          const bodyHtml = `<tbody>${body.map(r => `<tr>${r.map(c => `<td>${highlightText(c, query)}</td>`).join('')}</tr>`).join('')}</tbody>`;
          htmlParts.push(`<div class="mt-notes-table-wrap"><table class="mt-notes-table">${headHtml}${bodyHtml}</table></div>`);
        }
        i++;
        continue;
      }
      htmlParts.push(`<p class="mt-notes-para"><span class="mt-notes-explain-dot" aria-hidden="true"></span><span>${highlightText(blk.v || '', query)}</span></p>`);
      i++;
    }
    return htmlParts.join('');
  }

  // Enclose each Level-1 Main Topic in a consistent Blue box,
  // Level-2 Sub-Topics inside it in a consistent Green box,
  // and Level-3 Sub-Sub-Topics inside Green in a consistent Yellow box.
  function renderStructuredBlocks(blocks, query) {
    const sections = [];
    let currentTopic = null;
    let currentSub = null;
    let currentSubSub = null;
    let allHeadingIdx = 0;

    function ensureTopic() {
      if (!currentTopic) {
        currentTopic = {
          isIntro: true,
          kind: 'intro',
          secId: null,
          badge: '',
          title: '',
          leadBlocks: [],
          subTopics: []
        };
        sections.push(currentTopic);
      }
    }

    for (let i = 0; i < blocks.length; i++) {
      const blk = blocks[i];
      if (!blk || blk.t === 'qa') continue;

      if (blk.t === 'h') {
        const info = parseHeadingMeta(blk.v);
        const secId = `notes-sec-${allHeadingIdx++}`;
        const hasUnnumParent = Boolean(currentTopic && !currentTopic.isIntro && currentTopic.kind === 'unnum');

        if (info.kind === 'unnum') {
          currentTopic = {
            isIntro: false,
            kind: 'unnum',
            secId,
            badge: info.badge,
            title: info.title,
            leadBlocks: [],
            subTopics: []
          };
          currentSub = null;
          currentSubSub = null;
          sections.push(currentTopic);
        } else if (info.kind === 'upper') {
          if (hasUnnumParent) {
            currentSub = {
              kind: 'upper',
              secId,
              badge: info.badge,
              title: info.title,
              blocks: [],
              subSubTopics: []
            };
            currentSubSub = null;
            currentTopic.subTopics.push(currentSub);
          } else {
            currentTopic = {
              isIntro: false,
              kind: 'upper',
              secId,
              badge: info.badge,
              title: info.title,
              leadBlocks: [],
              subTopics: []
            };
            currentSub = null;
            currentSubSub = null;
            sections.push(currentTopic);
          }
        } else if (info.kind === 'num') {
          if (currentSub && currentSub.kind === 'upper') {
            currentSubSub = {
              kind: 'num',
              secId,
              badge: info.badge,
              title: info.title,
              blocks: []
            };
            currentSub.subSubTopics.push(currentSubSub);
          } else if (hasUnnumParent) {
            currentSub = {
              kind: 'num',
              secId,
              badge: info.badge,
              title: info.title,
              blocks: [],
              subSubTopics: []
            };
            currentSubSub = null;
            currentTopic.subTopics.push(currentSub);
          } else {
            currentTopic = {
              isIntro: false,
              kind: 'num',
              secId,
              badge: info.badge,
              title: info.title,
              leadBlocks: [],
              subTopics: []
            };
            currentSub = null;
            currentSubSub = null;
            sections.push(currentTopic);
          }
        } else {
          // info.kind === 'sub': (i), (ii), (a), (b), (अ), (ब), (क), (ख)
          if (currentSub && (currentSub.kind === 'upper' || currentSub.kind === 'num')) {
            currentSubSub = {
              kind: 'sub',
              secId,
              badge: info.badge,
              title: info.title,
              blocks: []
            };
            currentSub.subSubTopics.push(currentSubSub);
          } else if (currentTopic && !currentTopic.isIntro) {
            currentSub = {
              kind: 'sub',
              secId,
              badge: info.badge,
              title: info.title,
              blocks: [],
              subSubTopics: []
            };
            currentSubSub = null;
            currentTopic.subTopics.push(currentSub);
          } else {
            // No Level-1 Blue parent exists yet in this chapter -> promote to Level-1 Blue so no Green sub-heading is orphaned
            currentTopic = {
              isIntro: false,
              kind: 'sub',
              secId,
              badge: info.badge,
              title: info.title,
              leadBlocks: [],
              subTopics: []
            };
            currentSub = null;
            currentSubSub = null;
            sections.push(currentTopic);
          }
        }
        continue;
      }

      if (currentSubSub) {
        currentSubSub.blocks.push(blk);
      } else if (currentSub) {
        currentSub.blocks.push(blk);
      } else {
        ensureTopic();
        currentTopic.leadBlocks.push(blk);
      }
    }

    function renderSubTopicBlock(st) {
      const subBadgeHtml = st.badge
        ? `<span class="mt-notes-subhead-badge mt-notes-subhead-badge-sub">${escHtml(st.badge)}</span>`
        : '';
      const subLeadHtml = st.blocks.length ? renderBodyBlocks(st.blocks, query, 2) : '';
      const subSubHtml = (st.subSubTopics || []).map(sst => {
        const sstBadgeHtml = sst.badge
          ? `<span class="mt-notes-subhead-badge mt-notes-subhead-badge-subsub">${escHtml(sst.badge)}</span>`
          : '';
        return `
          <div class="mt-notes-subsub-block level-yellow">
            <div id="${sst.secId}" class="mt-notes-subsub-head level-yellow">${sstBadgeHtml}<h6 class="mt-notes-subsub-text">${highlightText(sst.title, query)}</h6></div>
            ${sst.blocks.length ? `<div class="mt-notes-subsub-body">${renderBodyBlocks(sst.blocks, query, 3)}</div>` : ''}
          </div>
        `;
      }).join('');
      const hasBody = Boolean(subLeadHtml || subSubHtml);
      return `
        <div class="mt-notes-subtopic-block level-green">
          <div id="${st.secId}" class="mt-notes-subtopic-head level-green">${subBadgeHtml}<h5 class="mt-notes-subhead-text">${highlightText(st.title, query)}</h5></div>
          ${hasBody ? `<div class="mt-notes-subtopic-body">${subLeadHtml}${subSubHtml}</div>` : ''}
        </div>
      `;
    }

    return sections.map(sec => {
      if (sec.isIntro && !sec.title) {
        const introBody = renderBodyBlocks(sec.leadBlocks, query, 1);
        const subHtml = sec.subTopics.map(renderSubTopicBlock).join('');
        return `<section class="mt-notes-topic-box tone-neutral"><div class="mt-notes-topic-body">${introBody}${subHtml}</div></section>`;
      }

      const mainBadgeHtml = sec.badge
        ? `<span class="mt-notes-subhead-badge">${escHtml(sec.badge)}</span>`
        : '';
      const leadHtml = sec.leadBlocks.length ? renderBodyBlocks(sec.leadBlocks, query, 1) : '';
      const subTopicsHtml = sec.subTopics.map(renderSubTopicBlock).join('');

      return `
        <section id="${sec.secId}" class="mt-notes-topic-box level-blue">
          <div class="mt-notes-topic-head">${mainBadgeHtml}<h4 class="mt-notes-topic-head-text">${highlightText(sec.title, query)}</h4></div>
          <div class="mt-notes-topic-body">${leadHtml}${subTopicsHtml}</div>
        </section>
      `;
    }).join('');
  }

  function blockMatchesQuery(blk, ql) {
    if (blk.t === 'qa') return false;
    if (blk.t === 'kv') return (blk.k + ' ' + blk.v).toLowerCase().includes(ql);
    if (blk.t === 'tbl') return (blk.rows || []).some(r => r.some(c => String(c).toLowerCase().includes(ql)));
    return String(blk.v || '').toLowerCase().includes(ql);
  }

  function renderActiveChapter() {
    const sub = state.subjectCache.get(state.activeSubjectId);
    const article = getEl('notes-reader-content');
    const pager = getEl('notes-chapter-pager');
    if (!sub || !article) return;

    applyFontScale();

    if (state.readerQuery.length >= 2) {
      const ql = state.readerQuery.toLowerCase();
      const hitsHtml = [];
      let totalHits = 0;

      for (let ci = 0; ci < sub.chapters.length; ci++) {
        const ch = sub.chapters[ci];
        const matched = ch.blocks.filter(b => blockMatchesQuery(b, ql));
        if (matched.length) {
          totalHits += matched.length;
          const cleanSearchChTitle = String(ch.title || '').replace(/^अध्याय\s*[-–—:]?\s*\d+\s*[:\-–—.]?\s*/i, '').trim() || ch.title;
          hitsHtml.push(`
            <div class="mt-notes-search-chapter-block">
              <div class="mt-notes-ch-banner mt-notes-ch-banner-compact">
                <div class="mt-notes-ch-num-label">अध्याय ${ci + 1} · ${matched.length} परिणाम</div>
                <div class="mt-notes-ch-title">${escHtml(cleanSearchChTitle)}</div>
              </div>
              ${renderStructuredBlocks(matched.slice(0, 60), state.readerQuery)}
            </div>
          `);
        }
        if (totalHits >= 180) break;
      }

      if (pager) pager.style.display = 'none';
      if (!hitsHtml.length) {
        article.innerHTML = `<div class="mt-notes-empty">"${escHtml(state.readerQuery)}" इस विषय के नोट्स में नहीं मिला।</div>`;
      } else {
        article.innerHTML =
          `<div class="mt-notes-search-summary">"${escHtml(state.readerQuery)}" के लिए ${totalHits} सटीक परिणाम मिले</div>` +
          hitsHtml.join('');
      }
      return;
    }

    const ch = sub.chapters[state.activeChapterIdx];
    if (!ch) {
      article.innerHTML = '<div class="mt-notes-empty">इस अध्याय में कोई सामग्री उपलब्ध नहीं है।</div>';
      if (pager) pager.style.display = 'none';
      return;
    }

    const chNumText = `अध्याय ${state.activeChapterIdx + 1}`;
    const cleanChTitle = String(ch.title || '').replace(/^अध्याय\s*[-–—:]?\s*\d+\s*[:\-–—.]?\s*/i, '').trim() || ch.title;
    const headerHtml = `
      <header class="mt-notes-ch-banner">
        <div class="mt-notes-ch-num-label">${escHtml(chNumText)}</div>
        <h3 class="mt-notes-ch-title">${escHtml(cleanChTitle)}</h3>
      </header>
    `;

    const bodyHtml = renderStructuredBlocks(ch.blocks, '');
    article.innerHTML = headerHtml + '<div class="mt-notes-flow">' + bodyHtml + '</div>';

    if (pager) {
      pager.style.display = sub.chapters.length > 1 ? 'flex' : 'none';
      const prevBtn = getEl('btn-notes-prev-ch');
      const nextBtn = getEl('btn-notes-next-ch');
      if (prevBtn) prevBtn.disabled = state.activeChapterIdx <= 0;
      if (nextBtn) nextBtn.disabled = state.activeChapterIdx >= sub.chapters.length - 1;
    }
  }

  function backToHub() {
    if (state.view === 'reader' && state.activeSubjectId) {
      // Step back from detailed chapter notes -> numbered chapters list
      showNotesView('chapters');
      renderChaptersList(state.activeSubjectId, state.subjectCache.get(state.activeSubjectId));
      window.scrollTo(0, 0);
      return;
    }
    state.activeSubjectId = null;
    state.readerQuery = '';
    renderHub();
    window.scrollTo(0, 0);
  }

  function isInsideReader() {
    return Boolean(state.activeSubjectId && (state.view === 'reader' || state.view === 'chapters'));
  }

  async function init() {
    wireEvents();
    if (!state.indexData) {
      await ensureIndexLoaded();
    }
    if (state.activeSubjectId && state.view === 'reader') {
      showNotesView('reader');
    } else if (state.activeSubjectId && state.view === 'chapters') {
      showNotesView('chapters');
      renderChaptersList(state.activeSubjectId, state.subjectCache.get(state.activeSubjectId));
    } else {
      renderHub();
    }
  }

  function isReadingChapter() {
    return Boolean(state.activeSubjectId && state.view === 'reader');
  }

  window.MTNotes = {
    init,
    openSubject,
    openChapter,
    backToHub,
    isInsideReader,
    isReadingChapter
  };
})();
