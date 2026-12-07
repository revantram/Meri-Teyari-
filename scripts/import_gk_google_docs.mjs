import fs from 'fs';
import path from 'path';

const DOCS = [
  {
    id: 'geography',
    group: 'gk',
    num: '01',
    title: 'राजस्थान का भूगोल',
    subtitlePrefix: 'Rajasthan Geography',
    docId: '1Qoh9heJ75cwdYFKWA2wfl8Q7LWaFJdobVEwxxug1BKc',
    docUrl: 'https://docs.google.com/document/d/1Qoh9heJ75cwdYFKWA2wfl8Q7LWaFJdobVEwxxug1BKc/edit?usp=drivesdk'
  },
  {
    id: 'history',
    group: 'gk',
    num: '02',
    title: 'राजस्थान का इतिहास',
    subtitlePrefix: 'Rajasthan History',
    docId: '13H358iCALp8DmhzHbOXGB3cMcl382TK-dKJzSzN1TRk',
    docUrl: 'https://docs.google.com/document/d/13H358iCALp8DmhzHbOXGB3cMcl382TK-dKJzSzN1TRk/edit?usp=drivesdk'
  },
  {
    id: 'art_culture',
    group: 'gk',
    num: '03',
    title: 'राजस्थान कला एवं संस्कृति',
    subtitlePrefix: 'Rajasthan Art & Culture',
    docId: '1IWLkMLGvVGb47yrGXmAFpSl7fa3rnXF5sPLp5FxUsDQ',
    docUrl: 'https://docs.google.com/document/d/1IWLkMLGvVGb47yrGXmAFpSl7fa3rnXF5sPLp5FxUsDQ/edit?usp=drivesdk'
  },
  {
    id: 'polity',
    group: 'gk',
    num: '04',
    title: 'राजस्थान राजव्यवस्था (Polity)',
    subtitlePrefix: 'Rajasthan Polity',
    docId: '1TStDTG7EKKAJsS5NuUHFSuZBKrAtdLJWwd2EK8o-jKQ',
    docUrl: 'https://docs.google.com/document/d/1TStDTG7EKKAJsS5NuUHFSuZBKrAtdLJWwd2EK8o-jKQ/edit?usp=drivesdk'
  }
];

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
    map.set(cls, {
      bold,
      bg: bgMatch ? bgMatch[1].toLowerCase() : null,
      color: colorMatch ? colorMatch[1].toLowerCase() : null,
      size: sizeMatch ? parseFloat(sizeMatch[1]) : null
    });
  }
  return map;
}

function getMergedStyle(classAttr, styleMap) {
  const res = { bold: false, bg: null, color: null, size: null };
  if (!classAttr) return res;
  for (const c of classAttr.split(/\s+/)) {
    const st = styleMap.get(c);
    if (!st) continue;
    if (st.bold) res.bold = true;
    if (st.bg && st.bg !== '#ffffff' && st.bg !== '#fff') res.bg = st.bg;
    if (st.color) res.color = st.color;
    if (st.size) res.size = st.size;
  }
  return res;
}

function classifyBgLevel(bg) {
  if (!bg) return 0;
  const b = bg.toLowerCase();
  if (b === '#ffffff' || b === '#fff' || b === '#f3f3f3' || b === '#efefef' || b === '#d9d9d9') return 0;
  // Yellow / Gold / Amber highlights -> Level 3
  if (/^#(ffff|fff2|ffe5|ffd9|f1c2|f9cb|fce5|ff99|e691|bf90|f6b2)/.test(b)) return 3;
  // Green highlights -> Level 2
  if (/^#(00ff|0080|3876|274e|6aa8|93c4|b6d7|d9ea|1373|0f9d|34a8|0b80)/.test(b)) return 2;
  // Black / Dark / Blue / Indigo / Purple / Red banner highlights -> Level 1
  return 1;
}

function classifyTextColor(color) {
  if (!color) return 'normal';
  const c = color.toLowerCase();
  if (/^#(3876|274e|0080|1373|0f9d|34a8|0b80|0064)/.test(c)) return 'green';
  if (/^#(0000ff|1155cc|0b5394|1c4587|3c78d8|073763|2563eb|1d4ed8)/.test(c)) return 'blue';
  if (/^#(cc0000|990000|ff0000|b45f06|bf9000|e69138)/.test(c)) return 'accent';
  return 'normal';
}

function parseSpans(innerHtml, parentStyle, styleMap) {
  // Replace <br> with newline marker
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
      size: sStyle.size || parentStyle.size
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

// Parse top-level elements inside <body> safely (handling nested tables/lists/divs)
function extractTopLevelNodes(bodyHtml) {
  // Unwrap top-level <div> wrappers (Google Docs puts header image inside <div><p><img></p></div>)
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
      if (!cm) return len;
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
      // Recurse into div content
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
      // Extract lines per <p> or <li> so multi-bullet cells stay crisp with \n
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

function trySplitKv(runs, fullText) {
  // Case 1: First non-empty run(s) are bold and end with ":" or "：" followed by non-bold value
  let boldPrefix = '';
  let restIdx = 0;
  let foundColon = false;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (!r.text.trim()) {
      if (boldPrefix) boldPrefix += r.text;
      restIdx = i + 1;
      continue;
    }
    if (r.style.bold && !foundColon) {
      const cIdx = r.text.search(/[:：]/);
      if (cIdx !== -1) {
        const before = r.text.slice(0, cIdx).trim();
        const after = r.text.slice(cIdx + 1).trim();
        boldPrefix = (boldPrefix + ' ' + before).trim();
        foundColon = true;
        const tailRuns = [];
        if (after) tailRuns.push(after);
        for (let j = i + 1; j < runs.length; j++) tailRuns.push(runs[j].text);
        const val = tailRuns.join('').replace(/\s+/g, ' ').trim();
        if (boldPrefix.length >= 1 && boldPrefix.length <= 65 && val.length >= 1 && !/[।?!]/.test(boldPrefix)) {
          return { k: boldPrefix.replace(/^[*•❖➤\-–]+\s*/, '').trim(), v: val };
        }
        return null;
      }
      boldPrefix += r.text;
      restIdx = i + 1;
    } else {
      break;
    }
  }

  // Case 2: Plain "Key: Value" where Key is short and clean (no sentence punctuation)
  const m = fullText.match(/^([^:：।?!]{2,52})[:：]\s+(.+)$/);
  if (m) {
    const k = m[1].replace(/^[*•❖➤\-–]+\s*/, '').trim();
    const v = m[2].trim();
    if (k.length >= 2 && k.length <= 52 && v.length >= 1 && !/^(?:http|https)/i.test(k)) {
      return { k, v };
    }
  }
  return null;
}

function parseTabHtmlToChapter(tabHtml, fallbackTitle) {
  const styleMap = parseStyleMap(tabHtml);
  const bodyHtml = (tabHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i) || ['', tabHtml])[1];
  const nodes = extractTopLevelNodes(bodyHtml);

  let detectedChapterNum = null;
  let detectedChapterTitle = null;
  const blocks = [];
  let hasSeenLevel1 = false;

  for (let ni = 0; ni < nodes.length; ni++) {
    const node = nodes[ni];
    const pCls = (node.attrs.match(/class="([^"]*)"/i) || ['', ''])[1];
    const pStyle = getMergedStyle(pCls, styleMap);

    // 1. TABLES
    if (node.tag === 'table') {
      const rows = extractTableRows(node.innerHtml);
      if (!rows.length) continue;

      // Skip index/TOC tables (क्रम संख्या | विषय का नाम | पृष्ठ संख्या)
      const hdrJoined = rows[0].join(' ').trim();
      if (ni < 4 && /क्रम\s*(?:संख्या)?/.test(hdrJoined) && /विषय/.test(hdrJoined) && /पृष्ठ/.test(hdrJoined)) {
        return { isIndexTab: true };
      }

      // Single-cell 1x1 banner table -> Level 1 Heading!
      if (rows.length === 1 && rows[0].length === 1) {
        const bannerText = rows[0][0].replace(/\s*\n\s*/g, ' ').trim();
        if (bannerText && bannerText.length <= 160) {
          // Check if it's chapter title banner
          if (blocks.length === 0 && /^अध्याय[\s\-–—:]*\d+/.test(bannerText)) {
            const m = bannerText.match(/^अध्याय[\s\-–—:]*(\d+)\s*[:\-–—.]?\s*(.*)$/);
            if (m) {
              detectedChapterNum = parseInt(m[1], 10);
              const rem = m[2].replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
              if (rem) detectedChapterTitle = rem;
            }
            continue;
          }
          if (blocks.length === 0 && /[❀✿❁✽❃]/.test(bannerText)) {
            detectedChapterTitle = bannerText.replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
            continue;
          }
          hasSeenLevel1 = true;
          blocks.push({ t: 'h', v: bannerText, lvl: 1 });
          continue;
        }
      }

      blocks.push({ t: 'tbl', rows });
      continue;
    }

    // 2. LISTS (<ul> / <ol>)
    if (node.tag === 'ul' || node.tag === 'ol') {
      const liRe = /<li([^>]*)>([\s\S]*?)<\/li>/gi;
      let lm;
      while ((lm = liRe.exec(node.innerHtml)) !== null) {
        const liCls = (lm[1].match(/class="([^"]*)"/i) || ['', ''])[1];
        const liStyle = getMergedStyle(liCls, styleMap);
        const runs = parseSpans(lm[2], liStyle, styleMap);
        const fullText = cleanLine(runs.map(r => r.text).join(''));
        if (!fullText) continue;

        // Check if list item itself has a heading background highlight
        const bgLvl = classifyBgLevel(runs.find(r => r.text.trim() && r.style.bg)?.style.bg);
        if (bgLvl > 0 && fullText.length <= 140) {
          if (bgLvl === 1) hasSeenLevel1 = true;
          blocks.push({ t: 'h', v: fullText, lvl: bgLvl });
          continue;
        }

        const kv = trySplitKv(runs, fullText);
        if (kv) {
          blocks.push({ t: 'kv', k: kv.k, v: kv.v });
        } else {
          blocks.push({ t: 'b', v: fullText.replace(/^[•❖➤▪▸►]\s*/, '').trim() });
        }
      }
      continue;
    }

    // 3. HEADINGS (<h1..h6>) & PARAGRAPHS (<p>)
    const runs = parseSpans(node.innerHtml, pStyle, styleMap);
    const fullText = cleanLine(runs.map(r => r.text).join(''));
    if (!fullText) continue;

    // Detect top-of-tab chapter banner lines (first 3 non-empty lines)
    if (blocks.length === 0 && ni <= 6) {
      const chNumOnly = fullText.match(/^अध्याय[\s\-–—:]*(\d+)$/);
      if (chNumOnly) {
        detectedChapterNum = parseInt(chNumOnly[1], 10);
        continue;
      }
      const chCombined = fullText.match(/^अध्याय[\s\-–—:]*(\d+)\s*[:\-–—.]\s*(.+)$/);
      if (chCombined) {
        detectedChapterNum = parseInt(chCombined[1], 10);
        detectedChapterTitle = chCombined[2].replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
        continue;
      }
      if (/^[❀✿❁✽❃]/.test(fullText) || /[❀✿❁✽❃]$/.test(fullText)) {
        detectedChapterTitle = fullText.replace(/[❀✿❁✽❃★☆✦❖]/g, '').trim();
        continue;
      }
    }

    const nonEmptyRuns = runs.filter(r => r.text.trim().length > 0);
    const allBold = nonEmptyRuns.length > 0 && nonEmptyRuns.every(r => r.style.bold);
    const maxSize = nonEmptyRuns.reduce((acc, r) => Math.max(acc, r.style.size || 0), 0);
    const firstBg = nonEmptyRuns.find(r => r.style.bg)?.style.bg || null;
    const bgLvl = classifyBgLevel(firstBg);
    const firstColorKind = classifyTextColor(nonEmptyRuns[0]?.style.color);

    // Explicit <h1..h6> tag
    if (/^h[1-6]$/.test(node.tag)) {
      const hNum = parseInt(node.tag[1], 10);
      let lvl = hNum <= 2 ? 1 : (hNum === 3 ? 2 : 3);
      if (bgLvl === 1) lvl = 1;
      else if (bgLvl === 2) lvl = 2;
      else if (bgLvl === 3) lvl = 3;
      if (lvl === 1) hasSeenLevel1 = true;
      blocks.push({ t: 'h', v: fullText, lvl });
      continue;
    }

    // Highlighted background paragraph (e.g., black/blue/green/yellow heading bar in Google Docs)
    if (bgLvl > 0 && fullText.length <= 150) {
      let lvl = bgLvl;
      if (lvl === 1) hasSeenLevel1 = true;
      blocks.push({ t: 'h', v: fullText, lvl });
      continue;
    }

    // Standalone bold paragraph heading (no colon-value explanation, no sentence period)
    if (allBold && fullText.length <= 135) {
      const kvCheck = trySplitKv(runs, fullText);
      if (!kvCheck && !/[।?!]$/.test(fullText)) {
        if (/[:：]\s*-?$/.test(fullText)) {
          // Inline sub-headline ending in colon (e.g. "प्रमुख खोजें:")
          blocks.push({ t: 'p', v: fullText });
          continue;
        }
        let lvl = 2;
        if (!hasSeenLevel1 || maxSize >= 13 || firstColorKind === 'blue' || firstColorKind === 'accent') {
          lvl = 1;
          hasSeenLevel1 = true;
        } else if (firstColorKind === 'green') {
          lvl = 2;
        }
        blocks.push({ t: 'h', v: fullText, lvl });
        continue;
      }
    }

    // Key-Value line
    const kv = trySplitKv(runs, fullText);
    if (kv) {
      blocks.push({ t: 'kv', k: kv.k, v: kv.v });
      continue;
    }

    // Explicit bullet paragraph
    if (/^[•❖➤▪▸►]\s*/.test(fullText)) {
      blocks.push({ t: 'b', v: fullText.replace(/^[•❖➤▪▸►]\s*/, '').trim() });
      continue;
    }

    blocks.push({ t: 'p', v: fullText });
  }

  const cleanFallback = String(fallbackTitle || '').replace(/^@/, '').replace(/['’]+$/, '').trim();
  const rawName = detectedChapterTitle || cleanFallback || 'अध्याय';
  return {
    isIndexTab: false,
    detectedChapterNum,
    rawName,
    blocks
  };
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
  // Insert default tab t.0 at the missing slot index in 0..N
  if (!seen.has('t.0')) {
    const usedOrders = new Set(tabs.map(t => t.order));
    let missingSlot = 0;
    while (usedOrders.has(missingSlot)) missingSlot++;
    tabs.push({ tabId: 't.0', title: '', order: missingSlot });
  }
  tabs.sort((a, b) => a.order - b.order);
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
      await new Promise(r => setTimeout(r, 800 * attempt));
    }
  }
}

async function importSubject(docSpec) {
  console.log(`\n========== IMPORTING ${docSpec.id} (${docSpec.title}) ==========`);
  const editHtml = await fetchWithRetry(`https://docs.google.com/document/d/${docSpec.docId}/edit`);
  const tabs = parseOrderedTabsFromEditHtml(editHtml);
  console.log(`Found ${tabs.length} tabs in exact order.`);

  const chapters = [];
  let totalTbl = 0, totalH = 0, totalKv = 0, totalB = 0, totalP = 0;

  // Fetch tabs in small parallel batches of 5 for speed & politeness
  const parsedResults = new Array(tabs.length);
  for (let i = 0; i < tabs.length; i += 5) {
    const batch = tabs.slice(i, i + 5);
    await Promise.all(batch.map(async (tab, bIdx) => {
      const url = `https://docs.google.com/document/d/${docSpec.docId}/export?format=html&tab=${encodeURIComponent(tab.tabId)}`;
      const tabHtml = await fetchWithRetry(url);
      parsedResults[i + bIdx] = { tab, parsed: parseTabHtmlToChapter(tabHtml, tab.title) };
    }));
  }

  let chCounter = 1;
  for (const item of parsedResults) {
    if (!item || !item.parsed) continue;
    const { tab, parsed } = item;
    if (parsed.isIndexTab) {
      console.log(`  [SKIP INDEX] [${tab.order}] ${tab.tabId} (${tab.title})`);
      continue;
    }
    if (!parsed.blocks || parsed.blocks.length === 0) {
      console.log(`  [SKIP EMPTY] [${tab.order}] ${tab.tabId} (${tab.title})`);
      continue;
    }

    const num = chCounter++;
    const cleanName = parsed.rawName.replace(/^अध्याय[\s\-–—:]*\d+\s*[:\-–—.]?\s*/i, '').trim() || parsed.rawName;
    const title = `अध्याय ${num}: ${cleanName}`;
    chapters.push({ title, blocks: parsed.blocks });

    let tCnt = 0;
    for (const blk of parsed.blocks) {
      if (blk.t === 'tbl') { totalTbl++; tCnt++; }
      else if (blk.t === 'h') totalH++;
      else if (blk.t === 'kv') totalKv++;
      else if (blk.t === 'b') totalB++;
      else if (blk.t === 'p') totalP++;
    }
    console.log(`  [OK] ${title} (${parsed.blocks.length} blocks, ${tCnt} tables)`);
  }

  const totalBlocks = chapters.reduce((acc, c) => acc + c.blocks.length, 0);
  const outObj = {
    id: docSpec.id,
    group: docSpec.group,
    num: docSpec.num,
    title: docSpec.title,
    subtitle: `${docSpec.subtitlePrefix} • ${chapters.length} अध्याय संपूर्ण नोट्स`,
    docUrl: docSpec.docUrl,
    chapters
  };

  const outPath = path.join('public', 'notes', `${docSpec.id}.json`);
  fs.writeFileSync(outPath, JSON.stringify(outObj), 'utf8');
  console.log(`SAVED ${outPath}: ${chapters.length} chapters, ${totalBlocks} blocks (h=${totalH}, kv=${totalKv}, tbl=${totalTbl}, b=${totalB}, p=${totalP})`);

  return {
    id: docSpec.id,
    group: docSpec.group,
    num: docSpec.num,
    title: docSpec.title,
    subtitle: outObj.subtitle,
    docUrl: docSpec.docUrl,
    chapterCount: chapters.length,
    blockCount: totalBlocks,
    chapters: chapters.map(c => ({ title: c.title, blockCount: c.blocks.length }))
  };
}

(async () => {
  const updatedMap = new Map();
  for (const docSpec of DOCS) {
    const summary = await importSubject(docSpec);
    updatedMap.set(docSpec.id, summary);
  }

  const indexPath = path.join('public', 'notes', 'index.json');
  const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  indexData.version = '20261207e';
  indexData.subjects = (indexData.subjects || []).map(sub => {
    if (updatedMap.has(sub.id)) {
      return updatedMap.get(sub.id);
    }
    return sub;
  });
  fs.writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + '\n', 'utf8');
  console.log('\nUpdated public/notes/index.json successfully (version 20261207e).');
})();
