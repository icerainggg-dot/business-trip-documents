/*
 * 출장 여비 검증 (국내 출장)
 *  취합 결과(교통 구간·숙박·자차) + 출장 정보 + 운임표 → 항목별 지급 가능액 · 계산식 · 근거 조문 · 확인할 점
 *  - 우선순위: 기관 여비규정 → 운영기준(규정에 없는 부분을 정한 것) → 공무원여비 100문100답
 *  - 금액은 모두 이 파일의 규칙으로 계산한다. LLM은 금액을 정하지 않는다
 *  - 판단에 필요한 정보가 없으면 추측하지 않고 status:'hold'(확인 필요)로 남긴다
 * 브라우저(window.Verify)와 Node(module.exports) 양쪽에서 사용
 */
(function (global) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const X = node ? require('./extract.js') : global.Extract;
  const Fares = node ? require('./fares.js') : global.Fares;

  // 지급 기준(원). 규정이 개정되면 화면의 '지급 기준'에서 바꾼다 (이 PC에 저장)
  const DEFAULTS = {
    perDiem: 25000, meal: 25000,                                             // 별표 1
    capSeoul: 100000, capMetro: 80000, capJeju: 80000, capOther: 70000,      // 별표 1 숙박비 상한(1박)
    lodgingOver: 0.3,                                                        // 제14조① 단서: 상한액의 10분의 3
    dayPerDiem: 20000, dayMeal: 20000,                                       // 제15조의2
    localOver4h: 20000, localUnder4h: 10000,                                 // 제15조
    prevMode: 'both',                                                        // 전일출발: both = 일비·식비 각 1/3, meal = 일비 전액 + 식비 1/3
    friendNight: 20000,                                                      // 100문100답 44
    settleDays: 7,                                                           // 제8조②
  };
  const GRADES = {
    staff: { label: '부서장 외의 직원', rail: '일반실' },
    head: { label: '부서장', rail: '특실' },
    exec: { label: '임원·별정직 1급 상당', rail: '특실', lodgingActual: true },
  };
  const KINDS = { outside: '근무지 외 출장', day: '당일출장 (서울↔인천·경기, 대전↔세종, 제주시↔서귀포시)', local: '근무지 내 출장', edu: '교육훈련 (근무지 외 교육기관)' };

  // 근거: id는 기준 문서 조각(Rag)과 같은 이름 → 화면에서 원문을 바로 연다
  const reg = (label, id) => ({ src: 'reg', id: 'reg:' + (id || label.replace(/[①-⑩].*$/, '').trim()), label: '여비규정 ' + label });
  const std = no => ({ src: 'std', id: 'std:' + no, label: '운영기준 ' + no });
  const qa = no => ({ src: 'qa', id: 'qa:' + no, label: '100문100답 ' + no });

  const won = n => Number(n).toLocaleString('ko-KR') + '원';
  const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
  const floor10 = n => Math.floor(n / 10 + 1e-9) * 10;
  const diff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const addDays = X.addDays;
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  const isJeju = p => /제주|서귀포/.test(p || '');
  const route = l => `${l.from || '?'}→${l.to || '?'}`;
  const md = d => d ? d.slice(5).replace('-', '.') : '?';

  // 공항이 없는 출장지 → 제주 노선에서 보통 쓰는 공항 (정상경로 초안. 화면에서 고칠 수 있음)
  const NEAR_AIRPORT = [
    ['김포', /서울|수원|성남|분당|용인|과천|안양|안산|부천|고양|파주|의정부|평택|오산|이천|춘천|인천|경기/],
    ['청주', /대전|세종|천안|아산|오송|충주|공주|보령|논산|제천|충북|충남/], ['김해', /부산|창원|마산|양산|거제|통영|밀양/],
    ['광주', /광주|목포|나주|무안/], ['여수', /여수|순천|광양/], ['군산', /전주|익산|군산|김제|정읍/], ['대구', /대구|구미|김천|경산|안동|상주|영천/],
    ['사천', /진주|사천/], ['포항경주', /포항|경주/], ['울산', /울산/], ['원주', /원주/], ['양양', /강릉|속초|동해|양양/],
  ];
  const airportOf = p => (NEAR_AIRPORT.find(([, re]) => re.test(p || '')) || [])[0] || '';
  const CITY_OF_AIRPORT = { 김포: '서울', 김해: '부산' };
  function defaultRoute(work, dest) {
    if (!work || !dest) return '';
    if (isJeju(work) === isJeju(dest)) return `${work}-${dest}`;
    const far = isJeju(work) ? dest : work, ap = airportOf(far) || far;
    const mid = X.samePlace(ap, far) ? [ap] : [ap, far];
    return (isJeju(work) ? ['제주', ...mid] : [...mid.reverse(), '제주']).join('-');
  }
  function suggestKind(work, dest) {
    const w = String(work || ''), d = String(dest || ''), has = (a, b) => (a.test(w) && b.test(d)) || (a.test(d) && b.test(w));
    if (!w || !d) return 'outside';
    if (has(/제주시/, /서귀포/) || has(/서울/, /인천|경기|수원|성남|용인|과천|안양|안산|부천|고양|파주|의정부|평택|이천/) || has(/대전/, /세종/)) return 'day';
    return w.replace(/[시군]$/, '') === d.replace(/[시군]$/, '') ? 'local' : 'outside';
  }

  // ───────────────────────── 취합 결과 → 검증 입력 ─────────────────────────
  function fromResult(res) {
    if (!res) return null;
    const share = new Map(); // 왕복 영수증 1장이 여러 구간에 쓰인 횟수
    res.legs.forEach(l => l.receipts.forEach(r => share.set(r.id, (share.get(r.id) || 0) + 1)));
    const legs = res.legs.map(l => {
      const parts = l.receipts.map(r => ({ v: num(r.f.amount), n: share.get(r.id) || 1 }));
      const known = parts.filter(p => p.v != null);
      return {
        id: l.id, label: l.label, dir: l.dir, mode: l.mode, date: l.date, time: l.time, from: l.from, to: l.to, vehicleNo: l.vehicleNo,
        airline: l.airline || (l.mode === 'air' ? X.airlineOf(l.vehicleNo, '') : ''),
        fare: known.length ? Math.round(known.reduce((s, p) => s + p.v / p.n, 0)) : null, shared: parts.some(p => p.n > 1),
        hasReceipt: l.receipts.length > 0, hasConfirm: !!l.confirm,
        ids: [l.confirm, ...l.receipts].filter(Boolean).map(d => d.id),
        text: [l.confirm, ...l.receipts].filter(Boolean).map(d => (d.text || '') + '\n' + (d.altText || '')).join('\n'),
        receiptText: l.receipts.map(d => (d.text || '') + '\n' + (d.altText || '')).join('\n'),
      };
    });
    const lodgings = res.lodgings.map(L => ({
      id: L.id, name: L.name, checkin: L.checkin, checkout: L.checkout, nights: L.nights, amount: L.amount,
      hasReceipt: !!L.receipt, hasConfirm: !!L.confirm, ids: [L.confirm, L.receipt].filter(Boolean).map(d => d.id),
      receiptText: L.receipt ? (L.receipt.text || '') + '\n' + (L.receipt.altText || '') : '',
    }));
    return { legs, lodgings, car: res.car ? { km: res.car.km, cost: res.car.cost, toll: res.car.toll || 0, ids: res.car.dist.concat(res.car.fuel).map(d => d.id) } : null,
      officials: res.officials, collectErrors: res.issues.filter(i => i.level === 'error').length };
  }

  // 취합 결과로 채우는 출장 정보 초안 (화면에서 고친 칸은 덮어쓰지 않음)
  function guessTrip(data, work) {
    const g = { startDate: '', startTime: '', endDate: '', endTime: '', dest: '', from: '' };
    if (!data) return g;
    const o = (data.officials || []).find(d => d.f.periodStart);
    if (o) {
      g.startDate = o.f.periodStart; g.endDate = o.f.periodEnd || o.f.periodStart; g.from = '공문';
      const t = X.compact(o.text).match(/(?<!\d)([01]?\d|2[0-3])[:시]([0-5]\d)?분?[~∼～\-]([01]?\d|2[0-3])[:시]([0-5]\d)?/);
      if (t) { g.startTime = `${t[1].padStart(2, '0')}:${t[2] || '00'}`; g.endTime = `${t[3].padStart(2, '0')}:${t[4] || '00'}`; }
    }
    // 출장지 = 행사 직전에 도착한 곳. 순로이탈이 있으면 첫 도착지가 출장지가 아닐 수 있다. 행사 일정을 모르면 공문의 장소·취합 단계의 구분으로
    const legs = data.legs.filter(l => l.date), ph = l => g.startDate ? phaseOf(l, g) : l.dir === 'out' ? 'pre' : l.dir === 'back' ? 'post' : 'mid';
    const ins = legs.filter(l => ph(l) === 'pre' && l.to), outsB = legs.filter(l => ph(l) === 'post' && l.from);
    const place = o && (/장\s*소\s*[:：]?\s*([^\n]{2,40})/.exec(o.text || '') || [])[1];
    const named = place && place.split(/[\s,()]+/).map(w => X.matchPlace(w)).find(p => p && legs.some(l => X.samePlace(l.to, p) || X.samePlace(l.from, p)));
    const d = named || (ins[ins.length - 1] || {}).to || (outsB[0] || {}).from || '';
    g.dest = work && d && X.samePlace(d, work) ? '' : CITY_OF_AIRPORT[d] || d;
    return g;
  }

  // ───────────────────────── 구간 판정 ─────────────────────────
  // 행사 이전(pre) / 행사 중(mid) / 행사 이후(post). 날짜·시각이 우선이고, 모르면 취합 단계의 출발·경유·도착 구분
  function phaseOf(l, t) {
    const byDir = l.dir === 'out' ? 'pre' : l.dir === 'back' ? 'post' : 'mid';
    if (!l.date || !t.startDate) return byDir;
    if (l.date < t.startDate) return 'pre';
    if (l.date > t.endDate) return 'post';
    if (l.date === t.startDate && ((l.time && t.startTime) ? l.time < t.startTime : l.dir === 'out')) return 'pre';
    if (l.date === t.endDate && ((l.time && t.endTime) ? l.time >= t.endTime : l.dir === 'back')) return 'post';
    return byDir === 'post' && l.date === t.endDate ? 'post' : byDir === 'pre' && l.date === t.startDate ? 'pre' : 'mid';
  }
  const parseRoute = s => String(s || '').split(/\s*(?:-|→|~|>|,)\s*/).map(p => p.trim()).filter(Boolean);
  // 정상경로 위의 구간인지 (앞에서 뒤로 가는 이동)
  function onRoute(l, R) {
    if (!l.from || !l.to) return false;
    const i = R.findIndex(p => X.samePlace(p, l.from));
    return i >= 0 && R.some((p, j) => j > i && X.samePlace(p, l.to));
  }

  /*
   * trip: { kind, grade, work, dest, startDate, startTime, endDate, endTime, route, settleDate,
   *         prevDay:'auto'|'yes'|'no', lateOk, lateWhy, carDays, freeMeals, friendNights, selfNights, overOk, overWhy, mileageSaved,
   *         privateCarOk, hours, officialCar, days, eduStay:'dorm'|'commute', eduMeal, eduLodging, basePre, basePost }
   * legSet: { [구간 id]: { cls:'normal'|'biz'|'personal', why, fare } }  — 화면에서 고른 값
   */
  function check(data, trip, legSet, tables, rates) {
    const R = Object.assign({}, DEFAULTS, rates || {}), t = Object.assign({ kind: 'outside', grade: 'staff', prevDay: 'auto' }, trip), G = GRADES[t.grade] || GRADES.staff;
    legSet = legSet || {}; tables = tables || [];
    const findings = [], items = [], missingFares = [];
    const add = (level, area, msg, basis, ids) => findings.push({ level, area, msg, basis: basis || [], ids: ids || [] });
    const item = o => items.push(Object.assign({ status: 'ok', basis: [], note: '' }, o));
    const legs = data.legs.map(l => { const s = legSet[l.id] || {}; return Object.assign({}, l, { set: s.cls || '', why: String(s.why || '').trim(), fare: num(s.fare) != null ? num(s.fare) : l.fare, fareEdited: num(s.fare) != null }); });
    const dated = legs.map(l => l.date).filter(isDate).sort();

    // 행사 일정이 없으면 교통·숙박 날짜로 대신하되 확인 필요로 남긴다
    const haveEvent = isDate(t.startDate) && isDate(t.endDate);
    if (!haveEvent) {
      const lo = data.lodgings.flatMap(L => [L.checkin, L.checkout]).filter(isDate), all = dated.concat(lo).sort();
      t.startDate = isDate(t.startDate) ? t.startDate : all[0] || ''; t.endDate = isDate(t.endDate) ? t.endDate : all[all.length - 1] || '';
      add('warn', '일정', `행사(업무) 일정이 입력되지 않아 ${t.startDate ? `증빙 날짜(${t.startDate}~${t.endDate})로 대신` : '일수를 계산하지 못'}${t.startDate ? '했습니다' : '했습니다'}. 전일출발·순로이탈 판단에 필요하니 행사 시작·종료 일시를 입력하세요.`, [reg('제4조')]);
    } else if (t.endDate < t.startDate) { add('error', '일정', '행사 종료일이 시작일보다 빠릅니다.'); t.endDate = t.startDate; }
    const N = t.startDate ? diff(t.startDate, t.endDate) + 1 : 0;

    if (data.collectErrors) add('warn', '증빙', `취합 단계에서 보완이 필요한 항목이 ${data.collectErrors}건 있습니다(영수증·확인서 누락, 번호 불일치 등). 먼저 [증빙서류 취합]에서 확인하세요.`, [reg('제8조②')]);

    // ───────── 운임 ─────────
    const fareLimit = l => { // 육지 간 이동의 KTX 기준
      if (isJeju(l.from) || isJeju(l.to) || !l.from || !l.to) return null;
      return Fares.lookup(tables, { kind: 'ktx', date: l.date, from: l.from, to: l.to, cls: G.rail });
    };
    const need = r => { if (r && r.missing && !missingFares.some(m => JSON.stringify(m) === JSON.stringify(r.missing))) missingFares.push(r.missing); };
    legs.forEach(l => {
      l.phase = phaseOf(l, t);
      l.pay = l.fare; l.limitNote = '';
      const nm = `${l.date ? md(l.date) + ' ' : ''}${route(l)}`;
      l.name = nm;
      if (l.fare == null) add('error', '운임', `${nm}: 영수증 금액이 없어 지급액을 계산할 수 없습니다.`, [reg('제8조②')], l.ids);
      if (l.shared && !l.fareEdited && l.fare != null) add('info', '운임', `${nm}: 왕복 영수증 1장을 구간 수로 나눠 ${won(l.fare)}으로 보았습니다. 편별 금액이 다르면 직접 고치세요.`, [], l.ids);
      const k = fareLimit(l);
      if (k) {
        l.ktx = k;
        if (k.ok) {
          if (l.fare != null && l.fare > k.amount) {
            l.pay = k.amount; l.limitNote = `KTX ${G.rail} 기준 ${won(k.amount)}`;
            add('warn', '운임', `${nm}: 육지 간 이동은 KTX 운임표가 기준입니다. ${won(l.fare)} 중 ${won(k.amount)}까지 인정합니다.${l.mode === 'air' ? ' 항공 이용이 효율적이었다는 기관장 판단이 있으면 달라질 수 있습니다.' : ''}`, [std('1-6'), l.mode === 'air' ? qa(37) : reg('별표 1', '별표1')], l.ids);
          }
        } else { need(k); l.hold = true; add('warn', '운임', `${nm}: 육지 간 이동이라 KTX 운임표와 비교해야 하는데, ${k.why}.`, [std('1-6')], l.ids); }
      }
      if (l.mode === 'rail' && G.rail === '일반실' && /특실/.test(l.receiptText) && !/일반실/.test(l.receiptText)) add('warn', '운임', `${nm}: 특실 영수증으로 보입니다. ${G.label}의 철도운임은 일반실 실비입니다.`, [reg('별표 1', '별표1')], l.ids);
      if (l.mode === 'air' && /비즈니스|프레스티지|business/i.test(l.receiptText)) add('warn', '운임', `${nm}: 상위 좌석 등급으로 보입니다. 좌석 등급 기준에 맞는지 확인하세요.`, [reg('별표 1 비고 2', '별표1-비고2')], l.ids);
      if (l.hasReceipt && /현금/.test(l.receiptText) && !/카드|승인번호/.test(l.receiptText)) add('warn', '결제', `${nm}: 현금 결제로 보입니다. 운임은 법인카드 또는 개인카드로 결제해야 합니다(특별한 사유 제외).`, [reg('제8조①')], l.ids);
    });

    const R0 = parseRoute(t.route || defaultRoute(t.work, t.dest));
    const dirs = [];
    const doDirection = phase => {
      const L = legs.filter(l => l.phase === phase);
      if (!L.length) return;
      const pre = phase === 'pre', path = pre ? R0 : R0.slice().reverse(), title = pre ? '가는 길 (행사 이전)' : '오는 길 (행사 이후)';
      const d = { phase, title, legs: L, path, kind: 'actual' };
      dirs.push(d);
      const start = L[0], end = L[L.length - 1], ids = L.flatMap(l => l.ids);
      const allOn = path.length > 1 && L.every(l => onRoute(l, path));
      L.forEach(l => { l.cls = l.set || (path.length > 1 && !onRoute(l, path) ? 'ask' : 'normal'); });
      // 근무지가 아닌 곳에서 출발(도착): 거주지·체재지 직행 (제5조)
      const home = pre ? start.from : end.to;
      d.elsewhere = !!(t.work && home && path.length > 1 && !X.samePlace(home, path[pre ? 0 : path.length - 1]));
      const ask = L.filter(l => l.cls === 'ask'), personal = L.filter(l => l.cls === 'personal'), biz = L.filter(l => l.cls === 'biz');
      biz.filter(l => !l.why).forEach(l => add('warn', '경유', `${l.name}: 업무상 경유로 처리했습니다. 경유 사유(업무 내용)를 적어 두세요.`, [reg('제3조'), std('1-2')], l.ids));
      if (path.length < 2) add('warn', '경유', `${title}: 근무지와 출장지를 입력해야 정상경로인지 판단할 수 있습니다.`, [reg('제3조')], ids);
      if (ask.length) add('warn', '경유', `${title}: ${ask.map(l => l.name).join(', ')} 구간이 정상경로(${path.join('→')})와 다릅니다. 업무상 경유인지 개인사유(순로이탈)인지 고르세요. 고르기 전에는 순로이탈로 보고 낮게 계산합니다.`, [reg('제3조'), std('1-2')], ask.flatMap(l => l.ids));

      const rest = L.filter(l => l.cls !== 'biz');
      const known = a => a.every(l => l.pay != null), sum = a => a.reduce((s, l) => s + (l.pay || 0), 0);
      biz.forEach(l => item({ group: '운임', label: `${l.name} (업무상 경유)`, actual: l.fare, pay: l.pay || 0, status: l.pay == null || l.hold ? 'hold' : l.pay < l.fare ? 'cut' : 'ok', formula: (l.limitNote || '실비') + (l.why ? ` · 사유: ${l.why}` : ''), basis: [reg('제3조'), std('1-2')], ids: l.ids }));
      if (!rest.length) return;
      const capped = personal.length || ask.length || d.elsewhere;
      if (!capped) {
        rest.forEach(l => {
          item({ group: '운임', label: l.name, actual: l.fare, pay: l.pay || 0, status: l.pay == null || l.hold ? 'hold' : l.pay < l.fare ? 'cut' : 'ok', formula: l.limitNote || '실비', basis: [l.ktx ? std('1-6') : reg('별표 1', '별표1')], ids: l.ids });
          if (l.mode === 'air' && !l.ktx && l.fare != null) { // 정상경로 항공편은 실비. 운임표보다 비싸면 확인만 권함
            const b = Fares.lookup(tables, { kind: 'air', airline: l.airline, date: l.date, from: l.from, to: l.to });
            if (b.ok && l.fare > b.amount) add('warn', '운임', `${l.name}: 영수증 ${won(l.fare)}이 ${b.table.airline} ${b.table.month} 운임표 기준(${b.season} ${won(b.amount)})보다 많습니다. 좌석 등급·좌석지정료·수하물 등 부가 금액이 들어 있는지 확인하세요.`, [reg('별표 1', '별표1'), qa(23)], l.ids);
          }
        });
        return;
      }

      // 순로이탈·거주지 직행: 정상경로 운임(운임표 기준금액)을 한도로
      d.kind = 'cap';
      const airLegs = rest.concat(biz).filter(l => l.mode === 'air').sort((a, b) => L.indexOf(a) - L.indexOf(b));
      const baseLeg = pre ? airLegs[0] || start : airLegs[airLegs.length - 1] || end; // 행사 이전 = 출발편, 행사 이후 = 도착편
      d.baseLeg = baseLeg; d.parts = [];
      const manual = num(pre ? t.basePre : t.basePost);
      let base = 0, why = '';
      if (manual) { base = manual; d.parts.push({ label: '직접 입력한 기준금액', amount: manual }); } else if (path.length < 2) { base = null; why = '정상경로를 알 수 없습니다'; } else {
        for (let i = 0; i + 1 < path.length; i++) {
          const from = path[i], to = path[i + 1], air = isJeju(from) || isJeju(to);
          const r = Fares.lookup(tables, air ? { kind: 'air', airline: baseLeg.airline, date: baseLeg.date, from, to } : { kind: 'ktx', date: baseLeg.date, from, to, cls: G.rail });
          if (r.ok) { if (base != null) base += r.amount; d.parts.push({ label: `${air ? r.table.airline : 'KTX'} ${from}→${to}${r.season ? ' ' + r.season : ''}`, amount: r.amount, table: r.table, note: r.note }); if (r.note) add('info', '운임표', `${title}: ${r.table.airline} ${r.table.month} — ${r.note}.`, [std('1-4')]); } else { need(r); base = null; why = r.why; d.parts.push({ label: `${from}→${to}`, amount: null, why: r.why }); }
        }
      }
      d.base = base; d.actual = sum(rest);
      const reason = personal.length || ask.length ? '순로이탈' : '근무지 외 출발·도착';
      const basis = personal.length || ask.length ? [std('1-5'), std('1-3'), reg('제3조')] : [reg('제5조'), qa(28)];
      if (d.elsewhere) { basis.push(reg('제5조')); add('info', '운임', `${title}: 근무지(${t.work})가 아닌 ${home}${pre ? '에서 출발' : '(으)로 도착'}했습니다. 근무지에서 출장지까지의 여비를 넘지 않는 범위에서 지급합니다.`, [reg('제5조'), qa(28)], ids); }
      const label = `${title} ${reason}: ${rest.map(l => route(l)).join(', ')}`;
      if (base == null) {
        item({ group: '운임', label, actual: known(rest) ? d.actual : null, pay: 0, status: 'hold', formula: `기준금액 없음 — ${why}`, basis, ids });
        add('error', '운임', `${title}: 기준금액을 확인할 수 없어 지급액을 정하지 못했습니다. ${why}. 운임표를 등록하거나 기준금액을 직접 입력하세요.`, [std('1-4'), std('1-5')], ids);
      } else {
        const pay = Math.min(d.actual, base), f = d.parts.map(p => `${p.label} ${won(p.amount)}`).join(' + ');
        item({ group: '운임', label, actual: known(rest) ? d.actual : null, pay, status: !known(rest) || ask.length ? 'hold' : pay < d.actual ? 'cut' : 'ok', formula: `실제 합계 ${won(d.actual)} ↔ 기준 ${won(base)} (${f}) 중 적은 금액`, basis, ids });
        if (d.actual > base) add('warn', '운임', `${title}: ${reason} 교통비 합계 ${won(d.actual)}이 기준금액 ${won(base)}을 넘어 ${won(d.actual - base)}은 지급할 수 없습니다.`, basis, ids);
      }
      d.pay = base == null ? null : Math.min(d.actual, base);
      if (personal.length && allOn) add('info', '경유', `${title}: 구간은 정상경로와 같지만 개인사유로 지정되어 있습니다. 맞는지 확인하세요.`, [std('1-2')], ids);
    };
    if (t.kind !== 'local') {
      doDirection('pre');
      legs.filter(l => l.phase === 'mid').forEach(l => {
        l.cls = l.set || 'normal';
        if (l.cls === 'personal') { item({ group: '운임', label: `${l.name} (행사 중 개인 이동)`, actual: l.fare, pay: 0, status: 'no', formula: '개인사유 이동', basis: [reg('제3조')], ids: l.ids }); return; }
        item({ group: '운임', label: `${l.name} (행사 기간 중 이동)`, actual: l.fare, pay: l.pay || 0, status: l.pay == null || l.hold ? 'hold' : l.pay < l.fare ? 'cut' : 'ok', formula: l.limitNote || '실비', basis: [reg('제3조'), l.ktx ? std('1-6') : reg('별표 1', '별표1')], ids: l.ids });
      });
      doDirection('post');
    }
    // 자차
    if (data.car) {
      const c = data.car, total = c.cost != null ? c.cost + c.toll : null;
      if (t.privateCarOk) item({ group: '운임', label: '자가용 연료비·통행료', actual: total, pay: total || 0, status: total == null ? 'hold' : 'ok', formula: total == null ? '연비를 입력해야 계산됩니다([증빙서류 취합] 1번 칸)' : `연료비 ${won(c.cost)} + 통행료 ${won(c.toll)}`, basis: [reg('별표 1 비고 4', '별표1-비고4'), qa(21)], ids: c.ids });
      else {
        const k = t.work && t.dest ? Fares.lookup(tables, { kind: 'ktx', date: t.startDate, from: t.work, to: t.dest, cls: G.rail }) : { ok: false, why: '근무지·출장지가 없습니다' };
        const cap = k.ok ? k.amount * 2 : null; if (!k.ok) need(k);
        item({ group: '운임', label: '자가용 이용 (대중교통 운임 기준)', actual: total, pay: cap || 0, status: cap == null ? 'hold' : 'ok', formula: cap == null ? `대중교통 운임 확인 필요 — ${k.why}` : `KTX ${G.rail} ${won(k.amount)} × 왕복`, basis: [reg('별표 1 비고 4', '별표1-비고4'), qa(21)], ids: c.ids });
        add('info', '운임', '자가용 이용은 철도·버스 운임으로 지급하는 것이 원칙입니다. 업무 형편상 부득이했다면 [자가용 부득이한 사유]를 체크하세요(연료비·통행료로 계산).', [reg('별표 1 비고 4', '별표1-비고4'), qa(21)], c.ids);
      }
    }

    // ───────── 일수: 전일출발 · 늦은 복귀 ─────────
    const preLegs = legs.filter(l => l.phase === 'pre' && isDate(l.date)), postLegs = legs.filter(l => l.phase === 'post' && isDate(l.date));
    const firstDay = preLegs.map(l => l.date).sort()[0] || t.startDate, lastDay = postLegs.map(l => l.date).sort().pop() || t.endDate;
    const preDays = N ? Math.max(0, diff(firstDay, t.startDate)) : 0, postDays = N ? Math.max(0, diff(t.endDate, lastDay)) : 0;
    const prev = t.prevDay === 'yes' ? true : t.prevDay === 'no' ? false : t.startTime ? t.startTime < '12:00' : null;
    const extra = t.lateOk ? postDays : 0;
    const daily = t.kind === 'outside' || t.kind === 'edu';
    if (daily && haveEvent) {
      if (preDays && prev === null) add('warn', '일정', `출발일(${firstDay})이 행사 시작일(${t.startDate})보다 빠릅니다. 전일출발은 오전에 시작하는 일정에만 인정되니 행사 시작 시각을 입력하세요.`, [std('1-1')]);
      if (preDays && prev === false) add('warn', '일정', `행사가 ${t.startTime ? t.startTime + '에 시작해' : '오전 시작이 아니어서'} 전일출발(${firstDay}) 요건에 맞지 않습니다. 전날의 일비·식비·숙박비는 제외했습니다.`, [std('1-1'), reg('제4조')]);
      if (preDays > 1) add('warn', '일정', `행사 ${preDays}일 전에 출발했습니다. 전일출발은 하루만 인정되고, 그 앞의 ${preDays - 1}일은 개인 일정으로 보아 제외했습니다. 일찍 이동해 운임이 할증됐다면 할증분은 본인 부담입니다.`, [std('1-1'), reg('제4조'), qa(19)]);
      if (postDays && !t.lateOk) add('warn', '일정', `행사 종료일(${t.endDate}) 뒤 ${postDays}일이 지나 복귀(${lastDay})했습니다. 늘어난 날의 일비·식비·숙박비는 제외했습니다. 업무 형편·결항 등 부득이한 사유면 [복귀 지연 인정]을 체크하세요.`, [reg('제4조'), qa(50)]);
      if (postDays && t.lateOk && !String(t.lateWhy || '').trim()) add('warn', '일정', '복귀 지연을 인정했습니다. 사유(결항 확인서 등)를 적어 두세요.', [reg('제4조')]);
      const lastPost = postLegs.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
      if (lastPost && t.endTime && lastPost.time && lastPost.date === t.endDate && lastPost.time < t.endTime) add('info', '일정', `${lastPost.name}: 행사 종료(${t.endTime}) 전인 ${lastPost.time}에 출발했습니다. 일정을 확인하세요.`, [], lastPost.ids);
    }

    // ───────── 일비 · 식비 ─────────
    const push = (group, label, pay, formula, basis, status) => item({ group, label, actual: null, pay, formula, basis, status: status || 'ok' });
    const carDays = Math.max(0, num(t.carDays) || 0), freeMeals = Math.max(0, num(t.freeMeals) || 0);
    if (t.kind === 'local') {
      const h = num(t.hours), amt = t.officialCar ? 0 : h == null ? 0 : h >= 4 ? R.localOver4h : R.localUnder4h;
      push('일비', '근무지 내 출장 여비', amt, t.officialCar ? '공단 소유 교통수단 이용 → 지급하지 않음' : h == null ? '출장 시간을 입력하세요' : `${h}시간 (4시간 ${h >= 4 ? '이상' : '미만'})`, [reg('제15조①')], !t.officialCar && h == null ? 'hold' : t.officialCar ? 'no' : 'ok');
    } else if (t.kind === 'day') {
      push('일비', '당일출장 일비', t.officialCar ? 0 : R.dayPerDiem * N, t.officialCar ? '공단 소유 교통수단 이용 → 일비 없음' : `${won(R.dayPerDiem)} × ${N}일`, [reg('제15조의2')], t.officialCar ? 'no' : N ? 'ok' : 'hold');
      push('식비', '당일출장 식비', R.dayMeal * N, `${won(R.dayMeal)} × ${N}일`, [reg('제15조의2')], N ? 'ok' : 'hold');
      if (freeMeals) push('식비', '제공받은 식사 감액', -Math.min(R.dayMeal * N, floor10(R.dayMeal / 3) * freeMeals), `식비의 1/3 × ${freeMeals}식`, [qa(41)]);
    } else if (N) {
      const days = N + extra, hold = haveEvent ? 'ok' : 'hold';
      let perDiem = 0;
      if (t.kind === 'edu') {
        const mid = Math.max(0, N - 2), ends = Math.min(N, 2), rate = t.eduStay === 'dorm' ? 0 : 0.5;
        perDiem = R.perDiem * ends + R.perDiem * rate * mid;
        push('일비', '교육출장 일비', perDiem, `등록일·수료일 ${won(R.perDiem)} × ${ends}일${mid ? ` + 그 밖의 교육일 ${rate ? '50%' : '0원'} × ${mid}일` : ''}`, [reg('제16조'), reg('별표 4', '별표4')], hold);
        if (t.eduStay === 'dorm') { const m = num(t.eduMeal); push('식비', '교육출장 식비 (합숙)', m || 0, m == null ? '교육기관이 청구한 식비를 입력하세요' : '교육기관 청구액', [reg('별표 4', '별표4')], m == null ? 'hold' : 'ok'); } else push('식비', '교육출장 식비 (비합숙)', R.meal * N, `${won(R.meal)} × ${N}일`, [reg('별표 4', '별표4'), reg('별표 1', '별표1')], hold);
        if (mid) add('info', '교육', '일비의 그 밖의 교육일은 교육훈련이 있는 날만 해당합니다. 주말 등 교육이 없는 날이 끼어 있으면 행사 기간을 확인하세요.', [reg('별표 4 비고 3', '별표4-비고3')]);
      } else {
        perDiem = R.perDiem * days;
        push('일비', '일비', perDiem, `${won(R.perDiem)} × ${days}일${extra ? ` (복귀 지연 ${extra}일 포함)` : ''}`, [reg('제14조③', '제14조'), reg('별표 1', '별표1')], hold);
        push('식비', '식비', R.meal * days, `${won(R.meal)} × ${days}일${extra ? ` (복귀 지연 ${extra}일 포함)` : ''}`, [reg('제14조⑤', '제14조'), reg('별표 1', '별표1')], hold);
      }
      if (haveEvent && preDays && prev !== false) {
        const d3 = R.prevMode === 'meal' ? R.perDiem : floor10(R.perDiem / 3), m3 = floor10(R.meal / 3), st = prev === null ? 'hold' : 'ok';
        push('일비', '전일출발 추가 일비', st === 'ok' ? d3 : 0, R.prevMode === 'meal' ? `일비 전액 (${t.startTime} 시작)` : `${won(R.perDiem)} × 1/3${t.startTime ? ` (행사 ${t.startTime} 시작)` : ''}`, [std('1-1')], st);
        push('식비', '전일출발 추가 식비', st === 'ok' ? m3 : 0, `${won(R.meal)} × 1/3`, [std('1-1')], st);
      }
      if (carDays) { const n = Math.min(carDays, days); push('일비', '공단 차량 이용일 감액', -Math.round(R.perDiem / 2 * n), `일비의 1/2 × ${n}일`, [reg('제14조③', '제14조'), qa(30)]); }
      if (freeMeals && !(t.kind === 'edu' && t.eduStay === 'dorm')) push('식비', '제공받은 식사 감액', -Math.min(R.meal * days, floor10(R.meal / 3) * freeMeals), `식비의 1/3 × ${freeMeals}식`, [qa(41)]);
      const saved = num(t.mileageSaved);
      if (saved) { const half = Math.round(perDiem * 0.5), lim = Math.floor(saved / 2); push('일비', '항공마일리지 사용 추가 일비', Math.min(half, lim), `일비의 50% ${won(half)}, 절약 운임 ${won(saved)}의 1/2(${won(lim)}) 한도`, [reg('별표 1 비고 1', '별표1-비고1')]); }
    }

    // ───────── 숙박비 ─────────
    const L = data.lodgings;
    if (!daily) {
      if (L.length) { const s = L.reduce((a, x) => a + (x.amount || 0), 0); item({ group: '숙박비', label: '숙박비', actual: s, pay: 0, status: 'no', formula: `${KINDS[t.kind].split(' ')[0]} 출장은 숙박비가 없음`, basis: [reg(t.kind === 'day' ? '제15조의2' : '제15조'), qa(9)], ids: L.flatMap(x => x.ids) }); }
    } else if (N) {
      const winS = preDays && prev && haveEvent ? addDays(t.startDate, -1) : t.startDate, winE = addDays(t.endDate, extra), nights = diff(winS, winE);
      const friend = Math.min(nights, Math.max(0, num(t.friendNights) || 0)), self = Math.min(nights - friend, Math.max(0, num(t.selfNights) || 0)), paid = nights - friend - self;
      if (t.kind === 'edu' && t.eduStay === 'dorm') { const v = num(t.eduLodging); item({ group: '숙박비', label: '교육기관 숙소 (합숙)', actual: v, pay: v || 0, status: v == null ? 'hold' : 'ok', formula: v == null ? '교육기관이 청구한 숙박비를 입력하세요' : '교육기관 청구액', basis: [reg('별표 4', '별표4')] }); } else if (nights || L.length) {
        const D = String(t.dest || '');
        const [cap, capName] = /서울/.test(D) ? [R.capSeoul, '서울특별시'] : isJeju(D) ? [R.capJeju, '제주특별자치도'] : /부산|대구|인천|광주|대전|울산/.test(D) ? [R.capMetro, '광역시'] : [R.capOther, '그 밖의 지역'];
        let claim = 0, hold = false;
        L.forEach(x => {
          const nm = x.name || '숙박';
          if (x.amount == null) { hold = true; add('error', '숙박', `${nm}: 숙박 영수증 금액이 없습니다.`, [reg('제8조②')], x.ids); return; }
          if (isDate(x.checkin) && isDate(x.checkout) && x.nights > 0) {
            const a = x.checkin > winS ? x.checkin : winS, b = x.checkout < winE ? x.checkout : winE, n = Math.max(0, diff(a, b));
            if (n < x.nights) add('warn', '숙박', `${nm}: ${x.nights}박 중 ${x.nights - n}박은 인정되는 출장 기간(${winS}~${winE}) 밖이라 제외했습니다${n ? `(금액은 1박 평균 ${won(Math.round(x.amount / x.nights))}으로 나눔)` : ''}.`, [reg('제14조④', '제14조')], x.ids);
            claim += Math.round(x.amount * n / x.nights);
          } else { hold = true; claim += x.amount; add('warn', '숙박', `${nm}: 숙박일을 알 수 없어 전액을 출장 기간의 숙박으로 보았습니다. 체크인·체크아웃 날짜를 확인하세요.`, [reg('제14조④', '제14조')], x.ids); }
          if (/현금/.test(x.receiptText) && !/카드|승인번호/.test(x.receiptText)) add('warn', '결제', `${nm}: 현금 결제로 보입니다. 숙박비는 카드 결제가 원칙입니다.`, [reg('제8조①'), qa(54)], x.ids);
        });
        const actual = L.reduce((s, x) => s + (x.amount || 0), 0);
        if (L.length) {
          if (!D && !G.lodgingActual) { hold = true; add('warn', '숙박', '출장지를 입력해야 지역별 숙박비 상한을 적용할 수 있습니다.', [reg('별표 1', '별표1')]); }
          const lim = G.lodgingActual ? Infinity : cap * paid, over = Math.floor(lim * (1 + R.lodgingOver));
          const pay = Math.min(claim, t.overOk ? over : lim);
          item({ group: '숙박비', label: `숙박비 (${paid}박)`, actual, pay, status: hold ? 'hold' : pay < actual ? 'cut' : 'ok',
            formula: G.lodgingActual ? '실비' : `${capName} 상한 ${won(cap)} × ${paid}박 = ${won(lim)}${t.overOk ? `, 부득이한 사유로 ${Math.round(R.lodgingOver * 100)}% 추가 → ${won(over)}` : ''} 범위의 실비`, basis: [reg('별표 1', '별표1'), t.overOk ? reg('제14조①', '제14조') : reg('제14조④', '제14조')], ids: L.flatMap(x => x.ids) });
          if (claim > lim) add('warn', '숙박', t.overOk ? `숙박비 ${won(claim)}이 상한 ${won(lim)}을 넘어 추가 지급 기준을 적용했습니다. 1주일 안에 세부 내역이 있는 카드 매출전표로 정산을 신청해야 합니다.${String(t.overWhy || '').trim() ? '' : ' 부득이한 사유를 적어 두세요.'}` : `숙박비 ${won(claim)}이 상한 ${won(lim)}을 ${won(claim - lim)} 넘습니다. 성수기·숙소 부족 등 부득이한 사유가 있으면 상한의 ${Math.round(R.lodgingOver * 100)}%까지 추가할 수 있습니다([숙박비 상한 초과 사유] 체크).`, [reg('제14조①', '제14조'), qa(47)], L.flatMap(x => x.ids));
          if (friend && claim > lim) { add('warn', '숙박', '다른 날 숙박비가 상한 총액을 넘어 친지 숙박 정액은 신청할 수 없습니다.', [qa(56)]); }
        } else if (paid > 0) { item({ group: '숙박비', label: `숙박비 (${paid}박)`, actual: null, pay: 0, status: 'hold', formula: '숙박 증빙 없음', basis: [reg('제8조②')] }); add('warn', '숙박', `출장 ${nights}박 중 ${paid}박의 숙박 증빙이 없습니다. 친지 집·자가 숙박이면 밤 수를 입력하세요.`, [reg('제8조②'), qa(44)]); }
        if (friend && !(L.length && claim > cap * paid && !G.lodgingActual)) push('숙박비', '친지 집 등 숙박 정액', R.friendNight * friend, `${won(R.friendNight)} × ${friend}박`, [qa(44)]);
        if (self) add('info', '숙박', `자가 숙박 ${self}박은 숙박비를 지급하지 않습니다.`, [qa(44)]);
        const got = L.reduce((s, x) => s + (x.nights || 0), 0);
        if (L.length && got && got < paid) add('info', '숙박', `출장 ${paid}박 중 숙박 증빙은 ${got}박입니다. 빠진 숙박이 있는지 확인하세요.`, [reg('제8조②')]);
      }
    }

    // ───────── 정산 기한 ─────────
    if (lastDay && isDate(t.settleDate)) {
      const due = addDays(lastDay > t.endDate ? lastDay : t.endDate, R.settleDays);
      if (t.settleDate > due) add('warn', '정산', `정산 신청일(${t.settleDate})이 기한(${due}, 여행을 마친 다음 날부터 1주일)을 넘었습니다.`, [reg('제8조②')]);
      else add('info', '정산', `정산 신청 기한은 ${due}입니다.`, [reg('제8조②')]);
    }

    const rank = { error: 0, warn: 1, info: 2 };
    findings.sort((a, b) => rank[a.level] - rank[b.level]);
    const G4 = ['운임', '일비', '식비', '숙박비'], first = i => { const k = legs.findIndex(l => (i.ids || []).some(x => l.ids.includes(x))); return k < 0 ? 99 : k; };
    items.sort((a, b) => G4.indexOf(a.group) - G4.indexOf(b.group) || (a.group === '운임' ? first(a) - first(b) : 0));
    const sum = g => items.filter(i => !g || i.group === g).reduce((s, i) => s + (i.pay || 0), 0);
    return { items, findings, dirs, legs, route: R0, missingFares, days: N, firstDay, lastDay, preDays, postDays, prev,
      totals: { all: sum(), fare: sum('운임'), perDiem: sum('일비'), meal: sum('식비'), lodging: sum('숙박비'), cut: items.reduce((s, i) => s + (i.actual != null && i.status !== 'hold' ? Math.max(0, i.actual - i.pay) : 0), 0) },
      holds: items.filter(i => i.status === 'hold').length };
  }

  const api = { DEFAULTS, GRADES, KINDS, fromResult, guessTrip, defaultRoute, suggestKind, check, phaseOf, won };
  if (node) module.exports = api; else global.Verify = api;
})(typeof window !== 'undefined' ? window : globalThis);
