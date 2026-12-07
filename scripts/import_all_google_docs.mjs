import fs from 'fs';
import path from 'path';

// Universal Verbatim Google Docs Importer for Meri Taiyari Notes
// Preserves exact Google Docs document order, heading levels (1=Black, 2=Blue, 3=Blue text),
// nested list depth (d=0,1,2), ordered lists (ol), inline **bold** runs, and full tables.

const SINGLE_CHAPTER_TAB_SUBJECTS = new Set([
  'geography',
  'history',
  'art_culture',
  'polity',
  'computer',
  'science'
]);

// Subjects whose Google Doc has no structured chapter tabs (preserve existing JSON chapters)
const SKIP_REIMPORT_SUBJECTS = new Set(['physiology']);

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&deg;/g, '°')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&bull;/g, '•')
    .replace(/&rarr;/g, '→')
    .replace(/&larr;/g, '←')
    .replace(/&harr;/g, '↔')
    .replace(/&times;/g, '×')
    .replace(/&divide;/g, '÷')
    .replace(/&plusmn;/g, '±')
    .replace(/&frac12;/g, '½')
    .replace(/&frac14;/g, '¼')
    .replace(/&frac34;/g, '¾')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&hellip;/g, '…')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '');
}

function cleanLine(s) {
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
}

function parseStyleMap(html) {
  const styleBlock = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/i) || ['', ''])[1];
  const map = new Map();
  const re = /\.([a-zA-Z0-9_-]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(styleBlock)) !== null) {
    const cls = m[1];
    const body = m[2];
    const bold = /font-weight\s*:\s*(?:700|800|900|bold)/i.test(body);
    const bgMatch = body.match(/background-color\s*:\s*(#[0-9a-fA-F]{3,6})/i);
    const colorMatch = body.match(/(?:^|;)color\s*:\s*(#[0-9a-fA-F]{3,6})/i);
    const sizeMatch = body.match(/font-size\s*:\s*([\d.]+)pt/i);
    const center = /text-align\s*:\s*center/i.test(body);
    const mlMatch = body.match(/margin-left\s*:\s*([\d.]+)pt/i);
    map.set(cls, {
      bold,
      bg: bgMatch ? bgMatch[1].toLowerCase() : null,
      color: colorMatch ? colorMatch[1].toLowerCase() : null,
      size: sizeMatch ? parseFloat(sizeMatch[1]) : null,
      center,
      marginLeft: mlMatch ? parseFloat(mlMatch[1]) : null
    });
  }
  return map;
}

function getMergedStyle(classAttr, styleMap) {
  const res = { bold: false, bg: null, color: null, size: null, center: false, marginLeft: null };
  if (!classAttr) return res;
  for (const c of classAttr.split(/\s+/)) {
    const st = styleMap.get(c);
    if (!st) continue;
    if (st.bold) res.bold = true;
    if (st.bg && st.bg !== '#ffffff' && st.bg !== '#fff') res.bg = st.bg;
    if (st.color) res.color = st.color;
    if (st.size) res.size = st.size;
    if (st.center) res.center = true;
    if (st.marginLeft !== null) res.marginLeft = st.marginLeft;
  }
  return res;
}

function hexToRgb(hex) {
  if (!hex || hex[0] !== '#') return null;
  let h = hex.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16)
  };
}

// Classify Google Docs background highlight color into exact 3-tier heading level:
// 1 = Black / Dark / Purple / Magenta / Red Main Heading (Centered Black Highlight)
// 2 = Blue / Green Sub-Heading (Left-Aligned Blue Highlight)
// 3 = Yellow / Amber / Light Accent Sub-Sub-Heading (Left-Aligned Blue Bold Text, no box)
function classifyBgLevel(bg) {
  if (!bg) return 0;
  const b = bg.toLowerCase();
  if (b === '#ffffff' || b === '#fff' || b === '#f3f3f3' || b === '#efefef' || b === '#f8f9fa' || b === '#d9d9d9') {
    return 0;
  }
  const rgb = hexToRgb(b);
  if (!rgb) return 1;
  const { r, g, b: bl } = rgb;

  // Black / very dark neutral -> Level 1
  if (r <= 65 && g <= 65 && bl <= 65) return 1;

  // Vivid or medium Blue (blue channel clearly dominant over red) -> Level 2
  if (bl >= 115 && bl > r + 40 && bl >= g + 10) return 2;

  // Green (green channel clearly dominant) -> Level 2
  if (g >= 95 && g > r + 25 && g > bl + 20) return 2;

  // Yellow / Gold / Warm light highlight -> Level 3
  if (r >= 210 && g >= 170 && bl <= 170) return 3;

  // Purple / Magenta / Maroon / Deep Red main topic highlight -> Level 1
  return 1;
}

function classifyTextColor(color) {
  if (!color) return 'normal';
  const rgb = hexToRgb(color);
  if (!rgb) return 'normal';
  const { r, g, b } = rgb;
  if (r <= 40 && g <= 40 && b <= 40) return 'black';
  if (r >= 230 && g >= 230 && b >= 230) return 'white';
  if (b >= 110 && b > r + 35) return 'blue';
  if (g >= 90 && g > r + 25 && g > b + 15) return 'green';
  return 'accent';
}

function parseSpans(innerHtml, parentStyle, styleMap) {
  const html = innerHtml.replace(/<br\s*\/?>/gi, '\n');
  const runs = [];
  const re = /<span([^>]*)>([\s\S]*?)<\/span>/gi;
  let lastIdx = 0;
  let m;
  while ((m = re.exec(html)) !== null) {
    if (m.index > lastIdx) {
      const bare = html.slice(lastIdx, m.index).replace(/<[^>]+>/g, '');
      if (bare) runs.push({ text: decodeEntities(bare), style: { ...parentStyle } });
    }
    const cls = (m[1].match(/class="([^"]*)"/i) || ['', ''])[1];
    const sStyle = getMergedStyle(cls, styleMap);
    const merged = {
      bold: parentStyle.bold || sStyle.bold,
      bg: sStyle.bg || parentStyle.bg,
      color: sStyle.color || parentStyle.color,
      size: sStyle.size || parentStyle.size,
      center: parentStyle.center || sStyle.center
    };
    const txt = decodeEntities(m[2].replace(/<[^>]+>/g, ''));
    if (txt) runs.push({ text: txt, style: merged });
    lastIdx = re.lastIndex;
  }
  if (lastIdx < html.length) {
    const tail = html.slice(lastIdx).replace(/<[^>]+>/g, '');
    if (tail) runs.push({ text: decodeEntities(tail), style: { ...parentStyle } });
  }
  return runs;
}

// Convert Google Docs styled runs into clean text with **bold** markers (never breaking spaces/colons)
function runsToMarkedText(runs) {
  const merged = [];
  for (const r of runs) {
    const txt = String(r.text || '').replace(/\r/g, '');
    if (!txt) continue;
    const isBold = Boolean(r.style && r.style.bold);
    if (merged.length && merged[merged.length - 1].bold === isBold) {
      merged[merged.length - 1].text += txt;
    } else {
      merged.push({ bold: isBold, text: txt });
    }
  }
  // Collapse whitespace carefully inside each run and wrap bold segments
  const parts = [];
  for (const seg of merged) {
    const raw = seg.text.replace(/[ \t\n]+/g, ' ');
    if (!raw) continue;
    if (!seg.bold) {
      parts.push(raw);
    } else {
      const lead = raw.match(/^\s*/)[0];
      const trail = raw.match(/\s*$/)[0];
      const core = raw.trim();
      if (!core) {
        parts.push(' ');
      } else {
        // Escape any literal ** in source text
        const safeCore = core.replace(/\*\*/g, '');
        parts.push(`${lead}**${safeCore}**${trail}`);
      }
    }
  }
  return parts
    .join('')
    .replace(/\*\*\s*\*\*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function stripBoldMarkers(s) {
  return String(s || '').replace(/\*\*/g, '').trim();
}

function extractTopLevelNodes(bodyHtml) {
  const nodes = [];
  let i = 0;
  const len = bodyHtml.length;

  function findClosingTag(tagName, startPos) {
    const openRe = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, 'gi');
    const closeRe = new RegExp(`<\\/${tagName}\\s*>`, 'gi');
    let depth = 1;
    let pos = startPos;
    while (depth > 0 && pos < len) {
      openRe.lastIndex = pos;
      closeRe.lastIndex = pos;
      const om = openRe.exec(bodyHtml);
      const cm = closeRe.exec(bodyHtml);
      if (!cm) return { endInner: len, afterClose: len };
      if (om && om.index < cm.index) {
        depth++;
        pos = om.index + om[0].length;
      } else {
        depth--;
        pos = cm.index + cm[0].length;
        if (depth === 0) return { endInner: cm.index, afterClose: pos };
      }
    }
    return { endInner: len, afterClose: len };
  }

  const tagRe = /<(h[1-6]|p|ul|ol|table|div)(\s[^>]*)?>/gi;
  while (i < len) {
    tagRe.lastIndex = i;
    const m = tagRe.exec(bodyHtml);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const attrs = m[2] || '';
    const innerStart = m.index + m[0].length;
    const closed = findClosingTag(tag, innerStart);
    const innerHtml = bodyHtml.slice(innerStart, closed.endInner);
    if (tag === 'div') {
      nodes.push(...extractTopLevelNodes(innerHtml));
    } else {
      nodes.push({ tag, attrs, innerHtml });
    }
    i = closed.afterClose;
  }
  return nodes;
}

function extractTableRows(tableInnerHtml) {
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trM;
  while ((trM = trRe.exec(tableInnerHtml)) !== null) {
    const row = [];
    const tdRe = /<(?:td|th)([^>]*)>([\s\S]*?)<\/(?:td|th)>/gi;
    let tdM;
    while ((tdM = tdRe.exec(trM[1])) !== null) {
      const cellHtml = tdM[2];
      const lines = [];
      const pRe = /<(?:p|li|h[1-6])[^>]*>([\s\S]*?)<\/(?:p|li|h[1-6])>/gi;
      let pm;
      while ((pm = pRe.exec(cellHtml)) !== null) {
        const subLines = pm[1].replace(/<br\s*\/?>/gi, '\n').split('\n');
        for (const sl of subLines) {
          const cleaned = cleanLine(sl.replace(/<[^>]+>/g, ''));
          if (cleaned) lines.push(cleaned);
        }
      }
      if (!lines.length) {
        const raw = cleanLine(cellHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));
        if (raw) lines.push(raw);
      }
      row.push(lines.join('\n'));
    }
    if (row.some(c => c.length > 0)) {
      rows.push(row);
    }
  }
  return rows;
}

// Extract rich **bold**-marked multi-line text + background color from a 1x1 Google Docs callout/banner box
function extractSingleCellBoxInfo(tableInnerHtml, styleMap) {
  const tdM = tableInnerHtml.match(/<(?:td|th)([^>]*)>([\s\S]*?)<\/(?:td|th)>/i);
  if (!tdM) return null;
  const tdCls = (tdM[1].match(/class="([^"]*)"/i) || ['', ''])[1];
  const tdStyle = getMergedStyle(tdCls, styleMap);
  const cellHtml = tdM[2];

  const markedLines = [];
  let innerBg = tdStyle.bg;
  let allCenter = true;
  let allBold = true;

  const pRe = /<(?:p|li|h[1-6])([^>]*)>([\s\S]*?)<\/(?:p|li|h[1-6])>/gi;
  let pm;
  while ((pm = pRe.exec(cellHtml)) !== null) {
    const pCls = (pm[1].match(/class="([^"]*)"/i) || ['', ''])[1];
    const pStyle = getMergedStyle(pCls, styleMap);
    const runs = parseSpans(pm[2], { ...tdStyle, ...pStyle, bold: tdStyle.bold || pStyle.bold }, styleMap);
    const nonEmpty = runs.filter(r => r.text.trim().length > 0);
    if (!nonEmpty.length) continue;
    if (!pStyle.center && !tdStyle.center) allCenter = false;
    if (!nonEmpty.every(r => r.style.bold)) allBold = false;
    if (!innerBg) {
      const spanBg = nonEmpty.find(r => r.style.bg)?.style.bg || null;
      if (spanBg) innerBg = spanBg;
    }
    const lineMarked = runsToMarkedText(runs);
    if (lineMarked) markedLines.push(lineMarked);
  }

  if (!markedLines.length) {
    const runs = parseSpans(cellHtml, tdStyle, styleMap);
    const lineMarked = runsToMarkedText(runs);
    if (lineMarked) markedLines.push(lineMarked);
    allCenter = Boolean(tdStyle.center);
    allBold = Boolean(tdStyle.bold);
  }

  const plainJoined = stripBoldMarkers(markedLines.join(' ')).replace(/\s+/g, ' ').trim();
  return {
    bgLvl: classifyBgLevel(innerBg),
    allCenter,
    allBold,
    lineCount: markedLines.length,
    markedText: markedLines.join('\n'),
    plainText: plainJoined
  };
}

// Guard: returns true when text is clearly normal information / prose / note / example rather than a heading
function isProseOrNoteText(rawText) {
  const t = stripBoldMarkers(rawText).trim();
  if (!t) return true;
  // Contains sentence-ending punctuation (Devanagari danda, ?, !)
  if (/[।?!]/.test(t)) return true;
  // Explicit note / fact / example / bullet / arrow prefix
  if (/^(?:नोट|Note|विशेष(?:\s*नोट|\s*तथ्य)?|उदाहरण|अपवाद|महत्वपूर्ण\s*तथ्य|तत्वों\s*की\s*संख्या|ध्यान\s*दें|याद\s*रखें|ट्रिक|सूत्र|•|☛|↪|⭑|✎|★|➤|❖|\*)\s*[:：\-→]?/i.test(t)) {
    return true;
  }
  // Contains "Key: explanation" prose inside the text (e.g. "PTH: कैल्शियम बढ़ाता है")
  if (/[:：]\s+\S/.test(t) && t.length > 38) return true;
  // Trailing colon only (e.g. "महत्वपूर्ण तथ्य:") -> lead-in line, not a capsule heading
  if (/[:：]\s*-?$/.test(t)) return true;
  // Multi-clause long sentence
  if (t.length > 92) return true;
  return false;
}

function detectListDepth(listClassAttr, liStyle) {
  const m = String(listClassAttr || '').match(/lst-kix_[a-z0-9_]+-(\d+)/i);
  if (m) return Math.min(2, parseInt(m[1], 10));
  if (liStyle && liStyle.marginLeft !== null) {
    if (liStyle.marginLeft >= 96) return 2;
    if (liStyle.marginLeft >= 58) return 1;
  }
  return 0;
}

function detectListKey(listClassAttr) {
  const m = String(listClassAttr || '').match(/(lst-kix_[a-z0-9_]+-\d+)/i);
  return m ? m[1] : null;
}

function isIndexTable(rows) {
  if (!rows || !rows.length) return false;
  const hdrJoined = rows[0].join(' ').trim();
  return /क्रम\s*(?:संख्या)?/.test(hdrJoined) && /विषय/.test(hdrJoined) && /पृष्ठ/.test(hdrJoined);
}

// Parse an HTML tab into 1 chapter (singleChapterMode=true) OR multiple chapters split on "अध्याय N"
function parseTabHtmlToChapters(tabHtml, fallbackTitle, singleChapterMode) {
  // Strip huge embedded base64 data URIs before regex processing
  const cleanHtml = tabHtml.replace(/data:image\/[^"']+/g, '');
  const styleMap = parseStyleMap(cleanHtml);
  const bodyHtml = (cleanHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || ['', cleanHtml])[1];
  const nodes = extractTopLevelNodes(bodyHtml);

  const chapters = [];
  let curCh = null;
  let awaitingChapterTitle = false;
  const olCounters = new Map();

  function startChapter(num, title) {
    curCh = {
      detectedChapterNum: num || null,
      rawName: title || '',
      blocks: [],
      hasSeenLevel1: false,
      hasSeenLevel2: false
    };
    chapters.push(curCh);
  }

  function ensureChapter() {
    if (!curCh) {
      const cleanFallback = String(fallbackTitle || '').replace(/^@/, '').replace(/['’]+$/, '').trim();
      startChapter(null, cleanFallback || 'अध्याय');
    }
  }

  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    const pCls = (node.attrs.match(/class="([^"]*)"/i) || ['', ''])[1];
    const pStyle = getMergedStyle(pCls, styleMap);

    // 1. TABLES
    if (node.tag === 'table') {
      const rows = extractTableRows(node.innerHtml);
      if (!rows.length) continue;

      if (ni < 5 && isIndexTable(rows)) {
        if (singleChapterMode) return { isIndexTab: true, chapters: [] };
        continue;
      }

      // Single-cell 1x1 table: distinguish Chapter Title vs Colored Banner Heading vs Bordered Info/Note Box!
      if (rows.length === 1 && rows[0].length === 1) {
        const boxInfo = extractSingleCellBoxInfo(node.innerHtml, styleMap);
        const bannerText = rows[0][0].replace(/\s*\n\s*/g, ' ').trim();
        if (bannerText) {
          const chM = bannerText.match(/^अध्याय[\s\-–—:]*(\d+)\s*[:\-–—.]?\s*(.*)$/);
          if (chM && (!singleChapterMode || !curCh || curCh.blocks.length === 0)) {
            const num = parseInt(chM[1], 10);
            const rem = chM[2].replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
            startChapter(num, rem);
            awaitingChapterTitle = !rem;
            continue;
          }
          if ((!curCh || curCh.blocks.length === 0) && /[❀✿❁✽❃]/.test(bannerText)) {
            ensureChapter();
            curCh.rawName = bannerText.replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
            awaitingChapterTitle = false;
            continue;
          }

          ensureChapter();
          awaitingChapterTitle = false;

          // Only treat a 1x1 table as a Heading if it actually has a dark/colored banner fill
          // AND is a concise non-prose title (single line, no full stops, no note/fact prefix).
          const isTrueBannerHeading = Boolean(
            boxInfo &&
            boxInfo.bgLvl > 0 &&
            boxInfo.lineCount === 1 &&
            bannerText.length <= 75 &&
            !isProseOrNoteText(bannerText)
          );

          if (isTrueBannerHeading) {
            if (boxInfo.bgLvl === 1) curCh.hasSeenLevel1 = true;
            if (boxInfo.bgLvl === 2) curCh.hasSeenLevel2 = true;
            curCh.blocks.push({ t: 'h', v: bannerText, lvl: boxInfo.bgLvl });
          } else {
            // Normal bordered info/note box from Google Docs (e.g. "तत्वों की संख्या: ...", "नोट: ...")
            curCh.blocks.push({ t: 'note', v: (boxInfo && boxInfo.markedText) || bannerText });
          }
          continue;
        }
      }

      ensureChapter();
      awaitingChapterTitle = false;
      curCh.blocks.push({ t: 'tbl', rows });
      continue;
    }

    // 2. LISTS (<ul> / <ol>)
    if (node.tag === 'ul' || node.tag === 'ol') {
      ensureChapter();
      awaitingChapterTitle = false;
      const isOrdered = node.tag === 'ol';
      const listKey = detectListKey(pCls);
      const isStart = /\bstart\b/.test(pCls);
      if (isOrdered && listKey) {
        if (isStart || !olCounters.has(listKey)) {
          const startAttr = (node.attrs.match(/start="(\d+)"/i) || [])[1];
          olCounters.set(listKey, startAttr ? parseInt(startAttr, 10) : 1);
        }
      }

      const liRe = /<li([^>]*)>([\s\S]*?)<\/li>/gi;
      let lm;
      let fallbackOrd = 1;
      while ((lm = liRe.exec(node.innerHtml)) !== null) {
        const liCls = (lm[1].match(/class="([^"]*)"/i) || ['', ''])[1];
        const liStyle = getMergedStyle(liCls, styleMap);
        const depth = detectListDepth(pCls, liStyle);
        const runs = parseSpans(lm[2], liStyle, styleMap);
        const fullText = cleanLine(runs.map(r => r.text).join(''));
        if (!fullText) continue;

        const nonEmpty = runs.filter(r => r.text.trim().length > 0);
        const firstBg = nonEmpty.find(r => r.style.bg)?.style.bg || null;
        const bgLvl = classifyBgLevel(firstBg);
        if (bgLvl > 0 && fullText.length <= 90 && !isProseOrNoteText(fullText)) {
          if (bgLvl === 1) curCh.hasSeenLevel1 = true;
          if (bgLvl === 2) curCh.hasSeenLevel2 = true;
          curCh.blocks.push({ t: 'h', v: fullText, lvl: bgLvl });
          continue;
        }

        const marked = runsToMarkedText(runs).replace(/^[•❖➤▪▸►]\s*/, '').trim();
        if (!marked) continue;

        if (isOrdered) {
          let numVal;
          if (listKey) {
            numVal = olCounters.get(listKey) || 1;
            olCounters.set(listKey, numVal + 1);
          } else {
            numVal = fallbackOrd++;
          }
          const blk = { t: 'ol', n: numVal, v: marked };
          if (depth > 0) blk.d = depth;
          curCh.blocks.push(blk);
        } else {
          const blk = { t: 'b', v: marked };
          if (depth > 0) blk.d = depth;
          curCh.blocks.push(blk);
        }
      }
      continue;
    }

    // 3. HEADINGS (<h1..h6>) & PARAGRAPHS (<p>)
    const runs = parseSpans(node.innerHtml, pStyle, styleMap);
    const fullText = cleanLine(runs.map(r => r.text).join(''));
    if (!fullText) continue;

    // Detect chapter header line: "अध्याय 1", "अध्याय - 9", "अध्याय 2: अस्थियाँ"
    const chOnlyM = fullText.match(/^अध्याय[\s\-–—:]*(\d+)$/);
    if (chOnlyM && (!singleChapterMode || !curCh || curCh.blocks.length === 0)) {
      startChapter(parseInt(chOnlyM[1], 10), '');
      awaitingChapterTitle = true;
      continue;
    }
    const chCombM = fullText.match(/^अध्याय[\s\-–—:]*(\d+)\s*[:\-–—.]\s*(.+)$/);
    if (chCombM && (!singleChapterMode || !curCh || curCh.blocks.length === 0)) {
      const rem = chCombM[2].replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
      startChapter(parseInt(chCombM[1], 10), rem);
      awaitingChapterTitle = false;
      continue;
    }

    // Detect chapter title line right after "अध्याय N" (or floral title at start of tab)
    const isFloral = /^[❀✿❁✽❃]/.test(fullText) || /[❀✿❁✽❃]$/.test(fullText);
    if (awaitingChapterTitle && curCh && curCh.blocks.length === 0) {
      const cleanName = fullText.replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
      if (cleanName && cleanName.length <= 120 && !/^[*☛•]/.test(cleanName)) {
        curCh.rawName = cleanName;
        awaitingChapterTitle = false;
        continue;
      }
      awaitingChapterTitle = false;
    }
    if (isFloral && (!curCh || curCh.blocks.length === 0)) {
      ensureChapter();
      curCh.rawName = fullText.replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
      continue;
    }

    ensureChapter();

    const nonEmptyRuns = runs.filter(r => r.text.trim().length > 0);
    const allBold = nonEmptyRuns.length > 0 && nonEmptyRuns.every(r => r.style.bold);
    const firstBg = nonEmptyRuns.find(r => r.style.bg)?.style.bg || null;
    const bgLvl = classifyBgLevel(firstBg);
    const isCentered = pStyle.center || nonEmptyRuns.some(r => r.style.center);
    const marked = runsToMarkedText(runs);
    const looksLikeProse = isProseOrNoteText(fullText);

    // A. Highlighted background heading (EXACT match to Google Docs black / blue highlights!)
    // Guard: if a highlighted line is actually a prose note (e.g. "नोट: पारितंत्र छोटा भी..."), keep as normal note/paragraph!
    if (bgLvl > 0 && fullText.length <= 120 && !looksLikeProse) {
      if (bgLvl === 1) curCh.hasSeenLevel1 = true;
      if (bgLvl === 2) curCh.hasSeenLevel2 = true;
      curCh.blocks.push({ t: 'h', v: fullText, lvl: bgLvl });
      continue;
    }

    // B. Explicit <h1..h6> tag without background highlight
    if (/^h[1-6]$/.test(node.tag) && !looksLikeProse) {
      const hNum = parseInt(node.tag[1], 10);
      let lvl;
      if (hNum === 1) {
        lvl = 1;
      } else if (hNum === 2) {
        lvl = isCentered ? 1 : 2;
      } else {
        // Uncolored h3..h6 ALWAYS gets Level 3 (Blue bold text, NO box) so identical siblings stay 100% consistent!
        lvl = 3;
      }
      if (lvl === 1) curCh.hasSeenLevel1 = true;
      if (lvl === 2) curCh.hasSeenLevel2 = true;
      curCh.blocks.push({ t: 'h', v: fullText, lvl });
      continue;
    }

    // C. Standalone all-bold short paragraph heading (never prose, never colon lead-in, never bullet)
    if (allBold && fullText.length <= 95 && !looksLikeProse && !/^[•❖➤▪▸►*]/.test(fullText)) {
      // Centered standalone bold heading -> Level 1; left-aligned uncolored bold heading (e.g. धातु, अधातु, उपधातु) -> ALWAYS Level 3 (Blue bold text, NO box!)
      const lvl = isCentered ? 1 : 3;
      if (lvl === 1) curCh.hasSeenLevel1 = true;
      curCh.blocks.push({ t: 'h', v: fullText, lvl });
      continue;
    }

    // D. Explicit bullet-prefixed paragraph
    if (/^(?:\*\*)?[•❖➤▪▸►]\s*/.test(marked)) {
      const cleanedBullet = marked
        .replace(/^\*\*([•❖➤▪▸►]\s*)/, '**')
        .replace(/^[•❖➤▪▸►]\s*/, '')
        .replace(/^\*\*\*\*/, '')
        .trim();
      curCh.blocks.push({ t: 'b', v: cleanedBullet });
      continue;
    }

    // E. Regular paragraph (preserves inline **bold**, e.g. "**1. कार्बनिक पदार्थ (Organic matters):** 50%")
    curCh.blocks.push({ t: 'p', v: marked });
  }

  return { isIndexTab: false, chapters };
}

function parseOrderedTabsFromEditHtml(html) {
  const tabs = [];
  const seen = new Set();
  const re = /\{"ty":"ac","d":\["(t\.[a-z0-9]+|)",\[1,"([^"]+)"\],\[(\d+)\]/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rawId = m[1] || 't.0';
    const title = m[2].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const order = parseInt(m[3], 10);
    if (!seen.has(rawId)) {
      seen.add(rawId);
      tabs.push({ tabId: rawId, title, order });
    }
  }
  if (!seen.has('t.0')) {
    const usedOrders = new Set(tabs.map(t => t.order));
    let missingSlot = 0;
    while (usedOrders.has(missingSlot)) missingSlot++;
    tabs.push({ tabId: 't.0', title: '', order: missingSlot });
  }
  tabs.sort((a, b) => a.order - b.order);
  return tabs;
}

function selectTabsForSubject(subjectId, tabs) {
  if (SINGLE_CHAPTER_TAB_SUBJECTS.has(subjectId)) {
    return tabs;
  }
  // For multi-chapter LSA docs:
  // Filter out MCQ tabs, combined "1,2,3..." summary tabs, and trailing default Q&A tab (t.0) when numbered chapter tabs exist
  const numberedTabs = tabs.filter(t => {
    const title = (t.title || '').trim();
    if (!title) return false;
    if (/mcq/i.test(title)) return false;
    // Skip duplicate mega-combined tab like "1,2,3,4,5 6 7 8 9 10 11 12 13 14 15 16 17 18"
    if (title.includes(',') && title.length > 25) return false;
    return /^\d/.test(title);
  });

  if (subjectId === 'surgery') {
    // surgery has chapters 1-4 in t.0 (order 0) + numbered tabs (5-10, 11-15)
    return tabs.filter(t => t.tabId === 't.0' || numberedTabs.some(nt => nt.tabId === t.tabId));
  }

  if (numberedTabs.length > 0) {
    return numberedTabs;
  }
  return tabs;
}

async function fetchWithRetry(url, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (res.ok) return await res.text();
      if (attempt === retries) throw new Error(`HTTP ${res.status} for ${url}`);
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise(r => setTimeout(r, 900 * attempt));
    }
  }
}

async function importSubject(subMeta) {
  const docId = subMeta.docUrl.match(/\/d\/([^\/]+)/)[1];
  const singleChapterMode = SINGLE_CHAPTER_TAB_SUBJECTS.has(subMeta.id);

  console.log(`\n========== ${subMeta.id} (${subMeta.title}) [mode=${singleChapterMode ? '1-tab=1-ch' : 'multi-ch-tabs'}] ==========`);
  const editHtml = await fetchWithRetry(`https://docs.google.com/document/d/${docId}/edit`);
  const allTabs = parseOrderedTabsFromEditHtml(editHtml);
  const targetTabs = selectTabsForSubject(subMeta.id, allTabs);
  console.log(`Tabs: total=${allTabs.length}, selected=${targetTabs.length}`);

  const parsedByTab = new Array(targetTabs.length);
  for (let i = 0; i < targetTabs.length; i += 4) {
    const batch = targetTabs.slice(i, i + 4);
    await Promise.all(batch.map(async (tab, bIdx) => {
      const url = `https://docs.google.com/document/d/${docId}/export?format=html&tab=${encodeURIComponent(tab.tabId)}`;
      const tabHtml = await fetchWithRetry(url);
      parsedByTab[i + bIdx] = {
        tab,
        result: parseTabHtmlToChapters(tabHtml, tab.title, singleChapterMode)
      };
    }));
  }

  const chapters = [];
  let chCounter = 1;
  for (const item of parsedByTab) {
    if (!item || !item.result || item.result.isIndexTab) continue;
    for (const ch of item.result.chapters) {
      if (!ch.blocks || ch.blocks.length === 0) continue;
      // Drop pure TOC / index leftovers (<= 3 blocks with TOC table or generic "Tab 23" index)
      if (ch.blocks.length <= 3 && ch.blocks.some(b => b.t === 'tbl' && isIndexTable(b.rows))) {
        continue;
      }
      if (/^tab\s*23$/i.test(String(item.tab.title || '').trim()) && ch.blocks.length <= 3) {
        continue;
      }

      let rawName = (ch.rawName || '').trim();
      // If tab name was generic like "Tab 25", fall back to first heading
      if (!rawName || /^tab\s*\d+$/i.test(rawName) || /^\d[\d\s\-]*$/.test(rawName)) {
        const firstH = ch.blocks.find(b => b.t === 'h');
        if (firstH) rawName = stripBoldMarkers(firstH.v);
      }
      const cleanName = rawName.replace(/^अध्याय[\s\-–—:]*\d+\s*[:\-–—.]?\s*/i, '').trim() || rawName || `अध्याय ${chCounter}`;
      const num = chCounter++;
      const title = `अध्याय ${num}: ${cleanName}`;
      chapters.push({ title, blocks: ch.blocks });
    }
  }

  if (chapters.length === 0) {
    console.warn(`  [WARN] 0 chapters parsed for ${subMeta.id} — keeping existing JSON!`);
    return null;
  }

  const totalBlocks = chapters.reduce((a, c) => a + c.blocks.length, 0);
  const stats = { h1: 0, h2: 0, h3: 0, note: 0, b: 0, bNested: 0, ol: 0, p: 0, tbl: 0 };
  for (const c of chapters) {
    for (const blk of c.blocks) {
      if (blk.t === 'h') {
        if (blk.lvl === 1) stats.h1++;
        else if (blk.lvl === 2) stats.h2++;
        else stats.h3++;
      } else if (blk.t === 'note') stats.note++;
      else if (blk.t === 'b') {
        stats.b++;
        if (blk.d) stats.bNested++;
      } else if (blk.t === 'ol') stats.ol++;
      else if (blk.t === 'p') stats.p++;
      else if (blk.t === 'tbl') stats.tbl++;
    }
  }

  const subtitleBase = (subMeta.subtitle || '').split('•')[0].trim() || subMeta.title;
  const outObj = {
    id: subMeta.id,
    group: subMeta.group,
    num: subMeta.num,
    title: subMeta.title,
    subtitle: `${subtitleBase} • ${chapters.length} अध्याय संपूर्ण नोट्स`,
    docUrl: subMeta.docUrl,
    chapters
  };

  const outPath = path.join('public', 'notes', `${subMeta.id}.json`);
  fs.writeFileSync(outPath, JSON.stringify(outObj), 'utf8');
  console.log(`  SAVED ${subMeta.id}.json: ${chapters.length} ch, ${totalBlocks} blocks`, stats);

  return {
    id: subMeta.id,
    group: subMeta.group,
    num: subMeta.num,
    title: subMeta.title,
    subtitle: outObj.subtitle,
    docUrl: subMeta.docUrl,
    chapterCount: chapters.length,
    blockCount: totalBlocks,
    chapters: chapters.map(c => ({ title: c.title, blockCount: c.blocks.length }))
  };
}

(async () => {
  const indexPath = path.join('public', 'notes', 'index.json');
  const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  const updatedSubjects = [];

  for (const sub of indexData.subjects) {
    if (SKIP_REIMPORT_SUBJECTS.has(sub.id) || !sub.docUrl) {
      console.log(`\n[KEEP EXISTING] ${sub.id} (${sub.chapterCount} chapters)`);
      updatedSubjects.push(sub);
      continue;
    }
    try {
      const updated = await importSubject(sub);
      updatedSubjects.push(updated || sub);
    } catch (err) {
      console.error(`  [ERROR] ${sub.id}:`, err.message);
      updatedSubjects.push(sub);
    }
  }

  indexData.version = '20261207i';
  indexData.subjects = updatedSubjects;
  fs.writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + '\n', 'utf8');
  console.log('\nDONE! Updated public/notes/index.json to version 20261207i.');
})();
