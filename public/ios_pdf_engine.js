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

  const PAGE_W = 1190; // Exact A4 portrait (210mm @ 144 DPI)
  const PAGE_H = 1684; // Exact A4 portrait (297mm @ 144 DPI)
  const PT_W = 595.28; // A4 width in PDF points
  const PT_H = 841.89; // A4 height in PDF points
  const PAD_X = 44;
  const PAD_TOP = 38;
  const PAD_BOTTOM = 48;
  const COL_GAP = 24;
  const CONTENT_W = PAGE_W - PAD_X * 2;
  const COL_W = Math.floor((CONTENT_W - COL_GAP) / 2);
  const MAX_PAGES = 65;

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
    const commaIdx = dataUrl.indexOf(',');
    const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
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
    const offsets = [0]; // index 0 unused (object 0 is free head)

    function pushBytes(u8) {
      parts.push(u8);
      byteLen += u8.byteLength;
    }
    function pushStr(str) {
      pushBytes(enc.encode(str));
    }

    // PDF Header + binary marker bytes
    pushStr('%PDF-1.4\n');
    pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const numPages = pages.length;
    // Object numbering:
    // 1 = Catalog, 2 = Pages
    // For page i (0..numPages-1):
    //   pageObjId    = 3 + i * 3
    //   contentObjId = 4 + i * 3
    //   imageObjId   = 5 + i * 3
    const kidsRefs = [];
    for (let i = 0; i < numPages; i++) {
      kidsRefs.push(`${3 + i * 3} 0 R`);
    }

    // 1: Catalog
    offsets[1] = byteLen;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // 2: Pages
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

  // Extract inline styled text runs (preserving <strong>/<b>) from a DOM node
  function extractInlineRuns(node, inheritedBold) {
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
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      const nextBold = isBold || tag === 'STRONG' || tag === 'B' || n.classList.contains('mt-notes-strong') || n.classList.contains('note-label');
      for (let i = 0; i < n.childNodes.length; i++) {
        walk(n.childNodes[i], nextBold);
      }
    }
    walk(node, Boolean(inheritedBold));

    // Trim leading/trailing whitespace across the whole run array
    while (runs.length && !runs[0].isBreak && !runs[0].text.trim()) runs.shift();
    if (runs.length && !runs[0].isBreak) runs[0].text = runs[0].text.replace(/^\s+/, '');
    while (runs.length && !runs[runs.length - 1].isBreak && !runs[runs.length - 1].text.trim()) runs.pop();
    if (runs.length && !runs[runs.length - 1].isBreak) {
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
    }
    return runs;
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
        const qRuns = qEl ? extractInlineRuns(qEl, true) : [];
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
        if (qRuns.length || options.length) {
          blocks.push({ type: 'mcq', qRuns, options, noteRuns });
        }
      });
      return { kind: 'mcq', brand, subBadge, title, meta, footerText, blocks };
    }

    // CASE 2: Notes Chapter OR Special Info Document
    const bodyRoot = doc.querySelector('.notes-pdf-body, .si-pdf-body') || doc.body;
    const HEADING_SELECTOR = 'h1, h2, h3, h4, .mt-notes-sec-box, .mt-notes-sub-box, .mt-notes-ch-banner, .si-heading-box, .si-l1-heading, .si-l2-heading, .si-major-banner, .mt-doc-h1, .mt-doc-h2, .mt-doc-h3';

    function pushElementBlocks(el) {
      if (!el || el.nodeType !== 1) return;
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE') return;
      if (el.classList.contains('pdf-header') || el.classList.contains('pdf-footer') || el.classList.contains('mt-notes-toc')) {
        return;
      }

      if (tag === 'TABLE') {
        const rows = [];
        el.querySelectorAll('tr').forEach((tr) => {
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
        if (rows.length > 0) blocks.push({ type: 'table', rows });
        return;
      }

      if (el.classList.contains('mt-notes-table-wrap') || el.classList.contains('si-table-wrap')) {
        const tbl = el.querySelector('table');
        if (tbl) pushElementBlocks(tbl);
        return;
      }

      if (el.matches && el.matches(HEADING_SELECTOR)) {
        const text = cleanText(el.textContent);
        if (!text) return;
        const isMajor =
          tag === 'H1' ||
          tag === 'H2' ||
          el.classList.contains('mt-notes-sec-box') ||
          el.classList.contains('si-heading-box') ||
          el.classList.contains('si-l1-heading') ||
          el.classList.contains('si-major-banner') ||
          el.classList.contains('mt-doc-h1') ||
          el.classList.contains('mt-doc-h2');
        blocks.push({ type: isMajor ? 'heading1' : 'heading2', text });
        return;
      }

      if (el.classList.contains('mt-notes-callout') || el.classList.contains('si-callout') || el.classList.contains('mt-doc-callout')) {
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
          const runs = extractInlineRuns(li, false);
          if (runs.length) {
            blocks.push({
              type: 'bullet',
              marker: isOrdered ? `${idx}.` : '•',
              runs
            });
            idx++;
          }
        }
        return;
      }

      if (tag === 'P' || tag === 'LI' || el.classList.contains('mt-doc-para') || el.classList.contains('mt-notes-kv')) {
        const runs = extractInlineRuns(el, false);
        if (runs.length) blocks.push({ type: 'para', runs });
        return;
      }

      // Container div/section/article: recurse into children if it has block children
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
        const runs = extractInlineRuns(el, false);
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

  // Round-rect helper compatible with all iOS Safari versions (including iOS 14-15 without ctx.roundRect)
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

  // Measure & wrap inline styled runs into lines of segments: [{ text, bold, width }]
  function wrapStyledRuns(ctx, runs, maxWidth, fontSize) {
    const lines = [];
    let currentLine = [];
    let currentWidth = 0;

    function setFont(bold) {
      ctx.font = `${bold ? '700' : '400'} ${fontSize}px ${FONT_FAMILY}`;
    }

    function pushLine() {
      // Trim trailing whitespace segment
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
          // Very long unspaced token (e.g. URL) — safe character split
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

  function drawWrappedLines(ctx, lines, x, startY, fontSize, lineHeight, color, boldColor) {
    let y = startY;
    ctx.textBaseline = 'top';
    for (let i = 0; i < lines.length; i++) {
      const segs = lines[i];
      let cx = x;
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        ctx.font = `${seg.bold ? '700' : '400'} ${fontSize}px ${FONT_FAMILY}`;
        ctx.fillStyle = seg.bold ? (boldColor || color) : color;
        ctx.fillText(seg.text, cx, y);
        cx += seg.width;
      }
      y += lineHeight;
    }
    return y;
  }

  // Render entire parsed model into an array of A4 JPEG page buffers
  function renderModelToJpegPages(model) {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d', { alpha: false });

    const pages = [];
    let previewDataUrl = '';
    let pageNum = 0;
    let col = 0;
    let colTopY = PAD_TOP;
    let y = PAD_TOP;
    const maxY = PAGE_H - PAD_BOTTOM;

    function colX() {
      return PAD_X + col * (COL_W + COL_GAP);
    }

    function drawFooter() {
      const fy = PAGE_H - 30;
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD_X, fy - 8);
      ctx.lineTo(PAGE_W - PAD_X, fy - 8);
      ctx.stroke();

      ctx.textBaseline = 'top';
      ctx.font = `600 13px ${FONT_FAMILY}`;
      ctx.fillStyle = '#64748b';
      ctx.fillText(model.footerText.slice(0, 72), PAD_X, fy);

      const pageLabel = `पृष्ठ ${pageNum}`;
      const lw = ctx.measureText(pageLabel).width;
      ctx.fillStyle = '#1e3a8a';
      ctx.font = `700 13px ${FONT_FAMILY}`;
      ctx.fillText(pageLabel, PAGE_W - PAD_X - lw, fy);
    }

    function drawColumnDivider() {
      const divX = PAD_X + COL_W + Math.floor(COL_GAP / 2);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(divX, colTopY);
      ctx.lineTo(divX, maxY);
      ctx.stroke();
    }

    let previewCanvas = null;
    function flushPage() {
      if (pageNum === 0) return;
      drawColumnDivider();
      drawFooter();
      if (pageNum === 1) {
        previewCanvas = document.createElement('canvas');
        previewCanvas.width = 238;
        previewCanvas.height = 337;
        const pCtx = previewCanvas.getContext('2d');
        if (pCtx) pCtx.drawImage(canvas, 0, 0, previewCanvas.width, previewCanvas.height);
      }
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      pages.push({
        width: PAGE_W,
        height: PAGE_H,
        jpegBytes: dataUrlToUint8Array(dataUrl)
      });
    }

    function startNewPage() {
      if (pageNum > 0) flushPage();
      if (pages.length >= MAX_PAGES) return false;
      pageNum++;
      col = 0;

      // Crisp pure white background
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);

      if (pageNum === 1) {
        // Full-width Page 1 textbook header banner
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

        // Top left brand pill
        ctx.textBaseline = 'top';
        ctx.font = `700 13.5px ${FONT_FAMILY}`;
        ctx.fillStyle = '#1d4ed8';
        const topLine = model.subBadge ? `${model.brand}  •  ${model.subBadge}` : model.brand;
        ctx.fillText(topLine, bannerX + 20, PAD_TOP + 14);

        // Main title
        drawWrappedLines(ctx, titleLines, bannerX + 20, PAD_TOP + 38, 24, 32, '#0f172a', '#0f172a');

        // Meta line
        ctx.font = `500 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#475569';
        ctx.fillText(model.meta, bannerX + 20, PAD_TOP + bannerH - 24);

        colTopY = PAD_TOP + bannerH + 18;
      } else {
        // Slim running header on Page 2+
        ctx.textBaseline = 'top';
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(model.title.slice(0, 70), PAD_X, PAD_TOP);

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD_X, PAD_TOP + 22);
        ctx.lineTo(PAGE_W - PAD_X, PAD_TOP + 22);
        ctx.stroke();

        colTopY = PAD_TOP + 32;
      }

      y = colTopY;
      return true;
    }

    function ensureSpace(neededH) {
      if (y + neededH <= maxY) return true;
      if (col === 0) {
        col = 1;
        y = colTopY;
        return true;
      }
      return startNewPage();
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
        const keepNext = 54;
        if (!ensureSpace(boxH + keepNext)) break;

        if (y > colTopY) y += isH1 ? 8 : 5;
        if (!ensureSpace(boxH + 20)) break;

        const pal = isH1
          ? HEADING_PALETTES[headingColorToggle++ % HEADING_PALETTES.length]
          : { bg: '#f1f5f9', border: '#475569', text: '#1e293b' };

        const x = colX();
        drawRoundRect(ctx, x, y, COL_W, boxH, 7);
        ctx.fillStyle = pal.bg;
        ctx.fill();
        // Left accent stripe
        ctx.fillStyle = pal.border;
        ctx.fillRect(x, y + 3, 4.5, boxH - 6);

        drawWrappedLines(ctx, lines, x + 12, y + padV, fSize, lh, pal.text, pal.text);
        y += boxH + 7;
        continue;
      }

      if (blk.type === 'callout') {
        const fSize = 14.5;
        const lh = 21.5;
        const lines = wrapStyledRuns(ctx, blk.runs, COL_W - 24, fSize);
        const boxH = lines.length * lh + 16;
        if (!ensureSpace(Math.min(boxH, 160))) break;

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
        continue;
      }

      if (blk.type === 'para' || blk.type === 'bullet') {
        const fSize = 14.8;
        const lh = 22;
        const isBullet = blk.type === 'bullet';
        const indent = isBullet ? 18 : 0;
        const lines = wrapStyledRuns(ctx, blk.runs, COL_W - indent - 4, fSize);

        for (let li = 0; li < lines.length; li++) {
          if (!ensureSpace(lh + 2)) break;
          const x = colX();
          if (isBullet && li === 0) {
            ctx.textBaseline = 'top';
            ctx.font = `800 ${fSize}px ${FONT_FAMILY}`;
            ctx.fillStyle = '#2563eb';
            ctx.fillText(blk.marker || '•', x + 2, y);
          }
          drawWrappedLines(ctx, [lines[li]], x + indent, y, fSize, lh, '#1e293b', '#0f172a');
          y += lh;
        }
        y += isBullet ? 4 : 7;
        continue;
      }

      if (blk.type === 'table') {
        const rows = blk.rows || [];
        if (!rows.length) continue;
        const numCols = Math.max(1, Math.min(6, rows.reduce((m, r) => Math.max(m, r.cells.length), 1)));
        const cellW = Math.floor(COL_W / numCols);
        const fSize = numCols >= 4 ? 12.2 : 13.4;
        const lh = numCols >= 4 ? 17.5 : 19;
        const headerRow = rows[0] && rows[0].isHeader ? rows[0] : null;

        function measureTableRow(row) {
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

        function drawTableRow(row, measured) {
          const x = colX();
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

        const headerMeasured = headerRow ? measureTableRow(headerRow) : null;
        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const m = (rIdx === 0 && headerMeasured) ? headerMeasured : measureTableRow(row);
          if (y + m.height > maxY) {
            if (!ensureSpace(m.height + (headerMeasured ? headerMeasured.height : 0))) break;
            if (rIdx > 0 && headerRow && headerMeasured) {
              drawTableRow(headerRow, headerMeasured);
            }
          }
          drawTableRow(row, m);
        }
        y += 9;
        continue;
      }

      if (blk.type === 'mcq') {
        const qSize = 14.8;
        const qLh = 21;
        const optSize = 13.8;
        const optLh = 19.5;
        const noteSize = 13;
        const noteLh = 18.5;
        const innerW = COL_W - 22;

        const qLines = wrapStyledRuns(ctx, blk.qRuns, innerW, qSize);
        const optLayouts = (blk.options || []).map((opt) => ({
          opt,
          lines: wrapPlainText(ctx, opt.isCorrect ? `${opt.text} ✓` : opt.text, innerW - 14, optSize, opt.isCorrect)
        }));
        const noteLines = blk.noteRuns && blk.noteRuns.length
          ? wrapStyledRuns(ctx, blk.noteRuns, innerW - 16, noteSize)
          : [];

        let cardH = 14 + qLines.length * qLh + 6;
        optLayouts.forEach((ol) => {
          cardH += ol.lines.length * optLh + 6;
        });
        const noteBoxH = noteLines.length ? noteLines.length * noteLh + 12 : 0;
        if (noteBoxH) cardH += noteBoxH + 8;
        cardH += 6;

        // Keep entire MCQ card intact inside one column whenever possible
        if (cardH <= maxY - colTopY) {
          if (!ensureSpace(cardH + 4)) break;
        } else {
          if (!ensureSpace(120)) break;
        }

        const x = colX();
        const cardTopY = y;
        const drawH = Math.min(cardH, maxY - cardTopY);

        drawRoundRect(ctx, x, cardTopY, COL_W, drawH, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Top subtle blue bar on left
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(x, cardTopY + 5, 3.5, Math.min(28, drawH - 10));

        let cy = cardTopY + 10;
        cy = drawWrappedLines(ctx, qLines, x + 12, cy, qSize, qLh, '#0f172a', '#0f172a');
        cy += 5;

        for (let oi = 0; oi < optLayouts.length; oi++) {
          const { opt, lines } = optLayouts[oi];
          const oh = lines.length * optLh + 4;
          if (cy + oh > maxY - 4) break;
          if (opt.isCorrect) {
            drawRoundRect(ctx, x + 10, cy - 2, innerW + 2, oh, 5);
            ctx.fillStyle = '#dcfce7';
            ctx.fill();
          }
          const optColor = opt.isCorrect ? '#15803d' : (opt.isOptionE ? '#64748b' : '#334155');
          cy = drawWrappedLines(ctx, lines, x + 16, cy + 1, optSize, optLh, optColor, optColor);
          cy += 5;
        }

        if (noteLines.length && cy + noteBoxH <= maxY - 2) {
          cy += 2;
          drawRoundRect(ctx, x + 10, cy, innerW + 2, noteBoxH, 6);
          ctx.fillStyle = '#f0f9ff';
          ctx.fill();
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 1;
          ctx.stroke();
          drawWrappedLines(ctx, noteLines, x + 18, cy + 6, noteSize, noteLh, '#0c4a6e', '#0369a1');
        }

        y = cardTopY + drawH + 9;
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
    // CRITICAL iOS WebKit fix: pass ONLY { files: [pdfFile] } (no `title` or `text`)
    // and ensure `pdfFile` has a pure ASCII .pdf filename + type 'application/pdf'
    // so iOS UIActivityViewController strictly maps it to UTTypePDF (com.adobe.pdf).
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

    // Mount non-interactive canvas preview (never an <img>, so iOS never offers "Save Image"!)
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

    // Immediately invoke native iOS Share Sheet inside the same tap gesture with ONLY { files: [pdfFile] }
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
