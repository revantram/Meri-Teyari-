/* =========================================================================
   MERI TAIYARI — UNIFIED A4 2-COLUMN PDF ENGINE (WEB & iOS PWA/SAFARI)
   Generates genuine multi-page 2-column A4 PDF (.pdf) binaries directly
   in-browser, matching the Android App's exact visual A4 HTML-to-PDF layout
   for MCQ Practice/CA, Notes Chapters, and Special Info documents.
   - Desktop & Android Web: 1-click direct .pdf file download (no print dialog)
   - iOS Safari / Home-Screen PWA: native iOS Share Sheet ("Save to Files")
   ========================================================================= */
(function () {
  'use strict';

  const PAGE_W = 1190; // Logical A4 layout width (144 DPI coordinate space)
  const PAGE_H = 1684; // Logical A4 layout height (144 DPI coordinate space)
  const DEFAULT_SCALE = 1.5; // 1.5x supersampled (1785x2526 = 216 DPI, crisp & fast)
  const PT_W = 595.28; // A4 width in PDF points
  const PT_H = 841.89; // A4 height in PDF points
  const PAD_X = 44;
  const PAD_TOP = 38;
  const PAD_BOTTOM = 48;
  const COL_GAP = 24;
  const CONTENT_W = PAGE_W - PAD_X * 2;
  const COL_W = Math.floor((CONTENT_W - COL_GAP) / 2);
  const MAX_PAGES = 120;

  const FONT_FAMILY = "-apple-system, 'Noto Sans Devanagari', 'Kohinoor Devanagari', 'Hind', 'Segoe UI', sans-serif";

  let activeBlobUrl = null;
  let activeWebDownloadUrl = null;

  const HINDI_TO_ASCII_SLUGS = [
    [/राजस्थान\s*भूगोल/g, 'Rajasthan_Bhugol'],
    [/राजस्थान\s*इतिहास/g, 'Rajasthan_Itihas'],
    [/कला\s*(?:एवं|व)?\s*संस्कृति/g, 'Kala_Sanskriti'],
    [/राजव्यवस्था/g, 'Rajvyavastha'],
    [/सामान्य\s*विज्ञान/g, 'Science'],
    [/कंप्यूटर/g, 'Computer'],
    [/राजस्थान\s*करंट\s*अफेयर/g, 'Rajasthan_CA'],
    [/राष्ट्रीय.*?करंट\s*अफेयर/g, 'National_CA'],
    [/करंट\s*अफेयर/g, 'Current_Affairs'],
    [/महत्वपूर्ण\s*जानकारी/g, 'Important_Info'],
    [/रैपिड[\s\-]*फायर/g, 'Rapid_Fire'],
    [/साप्ताहिक/g, 'Weekly'],
    [/मासिक/g, 'Monthly'],
    [/जनवरी/g, 'Jan'],
    [/फ़रवरी|फरवरी/g, 'Feb'],
    [/मार्च/g, 'Mar'],
    [/अप्रैल/g, 'Apr'],
    [/मई/g, 'May'],
    [/जून/g, 'Jun'],
    [/जुलाई/g, 'Jul'],
    [/अगस्त/g, 'Aug'],
    [/सितंबर|सितम्बर/g, 'Sep'],
    [/अक्टूबर/g, 'Oct'],
    [/नवंबर|नवम्बर/g, 'Nov'],
    [/दिसंबर|दिसम्बर/g, 'Dec'],
    [/एनाटॉमी/g, 'Anatomy'],
    [/फिजियोलॉजी/g, 'Physiology'],
    [/प्रबंधन/g, 'Management'],
    [/प्रजनन|आनुवंशिकी/g, 'Breeding'],
    [/पोषण/g, 'Nutrition'],
    [/फार्माकोलॉजी|औषध/g, 'Pharmacology'],
    [/प्रसार/g, 'Extension'],
    [/मेडिसिन|चिकित्सा/g, 'Medicine'],
    [/सर्जरी|शल्य/g, 'Surgery'],
    [/प्रसूति/g, 'Gynaecology'],
    [/अध्याय[\s\-_]*(\d+)/g, 'Ch$1'],
    [/नोट्स/g, 'Notes'],
    [/प्रश्न/g, 'Q']
  ];

  // iOS WebKit UIActivityViewController strictly needs a pure ASCII filename ending in .pdf
  // so UTType resolves reliably to com.adobe.pdf (never stripped or misclassified as an image).
  function sanitizePdfFileName(rawName) {
    let s = String(rawName || 'MeriTaiyari_Document.pdf').replace(/\.pdf$/i, '').replace(/_+/g, ' ');
    for (let i = 0; i < HINDI_TO_ASCII_SLUGS.length; i++) {
      s = s.replace(HINDI_TO_ASCII_SLUGS[i][0], HINDI_TO_ASCII_SLUGS[i][1]);
    }
    const ascii = s
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60);
    const stem = (ascii && ascii !== 'MeriTaiyari')
      ? (ascii.startsWith('MeriTaiyari') ? ascii : `MeriTaiyari_${ascii}`)
      : `MeriTaiyari_Document_${Date.now().toString().slice(-5)}`;
    return `${stem}.pdf`;
  }

  // Desktop & Android Chrome support clean UTF-8 Devanagari filenames matching Android APK Save
  function sanitizeWebPdfFileName(rawName) {
    let clean = String(rawName || 'MeriTaiyari_Document.pdf').trim();
    clean = clean.replace(/[^a-zA-Z0-9\u0900-\u097F_.-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    if (!clean || clean === 'MeriTaiyari' || clean === 'MeriTaiyari_') {
      clean = `MeriTaiyari_Document_${Date.now().toString().slice(-5)}`;
    }
    if (!/\.pdf$/i.test(clean)) {
      clean += '.pdf';
    }
    return clean;
  }

  function dataUrlToUint8Array(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return new Uint8Array(0);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return new Uint8Array(0);
    const b64 = dataUrl.slice(commaIdx + 1);
    if (!b64) return new Uint8Array(0);
    const binStr = atob(b64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }

  // Spec-compliant %PDF-1.4 binary writer embedding JPEG pages via /DCTDecode
  function buildPdfBlobFromJpegs(pages) {
    const enc = new TextEncoder();
    const parts = [];
    let byteLen = 0;
    const offsets = [0];

    function pushBytes(u8) {
      parts.push(u8);
      byteLen += u8.byteLength;
    }
    function pushStr(str) {
      pushBytes(enc.encode(str));
    }

    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const numPages = pages.length;
    const kidsRefs = [];
    for (let i = 0; i < numPages; i++) {
      kidsRefs.push(`${3 + i * 3} 0 R`);
    }

    offsets[1] = byteLen;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    offsets[2] = byteLen;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs.join(' ')} ] /Count ${numPages} >>\nendobj\n`);

    const contentStreamStr = `q\n${PT_W.toFixed(2)} 0 0 ${PT_H.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentStreamBytes = enc.encode(contentStreamStr);

    for (let i = 0; i < numPages; i++) {
      const pg = pages[i];
      const pageObjId = 3 + i * 3;
      const contentObjId = 4 + i * 3;
      const imageObjId = 5 + i * 3;

      offsets[pageObjId] = byteLen;
      pushStr(
        `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PT_W.toFixed(2)} ${PT_H.toFixed(2)}] ` +
        `/Resources << /ProcSet [ /PDF /ImageC ] /XObject << /Im0 ${imageObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\nendobj\n`
      );

      offsets[contentObjId] = byteLen;
      pushStr(`${contentObjId} 0 obj\n<< /Length ${contentStreamBytes.byteLength} >>\nstream\n`);
      pushBytes(contentStreamBytes);
      pushStr('endstream\nendobj\n');

      offsets[imageObjId] = byteLen;
      pushStr(
        `${imageObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpegBytes.byteLength} >>\n` +
        `stream\n`
      );
      pushBytes(pg.jpegBytes);
      pushStr('\nendstream\nendobj\n');
    }

    const infoObjId = 3 + numPages * 3;
    offsets[infoObjId] = byteLen;
    pushStr(
      `${infoObjId} 0 obj\n` +
      `<< /Title (Meri Taiyari PDF Document) /Creator (Meri Taiyari) /Producer (Meri Taiyari PDF Engine) >>\n` +
      `endobj\n`
    );

    const totalObjs = infoObjId + 1;
    const xrefStart = byteLen;
    pushStr(`xref\n0 ${totalObjs}\n`);
    pushStr('0000000000 65535 f \n');
    for (let id = 1; id < totalObjs; id++) {
      const offStr = String(offsets[id] || 0).padStart(10, '0');
      pushStr(`${offStr} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${totalObjs} /Root 1 0 R /Info ${infoObjId} 0 R >>\n` +
      `startxref\n${xrefStart}\n%%EOF\n`
    );

    return new Blob(parts, { type: 'application/pdf' });
  }

  function cleanText(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  // Extract inline styled text runs (preserving <strong>/<b>, optional run color, and skipping explicit marker spans)
  function extractInlineRuns(node, inheritedBold, skipMarkerSpans, boldAccentColor) {
    const runs = [];
    function walk(n, isBold, forcedColor) {
      if (!n) return;
      if (n.nodeType === 3) {
        const val = n.nodeValue || '';
        if (val) {
          runs.push({ text: val.replace(/\s+/g, ' '), bold: isBold, color: forcedColor || '' });
        }
        return;
      }
      if (n.nodeType !== 1) return;
      const tag = (n.tagName || '').toUpperCase();
      if (tag === 'BR') {
        runs.push({ text: '\n', bold: false, isBreak: true });
        return;
      }
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG') return;
      if (skipMarkerSpans && n.classList && (n.classList.contains('mt-doc-bullet') || n.classList.contains('mt-doc-ol-num'))) {
        return;
      }
      const isNoteLabel = Boolean(n.classList && n.classList.contains('note-label'));
      const isSemanticBold =
        tag === 'STRONG' ||
        tag === 'B' ||
        (n.classList && (
          n.classList.contains('mt-notes-strong') ||
          isNoteLabel ||
          n.classList.contains('pdf-stmt-key') ||
          n.classList.contains('pdf-ar-label') ||
          n.classList.contains('pdf-match-idx') ||
          n.classList.contains('si-subcat-key')
        ));
      const nextBold = isBold || isSemanticBold;
      let nextColor = forcedColor || '';
      if (isNoteLabel) {
        nextColor = '#0369a1';
      } else if (isSemanticBold && boldAccentColor && !nextColor) {
        nextColor = boldAccentColor;
      }
      for (let i = 0; i < n.childNodes.length; i++) {
        walk(n.childNodes[i], nextBold, nextColor);
      }
    }
    walk(node, Boolean(inheritedBold), '');

    while (runs.length && !runs[0].isBreak && !runs[0].text.trim()) runs.shift();
    if (runs.length && !runs[0].isBreak) runs[0].text = runs[0].text.replace(/^\s+/, '');
    while (runs.length && !runs[runs.length - 1].isBreak && !runs[runs.length - 1].text.trim()) runs.pop();
    if (runs.length && !runs[runs.length - 1].isBreak) {
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
    }
    return runs;
  }

  function parseTableElement(tbl) {
    const rows = [];
    tbl.querySelectorAll('tr').forEach((tr) => {
      const cells = [];
      let isHeader = false;
      tr.querySelectorAll('th, td').forEach((cell) => {
        if (cell.tagName.toUpperCase() === 'TH') isHeader = true;
        cells.push(cleanText(cell.textContent));
      });
      if (cells.length > 0 && cells.some(Boolean)) {
        rows.push({ isHeader, cells });
      }
    });
    return rows;
  }

  function parseMcqQuestionEl(qEl) {
    if (!qEl) {
      return { introRuns: [], stmtRows: [], matchRows: [], cueRuns: [], isAr: false };
    }

    const stmtList = qEl.querySelector('.pdf-stmt-list');
    const arBox = qEl.querySelector('.pdf-ar-box');
    const matchWrap = qEl.querySelector('.pdf-match-wrap');
    const cueEl = qEl.querySelector('.pdf-stmt-cue');

    if (!stmtList && !arBox && !matchWrap && !cueEl) {
      return {
        introRuns: extractInlineRuns(qEl, true),
        stmtRows: [],
        matchRows: [],
        cueRuns: [],
        isAr: false
      };
    }

    const introRuns = [];
    for (let i = 0; i < qEl.childNodes.length; i++) {
      const child = qEl.childNodes[i];
      if (child.nodeType === 1 && child.classList && (
        child.classList.contains('pdf-stmt-list') ||
        child.classList.contains('pdf-ar-box') ||
        child.classList.contains('pdf-match-wrap') ||
        child.classList.contains('pdf-stmt-cue')
      )) {
        continue;
      }
      const partRuns = extractInlineRuns(child, true);
      partRuns.forEach((r) => introRuns.push(r));
    }

    const stmtRows = [];
    let isAr = false;
    if (stmtList) {
      stmtList.querySelectorAll('.pdf-stmt-row').forEach((row) => {
        const numEl = row.querySelector('.pdf-stmt-num');
        const bodyEl = row.querySelector('.pdf-stmt-body');
        const numText = numEl ? cleanText(numEl.textContent) : '';
        const bodyRuns = bodyEl ? extractInlineRuns(bodyEl, false) : extractInlineRuns(row, false);
        if (numText || bodyRuns.length) {
          stmtRows.push({ label: numText, runs: bodyRuns });
        }
      });
    } else if (arBox) {
      isAr = true;
      arBox.querySelectorAll('.pdf-ar-row').forEach((row) => {
        const lblEl = row.querySelector('.pdf-ar-label');
        const lblText = lblEl ? cleanText(lblEl.textContent) : '';
        const runs = [];
        for (let i = 0; i < row.childNodes.length; i++) {
          const ch = row.childNodes[i];
          if (ch.nodeType === 1 && ch.classList && ch.classList.contains('pdf-ar-label')) continue;
          extractInlineRuns(ch, false).forEach((r) => runs.push(r));
        }
        if (lblText || runs.length) {
          stmtRows.push({ label: lblText, runs });
        }
      });
    }

    let matchRows = [];
    if (matchWrap) {
      const tbl = matchWrap.querySelector('table');
      if (tbl) matchRows = parseTableElement(tbl);
    }

    const cueRuns = cueEl ? extractInlineRuns(cueEl, true) : [];

    return { introRuns, stmtRows, matchRows, cueRuns, isAr };
  }

  // Parse clean HTML from MCQ, Notes Chapter, or Special Info into structured visual blocks
  function parseCleanHtmlToModel(cleanHtml, fallbackTitle) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleanHtml, 'text/html');

    let brand = 'मेरी तैयारी • MCQ Prep';
    let title = fallbackTitle || 'मेरी तैयारी डॉक्यूमेंट';
    let subBadge = '';
    let meta = new Date().toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    let footerText = 'मेरी तैयारी • MCQ Prep';

    const brandEl = doc.querySelector('.pdf-brand');
    if (brandEl && cleanText(brandEl.textContent)) brand = cleanText(brandEl.textContent);

    const chNumEl = doc.querySelector('.pdf-ch-num');
    const chTitleEl = doc.querySelector('.pdf-ch-title');
    const titlePillEl = doc.querySelector('.pdf-title-pill');
    const headerTitleEl = doc.querySelector('.header-title');

    if (chTitleEl && cleanText(chTitleEl.textContent)) {
      subBadge = chNumEl ? cleanText(chNumEl.textContent) : '';
      title = cleanText(chTitleEl.textContent);
    } else if (titlePillEl && cleanText(titlePillEl.textContent)) {
      title = cleanText(titlePillEl.textContent);
    } else if (headerTitleEl && cleanText(headerTitleEl.textContent)) {
      title = cleanText(headerTitleEl.textContent);
    }

    const metaEl = doc.querySelector('.pdf-meta, .header-meta');
    if (metaEl && cleanText(metaEl.textContent)) meta = cleanText(metaEl.textContent);

    const footerEl = doc.querySelector('.pdf-footer');
    if (footerEl && cleanText(footerEl.textContent)) footerText = cleanText(footerEl.textContent);

    const blocks = [];

    // CASE 1: MCQ Questions PDF
    const questionCards = doc.querySelectorAll('.question-card');
    if (questionCards.length > 0) {
      questionCards.forEach((card) => {
        const qEl = card.querySelector('.q-text');
        const qParsed = parseMcqQuestionEl(qEl);
        const options = [];
        card.querySelectorAll('.option-line').forEach((optEl) => {
          const text = cleanText(optEl.textContent);
          if (!text) return;
          options.push({
            text,
            isCorrect: optEl.classList.contains('correct'),
            isOptionE: optEl.classList.contains('option-e')
          });
        });
        const noteEl = card.querySelector('.note-box');
        const noteRuns = noteEl ? extractInlineRuns(noteEl, false) : [];
        if (qParsed.introRuns.length || qParsed.stmtRows.length || qParsed.matchRows.length || options.length) {
          blocks.push({ type: 'mcq', qParsed, options, noteRuns });
        }
      });
      footerText = `मेरी तैयारी • MCQ अभ्यास (कुल प्रश्न: ${questionCards.length})`;
      return { kind: 'mcq', brand, subBadge, title, meta, footerText, blocks };
    }

    // CASE 2: Notes Chapter OR Special Info Document
    const isSpecialInfo = Boolean(doc.querySelector('.si-pdf-body'));
    const docKind = isSpecialInfo ? 'special' : 'notes';
    const boldColor = isSpecialInfo ? '#1d4ed8' : '';
    const bodyRoot = doc.querySelector('.notes-pdf-body, .si-pdf-body') || doc.body;
    const HEADING_SELECTOR = 'h1, h2, h3, h4, .mt-notes-sec-box, .mt-notes-sub-box, .mt-notes-ch-banner, .si-heading-box, .si-l1-heading, .si-l2-heading, .si-l2-subheading, .si-section-heading, .si-major-banner, .mt-doc-h1, .mt-doc-h2, .mt-doc-h3';

    function pushElementBlocks(el) {
      if (!el || el.nodeType !== 1) return;
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG') return;
      if (el.classList.contains('pdf-header') || el.classList.contains('pdf-footer') || el.classList.contains('mt-notes-toc') || el.classList.contains('si-divider')) {
        return;
      }

      if (tag === 'TABLE') {
        const rows = parseTableElement(el);
        if (rows.length > 0) blocks.push({ type: 'table', rows });
        return;
      }

      if (el.classList.contains('mt-notes-table-wrap') || el.classList.contains('si-table-wrap') || el.classList.contains('si-table-card') || el.classList.contains('si-table-scroll')) {
        const tbl = el.querySelector('table');
        if (tbl) pushElementBlocks(tbl);
        return;
      }

      // Special Info Pastel Subcategory Card
      if (el.classList.contains('si-subcat-card')) {
        let pastelIdx = 0;
        if (el.classList.contains('si-pastel-1')) pastelIdx = 1;
        else if (el.classList.contains('si-pastel-2')) pastelIdx = 2;
        else if (el.classList.contains('si-pastel-3')) pastelIdx = 3;

        const items = [];
        for (let i = 0; i < el.children.length; i++) {
          const ch = el.children[i];
          if (ch.classList.contains('si-subcat-title')) {
            const t = cleanText(ch.textContent);
            if (t) items.push({ kind: 'title', text: t });
          } else if (ch.classList.contains('si-subcat-sublabel')) {
            const t = cleanText(ch.textContent);
            if (t) items.push({ kind: 'sublabel', text: t });
          } else if (ch.classList.contains('si-subcat-item')) {
            const runs = extractInlineRuns(ch, false, true, boldColor);
            if (runs.length) items.push({ kind: 'item', runs });
          } else {
            const runs = extractInlineRuns(ch, false, true, boldColor);
            if (runs.length) items.push({ kind: 'item', runs });
          }
        }
        if (items.length > 0) {
          blocks.push({ type: 'si_subcat_card', pastelIdx, items });
        }
        return;
      }

      // Special Info Point Row
      if (el.classList.contains('si-point')) {
        let ptColorIdx = 0;
        if (el.classList.contains('si-pt-1')) ptColorIdx = 1;
        else if (el.classList.contains('si-pt-2')) ptColorIdx = 2;
        else if (el.classList.contains('si-pt-3')) ptColorIdx = 3;

        const lblEl = el.querySelector('.si-point-label');
        const bodyEl = el.querySelector('.si-point-body');
        const labelText = lblEl ? cleanText(lblEl.textContent) : '';
        const bodyRuns = bodyEl
          ? extractInlineRuns(bodyEl, false, true, boldColor)
          : (!lblEl ? extractInlineRuns(el, false, true, boldColor) : []);

        if (labelText || bodyRuns.length) {
          blocks.push({ type: 'si_point', ptColorIdx, labelText, bodyRuns });
        }
        return;
      }

      if (el.classList.contains('si-subcat-item')) {
        const runs = extractInlineRuns(el, false, true, boldColor);
        if (runs.length) blocks.push({ type: 'bullet', marker: '•', depth: 0, runs });
        return;
      }

      if (el.classList.contains('si-subcat-title') || el.classList.contains('si-subcat-sublabel')) {
        const text = cleanText(el.textContent);
        if (text) blocks.push({ type: 'heading3', text });
        return;
      }

      if (el.matches && el.matches(HEADING_SELECTOR)) {
        const text = cleanText(el.textContent);
        if (!text) return;
        if (el.classList.contains('mt-doc-h3') || tag === 'H4') {
          blocks.push({ type: 'heading3', text });
          return;
        }
        const isMajor =
          tag === 'H1' ||
          el.classList.contains('mt-doc-h1') ||
          el.classList.contains('mt-notes-sec-box') ||
          el.classList.contains('si-heading-box') ||
          el.classList.contains('si-l1-heading') ||
          el.classList.contains('si-major-banner');
        blocks.push({ type: isMajor ? 'heading1' : 'heading2', text });
        return;
      }

      if (el.classList.contains('mt-notes-callout') || el.classList.contains('si-callout') || el.classList.contains('mt-doc-callout') || el.classList.contains('mt-doc-note-box')) {
        const runs = extractInlineRuns(el, false, true, '#0f172a');
        if (runs.length) blocks.push({ type: 'callout', runs });
        return;
      }

      if (tag === 'UL' || tag === 'OL') {
        const isOrdered = tag === 'OL';
        let idx = 1;
        for (let i = 0; i < el.children.length; i++) {
          const li = el.children[i];
          if (li.tagName.toUpperCase() !== 'LI') continue;
          const olNumEl = li.querySelector('.mt-doc-ol-num');
          const explicitMarker = olNumEl ? cleanText(olNumEl.textContent) : '';
          const depth = li.classList.contains('mt-doc-depth-2') ? 2 : (li.classList.contains('mt-doc-depth-1') ? 1 : 0);
          const runs = extractInlineRuns(li, false, true, boldColor);
          if (runs.length) {
            blocks.push({
              type: 'bullet',
              marker: isOrdered ? (explicitMarker || `${idx}.`) : '•',
              depth,
              runs
            });
            idx++;
          }
        }
        return;
      }

      if (tag === 'P' || tag === 'LI' || el.classList.contains('mt-doc-para') || el.classList.contains('mt-notes-kv')) {
        const runs = extractInlineRuns(el, false, true, boldColor);
        if (runs.length) blocks.push({ type: 'para', runs });
        return;
      }

      let hasBlockChild = false;
      for (let i = 0; i < el.children.length; i++) {
        const cTag = (el.children[i].tagName || '').toUpperCase();
        if (['DIV', 'SECTION', 'ARTICLE', 'P', 'UL', 'OL', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'HEADER', 'BLOCKQUOTE'].includes(cTag)) {
          hasBlockChild = true;
          break;
        }
      }
      if (hasBlockChild) {
        for (let i = 0; i < el.children.length; i++) {
          pushElementBlocks(el.children[i]);
        }
      } else {
        const runs = extractInlineRuns(el, false, true, boldColor);
        if (runs.length) blocks.push({ type: 'para', runs });
      }
    }

    for (let i = 0; i < bodyRoot.children.length; i++) {
      pushElementBlocks(bodyRoot.children[i]);
    }
    if (blocks.length === 0) {
      const fallbackText = cleanText(bodyRoot.textContent);
      if (fallbackText) {
        blocks.push({ type: 'para', runs: [{ text: fallbackText, bold: false }] });
      }
    }

    return { kind: docKind, brand, subBadge, title, meta, footerText, blocks };
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function buildFontSpec(fontSize, bold, italic) {
    return `${italic ? 'italic ' : ''}${bold ? '700' : '400'} ${fontSize}px ${FONT_FAMILY}`;
  }

  function wrapStyledRuns(ctx, runs, maxWidth, fontSize, italic) {
    const lines = [];
    let currentLine = [];
    let currentWidth = 0;
    const isItalic = Boolean(italic);

    function setFont(bold) {
      ctx.font = buildFontSpec(fontSize, bold, isItalic);
    }

    function pushLine() {
      while (currentLine.length && !currentLine[currentLine.length - 1].text.trim()) {
        currentLine.pop();
      }
      lines.push(currentLine);
      currentLine = [];
      currentWidth = 0;
    }

    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      if (run.isBreak) {
        pushLine();
        continue;
      }
      const bold = Boolean(run.bold);
      const color = run.color || '';
      setFont(bold);
      const tokens = String(run.text || '').split(/(\s+)/);
      for (let t = 0; t < tokens.length; t++) {
        const tok = tokens[t];
        if (!tok) continue;
        const isSpace = /^\s+$/.test(tok);
        if (isSpace && currentLine.length === 0) continue;

        const w = ctx.measureText(tok).width;
        if (!isSpace && currentWidth > 0 && currentWidth + w > maxWidth) {
          pushLine();
          setFont(bold);
        }

        if (!isSpace && w > maxWidth) {
          let chunk = '';
          for (let c = 0; c < tok.length; c++) {
            const nextChunk = chunk + tok[c];
            if (ctx.measureText(nextChunk).width > maxWidth && chunk) {
              currentLine.push({ text: chunk, bold, color, italic: isItalic, width: ctx.measureText(chunk).width });
              pushLine();
              setFont(bold);
              chunk = tok[c];
            } else {
              chunk = nextChunk;
            }
          }
          if (chunk) {
            const cw = ctx.measureText(chunk).width;
            currentLine.push({ text: chunk, bold, color, italic: isItalic, width: cw });
            currentWidth += cw;
          }
        } else {
          currentLine.push({ text: tok, bold, color, italic: isItalic, width: w });
          currentWidth += w;
        }
      }
    }
    if (currentLine.length > 0 || lines.length === 0) {
      pushLine();
    }
    return lines;
  }

  function wrapPlainText(ctx, text, maxWidth, fontSize, bold, italic) {
    return wrapStyledRuns(ctx, [{ text: String(text || ''), bold: Boolean(bold) }], maxWidth, fontSize, italic);
  }

  // Alphabetic baseline drawing prevents iOS CoreText Devanagari upper-matra clipping
  function drawWrappedLines(ctx, lines, x, startY, fontSize, lineHeight, color, boldColor) {
    let y = startY;
    const baselineOffset = Math.round(fontSize * 0.86);
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < lines.length; i++) {
      const segs = lines[i];
      let cx = x;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        ctx.font = buildFontSpec(fontSize, seg.bold, seg.italic);
        ctx.fillStyle = seg.color || (seg.bold ? (boldColor || color) : color);
        ctx.fillText(seg.text, cx, y + baselineOffset);
        cx += seg.width;
      }
      y += lineHeight;
    }
    return y;
  }

  function getLineTotalWidth(segs) {
    let w = 0;
    for (let i = 0; i < segs.length; i++) w += segs[i].width || 0;
    return w;
  }

  function drawWrappedLinesCentered(ctx, lines, centerX, startY, fontSize, lineHeight, color, boldColor) {
    let y = startY;
    const baselineOffset = Math.round(fontSize * 0.86);
    ctx.textBaseline = 'alphabetic';
    for (let i = 0; i < lines.length; i++) {
      const segs = lines[i];
      let cx = centerX - getLineTotalWidth(segs) / 2;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        ctx.font = buildFontSpec(fontSize, seg.bold, seg.italic);
        ctx.fillStyle = seg.color || (seg.bold ? (boldColor || color) : color);
        ctx.fillText(seg.text, cx, y + baselineOffset);
        cx += seg.width;
      }
      y += lineHeight;
    }
    return y;
  }

  function renderModelToJpegPages(model) {
    const scale = DEFAULT_SCALE;
    const outW = Math.round(PAGE_W * scale);
    const outH = Math.round(PAGE_H * scale);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const pages = [];
    let pageNum = 0;
    let col = 0;
    let colTopY = PAD_TOP;
    let y = PAD_TOP;
    let maxCol0Y = PAD_TOP;
    let maxCol1Y = PAD_TOP;
    const maxY = PAGE_H - PAD_BOTTOM;

    function colX() {
      return PAD_X + col * (COL_W + COL_GAP);
    }

    function recordUsedY(curY) {
      if (col === 0) maxCol0Y = Math.max(maxCol0Y, curY);
      else maxCol1Y = Math.max(maxCol1Y, curY);
    }

    function drawFooter() {
      const fy = PAGE_H - 30;
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_X, fy - 8);
      ctx.lineTo(PAGE_W - PAD_X, fy - 8);
      ctx.stroke();

      ctx.textBaseline = 'alphabetic';
      const baselineY = fy + 11;

      const pageLabel = `पृष्ठ ${pageNum}`;
      ctx.font = buildFontSpec(12.5, true, false);
      const lw = ctx.measureText(pageLabel).width;
      ctx.fillStyle = '#475569';
      ctx.fillText(pageLabel, PAGE_W - PAD_X - lw, baselineY);

      const maxFooterW = CONTENT_W - lw - 24;
      ctx.font = buildFontSpec(12.5, false, false);
      ctx.fillStyle = '#64748b';
      let fText = model.footerText || 'मेरी तैयारी • MCQ Prep';
      while (fText.length > 10 && ctx.measureText(fText).width > maxFooterW) {
        fText = fText.slice(0, -4) + '...';
      }
      ctx.fillText(fText, PAD_X, baselineY);
    }

    function drawColumnDivider() {
      if (col === 0 && maxCol1Y <= colTopY) return;
      const divX = PAD_X + COL_W + Math.floor(COL_GAP / 2);
      const divBottom = Math.min(maxY, Math.max(maxCol0Y, maxCol1Y));
      if (divBottom <= colTopY + 20) return;
      ctx.strokeStyle = model.kind === 'mcq' ? '#e2e8f0' : '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(divX, colTopY);
      ctx.lineTo(divX, divBottom);
      ctx.stroke();
    }

    let previewCanvas = null;
    function encodeCurrentCanvasToJpeg() {
      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/jpeg', 0.90);
      } catch (e) {
        dataUrl = '';
      }
      if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,') || dataUrl.length < 256) {
        const fbCanvas = document.createElement('canvas');
        fbCanvas.width = PAGE_W;
        fbCanvas.height = PAGE_H;
        const fbCtx = fbCanvas.getContext('2d', { alpha: false });
        if (fbCtx) {
          fbCtx.fillStyle = '#ffffff';
          fbCtx.fillRect(0, 0, PAGE_W, PAGE_H);
          fbCtx.drawImage(canvas, 0, 0, PAGE_W, PAGE_H);
          dataUrl = fbCanvas.toDataURL('image/jpeg', 0.88);
          return { width: PAGE_W, height: PAGE_H, jpegBytes: dataUrlToUint8Array(dataUrl) };
        }
      }
      return { width: outW, height: outH, jpegBytes: dataUrlToUint8Array(dataUrl) };
    }

    function drawPageWatermark() {
      const wmText = 'REVANT RAM BHATI';
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.065)';
      ctx.font = buildFontSpec(54, true, false);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const positions = [
        [PAGE_W * 0.5, PAGE_H * 0.22],
        [PAGE_W * 0.5, PAGE_H * 0.52],
        [PAGE_W * 0.5, PAGE_H * 0.82]
      ];
      for (const [wx, wy] of positions) {
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(-32 * Math.PI / 180);
        ctx.fillText(wmText, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }

    function flushPage() {
      if (pageNum === 0) return;
      recordUsedY(y);
      drawColumnDivider();
      drawPageWatermark();
      drawFooter();
      if (pageNum === 1) {
        previewCanvas = document.createElement('canvas');
        previewCanvas.width = 476;
        previewCanvas.height = 674;
        const pCtx = previewCanvas.getContext('2d');
        if (pCtx) {
          pCtx.imageSmoothingEnabled = true;
          pCtx.imageSmoothingQuality = 'high';
          pCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height);
        }
      }
      const encoded = encodeCurrentCanvasToJpeg();
      if (encoded && encoded.jpegBytes && encoded.jpegBytes.byteLength > 0) {
        pages.push(encoded);
      }
    }

    function drawPageOneHeader() {
      if (model.kind === 'mcq') {
        // Exact Android App MCQ Header: Left Title + Right Date/Count + clean bottom divider
        ctx.font = buildFontSpec(15, true, false);
        const metaStr = String(model.meta || '');
        const metaW = ctx.measureText(metaStr).width;
        const titleMaxW = Math.max(240, CONTENT_W - metaW - 28);
        const titleStr = `मेरी तैयारी — ${model.title}`;
        const titleLines = wrapPlainText(ctx, titleStr, titleMaxW, 22, true);
        const titleBlockH = titleLines.length * 29;

        drawWrappedLines(ctx, titleLines, PAD_X, PAD_TOP, 22, 29, '#0f172a', '#0f172a');

        ctx.textBaseline = 'alphabetic';
        ctx.font = buildFontSpec(15, true, false);
        ctx.fillStyle = '#475569';
        const metaY = PAD_TOP + Math.round(titleBlockH / 2) + 5;
        ctx.fillText(metaStr, PAGE_W - PAD_X - metaW, metaY);

        const divY = PAD_TOP + titleBlockH + 10;
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(PAD_X, divY);
        ctx.lineTo(PAGE_W - PAD_X, divY);
        ctx.stroke();

        return divY + 16;
      }

      const centerX = PAGE_W / 2;
      let curY = PAD_TOP;

      // Brand line (centered blue)
      ctx.textBaseline = 'alphabetic';
      ctx.font = buildFontSpec(13.5, true, false);
      ctx.fillStyle = '#1d4ed8';
      const bw = ctx.measureText(model.brand).width;
      ctx.fillText(model.brand, centerX - bw / 2, curY + 12);
      curY += 22;

      if (model.kind === 'notes') {
        // Centered bordered box: pdf-title-box (border: 1.5px solid #0f172a, bg #f8fafc)
        const titleLines = wrapPlainText(ctx, model.title, CONTENT_W - 140, 20, true);
        let maxLineW = 0;
        titleLines.forEach((l) => { maxLineW = Math.max(maxLineW, getLineTotalWidth(l)); });
        ctx.font = buildFontSpec(13.5, true, false);
        const chW = model.subBadge ? ctx.measureText(model.subBadge).width : 0;
        const boxW = Math.min(CONTENT_W - 40, Math.max(260, Math.max(maxLineW, chW) + 52));
        const hasSub = Boolean(model.subBadge);
        const boxH = (hasSub ? 24 : 8) + titleLines.length * 26 + 12;
        const boxX = centerX - boxW / 2;

        drawRoundRect(ctx, boxX, curY, boxW, boxH, 12);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.stroke();

        let innerY = curY + 8;
        if (hasSub) {
          ctx.textBaseline = 'alphabetic';
          ctx.font = buildFontSpec(13.5, true, false);
          ctx.fillStyle = '#334155';
          ctx.fillText(model.subBadge, centerX - chW / 2, innerY + 12);
          innerY += 20;
        }
        drawWrappedLinesCentered(ctx, titleLines, centerX, innerY, 20, 26, '#0f172a', '#0f172a');
        curY += boxH + 10;
      } else {
        // Special Info: Centered dark pill (#0f172a capsule, white text)
        const titleLines = wrapPlainText(ctx, model.title, CONTENT_W - 120, 20, true);
        let maxLineW = 0;
        titleLines.forEach((l) => { maxLineW = Math.max(maxLineW, getLineTotalWidth(l)); });
        const pillW = Math.min(CONTENT_W - 24, Math.max(240, maxLineW + 48));
        const pillH = titleLines.length * 26 + 16;
        const pillX = centerX - pillW / 2;

        drawRoundRect(ctx, pillX, curY, pillW, pillH, Math.min(24, pillH / 2));
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        drawWrappedLinesCentered(ctx, titleLines, centerX, curY + 8, 20, 26, '#ffffff', '#ffffff');
        curY += pillH + 10;
      }

      // Meta line (centered muted)
      ctx.textBaseline = 'alphabetic';
      ctx.font = buildFontSpec(12.5, false, false);
      ctx.fillStyle = '#64748b';
      const mw = ctx.measureText(model.meta).width;
      ctx.fillText(model.meta, centerX - mw / 2, curY + 11);
      curY += 20;

      // Royal blue header bottom line
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(PAD_X, curY);
      ctx.lineTo(PAGE_W - PAD_X, curY);
      ctx.stroke();

      return curY + 15;
    }

    function startNewPage() {
      if (pageNum > 0) flushPage();
      if (pages.length >= MAX_PAGES) return false;
      pageNum++;
      col = 0;

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);

      if (pageNum === 1) {
        colTopY = drawPageOneHeader();
      } else {
        ctx.textBaseline = 'alphabetic';
        ctx.font = buildFontSpec(13, true, false);
        ctx.fillStyle = model.kind === 'mcq' ? '#0f172a' : '#1d4ed8';
        let runTitle = model.kind === 'mcq' ? `मेरी तैयारी — ${model.title || ''}` : (model.title || '');
        while (runTitle.length > 10 && ctx.measureText(runTitle).width > CONTENT_W - 20) {
          runTitle = runTitle.slice(0, -4) + '...';
        }
        ctx.fillText(runTitle, PAD_X, PAD_TOP + 13);

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD_X, PAD_TOP + 22);
        ctx.lineTo(PAGE_W - PAD_X, PAD_TOP + 22);
        ctx.stroke();

        colTopY = PAD_TOP + 32;
      }

      y = colTopY;
      maxCol0Y = colTopY;
      maxCol1Y = colTopY;
      return true;
    }

    function ensureSpace(neededH) {
      if (y + neededH <= maxY) return true;
      recordUsedY(y);
      if (col === 0) {
        col = 1;
        y = colTopY;
        return true;
      }
      return startNewPage();
    }

    function drawInlineTable(rows, startX, availW, rowStartY, fSize, lh) {
      if (!rows || !rows.length) return rowStartY;
      const numCols = Math.max(1, Math.min(6, rows.reduce((m, r) => Math.max(m, r.cells.length), 1)));
      const cellW = Math.floor(availW / numCols);
      const headerRow = rows[0] && rows[0].isHeader ? rows[0] : null;

      function measureRow(row) {
        let maxLines = 1;
        const wrappedCells = [];
        for (let c = 0; c < numCols; c++) {
          const txt = (row.cells && row.cells[c]) ? row.cells[c] : '';
          const wl = wrapPlainText(ctx, txt, cellW - 10, fSize, row.isHeader);
          wrappedCells.push(wl);
          if (wl.length > maxLines) maxLines = wl.length;
        }
        return { wrappedCells, height: maxLines * lh + 10 };
      }

      function renderRow(row, measured) {
        const x = colX() + (startX - colX());
        const h = measured.height;
        ctx.fillStyle = row.isHeader ? '#eff6ff' : '#ffffff';
        ctx.fillRect(x, y, cellW * numCols, h);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, cellW * numCols, h);

        for (let c = 0; c < numCols; c++) {
          const cx = x + c * cellW;
          if (c > 0) {
            ctx.beginPath();
            ctx.moveTo(cx, y);
            ctx.lineTo(cx, y + h);
            ctx.stroke();
          }
          drawWrappedLines(
            ctx,
            measured.wrappedCells[c],
            cx + 5,
            y + 5,
            fSize,
            lh,
            row.isHeader ? '#1e3a8a' : '#0f172a',
            '#0f172a'
          );
        }
        y += h;
      }

      const headerMeasured = headerRow ? measureRow(headerRow) : null;
      for (let rIdx = 0; rIdx < rows.length; rIdx++) {
        const row = rows[rIdx];
        const m = (rIdx === 0 && headerMeasured) ? headerMeasured : measureRow(row);
        if (y + m.height > maxY) {
          if (!ensureSpace(m.height + (headerMeasured ? headerMeasured.height : 0))) break;
          if (rIdx > 0 && headerRow && headerMeasured) {
            renderRow(headerRow, headerMeasured);
          }
        }
        renderRow(row, m);
      }
      return y;
    }

    function drawBlueBannerHeading(text, withDot) {
      const fSize = 15;
      const lh = 21;
      const padV = 7;
      const textOffsetX = withDot ? 22 : 12;
      const lines = wrapPlainText(ctx, text, COL_W - textOffsetX - 10, fSize, true);
      const boxH = lines.length * lh + padV * 2;
      if (!ensureSpace(boxH + 46)) return false;

      if (y > colTopY) y += 7;
      if (!ensureSpace(boxH + 20)) return false;

      const x = colX();
      const grad = ctx.createLinearGradient(x, y, x + COL_W, y + boxH);
      grad.addColorStop(0, '#1d4ed8');
      grad.addColorStop(1, '#2563eb');
      drawRoundRect(ctx, x, y, COL_W, boxH, 8);
      ctx.fillStyle = grad;
      ctx.fill();

      if (withDot) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x + 12, y + boxH / 2, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      drawWrappedLines(ctx, lines, x + textOffsetX, y + padV, fSize, lh, '#ffffff', '#ffffff');
      y += boxH + 7;
      return true;
    }

    startNewPage();

    const SI_PASTELS = [
      { bg: '#ecfdf5', border: '#a7f3d0' },
      { bg: '#eff6ff', border: '#bfdbfe' },
      { bg: '#f5f3ff', border: '#ddd6fe' },
      { bg: '#fff7ed', border: '#fed7aa' }
    ];
    const SI_PT_COLORS = ['#1d4ed8', '#7c3aed', '#0f766e', '#b45309'];

    for (let bIdx = 0; bIdx < model.blocks.length; bIdx++) {
      if (pages.length >= MAX_PAGES) break;
      const blk = model.blocks[bIdx];

      if (blk.type === 'heading1') {
        if (model.kind === 'notes') {
          // Notes Major Heading: centered #0f172a capsule pill with white text
          const fSize = 15.2;
          const lh = 21;
          const lines = wrapPlainText(ctx, blk.text, COL_W - 36, fSize, true);
          let maxLW = 0;
          lines.forEach((l) => { maxLW = Math.max(maxLW, getLineTotalWidth(l)); });
          const pillW = Math.min(COL_W, Math.max(180, maxLW + 34));
          const pillH = lines.length * lh + 12;
          if (!ensureSpace(pillH + 46)) break;
          if (y > colTopY) y += 8;
          if (!ensureSpace(pillH + 20)) break;

          const x = colX();
          const pillX = x + (COL_W - pillW) / 2;
          drawRoundRect(ctx, pillX, y, pillW, pillH, Math.min(20, pillH / 2));
          ctx.fillStyle = '#0f172a';
          ctx.fill();
          drawWrappedLinesCentered(ctx, lines, x + COL_W / 2, y + 6, fSize, lh, '#ffffff', '#ffffff');
          y += pillH + 8;
        } else {
          // Special Info Major Heading: royal blue gradient banner + white dot
          if (!drawBlueBannerHeading(blk.text, true)) break;
        }
        continue;
      }

      if (blk.type === 'heading2') {
        if (model.kind === 'notes') {
          // Notes Section Heading: full-width royal blue banner
          if (!drawBlueBannerHeading(blk.text, false)) break;
        } else {
          // Special Info Subheading: #eff6ff bg + #2563eb left stripe + #1e3a8a text
          const fSize = 15;
          const lh = 21;
          const padV = 6;
          const lines = wrapPlainText(ctx, blk.text, COL_W - 22, fSize, true);
          const boxH = lines.length * lh + padV * 2;
          if (!ensureSpace(boxH + 44)) break;
          if (y > colTopY) y += 6;
          if (!ensureSpace(boxH + 18)) break;

          const x = colX();
          drawRoundRect(ctx, x, y, COL_W, boxH, 7);
          ctx.fillStyle = '#eff6ff';
          ctx.fill();
          ctx.fillStyle = '#2563eb';
          ctx.fillRect(x, y + 2, 4.5, boxH - 4);
          drawWrappedLines(ctx, lines, x + 12, y + padV, fSize, lh, '#1e3a8a', '#1e3a8a');
          y += boxH + 7;
        }
        continue;
      }

      if (blk.type === 'heading3') {
        const fSize = 14.5;
        const lh = 20;
        const lines = wrapPlainText(ctx, blk.text, COL_W - 8, fSize, true);
        const neededH = lines.length * lh + 26;
        if (!ensureSpace(neededH)) break;
        if (y > colTopY) y += 4;
        const x = colX();
        y = drawWrappedLines(ctx, lines, x, y, fSize, lh, '#1d4ed8', '#1d4ed8');
        y += 4;
        continue;
      }

      if (blk.type === 'si_subcat_card') {
        const pal = SI_PASTELS[blk.pastelIdx || 0] || SI_PASTELS[0];
        const cardInnerW = COL_W - 20;
        const laidOut = blk.items.map((it) => {
          if (it.kind === 'title') {
            return { kind: 'title', lines: wrapPlainText(ctx, it.text, cardInnerW, 14.8, true), fSize: 14.8, lh: 20.5, gapAfter: 4 };
          }
          if (it.kind === 'sublabel') {
            return { kind: 'sublabel', lines: wrapPlainText(ctx, it.text, cardInnerW, 14, true), fSize: 14, lh: 19.5, gapAfter: 3 };
          }
          return { kind: 'item', lines: wrapStyledRuns(ctx, it.runs, cardInnerW - 14, 14), fSize: 14, lh: 20, gapAfter: 3 };
        });

        let totalH = 14;
        laidOut.forEach((lo) => { totalH += lo.lines.length * lo.lh + lo.gapAfter; });
        const colCap = maxY - colTopY;

        if (totalH <= colCap) {
          if (!ensureSpace(totalH + 6)) break;
          const x = colX();
          drawRoundRect(ctx, x, y, COL_W, totalH, 8);
          ctx.fillStyle = pal.bg;
          ctx.fill();
          ctx.strokeStyle = pal.border;
          ctx.lineWidth = 1;
          ctx.stroke();

          let cy = y + 8;
          laidOut.forEach((lo) => {
            if (lo.kind === 'title') {
              cy = drawWrappedLines(ctx, lo.lines, x + 10, cy, lo.fSize, lo.lh, '#1e293b', '#0f172a');
            } else if (lo.kind === 'sublabel') {
              cy = drawWrappedLines(ctx, lo.lines, x + 10, cy, lo.fSize, lo.lh, '#1e3a8a', '#1e3a8a');
            } else {
              ctx.textBaseline = 'alphabetic';
              ctx.font = buildFontSpec(lo.fSize, true, false);
              ctx.fillStyle = '#2563eb';
              ctx.fillText('•', x + 10, cy + Math.round(lo.fSize * 0.86));
              cy = drawWrappedLines(ctx, lo.lines, x + 22, cy, lo.fSize, lo.lh, '#0f172a', '#1d4ed8');
            }
            cy += lo.gapAfter;
          });
          y += totalH + 8;
        } else {
          // Very tall subcategory card: flow lines cleanly across columns
          for (let i = 0; i < laidOut.length; i++) {
            const lo = laidOut[i];
            for (let li = 0; li < lo.lines.length; li++) {
              if (!ensureSpace(lo.lh + 2)) break;
              const x = colX();
              if (lo.kind === 'item' && li === 0) {
                ctx.textBaseline = 'alphabetic';
                ctx.font = buildFontSpec(lo.fSize, true, false);
                ctx.fillStyle = '#2563eb';
                ctx.fillText('•', x + 4, y + Math.round(lo.fSize * 0.86));
              }
              const drawX = lo.kind === 'item' ? x + 16 : x + 4;
              const c = lo.kind === 'title' ? '#1e293b' : (lo.kind === 'sublabel' ? '#1e3a8a' : '#0f172a');
              drawWrappedLines(ctx, [lo.lines[li]], drawX, y, lo.fSize, lo.lh, c, '#1d4ed8');
              y += lo.lh;
            }
            y += lo.gapAfter;
          }
          y += 5;
        }
        continue;
      }

      if (blk.type === 'si_point') {
        const ptColor = SI_PT_COLORS[blk.ptColorIdx || 0] || '#1d4ed8';
        const lblSize = 14.6;
        const lblLh = 20.5;
        const bodySize = 14.2;
        const bodyLh = 21;

        const lblLines = blk.labelText ? wrapPlainText(ctx, blk.labelText, COL_W - 22, lblSize, true) : [];
        const bodyLines = blk.bodyRuns && blk.bodyRuns.length
          ? wrapStyledRuns(ctx, blk.bodyRuns, COL_W - 22, bodySize)
          : [];

        const needH = (lblLines.length * lblLh) + (bodyLines.length ? Math.min(bodyLines.length, 3) * bodyLh : 0) + 10;
        if (!ensureSpace(Math.min(needH, maxY - colTopY))) break;

        if (lblLines.length) {
          for (let li = 0; li < lblLines.length; li++) {
            if (!ensureSpace(lblLh + 2)) break;
            const x = colX();
            if (li === 0) {
              ctx.textBaseline = 'alphabetic';
              ctx.font = buildFontSpec(16, true, false);
              ctx.fillStyle = ptColor;
              ctx.fillText('•', x + 2, y + Math.round(lblSize * 0.86));
            }
            drawWrappedLines(ctx, [lblLines[li]], x + 16, y, lblSize, lblLh, ptColor, ptColor);
            y += lblLh;
          }
          y += 2;
        }

        if (bodyLines.length) {
          for (let bi = 0; bi < bodyLines.length; bi++) {
            if (!ensureSpace(bodyLh + 2)) break;
            const x = colX();
            if (!lblLines.length && bi === 0) {
              ctx.textBaseline = 'alphabetic';
              ctx.font = buildFontSpec(15, true, false);
              ctx.fillStyle = '#2563eb';
              ctx.fillText('•', x + 2, y + Math.round(bodySize * 0.86));
            }
            drawWrappedLines(ctx, [bodyLines[bi]], x + 16, y, bodySize, bodyLh, '#0f172a', '#1d4ed8');
            y += bodyLh;
          }
        }

        // Light dashed divider between Special Info points (only if next block is also si_point)
        const nextBlk = model.blocks[bIdx + 1];
        if (nextBlk && nextBlk.type === 'si_point' && y + 8 <= maxY) {
          y += 4;
          ctx.save();
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(colX(), y);
          ctx.lineTo(colX() + COL_W, y);
          ctx.stroke();
          ctx.restore();
          y += 6;
        } else {
          y += 7;
        }
        continue;
      }

      if (blk.type === 'callout') {
        const fSize = 14.2;
        const lh = 20.5;
        const lines = wrapStyledRuns(ctx, blk.runs, COL_W - 24, fSize);
        const boxH = lines.length * lh + 16;
        const colCap = maxY - colTopY;

        if (boxH <= colCap) {
          if (!ensureSpace(boxH + 4)) break;
          const x = colX();
          drawRoundRect(ctx, x, y, COL_W, boxH, 7);
          ctx.fillStyle = '#f8fafc';
          ctx.fill();
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#2563eb';
          ctx.fillRect(x, y + 3, 4, boxH - 6);

          drawWrappedLines(ctx, lines, x + 13, y + 8, fSize, lh, '#0f172a', '#0f172a');
          y += boxH + 8;
        } else {
          for (let li = 0; li < lines.length; li++) {
            if (!ensureSpace(lh + 4)) break;
            const x = colX();
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(x, y, COL_W, lh + 2);
            ctx.fillStyle = '#2563eb';
            ctx.fillRect(x, y, 4, lh + 2);
            drawWrappedLines(ctx, [lines[li]], x + 12, y + 1, fSize, lh, '#0f172a', '#0f172a');
            y += lh;
          }
          y += 8;
        }
        continue;
      }

      if (blk.type === 'para' || blk.type === 'bullet') {
        const fSize = 14.4;
        const lh = 21.5;
        const isBullet = blk.type === 'bullet';
        const depthIndent = isBullet ? (blk.depth === 2 ? 32 : (blk.depth === 1 ? 22 : 18)) : 0;
        const markerXOffset = isBullet ? (depthIndent - 16) : 0;
        const lines = wrapStyledRuns(ctx, blk.runs, COL_W - depthIndent - 4, fSize);
        const defaultBoldColor = model.kind === 'special' ? '#1d4ed8' : '#0f172a';

        for (let li = 0; li < lines.length; li++) {
          if (!ensureSpace(lh + 2)) break;
          const x = colX();
          if (isBullet && li === 0) {
            ctx.textBaseline = 'alphabetic';
            ctx.font = buildFontSpec(fSize, true, false);
            ctx.fillStyle = '#1d4ed8';
            ctx.fillText(blk.marker || '•', x + markerXOffset, y + Math.round(fSize * 0.86));
          }
          drawWrappedLines(ctx, [lines[li]], x + depthIndent, y, fSize, lh, '#0f172a', defaultBoldColor);
          y += lh;
        }
        y += isBullet ? 4 : 7;
        continue;
      }

      if (blk.type === 'table') {
        const rows = blk.rows || [];
        if (!rows.length) continue;
        const numCols = Math.max(1, Math.min(6, rows.reduce((m, r) => Math.max(m, r.cells.length), 1)));
        const fSize = numCols >= 4 ? 12.2 : 13.4;
        const lh = numCols >= 4 ? 17.5 : 19;
        drawInlineTable(rows, colX(), COL_W, y, fSize, lh);
        y += 9;
        continue;
      }

      if (blk.type === 'mcq') {
        // Exact Android App MCQ layout: clean open flow, no outer card box, plain bold green correct answer,
        // #edf4ff rounded note-box without left blue stripe, dashed #e2e8f0 separator at bottom
        const qSize = 15;
        const qLh = 21.5;
        const stmtSize = 13.8;
        const stmtLh = 19.5;
        const optSize = 13.8;
        const optLh = 20;
        const noteSize = 13.2;
        const noteLh = 19.5;
        const innerW = COL_W - 4;

        const qParsed = blk.qParsed || { introRuns: [], stmtRows: [], matchRows: [], cueRuns: [], isAr: false };
        const introLines = qParsed.introRuns && qParsed.introRuns.length
          ? wrapStyledRuns(ctx, qParsed.introRuns, innerW, qSize)
          : [];

        const stmtLayouts = (qParsed.stmtRows || []).map((sr) => {
          const lbl = sr.label ? `${sr.label} ` : '';
          const combinedRuns = lbl
            ? [{ text: lbl, bold: true, color: '#1d4ed8' }, ...(sr.runs || [])]
            : (sr.runs || []);
          return wrapStyledRuns(ctx, combinedRuns, innerW - 18, stmtSize);
        });

        const cueLines = qParsed.cueRuns && qParsed.cueRuns.length
          ? wrapStyledRuns(ctx, qParsed.cueRuns, innerW, stmtSize)
          : [];

        let matchH = 0;
        const matchRows = qParsed.matchRows || [];
        const matchLayouts = [];
        if (matchRows.length > 0) {
          const mCols = 2;
          const mCellW = Math.floor(innerW / mCols);
          matchRows.forEach((mr) => {
            const c0 = wrapPlainText(ctx, (mr.cells && mr.cells[0]) || '', mCellW - 10, 12.8, mr.isHeader);
            const c1 = wrapPlainText(ctx, (mr.cells && mr.cells[1]) || '', mCellW - 10, 12.8, mr.isHeader);
            const rh = Math.max(c0.length, c1.length) * 17.5 + 8;
            matchLayouts.push({ row: mr, c0, c1, height: rh, cellW: mCellW });
            matchH += rh;
          });
        }

        const optLayouts = (blk.options || []).map((opt) => ({
          opt,
          lines: wrapPlainText(ctx, opt.text, innerW - 10, optSize, opt.isCorrect, opt.isOptionE)
        }));

        const noteLines = blk.noteRuns && blk.noteRuns.length
          ? wrapStyledRuns(ctx, blk.noteRuns, innerW - 24, noteSize)
          : [];

        let blockH = 2;
        if (introLines.length) blockH += introLines.length * qLh + 5;
        if (stmtLayouts.length) {
          let sBoxH = 10;
          stmtLayouts.forEach((sl, sIdx) => {
            sBoxH += sl.length * stmtLh + (qParsed.isAr && sIdx > 0 ? 7 : 4);
          });
          blockH += sBoxH + 6;
        }
        if (matchH > 0) blockH += matchH + 7;
        if (cueLines.length) blockH += cueLines.length * stmtLh + 5;
        blockH += 3;
        optLayouts.forEach((ol) => {
          blockH += ol.lines.length * optLh + 5;
        });
        const noteBoxH = noteLines.length ? noteLines.length * noteLh + 16 : 0;
        if (noteBoxH) blockH += noteBoxH + 8;

        const colCap = maxY - colTopY;
        const fitsWhole = blockH + 12 <= colCap;
        if (fitsWhole) {
          if (!ensureSpace(blockH + 12)) break;
        } else {
          if (!ensureSpace(Math.min(blockH, 230))) break;
        }

        let cy = y;
        if (introLines.length) {
          cy = drawWrappedLines(ctx, introLines, colX(), cy, qSize, qLh, '#0f172a', '#0f172a');
          cy += 5;
        }

        if (stmtLayouts.length) {
          let sBoxH = 8;
          stmtLayouts.forEach((sl, sIdx) => {
            sBoxH += sl.length * stmtLh + (qParsed.isAr && sIdx > 0 ? 7 : 4);
          });
          if (cy + sBoxH <= maxY - 4) {
            const bx = colX();
            drawRoundRect(ctx, bx, cy, innerW, sBoxH, 6);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1;
            ctx.stroke();

            let sy = cy + 5;
            stmtLayouts.forEach((sl, sIdx) => {
              if (qParsed.isAr && sIdx > 0) {
                ctx.strokeStyle = '#e2e8f0';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(bx, sy - 2);
                ctx.lineTo(bx + innerW, sy - 2);
                ctx.stroke();
                sy += 3;
              }
              sy = drawWrappedLines(ctx, sl, bx + 9, sy, stmtSize, stmtLh, '#1e293b', '#0f172a');
              sy += 4;
            });
            cy += sBoxH + 6;
          }
        }

        if (matchLayouts.length && cy + matchH <= maxY - 4) {
          const mx = colX();
          matchLayouts.forEach((ml) => {
            const mw = ml.cellW * 2;
            ctx.fillStyle = ml.row.isHeader ? '#eff6ff' : '#ffffff';
            ctx.fillRect(mx, cy, mw, ml.height);
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1;
            ctx.strokeRect(mx, cy, mw, ml.height);
            ctx.beginPath();
            ctx.moveTo(mx + ml.cellW, cy);
            ctx.lineTo(mx + ml.cellW, cy + ml.height);
            ctx.stroke();
            drawWrappedLines(ctx, ml.c0, mx + 5, cy + 4, 12.8, 17.5, ml.row.isHeader ? '#1e3a8a' : '#1e293b', '#1d4ed8');
            drawWrappedLines(ctx, ml.c1, mx + ml.cellW + 5, cy + 4, 12.8, 17.5, ml.row.isHeader ? '#1e3a8a' : '#1e293b', '#1d4ed8');
            cy += ml.height;
          });
          cy += 7;
        }

        if (cueLines.length && cy + cueLines.length * stmtLh <= maxY - 4) {
          cy = drawWrappedLines(ctx, cueLines, colX(), cy, stmtSize, stmtLh, '#0f172a', '#0f172a');
          cy += 5;
        }

        cy += 2;
        y = cy;

        for (let oi = 0; oi < optLayouts.length; oi++) {
          const { opt, lines } = optLayouts[oi];
          const oh = lines.length * optLh + 3;
          if (!fitsWhole && y + oh > maxY - 6) {
            if (!ensureSpace(oh + 8)) break;
          }
          // Plain green bold text for correct answer (NO green pill & NO checkmark, matching Android App!)
          const optColor = opt.isCorrect ? '#15803d' : (opt.isOptionE ? '#64748b' : '#1e293b');
          y = drawWrappedLines(ctx, lines, colX() + 5, y, optSize, optLh, optColor, optColor);
          y += 5;
        }

        if (noteLines.length) {
          const needNoteH = noteLines.length * noteLh + 16;
          if (fitsWhole || y + needNoteH <= maxY - 4) {
            y += 4;
            const nx = colX();
            drawRoundRect(ctx, nx, y, innerW, noteBoxH, 9);
            ctx.fillStyle = '#edf4ff';
            ctx.fill();
            ctx.strokeStyle = '#d4e5ff';
            ctx.lineWidth = 1;
            ctx.stroke();
            drawWrappedLines(ctx, noteLines, nx + 12, y + 8, noteSize, noteLh, '#0f172a', '#0f172a');
            y += noteBoxH + 2;
          } else {
            if (ensureSpace(noteLh + 16)) {
              y += 3;
              for (let ni = 0; ni < noteLines.length; ni++) {
                if (!ensureSpace(noteLh + 4)) break;
                const nx = colX();
                ctx.fillStyle = '#edf4ff';
                ctx.fillRect(nx, y, innerW, noteLh + 2);
                drawWrappedLines(ctx, [noteLines[ni]], nx + 12, y + 1, noteSize, noteLh, '#0f172a', '#0f172a');
                y += noteLh;
              }
            }
          }
        }

        // Dashed divider line under question (matching Android App's .question-card border-bottom)
        if (y + 12 <= maxY) {
          y += 8;
          ctx.save();
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(colX(), y);
          ctx.lineTo(colX() + innerW, y);
          ctx.stroke();
          ctx.restore();
          y += 12;
        } else {
          y += 10;
        }
      }
    }

    flushPage();
    return { pages, previewCanvas };
  }

  function formatBytesLabel(bytes) {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function closeIosPdfModal() {
    const existing = document.getElementById('mt-ios-pdf-modal');
    if (existing) existing.remove();
    if (activeBlobUrl) {
      try {
        URL.revokeObjectURL(activeBlobUrl);
      } catch (e) {}
      activeBlobUrl = null;
    }
    if (typeof window.syncModalBodyLock === 'function') {
      window.syncModalBodyLock();
    }
  }

  function triggerNativeShareOrDownload(pdfFile, blobUrl, safeFileName, statusEl) {
    const sharePayload = { files: [pdfFile] };
    const canShareFiles =
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare(sharePayload);

    if (canShareFiles) {
      navigator.share(sharePayload).then(() => {
        if (statusEl) {
          statusEl.textContent = `✅ ${safeFileName} सेव / शेयर हो गया!`;
          statusEl.style.color = '#15803d';
        }
      }).catch((err) => {
        if (err && err.name === 'AbortError') return;
        const a = document.getElementById('mt-ios-pdf-direct-link');
        if (a) a.click();
      });
    } else {
      const a = document.getElementById('mt-ios-pdf-direct-link');
      if (a) {
        a.click();
      } else {
        window.location.href = blobUrl;
      }
    }
  }

  function showIosPdfReadyModal({ pdfBlob, pdfFile, blobUrl, safeFileName, docTitle, pageCount, previewCanvas }) {
    closeIosPdfModal();
    activeBlobUrl = blobUrl;

    const sizeLabel = formatBytesLabel(pdfBlob.size);
    const modal = document.createElement('div');
    modal.id = 'mt-ios-pdf-modal';
    modal.className = 'mt-ios-pdf-modal-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'PDF डाउनलोड तैयार है');

    modal.innerHTML = `
      <div class="mt-ios-pdf-sheet">
        <div class="mt-ios-pdf-sheet-head">
          <div class="mt-ios-pdf-sheet-title-wrap">
            <span class="mt-ios-pdf-badge">📄 PDF डॉक्यूमेंट तैयार (.pdf)</span>
            <h3 class="mt-ios-pdf-title"></h3>
            <div class="mt-ios-pdf-meta">${pageCount} पृष्ठ • ${sizeLabel} • ${safeFileName}</div>
          </div>
          <button type="button" class="mt-ios-pdf-close" id="mt-ios-pdf-close-btn" aria-label="बंद करें">✕</button>
        </div>

        <div class="mt-ios-pdf-preview-wrap" id="mt-ios-pdf-preview-host" aria-hidden="true"></div>

        <p class="mt-ios-pdf-hint" id="mt-ios-pdf-status">
          नीचे <strong>PDF सेव करें (Save to Files)</strong> दबाएँ — iPhone शेयर शीट में <strong>Save to Files</strong> चुनकर सीधे <strong>.pdf</strong> फ़ाइल सेव करें।
        </p>

        <div class="mt-ios-pdf-actions">
          <button type="button" class="mt-ios-pdf-btn-primary" id="mt-ios-pdf-share-btn">
            📥 PDF सेव करें (Save to Files)
          </button>
          <a
            href="${blobUrl}"
            download="${safeFileName}"
            type="application/pdf"
            class="mt-ios-pdf-btn-secondary"
            id="mt-ios-pdf-direct-link"
          >
            ⬇️ सीधे .PDF डाउनलोड करें
          </a>
        </div>
      </div>
    `;

    const titleEl = modal.querySelector('.mt-ios-pdf-title');
    if (titleEl) titleEl.textContent = docTitle || safeFileName;

    const previewHost = modal.querySelector('#mt-ios-pdf-preview-host');
    if (previewHost && previewCanvas) {
      previewCanvas.className = 'mt-ios-pdf-preview-img';
      previewHost.appendChild(previewCanvas);
    } else if (previewHost) {
      previewHost.style.display = 'none';
    }

    document.body.appendChild(modal);
    if (typeof window.syncModalBodyLock === 'function') {
      window.syncModalBodyLock();
    }

    const statusEl = modal.querySelector('#mt-ios-pdf-status');
    const closeBtn = modal.querySelector('#mt-ios-pdf-close-btn');
    const shareBtn = modal.querySelector('#mt-ios-pdf-share-btn');

    if (closeBtn) {
      closeBtn.addEventListener('click', closeIosPdfModal);
    }
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeIosPdfModal();
    });
    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        triggerNativeShareOrDownload(pdfFile, blobUrl, safeFileName, statusEl);
      });
    }

    return statusEl;
  }

  // iOS Safari / Standalone PWA flow: use native Vector Print-to-PDF (tiny, razor-sharp at any zoom)
  function generateAndPresentIosPdf(cleanHtml, fileName) {
    downloadPdfDirectlyOnWeb(cleanHtml, fileName);
    return null;
    const safeFileName = sanitizePdfFileName(fileName);
    const model = parseCleanHtmlToModel(cleanHtml, String(fileName || '').replace(/\.pdf$/i, ''));
    const { pages, previewCanvas } = renderModelToJpegPages(model);
    if (!pages.length) {
      throw new Error('PDF पृष्ठ तैयार नहीं हो सके।');
    }

    const pdfBlob = buildPdfBlobFromJpegs(pages);
    const pdfFile = new File([pdfBlob], safeFileName, {
      type: 'application/pdf',
      lastModified: Date.now()
    });
    const blobUrl = URL.createObjectURL(pdfBlob);

    const statusEl = showIosPdfReadyModal({
      pdfBlob,
      pdfFile,
      blobUrl,
      safeFileName,
      docTitle: model.title,
      pageCount: pages.length,
      previewCanvas
    });

    const sharePayload = { files: [pdfFile] };
    const canShareFiles =
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare(sharePayload);

    if (canShareFiles) {
      try {
        navigator.share(sharePayload).then(() => {
          if (statusEl) {
            statusEl.textContent = `✅ ${safeFileName} सेव / शेयर हो गया!`;
            statusEl.style.color = '#15803d';
          }
        }).catch(() => {
          // Keep modal visible for clean 1-tap Save to Files
        });
      } catch (e) {
        // Keep modal visible
      }
    }

    return { pageCount: pages.length, sizeBytes: pdfBlob.size, fileName: safeFileName };
  }

  // Desktop & Android Web direct 1-click .pdf file download (same UX as Android App, no print dialog)
  function downloadPdfDirectlyOnWeb(cleanHtml, fileName) {
    const safeFileName = sanitizeWebPdfFileName(fileName);
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    const isIos = /iPad|iPhone|iPod/.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
    if (isIos) {
      try {
        const printWin = window.open('', '_blank');
        if (printWin && printWin.document) {
          printWin.document.open();
          const toolbarHtml =
            '<style>@media screen{body{padding-top:58px!important;}}@media print{.mt-ios-print-bar{display:none!important;}body{padding-top:0!important;}}</style>' +
            '<div class="mt-ios-print-bar" style="position:fixed;top:0;left:0;right:0;z-index:99999;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:rgba(255,255,255,0.96);border-bottom:1px solid #cbd5e1;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,0.08);">' +
            '<button type="button" onclick="window.close();if(!window.closed)history.back();" style="padding:8px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:14px;font-weight:700;cursor:pointer;">← वापस जाएं</button>' +
            '<button type="button" onclick="try{window.print();}catch(e){}" style="padding:8px 16px;border-radius:10px;border:none;background:#1d4ed8;color:#fff;font-size:14px;font-weight:800;cursor:pointer;">📥 PDF सेव / प्रिंट</button>' +
            '</div>';
          const withPrint = String(cleanHtml || '')
            .replace(/<body([^>]*)>/i, '<body$1>' + toolbarHtml)
            .replace(
              /<\/body>/i,
              '<script>window.addEventListener("load",function(){setTimeout(function(){try{window.print();}catch(e){}},300);});<\/script></body>'
            );
          printWin.document.write(withPrint);
          printWin.document.close();
          printWin.document.title = safeFileName.replace(/\.pdf$/i, '');
          return;
        }
      } catch (_) {}
      // Fallback if popups are blocked on iOS: print current window
      try { window.print(); return; } catch (_) {}
    }
    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentDocument || iframe.contentWindow.document;
      doc.open();
      doc.write(cleanHtml);
      doc.close();
      doc.title = safeFileName.replace(/\.pdf$/i, '');
      setTimeout(() => {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (_) {
          window.print();
        }
        setTimeout(() => { try { iframe.remove(); } catch (_) {} }, 1500);
      }, 250);
      return;
    } catch (_) {}
    const model = parseCleanHtmlToModel(cleanHtml, String(fileName || '').replace(/\.pdf$/i, ''));
    const { pages } = renderModelToJpegPages(model);
    if (!pages.length) {
      throw new Error('PDF पृष्ठ तैयार नहीं हो सके।');
    }

    const pdfBlob = buildPdfBlobFromJpegs(pages);
    if (activeWebDownloadUrl) {
      try {
        URL.revokeObjectURL(activeWebDownloadUrl);
      } catch (e) {}
      activeWebDownloadUrl = null;
    }

    const blobUrl = URL.createObjectURL(pdfBlob);
    activeWebDownloadUrl = blobUrl;

    const dlLink = document.createElement('a');
    dlLink.href = blobUrl;
    dlLink.download = safeFileName;
    dlLink.type = 'application/pdf';
    dlLink.rel = 'noopener';
    dlLink.style.display = 'none';
    document.body.appendChild(dlLink);
    dlLink.click();
    dlLink.remove();

    setTimeout(() => {
      if (activeWebDownloadUrl === blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch (e) {}
        activeWebDownloadUrl = null;
      }
    }, 60000);

    return { pageCount: pages.length, sizeBytes: pdfBlob.size, fileName: safeFileName };
  }

  const engineApi = {
    generateAndPresentIosPdf,
    downloadPdfDirectlyOnWeb,
    closeIosPdfModal
  };

  window.MTIosPdf = engineApi;
  window.MTPdfEngine = engineApi;
})();
