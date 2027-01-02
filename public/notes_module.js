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
  const NOTES_DATA_VERSION = '20261207i';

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

  function stripBoldMd(text) {
    return String(text == null ? '' : text).replace(/\*\*/g, '');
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

  // Safely render Google Docs inline **bold** segments + search query highlights
  function renderRichText(text, query) {
    const raw = String(text == null ? '' : text);
    if (!raw.includes('**')) {
      return highlightText(raw, query);
    }
    const parts = raw.split(/\*\*([\s\S]+?)\*\*/g);
    let out = '';
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      const chunk = highlightText(parts[i], query);
      if (i % 2 === 1) {
        out += `<strong class="mt-notes-strong">${chunk}</strong>`;
      } else {
        out += chunk;
      }
    }
    return out;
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

    // 3. Standard HTTP/HTTPS web fetch (relative ./ first for GitHub Pages subpath & Vercel compatibility)
    const webCandidates = [
      `./notes/${fileName}?v=${NOTES_DATA_VERSION}`,
      `/notes/${fileName}?v=${NOTES_DATA_VERSION}`
    ];
    let lastErr = null;
    for (const url of webCandidates) {
      try {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html')) throw new Error('Unexpected HTML response');
        const text = await resp.text();
        if (!text || text.trimStart().startsWith('<')) throw new Error('Invalid JSON payload');
        return JSON.parse(text);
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
    const totalBlocks = meta.blockCount || (Array.isArray(meta.chapters) ? meta.chapters.reduce((sum, ch) => sum + Number(ch.blockCount || (ch.blocks && ch.blocks.length) || 0), 0) : 0);
    if (metaEl) metaEl.textContent = `${meta.chapterCount || meta.chapters.length} अध्याय · ${totalBlocks.toLocaleString('en-IN')} मुख्य बिंदु`;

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

  // Clean Google-Docs-faithful 3-level heading hierarchy (zero nested card boxes):
  // Chapter Banner           = Large clean uncolored box with bold Black text
  // Level 1 (Main Heading)   = Centered Black highlight bar with white bold text
  // Level 2 (Sub-Heading)    = Left-aligned Blue highlight bar with white bold text
  // Level 3 (Inner Heading)  = Left-aligned bold Blue text ONLY (no box)

  function detectFallbackHeadingLevel(rawText, hasSeenMain, hasSeenSub) {
    const text = stripBoldMd(rawText).trim();
    // Lowercase Roman (i), (ii)... or (a), (b)... or Hindi (क), (ख)
    if (/^\(([ivxlcdm]{1,5}|[a-z]|[क-हअ-औ])\)\s*/.test(text) || /^([a-z]|[क-हअ-औ])[.)]\s+/.test(text)) {
      return hasSeenSub ? 3 : (hasSeenMain ? 2 : 2);
    }
    // Uppercase letter / Roman (A), (B), I., II.
    if (/^\(([A-Z]|I|II|III|IV|V|VI|VII|VIII|IX|X)\)\s*/.test(text) || /^([A-Z]|I|II|III|IV|V)[.)]\s+/.test(text)) {
      return hasSeenSub ? 3 : 2;
    }
    // Numbered heading 1., 2., (1), (2)
    if (/^\(?\d{1,3}\)?[.)]\s+\S/.test(text)) {
      return hasSeenMain ? 2 : 1;
    }
    // Unnumbered topic heading -> Level 1 Main Heading (Black highlight)
    return 1;
  }

  // Render chapter blocks in their EXACT verbatim Google Docs order with zero artificial card boxes.
  function renderStructuredBlocks(blocks, query) {
    const htmlParts = [];
    let headingIdx = 0;
    let hasSeenMain = false;
    let hasSeenSub = false;
    let i = 0;

    while (i < blocks.length) {
      const blk = blocks[i];
      if (!blk || blk.t === 'qa') {
        i++;
        continue;
      }

      // 1. HEADINGS (Exact Google Docs visual hierarchy)
      if (blk.t === 'h') {
        const cleanTitle = stripBoldMd(blk.v).trim();
        if (!cleanTitle) {
          i++;
          continue;
        }
        const lvl = (blk.lvl === 1 || blk.lvl === 2 || blk.lvl === 3)
          ? blk.lvl
          : detectFallbackHeadingLevel(cleanTitle, hasSeenMain, hasSeenSub);
        const secId = `notes-sec-${headingIdx++}`;

        if (lvl === 1) {
          hasSeenMain = true;
          hasSeenSub = false;
          htmlParts.push(
            `<div id="${secId}" class="mt-doc-h1-wrap"><h4 class="mt-doc-h1">${highlightText(cleanTitle, query)}</h4></div>`
          );
        } else if (lvl === 2) {
          hasSeenSub = true;
          htmlParts.push(
            `<div id="${secId}" class="mt-doc-h2-wrap"><h5 class="mt-doc-h2">${highlightText(cleanTitle, query)}</h5></div>`
          );
        } else {
          htmlParts.push(
            `<h6 id="${secId}" class="mt-doc-h3">${highlightText(cleanTitle, query)}</h6>`
          );
        }
        i++;
        continue;
      }

      // 2. BORDERED NOTE / CALLOUT BOXES (1x1 Google Docs bordered info box)
      if (blk.t === 'note') {
        const noteHtml = renderRichText(blk.v || '', query).replace(/\n/g, '<br>');
        htmlParts.push(`<div class="mt-doc-note-box">${noteHtml}</div>`);
        i++;
        continue;
      }

      // 3. TABLES (Exact full tables with multi-line cells)
      if (blk.t === 'tbl') {
        if (Array.isArray(blk.rows) && blk.rows.length) {
          const head = blk.rows[0];
          const body = blk.rows.slice(1);
          const fmtCell = (c) => renderRichText(c, query).replace(/\n/g, '<br>');
          const headHtml = `<thead><tr>${head.map(c => `<th>${fmtCell(c)}</th>`).join('')}</tr></thead>`;
          const bodyHtml = `<tbody>${body.map(r => `<tr>${r.map(c => `<td>${fmtCell(c)}</td>`).join('')}</tr>`).join('')}</tbody>`;
          htmlParts.push(`<div class="mt-notes-table-wrap"><table class="mt-notes-table">${headHtml}${bodyHtml}</table></div>`);
        }
        i++;
        continue;
      }

      // 3. BULLET LIST ITEMS (t === 'b' OR legacy t === 'kv' rendered inline like Google Docs!)
      if (blk.t === 'b' || (blk.t === 'kv' && !blk.p && !/^\d+[.)]\s+/.test(String(blk.k || '').trim()))) {
        const items = [];
        while (
          i < blocks.length &&
          blocks[i] &&
          (blocks[i].t === 'b' || (blocks[i].t === 'kv' && !blocks[i].p && !/^\d+[.)]\s+/.test(String(blocks[i].k || '').trim())))
        ) {
          const cur = blocks[i];
          const rawKey = cur.t === 'kv' ? String(cur.k || '').trim() : String(cur.v || '').replace(/^\*\*/, '').trim();
          const isExampleSub = /^(उदाहरण|उदाहरणार्थ|उदा\.|जैसे|Example)/i.test(rawKey);
          const depth = Math.max(isExampleSub ? 1 : 0, Math.min(2, Number(cur.d) || 0));
          const markerChar = depth === 0 ? '•' : (depth === 1 ? '◦' : '▪');
          let contentHtml;
          if (cur.t === 'kv') {
            contentHtml = `<strong class="mt-notes-strong">${highlightText(cur.k, query)}:</strong> ${renderRichText(cur.v, query)}`;
          } else {
            contentHtml = renderRichText(cur.v, query);
          }
          items.push(
            `<li class="mt-doc-li mt-doc-depth-${depth}"><span class="mt-doc-bullet" aria-hidden="true">${markerChar}</span><span class="mt-doc-li-text">${contentHtml}</span></li>`
          );
          i++;
        }
        if (items.length) {
          htmlParts.push(`<ul class="mt-doc-list">${items.join('')}</ul>`);
        }
        continue;
      }

      // 4. ORDERED LIST ITEMS (t === 'ol')
      if (blk.t === 'ol') {
        const items = [];
        while (i < blocks.length && blocks[i] && blocks[i].t === 'ol') {
          const cur = blocks[i];
          const depth = Math.max(0, Math.min(2, Number(cur.d) || 0));
          const numLabel = cur.n != null ? `${cur.n}.` : '•';
          items.push(
            `<li class="mt-doc-li mt-doc-ol-li mt-doc-depth-${depth}"><span class="mt-doc-ol-num">${escHtml(numLabel)}</span><span class="mt-doc-li-text">${renderRichText(cur.v, query)}</span></li>`
          );
          i++;
        }
        if (items.length) {
          htmlParts.push(`<ol class="mt-doc-ol">${items.join('')}</ol>`);
        }
        continue;
      }

      // 5. NUMBERED LEGACY KV OR PLAIN PARAGRAPH (t === 'p' or numbered kv, e.g. "1. कार्बनिक पदार्थ: 50%")
      if (blk.t === 'kv') {
        htmlParts.push(
          `<p class="mt-doc-para"><strong class="mt-notes-strong">${highlightText(blk.k, query)}:</strong> ${renderRichText(blk.v, query)}</p>`
        );
        i++;
        continue;
      }

      htmlParts.push(`<p class="mt-doc-para">${renderRichText(blk.v || '', query)}</p>`);
      i++;
    }

    return htmlParts.join('');
  }

  function blockMatchesQuery(blk, ql) {
    if (!blk || blk.t === 'qa') return false;
    if (blk.t === 'kv') return stripBoldMd(blk.k + ' ' + blk.v).toLowerCase().includes(ql);
    if (blk.t === 'tbl') return (blk.rows || []).some(r => r.some(c => stripBoldMd(c).toLowerCase().includes(ql)));
    return stripBoldMd(blk.v || '').toLowerCase().includes(ql);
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

  function getActiveChapterForPdf() {
    if (!state.activeSubjectId || state.view !== 'reader') return null;
    const sub = state.subjectCache.get(state.activeSubjectId);
    if (!sub || !Array.isArray(sub.chapters)) return null;
    const ch = sub.chapters[state.activeChapterIdx];
    if (!ch) return null;
    const cleanChTitle = String(ch.title || '').replace(/^अध्याय\s*[-–—:]?\s*\d+\s*[:\-–—.]?\s*/i, '').trim() || ch.title;
    return {
      subjectTitle: String(sub.title || 'पाठ्यपुस्तक नोट्स').trim(),
      chapterNum: state.activeChapterIdx + 1,
      chapterTitle: cleanChTitle,
      bodyHtml: renderStructuredBlocks(ch.blocks || [], '')
    };
  }

  window.MTNotes = {
    init,
    openSubject,
    openChapter,
    backToHub,
    isInsideReader,
    isReadingChapter,
    getActiveChapterForPdf
  };
})();
