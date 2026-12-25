/*
 * 기준 문서·운임표 파일 읽기 (브라우저) 와 이 PC 보관(IndexedDB)
 *  - pdfLines: PDF 글자를 줄 단위로 { page, x, y, size, text, cells:[{x,x1,text}] } — 표의 칸 위치를 살린다
 *  - hwpxText: HWPX 본문. 표는 '| 칸 | 칸 |' 한 줄로 (여비규정 별표)
 */
(function (global) {
  'use strict';
  const base = new URL('.', location.href).href;

  async function pdfLines(buf) {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf), cMapUrl: base + 'lib/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: base + 'lib/pdfjs/standard_fonts/' }).promise;
    const out = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const items = (await (await pdf.getPage(n)).getTextContent()).items.filter(i => i.str && i.str.trim() && i.transform)
        .map(i => ({ x: i.transform[4], y: i.transform[5], size: Math.abs(i.transform[3]) || i.height || 10, w: i.width || 0, t: i.str }))
        .sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const it of items) {
        const r = rows.find(r => Math.abs(r.y - it.y) < 2.6 && Math.abs(r.size - it.size) < 3.5);
        if (r) r.items.push(it); else rows.push({ y: it.y, size: it.size, items: [it] });
      }
      rows.forEach(r => {
        r.items.sort((a, b) => a.x - b.x);
        const cells = []; let text = '', prev = null;
        r.items.forEach(it => {
          const gap = prev ? it.x - (prev.x + prev.w) : 0;
          if (!prev || gap > r.size * 0.9) cells.push({ x: it.x, x1: it.x + it.w, text: it.t.trim() });
          else { const c = cells[cells.length - 1]; c.text += (gap > r.size * 0.18 ? ' ' : '') + it.t.trim(); c.x1 = it.x + it.w; }
          text += (prev && (gap > r.size * 0.18 || /\s$/.test(prev.t) || /^\s/.test(it.t)) ? ' ' : '') + it.t.trim();
          prev = it;
        });
        out.push({ page: n, x: r.items[0].x, y: r.y, size: r.size, text: text.trim(), cells });
      });
    }
    return out;
  }

  async function hwpxText(buf) {
    const zip = await JSZip.loadAsync(buf);
    const secs = Object.keys(zip.files).filter(n => /^Contents\/section\d+\.xml$/i.test(n)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
    if (!secs.length) throw new Error('hwpx 본문을 찾지 못했습니다');
    const para = p => {
      let s = '';
      const rec = e => { for (const c of e.children) { const n = c.localName; if (n === 't') s += c.textContent; else if (n === 'tab') s += ' '; else if (n === 'tbl') s += '\n' + table(c) + '\n'; else if (n !== 'linesegarray' && n !== 'secPr') rec(c); } };
      rec(p); return s;
    };
    const kids = (e, n) => [...e.children].filter(c => c.localName === n);
    const table = t => kids(t, 'tr').map(tr => '| ' + kids(tr, 'tc').map(tc => kids(tc, 'subList').flatMap(sl => kids(sl, 'p')).map(p => para(p).replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).join(' / ')).join(' | ') + ' |').join('\n');
    const out = [];
    for (const s of secs) {
      const doc = new DOMParser().parseFromString(await zip.file(s).async('string'), 'application/xml');
      kids(doc.documentElement, 'p').forEach(p => out.push(para(p)));
    }
    return out.join('\n');
  }

  // ───────────────────────── 보관 (IndexedDB) ─────────────────────────
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('btd-verify', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = (mode, fn) => db().then(d => new Promise((res, rej) => { const q = fn(d.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }));
  const store = { get: k => tx('readonly', s => s.get(k)), set: (k, v) => tx('readwrite', s => s.put(v, k)) };

  global.RefDocs = { pdfLines, hwpxText, store };
})(window);
