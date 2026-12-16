/* =========================================================================
   MERI TAIYARI — REAL BINARY A4 PDF GENERATOR FOR iOS (PWA & SAFARI)
   Generates genuine multi-page 2-column A4 PDF (.pdf) binaries directly
   on-device using Apple CoreText Canvas 2D shaping (100% accurate Hindi
   Devanagari) + spec-compliant %PDF-1.4 DCTDecode binary packing.
   Delivers via native iOS Share Sheet ("Save to Files" / WhatsApp / Books)
   + direct Blob download, bypassing iOS standalone PWA's disabled window.print().
   ========================================================================= */
(function () {
  'use strict';

  const PAGE_W = 1190; // Logical A4 layout width (144 DPI coordinate space)
  const PAGE_H = 1684; // Logical A4 layout height (144 DPI coordinate space)
  const DEFAULT_SCALE = 1.5; // 1.5x supersampled (1785x2526 = 216 DPI, fast & crisp on iOS)
  const PT_W = 595.28; // A4 width in PDF points
  const PT_H = 841.89; // A4 height in PDF points
  const PAD_X = 44;
  const PAD_TOP = 38;
  const PAD_BOTTOM = 48;
  const COL_GAP = 24;
  const CONTENT_W = PAGE_W - PAD_X * 2;
  const COL_W = Math.floor((CONTENT_W - COL_GAP) / 2);
  const MAX_PAGES = 100;

  const FONT_FAMILY = "-apple-system, 'Kohinoor Devanagari', 'Noto Sans Devanagari', 'Hind', sans-serif";

  let activeBlobUrl = null;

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
    [/नोट्स/g, 'Notes']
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
      .slice(0, 56);
    const stem = (ascii && ascii !== 'MeriTaiyari')
      ? (ascii.startsWith('MeriTaiyari') ? ascii : `MeriTaiyari_${ascii}`)
      : `MeriTaiyari_Notes_${Date.now().toString().slice(-5)}`;
    return `${stem}.pdf`;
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

  // Extract inline styled text runs (preserving <strong>/<b>, skipping explicit marker spans)
  function extractInlineRuns(node, inheritedBold, skipMarkerSpans) {
    const runs = [];
    function walk(n, isBold) {
      if (!n) return;
      if (n.nodeType === 3) {
        const val = n.nodeValue || '';
        if (val) {
          runs.push({ text: val.replace(/\s+/g, ' '), bold: isBold });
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
      const nextBold = isBold || tag === 'STRONG' || tag === 'B' ||
        (n.classList && (n.classList.contains('mt-notes-strong') || n.classList.contains('note-label') || n.classList.contains('pdf-stmt-key') || n.classList.contains('pdf-ar-label') || n.classList.contains('pdf-match-idx') || n.classList.contains('si-subcat-key')));
      for (let i = 0; i < n.childNodes.length; i++) {
        walk(n.childNodes[i], nextBold);
      }
    }
    walk(node, Boolean(inheritedBold));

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
      return { introRuns: [], stmtRows: [], matchRows: [], cueRuns: [] };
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
        cueRuns: []
      };
    }

    // Collect intro runs (child nodes before structured block)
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

    return { introRuns, stmtRows, matchRows, cueRuns };
  }

  // Parse clean HTML from Notes, Special Info, or MCQ Quiz into structured blocks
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
      return { kind: 'mcq', brand, subBadge, title, meta, footerText, blocks };
    }

    // CASE 2: Notes Chapter OR Special Info Document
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

      if (el.classList.contains('si-point')) {
        const lblEl = el.querySelector('.si-point-label');
        const bodyEl = el.querySelector('.si-point-body');
        const runs = [];
        if (lblEl && cleanText(lblEl.textContent)) {
          runs.push({ text: cleanText(lblEl.textContent) + ': ', bold: true });
        }
        if (bodyEl) {
          extractInlineRuns(bodyEl, false).forEach((r) => runs.push(r));
        } else if (!lblEl) {
          extractInlineRuns(el, false).forEach((r) => runs.push(r));
        }
        if (runs.length) blocks.push({ type: 'bullet', marker: '•', depth: 0, runs });
        return;
      }

      if (el.classList.contains('si-subcat-item')) {
        const runs = extractInlineRuns(el, false);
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
        const runs = extractInlineRuns(el, false);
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
          const runs = extractInlineRuns(li, false, true);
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
        const runs = extractInlineRuns(el, false, true);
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
        const runs = extractInlineRuns(el, false, true);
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

    return { kind: 'notes', brand, subBadge, title, meta, footerText, blocks };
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

  function wrapStyledRuns(ctx, runs, maxWidth, fontSize) {
    const lines = [];
    let currentLine = [];
    let currentWidth = 0;

    function setFont(bold) {
      ctx.font = `${bold ? '700' : '400'} ${fontSize}px ${FONT_FAMILY}`;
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
              currentLine.push({ text: chunk, bold, width: ctx.measureText(chunk).width });
              pushLine();
              setFont(bold);
              chunk = tok[c];
            } else {
              chunk = nextChunk;
            }
          }
          if (chunk) {
            const cw = ctx.measureText(chunk).width;
            currentLine.push({ text: chunk, bold, width: cw });
            currentWidth += cw;
          }
        } else {
          currentLine.push({ text: tok, bold, width: w });
          currentWidth += w;
        }
      }
    }
    if (currentLine.length > 0 || lines.length === 0) {
      pushLine();
    }
    return lines;
  }

  function wrapPlainText(ctx, text, maxWidth, fontSize, bold) {
    return wrapStyledRuns(ctx, [{ text: String(text || ''), bold: Boolean(bold) }], maxWidth, fontSize);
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
        ctx.font = `${seg.bold ? '700' : '400'} ${fontSize}px ${FONT_FAMILY}`;
        ctx.fillStyle = seg.bold ? (boldColor || color) : color;
        ctx.fillText(seg.text, cx, y + baselineOffset);
        cx += seg.width;
      }
      y += lineHeight;
    }
    return y;
  }

  function renderModelToJpegPages(model) {
    let scale = DEFAULT_SCALE;
    let outW = Math.round(PAGE_W * scale);
    let outH = Math.round(PAGE_H * scale);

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
      ctx.font = `700 13px ${FONT_FAMILY}`;
      const lw = ctx.measureText(pageLabel).width;
      ctx.fillStyle = '#1e3a8a';
      ctx.fillText(pageLabel, PAGE_W - PAD_X - lw, baselineY);

      const maxFooterW = CONTENT_W - lw - 24;
      ctx.font = `600 13px ${FONT_FAMILY}`;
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
      ctx.strokeStyle = '#e2e8f0';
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
        // Fallback to 1x canvas if mobile GPU memory prevented 1.5x export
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

    function flushPage() {
      if (pageNum === 0) return;
      recordUsedY(y);
      drawColumnDivider();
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

    function startNewPage() {
      if (pageNum > 0) flushPage();
      if (pages.length >= MAX_PAGES) return false;
      pageNum++;
      col = 0;

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);

      if (pageNum === 1) {
        const bannerX = PAD_X;
        const bannerW = CONTENT_W;
        const titleLines = wrapPlainText(ctx, model.title, bannerW - 44, 24, true);
        const bannerH = 44 + titleLines.length * 32 + 28;

        drawRoundRect(ctx, bannerX, PAD_TOP, bannerW, bannerH, 14);
        ctx.fillStyle = '#eff6ff';
        ctx.fill();
        ctx.strokeStyle = '#bfdbfe';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textBaseline = 'alphabetic';
        ctx.font = `700 13.5px ${FONT_FAMILY}`;
        ctx.fillStyle = '#1d4ed8';
        const topLine = model.subBadge ? `${model.brand}  •  ${model.subBadge}` : model.brand;
        ctx.fillText(topLine, bannerX + 20, PAD_TOP + 26);

        drawWrappedLines(ctx, titleLines, bannerX + 20, PAD_TOP + 38, 24, 32, '#0f172a', '#0f172a');

        ctx.font = `500 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#475569';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(model.meta, bannerX + 20, PAD_TOP + bannerH - 12);

        colTopY = PAD_TOP + bannerH + 18;
      } else {
        ctx.textBaseline = 'alphabetic';
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#1d4ed8';
        let runTitle = model.title || '';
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
            row.isHeader ? '#1e3a8a' : '#1e293b',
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

    startNewPage();

    let headingColorToggle = 0;
    const HEADING_PALETTES = [
      { bg: '#dbeafe', border: '#2563eb', text: '#1e3a8a' },
      { bg: '#e0e7ff', border: '#4f46e5', text: '#312e81' },
      { bg: '#d1fae5', border: '#059669', text: '#065f46' },
      { bg: '#fef3c7', border: '#d97706', text: '#92400e' }
    ];

    for (let bIdx = 0; bIdx < model.blocks.length; bIdx++) {
      if (pages.length >= MAX_PAGES) break;
      const blk = model.blocks[bIdx];

      if (blk.type === 'heading1' || blk.type === 'heading2') {
        const isH1 = blk.type === 'heading1';
        const fSize = isH1 ? 16.5 : 15;
        const lh = isH1 ? 23 : 21;
        const padV = isH1 ? 8 : 6;
        const lines = wrapPlainText(ctx, blk.text, COL_W - 22, fSize, true);
        const boxH = lines.length * lh + padV * 2;
        const keepNext = 52;
        if (!ensureSpace(boxH + keepNext)) break;

        if (y > colTopY) y += isH1 ? 8 : 5;
        if (!ensureSpace(boxH + 20)) break;

        const pal = isH1
          ? HEADING_PALETTES[headingColorToggle++ % HEADING_PALETTES.length]
          : { bg: '#eff6ff', border: '#2563eb', text: '#1e3a8a' };

        const x = colX();
        drawRoundRect(ctx, x, y, COL_W, boxH, 7);
        ctx.fillStyle = pal.bg;
        ctx.fill();
        ctx.fillStyle = pal.border;
        ctx.fillRect(x, y + 3, 4.5, boxH - 6);

        drawWrappedLines(ctx, lines, x + 12, y + padV, fSize, lh, pal.text, pal.text);
        y += boxH + 7;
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

      if (blk.type === 'callout') {
        const fSize = 14.4;
        const lh = 21;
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

          drawWrappedLines(ctx, lines, x + 13, y + 8, fSize, lh, '#1e293b', '#0f172a');
          y += boxH + 8;
        } else {
          // Very long note box: render line-by-line with left accent stripe across columns
          for (let li = 0; li < lines.length; li++) {
            if (!ensureSpace(lh + 4)) break;
            const x = colX();
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(x, y, COL_W, lh + 2);
            ctx.fillStyle = '#2563eb';
            ctx.fillRect(x, y, 4, lh + 2);
            drawWrappedLines(ctx, [lines[li]], x + 12, y + 1, fSize, lh, '#1e293b', '#0f172a');
            y += lh;
          }
          y += 8;
        }
        continue;
      }

      if (blk.type === 'para' || blk.type === 'bullet') {
        const fSize = 14.6;
        const lh = 22;
        const isBullet = blk.type === 'bullet';
        const depthIndent = isBullet ? (blk.depth === 2 ? 32 : (blk.depth === 1 ? 22 : 18)) : 0;
        const markerXOffset = isBullet ? (depthIndent - 16) : 0;
        const lines = wrapStyledRuns(ctx, blk.runs, COL_W - depthIndent - 4, fSize);

        for (let li = 0; li < lines.length; li++) {
          if (!ensureSpace(lh + 2)) break;
          const x = colX();
          if (isBullet && li === 0) {
            ctx.textBaseline = 'alphabetic';
            ctx.font = `800 ${fSize}px ${FONT_FAMILY}`;
            ctx.fillStyle = '#2563eb';
            ctx.fillText(blk.marker || '•', x + markerXOffset, y + Math.round(fSize * 0.86));
          }
          drawWrappedLines(ctx, [lines[li]], x + depthIndent, y, fSize, lh, '#1e293b', '#0f172a');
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
        const qSize = 14.6;
        const qLh = 21;
        const stmtSize = 13.6;
        const stmtLh = 19;
        const optSize = 13.8;
        const optLh = 19.5;
        const noteSize = 13;
        const noteLh = 18.5;
        const innerW = COL_W - 22;

        const qParsed = blk.qParsed || { introRuns: [], stmtRows: [], matchRows: [], cueRuns: [] };
        const introLines = qParsed.introRuns && qParsed.introRuns.length
          ? wrapStyledRuns(ctx, qParsed.introRuns, innerW, qSize)
          : [];
        const stmtLayouts = (qParsed.stmtRows || []).map((sr) => {
          const lbl = sr.label ? `${sr.label} ` : '';
          const combinedRuns = lbl ? [{ text: lbl, bold: true }, ...(sr.runs || [])] : (sr.runs || []);
          return wrapStyledRuns(ctx, combinedRuns, innerW - 14, stmtSize);
        });
        const cueLines = qParsed.cueRuns && qParsed.cueRuns.length
          ? wrapStyledRuns(ctx, qParsed.cueRuns, innerW, stmtSize)
          : [];

        // Pre-measure match table height if present
        let matchH = 0;
        const matchRows = qParsed.matchRows || [];
        const matchLayouts = [];
        if (matchRows.length > 0) {
          const mCols = 2;
          const mCellW = Math.floor(innerW / mCols);
          matchRows.forEach((mr) => {
            const c0 = wrapPlainText(ctx, (mr.cells && mr.cells[0]) || '', mCellW - 10, 12.5, mr.isHeader);
            const c1 = wrapPlainText(ctx, (mr.cells && mr.cells[1]) || '', mCellW - 10, 12.5, mr.isHeader);
            const rh = Math.max(c0.length, c1.length) * 17 + 8;
            matchLayouts.push({ row: mr, c0, c1, height: rh, cellW: mCellW });
            matchH += rh;
          });
        }

        const optLayouts = (blk.options || []).map((opt) => ({
          opt,
          lines: wrapPlainText(ctx, opt.isCorrect ? `${opt.text} ✓` : opt.text, innerW - 14, optSize, opt.isCorrect)
        }));
        const noteLines = blk.noteRuns && blk.noteRuns.length
          ? wrapStyledRuns(ctx, blk.noteRuns, innerW - 16, noteSize)
          : [];

        let cardH = 10;
        if (introLines.length) cardH += introLines.length * qLh + 4;
        if (stmtLayouts.length) {
          let sBoxH = 10;
          stmtLayouts.forEach((sl) => { sBoxH += sl.length * stmtLh + 4; });
          cardH += sBoxH + 6;
        }
        if (matchH > 0) cardH += matchH + 6;
        if (cueLines.length) cardH += cueLines.length * stmtLh + 5;
        cardH += 4;
        optLayouts.forEach((ol) => {
          cardH += ol.lines.length * optLh + 6;
        });
        const noteBoxH = noteLines.length ? noteLines.length * noteLh + 12 : 0;
        if (noteBoxH) cardH += noteBoxH + 6;
        cardH += 6;

        const colCap = maxY - colTopY;
        const fitsWhole = cardH <= colCap;
        if (fitsWhole) {
          if (!ensureSpace(cardH + 4)) break;
        } else {
          if (!ensureSpace(Math.min(cardH, 240))) break;
        }

        const x = colX();
        const cardTopY = y;
        const boxDrawH = fitsWhole ? cardH : Math.min(cardH, maxY - cardTopY);

        drawRoundRect(ctx, x, cardTopY, COL_W, boxDrawH, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#2563eb';
        ctx.fillRect(x, cardTopY + 5, 3.5, Math.min(28, boxDrawH - 10));

        let cy = cardTopY + 10;
        if (introLines.length) {
          cy = drawWrappedLines(ctx, introLines, x + 12, cy, qSize, qLh, '#0f172a', '#0f172a');
          cy += 4;
        }

        if (stmtLayouts.length) {
          let sBoxH = 8;
          stmtLayouts.forEach((sl) => { sBoxH += sl.length * stmtLh + 4; });
          if (cy + sBoxH <= maxY - 4) {
            drawRoundRect(ctx, x + 10, cy, innerW + 2, sBoxH, 5);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1;
            ctx.stroke();
            let sy = cy + 5;
            stmtLayouts.forEach((sl) => {
              sy = drawWrappedLines(ctx, sl, x + 16, sy, stmtSize, stmtLh, '#1e293b', '#1d4ed8');
              sy += 4;
            });
            cy += sBoxH + 6;
          }
        }

        if (matchLayouts.length && cy + matchH <= maxY - 4) {
          matchLayouts.forEach((ml) => {
            const mx = x + 10;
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
            drawWrappedLines(ctx, ml.c0, mx + 5, cy + 4, 12.5, 17, ml.row.isHeader ? '#1e3a8a' : '#1e293b', '#1d4ed8');
            drawWrappedLines(ctx, ml.c1, mx + ml.cellW + 5, cy + 4, 12.5, 17, ml.row.isHeader ? '#1e3a8a' : '#1e293b', '#1d4ed8');
            cy += ml.height;
          });
          cy += 6;
        }

        if (cueLines.length && cy + cueLines.length * stmtLh <= maxY - 4) {
          cy = drawWrappedLines(ctx, cueLines, x + 12, cy, stmtSize, stmtLh, '#0f172a', '#0f172a');
          cy += 5;
        }

        cy += 3;
        y = cy;

        for (let oi = 0; oi < optLayouts.length; oi++) {
          const { opt, lines } = optLayouts[oi];
          const oh = lines.length * optLh + 4;
          if (!fitsWhole && y + oh > maxY - 6) {
            if (!ensureSpace(oh + 8)) break;
          }
          if (opt.isCorrect) {
            drawRoundRect(ctx, colX() + 10, y - 2, innerW + 2, oh, 5);
            ctx.fillStyle = '#dcfce7';
            ctx.fill();
          }
          const optColor = opt.isCorrect ? '#15803d' : (opt.isOptionE ? '#475569' : '#1e293b');
          y = drawWrappedLines(ctx, lines, colX() + 16, y + 1, optSize, optLh, optColor, optColor);
          y += 5;
        }

        if (noteLines.length) {
          const needNoteH = noteLines.length * noteLh + 14;
          if (fitsWhole || y + needNoteH <= maxY - 4) {
            y += 2;
            drawRoundRect(ctx, colX() + 10, y, innerW + 2, noteBoxH, 6);
            ctx.fillStyle = '#f0f9ff';
            ctx.fill();
            ctx.strokeStyle = '#bae6fd';
            ctx.lineWidth = 1;
            ctx.stroke();
            drawWrappedLines(ctx, noteLines, colX() + 18, y + 6, noteSize, noteLh, '#0c4a6e', '#0369a1');
            y += noteBoxH;
          } else {
            // Long note spills gracefully onto next column/page without losing content
            if (ensureSpace(noteLh + 16)) {
              y += 2;
              for (let ni = 0; ni < noteLines.length; ni++) {
                if (!ensureSpace(noteLh + 4)) break;
                const nx = colX();
                ctx.fillStyle = '#f0f9ff';
                ctx.fillRect(nx + 10, y, innerW + 2, noteLh + 2);
                ctx.fillStyle = '#0284c7';
                ctx.fillRect(nx + 10, y, 3, noteLh + 2);
                drawWrappedLines(ctx, [noteLines[ni]], nx + 18, y + 1, noteSize, noteLh, '#0c4a6e', '#0369a1');
                y += noteLh;
              }
            }
          }
        }

        y = fitsWhole ? (cardTopY + cardH + 9) : (y + 10);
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

  function generateAndPresentIosPdf(cleanHtml, fileName) {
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

  window.MTIosPdf = {
    generateAndPresentIosPdf,
    closeIosPdfModal
  };
})();
