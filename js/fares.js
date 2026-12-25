/*
 * 운임표 (항공사별 월별 항공운임표 · KTX 운임표)
 *  - parse(): PDF에서 읽은 줄(칸 위치 포함) 또는 붙여넣은 글자 → 구간·구분(주중/주말/성수기)·금액 행
 *    표 모양이 항공사마다 달라 자동 인식은 초안이며, 화면에서 확인·수정한 뒤 저장한다
 *  - lookup(): 항공사 + 탑승월 + 구간 + 날짜(요일·성수기) → 기준금액
 * 표 하나: { id, kind:'air'|'ktx', airline, month:'YYYY-MM', rows:[{a,b,season,cls,amount,total}], fuel, airport, weekend:'금토일', peak:'YYYY-MM-DD~YYYY-MM-DD, …', name, savedAt }
 *   row.total=true 면 amount가 총액, 아니면 amount + 유류할증료(fuel) + 공항시설사용료(airport)
 * 브라우저(window.Fares)와 Node(module.exports) 양쪽에서 사용
 */
(function (global) {
  'use strict';
  const X = (typeof module !== 'undefined' && module.exports) ? require('./extract.js') : global.Extract;

  const SEASONS = ['기본', '주중', '주말', '성수기', '할인'];
  const seasonOf = t => {
    const s = String(t || '').replace(/\s/g, '');
    if (/성수기|탄력|할증운임|피크|peak/i.test(s) && !/비성수기/.test(s)) return '성수기';
    if (/주말|금토일|금[·,~]토[·,~]일|금~일|weekend/i.test(s)) return '주말';
    if (/주중|평일|월[~\-]목|weekday/i.test(s)) return '주중';
    if (/할인/.test(s)) return '할인';
    if (/기본|정상|보통|일반운임/.test(s)) return '기본';
    return '';
  };
  const COL = [
    ['fuel', /유류\s*할증/], ['airport', /공항\s*(시설)?\s*(사용|이용)료/], ['total', /총\s*액|합\s*계|총\s*운임|total/i],
    ['biz', /비즈니스|프레스티지|우등/], ['special', /특\s*실/], ['normal', /일반\s*실/],
    ['fare', /항공\s*운임|기준\s*(운임|금액)|공시\s*운임|기본\s*운임|정상\s*운임|편도|운\s*임|요\s*금|금\s*액/],
  ];
  const colOf = t => (COL.find(([, re]) => re.test(t)) || [])[0] || '';
  const MONEY = /(?<![\d,.])(\d{1,3}(?:,\d{3})+|\d{4,6})(?![\d,])/g;
  const num = s => +String(s).replace(/[^\d]/g, '') || 0;

  // 한 줄에서 지명(순서대로, 중복 제거)과 금액(가로 위치 포함)
  function scan(line) {
    const places = [], money = [];
    for (const c of line.cells) {
      const w = (c.x1 - c.x) / Math.max(1, c.text.length);
      let m;
      // 날짜(2026.12.01)·연도는 금액이 아님
      const t = c.text.replace(/20\d{2}\s*[.\-\/년]\s*\d{1,2}(\s*[.\-\/월]\s*\d{1,2})?/g, s => ' '.repeat(s.length));
      MONEY.lastIndex = 0;
      while ((m = MONEY.exec(t))) { const v = num(m[1]); if (v >= 1000 && v <= 900000 && !(v >= 2000 && v <= 2099 && !m[1].includes(','))) money.push({ v, x: c.x + (m.index + m[1].length / 2) * w }); }
      for (const raw of c.text.replace(/\d[\d,]*\s*원?/g, ' ').split(/[^가-힣A-Za-z()\/]+|\s+/)) {
        // '서울(김포)', '김포/서울'처럼 도시와 공항이 함께 오면 공항 쪽
        const p = raw && raw.length <= 14 && !/운임|요금|구간|노선|항공|할증|시설|주중|주말|성수기/.test(raw) ? placeOf(raw) : null;
        if (p && !places.some(q => q.p === p)) places.push({ p, x: (c.x + c.x1) / 2 });
      }
    }
    return { places, money };
  }
  function placeOf(raw) {
    const inner = /\(([^)]+)\)/.exec(raw);
    if (inner) { const p = X.placeOfToken(inner[1]); if (p) return p; }
    const parts = raw.replace(/\(.*?\)?/g, '').split('/').map(s => X.placeOfToken(s)).filter(Boolean);
    return parts[parts.length - 1] || null;
  }

  const textLines = text => String(text || '').split(/\r?\n/).filter(s => s.trim()).map((s, i) => {
    // 탭·두 칸 이상 공백·| 로 나뉜 칸. 가로 위치는 칸 순서로 대신한다
    const cells = s.split(/\t|\s{2,}|\|/).map(t => t.trim()).filter(Boolean);
    const parts = cells.length > 1 || !/(^|\s)(구간|노선|출발|도착|역)(\s|$)/.test(s) && !/\d,\d{3}|\d{4,6}(?!\d)/.test(s.replace(/20\d{2}/g, '')) ? cells : s.trim().split(/\s+/); // 금액이 없는 한 칸짜리 줄은 제목
    return { page: 1, y: -i, text: s.trim(), cells: parts.map((t, k) => ({ x: k * 100, x1: k * 100 + 60, text: t })) };
  });

  /*
   * lines: RefDocs.pdfLines 결과 또는 붙여넣은 글자
   * 반환: { kind, airline, month, rows, fuel, airport, peak, notes:[확인할 점] }
   */
  function parse(input, name) {
    const lines = typeof input === 'string' ? textLines(input) : input;
    const all = lines.map(l => l.text).join('\n'), head = String(name || '') + '\n' + all;
    const kind = /ktx|철도\s*운임|열차\s*운임|코레일|특실/i.test(head) && !/공항시설|유류할증/.test(all) ? 'ktx' : 'air';
    const airline = kind === 'air' ? (X.airlineOf('', String(name || '')) || X.airlineOf('', all)) : '';
    const month = monthOf(String(name || '')) || monthOf(all);
    const out = { kind, airline, month, rows: [], fuel: 0, airport: 0, peak: peakOf(lines), notes: [] };
    let section = '', heads = [], matrix = null, lastHead = -9;
    lines.forEach((l, i) => {
      const { places, money } = scan(l);
      if (!money.length) {
        const cols = l.cells.map(c => ({ x: (c.x + c.x1) / 2, col: colOf(c.text), season: seasonOf(c.text) })).filter(c => c.col || c.season);
        // 표 머리: 칸이 둘 이상. 제목 줄('주말(금·토·일) 운임')은 다음 표 전체의 구분
        if (places.length >= 4) { matrix = places.map(p => ({ p: p.p, x: p.x })); return; }
        if (cols.length >= 2) { heads = i - lastHead <= 2 ? heads.concat(cols) : cols; lastHead = i; } else if (cols.length === 1 && cols[0].season && l.text.length <= 60) { section = cols[0].season; if (i - lastHead > 2) heads = []; }
        return;
      }
      // 안내 문장 속 유류할증료·공항시설사용료
      if (places.length < 2) {
        const f = /유류\s*할증료[^\d\n]{0,20}([\d,]{4,7})\s*원/.exec(l.text), a = /공항\s*(?:시설)?\s*(?:사용|이용)료[^\d\n]{0,20}([\d,]{4,7})\s*원/.exec(l.text);
        if (f && !out.fuel) out.fuel = num(f[1]);
        if (a && !out.airport) out.airport = num(a[1]);
        if (f || a) return;
        // 역 × 역 표: 줄 머리의 역 + 위 머리줄의 역
        if (matrix && places.length === 1) {
          money.forEach(m => { const h = near(matrix, m.x); if (h && h.p !== places[0].p) out.rows.push({ a: places[0].p, b: h.p, season: '기본', cls: '일반실', amount: m.v, total: true }); });
          return;
        }
        if (!places.length || kind === 'ktx' || places[0].p === '제주') return;
      }
      const [a, b] = places.length >= 2 ? [places[0].p, places[1].p] : ['제주', places[0].p];
      if (a === b) return;
      const cols = money.map((m, k) => {
        const h = heads.filter(h => h.col), s = heads.filter(h => h.season);
        const byCount = h.length === money.length ? h[k] : near(h, m.x);
        const sea = s.length === money.length ? s[k] : near(s, m.x);
        return { v: m.v, col: byCount ? byCount.col : '', season: sea ? sea.season : '' };
      });
      const inline = seasonOf(l.text), comp = cols.some(c => /fuel|airport|total/.test(c.col));
      const base = { a, b, guess: places.length < 2 };
      if (comp) {
        const get = k => (cols.find(c => c.col === k) || {}).v || 0;
        let total = get('total'); const fare = get('fare') || (cols.find(c => !c.col || c.col === 'normal') || {}).v || 0;
        if (!total && fare && (get('fuel') || get('airport'))) total = fare + get('fuel') + get('airport');
        if (total || fare) out.rows.push(Object.assign({}, base, { season: inline || section || '기본', cls: '일반석', amount: total || fare, total: !!total }));
        if (!out.fuel) out.fuel = get('fuel');
        if (!out.airport) out.airport = get('airport');
      } else {
        cols.forEach((c, k) => {
          const cls = c.col === 'special' ? '특실' : c.col === 'normal' || kind === 'ktx' ? '일반실' : c.col === 'biz' ? '비즈니스' : '일반석';
          out.rows.push(Object.assign({}, base, { season: c.season || inline || section || (k && kind === 'air' && cols.length > 1 ? '' : '기본'), cls, amount: c.v, total: kind === 'ktx' }));
        });
      }
    });
    // 같은 구간·구분이 여러 번 나오면(왕복 방향 표시 등) 하나로. 금액이 다르면 둘 다 남겨 확인하게 한다
    const seen = new Set();
    out.rows = out.rows.filter(r => { const k = [[r.a, r.b].sort().join('-'), r.season, r.cls, r.amount].join('|'); return !seen.has(k) && seen.add(k); });
    if (!out.rows.length) out.notes.push('구간과 금액을 자동으로 찾지 못했습니다. 아래에서 직접 입력하거나 표를 복사해 붙여넣으세요.');
    if (out.rows.some(r => r.guess)) out.notes.push('도착지만 적힌 줄은 제주 노선으로 보았습니다.');
    if (out.rows.some(r => !r.season)) out.notes.push('구분(주중·주말·성수기)을 알 수 없는 금액이 있습니다. 직접 골라 주세요.');
    if (kind === 'air' && !airline) out.notes.push('항공사를 알 수 없습니다. 직접 골라 주세요.');
    if (kind === 'air' && !month) out.notes.push('적용 월을 알 수 없습니다. 직접 입력하세요.');
    if (kind === 'air' && out.rows.some(r => !r.total) && !(out.fuel || out.airport)) out.notes.push('총액이 아닌 운임만 있습니다. 유류할증료와 공항시설사용료를 입력해야 영수증(총액)과 바로 비교할 수 있습니다.');
    return out;
  }
  function near(list, x) { let b = null; for (const h of list) if (!b || Math.abs(h.x - x) < Math.abs(b.x - x)) b = h; return b && Math.abs(b.x - x) <= 60 ? b : null; }
  function monthOf(t) {
    let m = /(20\d{2})\s*(?:년|[.\-_\/])\s*(1[0-2]|0?[1-9])(?!\d)/.exec(t) || /(?<!\d)(20\d{2})(0[1-9]|1[0-2])(?!\d)/.exec(t);
    return m ? `${m[1]}-${String(m[2]).padStart(2, '0')}` : '';
  }
  function peakOf(lines) {
    const out = [];
    lines.forEach((l, i) => { if (/성수기|탄력/.test(l.text) || (i && /성수기|탄력/.test(lines[i - 1].text) && !scan(l).money.length)) X.findRanges(l.text).forEach(r => out.push(`${r.start}~${r.end}`)); });
    return [...new Set(out)].join(', ');
  }

  // ───────────────────────── 조회 ─────────────────────────
  const inPeak = (tb, date) => String(tb.peak || '').split(/[,\n]/).some(p => { const m = /(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/.exec(p); return m && date >= m[1] && date <= m[2]; });
  const dow = date => '일월화수목금토'[new Date(date + 'T00:00:00Z').getUTCDay()];
  function seasonFor(tb, date) { return inPeak(tb, date) ? '성수기' : (tb.weekend || '금토일').includes(dow(date)) ? '주말' : '주중'; }
  const amountOf = (tb, r) => r.total ? r.amount : r.amount + (+tb.fuel || 0) + (+tb.airport || 0);

  /*
   * q: { kind, airline, date, from, to, cls }
   * 반환: { ok:true, amount, season, table, note } | { ok:false, why }
   */
  function lookup(tables, q) {
    const month = String(q.date || '').slice(0, 7);
    let tbs = (tables || []).filter(t => t.kind === q.kind);
    if (q.kind === 'air') {
      if (!q.airline) return { ok: false, why: '항공사를 알 수 없어 운임표를 고를 수 없습니다' };
      if (!month) return { ok: false, why: '탑승일을 알 수 없어 운임표를 고를 수 없습니다' };
      tbs = tbs.filter(t => t.airline === q.airline && t.month === month);
      if (!tbs.length) return { ok: false, missing: { kind: 'air', airline: q.airline, month }, why: `${q.airline} ${month} 항공운임표가 등록되지 않았습니다` };
    } else {
      tbs = tbs.filter(t => !t.month || !month || t.month <= month).sort((a, b) => String(b.month).localeCompare(String(a.month)));
      if (!tbs.length) return { ok: false, missing: { kind: 'ktx' }, why: 'KTX 운임표가 등록되지 않았습니다' };
    }
    const exact = (r, a, b) => r.a === a && r.b === b, near2 = (r, a, b) => X.samePlace(r.a, a) && X.samePlace(r.b, b);
    for (const tb of tbs) {
      const both = f => tb.rows.filter(r => r.a && r.b && r.amount && (f(r, q.from, q.to) || f(r, q.to, q.from)));
      let rows = both(exact); if (!rows.length) rows = both(near2);
      if (q.kind === 'ktx') { const c = rows.filter(r => r.cls === (q.cls || '일반실')); if (!c.length) continue; const r = c.sort((x, y) => y.amount - x.amount)[0]; return { ok: true, amount: amountOf(tb, r), season: '', table: tb, row: r, note: '' }; }
      rows = rows.filter(r => !/비즈니스/.test(r.cls || ''));
      if (!rows.length) continue;
      const want = seasonFor(tb, q.date);
      const order = { 주중: ['주중', '기본', '할인', ''], 주말: ['주말', '기본', ''], 성수기: ['성수기'] }[want];
      const hit = order.map(s => rows.find(r => (r.season || '') === s)).find(Boolean);
      if (hit) return { ok: true, amount: amountOf(tb, hit), season: want, table: tb, row: hit, note: (hit.season || '') === want ? '' : `${want} 금액이 없어 '${hit.season || '구분 없음'}' 금액 적용` };
      return { ok: false, why: `${tb.airline} ${tb.month} 운임표에 ${q.from}-${q.to} ${want} 금액이 없습니다` };
    }
    return { ok: false, why: `${q.kind === 'ktx' ? `KTX 운임표(${q.cls || '일반실'})` : `${q.airline} ${month} 운임표`}에 ${q.from}-${q.to} 구간이 없습니다` };
  }

  const api = { SEASONS, parse, textLines, lookup, seasonFor, amountOf, monthOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Fares = api;
})(typeof window !== 'undefined' ? window : globalThis);
