/*
 * [증빙서류 검증] 화면
 *  취합 결과(window.BTD) + 출장 정보 + 기준자료(규정·100문100답·운임표) → Verify.check 결과 표시, 규정에 묻기(Rag)
 *  기준자료는 이 PC의 브라우저(IndexedDB)에 보관하고, 폴더의 rules/rules-data.json 이 있으면 자동으로 가져온다
 */
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = Verify.won;
  const AIRLINES = ['대한항공', '아시아나항공', '제주항공', '진에어', '티웨이항공', '에어부산', '에어서울', '이스타항공', '에어로케이', '에어프레미아', '파라타항공'];
  const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가: 이번 세션만 */ } } };

  const S = { docs: { reg: null, qa: null }, fares: [], drafts: [], rates: ls.get('btd.rates') || {}, index: null, data: null, res: null, legSet: {}, touched: new Set(), askSeq: 0, opinion: null };

  // ───────────────────────── 메뉴 ─────────────────────────
  function show() {
    const v = location.hash === '#verify' ? 'verify' : 'collect';
    $('#view-collect').hidden = v !== 'collect'; $('#view-verify').hidden = v !== 'verify';
    $$('.menu a').forEach(a => { const on = a.dataset.view === v; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $$('.sub[data-for]').forEach(p => { p.hidden = p.dataset.for !== v; });
    if (v === 'verify') refresh();
  }
  window.addEventListener('hashchange', () => { show(); window.scrollTo(0, 0); });

  // ───────────────────────── 기준자료: 규정 · 100문100답 ─────────────────────────
  function refMsg(t, cls) { const el = $('#v-ref-msg'); el.textContent = t || ''; el.className = 'hint' + (cls ? ' ' + cls : ''); }
  function rebuildIndex() { S.index = Rag.buildIndex([...((S.docs.reg || {}).chunks || []), ...Rag.STD_CHUNKS, ...((S.docs.qa || {}).chunks || [])]); }
  async function readRef(src, file) {
    const buf = await file.arrayBuffer(), hwpx = /\.hwpx$/i.test(file.name);
    const lines = hwpx ? null : await RefDocs.pdfLines(buf), text = hwpx ? await RefDocs.hwpxText(buf) : lines.map(l => l.text).join('\n');
    if (text.replace(/\s/g, '').length < 200) throw new Error('글자를 읽지 못했습니다. 스캔본이 아닌 글자가 있는 파일(HWPX·PDF)을 올려 주세요');
    let chunks = src === 'reg' ? Rag.chunkRegulation(text) : lines ? Rag.chunkQA(lines) : [];
    if (src === 'reg' && chunks.filter(c => /조/.test(c.ref)).length < 5) throw new Error("'제1조(목적)' 같은 조문을 찾지 못했습니다. 여비규정 파일이 맞는지 확인하세요");
    if (src === 'qa' && chunks.filter(c => /^qa:\d/.test(c.id)).length < 10) chunks = Rag.chunkPlain(text, 'qa', '100문100답');
    return { name: file.name, chunks, at: Date.now() };
  }
  $$('input[data-doc]').forEach(inp => inp.addEventListener('change', async () => {
    const f = inp.files[0], src = inp.dataset.doc; inp.value = '';
    if (!f) return;
    refMsg(`${f.name} 읽는 중…`);
    try {
      S.docs[src] = await readRef(src, f);
      await RefDocs.store.set('docs', S.docs);
      rebuildIndex(); renderRef(); refresh();
      refMsg(`${f.name}: ${S.docs[src].chunks.length}개 ${src === 'reg' ? '조문·별표 항목' : '문답·해설'}으로 나눠 등록했습니다.`, 'ok');
    } catch (e) { console.error(e); refMsg(`${f.name}: ${e.message || e}`, 'err'); }
  }));
  // 등록한 규정의 별표 1에 지급 기준 금액이 그대로 있는지 (규정이 개정됐는데 금액 설정이 옛것인 경우를 잡음)
  function rateMismatch() {
    const t1 = ((S.docs.reg || {}).chunks || []).find(c => c.id === 'reg:별표1');
    if (!t1) return [];
    const R = rates(), has = n => t1.text.includes(Number(n).toLocaleString('en-US'));
    return [['일비', R.perDiem], ['식비', R.meal], ['숙박비 상한(서울)', R.capSeoul], ['숙박비 상한(광역시)', R.capMetro], ['숙박비 상한(제주)', R.capJeju], ['숙박비 상한(그 밖)', R.capOther]].filter(([, n]) => !has(n));
  }
  function renderRef() {
    for (const k of ['reg', 'qa']) {
      const d = S.docs[k], el = $(`#v-${k}-state`);
      el.textContent = d ? `등록됨 · ${d.name} · ${d.chunks.length}개 항목` : '등록되지 않음'; el.className = d ? 'ok' : '';
    }
    const need = [!S.docs.reg && '여비규정', !S.docs.qa && '100문100답', !S.fares.some(f => f.kind === 'air') && '항공운임표', !S.fares.some(f => f.kind === 'ktx') && 'KTX 운임표'].filter(Boolean);
    const b = $('#v-ref-badge');
    b.textContent = need.length ? `등록 필요: ${need.join(', ')}` : `규정 · 100문100답 · 운임표 ${S.fares.length}건 등록됨`; b.className = need.length ? 'warn' : '';
    const mm = rateMismatch();
    if (mm.length) refMsg(`지급 기준 금액이 등록한 여비규정 별표 1과 다릅니다: ${mm.map(([n, v]) => `${n} ${won(v)}`).join(', ')}. 아래 '지급 기준 금액'을 규정에 맞게 고치세요.`, 'err');
    renderFares();
  }

  // ───────────────────────── 지급 기준 금액 ─────────────────────────
  const rates = () => Object.assign({}, Verify.DEFAULTS, S.rates);
  const RATE_FIELDS = [['perDiem', '일비 (1일)'], ['meal', '식비 (1일)'], ['capSeoul', '숙박 상한 · 서울'], ['capMetro', '숙박 상한 · 광역시'], ['capJeju', '숙박 상한 · 제주'], ['capOther', '숙박 상한 · 그 밖'],
    ['dayPerDiem', '당일출장 일비'], ['dayMeal', '당일출장 식비'], ['localOver4h', '근무지 내 4시간 이상'], ['localUnder4h', '근무지 내 4시간 미만'], ['friendNight', '친지 숙박 정액 (1박)']];
  function renderRates() {
    const R = rates();
    $('#v-rates').innerHTML = RATE_FIELDS.map(([k, l]) => `<label>${l}<input name="${k}" type="number" min="0" step="10" value="${R[k]}"></label>`).join('') +
      `<label>전일출발 추가액<select name="prevMode"><option value="both"${R.prevMode === 'both' ? ' selected' : ''}>일비·식비 각각의 1/3</option><option value="meal"${R.prevMode === 'meal' ? ' selected' : ''}>일비 전액 + 식비 1/3</option></select></label>
      <label>&nbsp;<button type="button" id="v-rates-reset">기본값으로</button></label>`;
  }
  $('#v-rates').addEventListener('change', e => { const n = e.target.name; if (!n) return; S.rates[n] = n === 'prevMode' ? e.target.value : (+e.target.value || 0); ls.set('btd.rates', S.rates); refMsg(''); renderRef(); refresh(); });
  $('#v-rates').addEventListener('click', e => { if (e.target.id === 'v-rates-reset') { S.rates = {}; ls.set('btd.rates', {}); renderRates(); refMsg(''); renderRef(); refresh(); } });

  // ───────────────────────── 운임표 ─────────────────────────
  const fareId = f => [f.kind, f.kind === 'air' ? f.airline : 'KTX', f.month].join('|');
  const fareTitle = f => f.kind === 'ktx' ? `KTX 운임표${f.month ? ' ' + f.month : ''}` : `${f.airline || '항공사?'} ${f.month || '월?'}`;
  const saveFares = () => RefDocs.store.set('fares', S.fares);
  const blank = o => Object.assign({ kind: 'air', airline: '', month: '', rows: [], fuel: 0, airport: 0, weekend: '금토일', peak: '', notes: [], name: '직접 입력', key: Math.random().toString(36).slice(2) }, o);
  $('#v-fare-file').addEventListener('change', async e => {
    const list = [...e.target.files]; e.target.value = '';
    for (const f of list) {
      refMsg(`${f.name} 읽는 중…`);
      try {
        let input = '';
        if (/\.pdf$/i.test(f.name)) { input = await RefDocs.pdfLines(await f.arrayBuffer()); if (input.map(l => l.text).join('').length < 30) input = ''; }
        if (!input) { // 스캔 PDF·이미지: 취합과 같은 글자 인식
          const doc = { file: f, name: f.name, ext: f.name.split('.').pop().toLowerCase() };
          input = await Ingest.ingest(doc, m => refMsg(`${f.name}: ${m}`));
        }
        S.drafts.push(blank(Object.assign(Fares.parse(input, f.name), { name: f.name })));
        refMsg('운임표를 읽었습니다. 아래 금액을 원본과 맞춰 본 뒤 [확인하고 저장]을 누르세요.', 'ok');
      } catch (err) { console.error(err); refMsg(`${f.name}: ${err.message || err}`, 'err'); }
      renderFares();
    }
  });
  $('#v-fare-paste').addEventListener('click', () => { S.drafts.push(blank({ paste: true, rows: [{ a: '제주', b: '김포', season: '주중', cls: '일반석', amount: '', total: true }] })); renderFares(); });
  const opt = (list, v) => list.map(x => { const [k, l] = Array.isArray(x) ? x : [x, x || '?']; return `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
  function draftHtml(d) {
    const air = d.kind === 'air';
    return `<div class="fare-edit" data-key="${d.key}"><b>${esc(d.name)}</b>
      ${d.notes.length ? `<ul class="notes">${d.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      ${d.paste ? `<textarea rows="4" data-f="pasteText" placeholder="항공사 홈페이지나 PDF의 운임표를 복사해 여기에 붙여넣으면 아래 표로 바꿉니다" aria-label="운임표 붙여넣기">${esc(d.pasteText || '')}</textarea><div class="row-acts"><button type="button" data-act="parse">붙여넣은 표 읽기</button></div>` : ''}
      <div class="grid-form">
        <label>종류<select data-f="kind">${opt([['air', '항공운임표'], ['ktx', 'KTX 운임표']], d.kind)}</select></label>
        ${air ? `<label>항공사<select data-f="airline">${opt([['', '고르세요'], ...AIRLINES], d.airline)}</select></label>` : ''}
        <label>${air ? '적용 월 (탑승월)' : '시행 월 (선택)'}<input type="month" data-f="month" value="${esc(d.month)}"></label>
        ${air ? `<label>유류할증료(원)<input type="number" data-f="fuel" min="0" value="${d.fuel || ''}"></label><label>공항시설사용료(원)<input type="number" data-f="airport" min="0" value="${d.airport || ''}"></label>
        <label>주말 요일<input data-f="weekend" value="${esc(d.weekend)}"></label><label>성수기 기간<input data-f="peak" value="${esc(d.peak)}" placeholder="2026-12-24~2027-01-03"></label>` : ''}
      </div>
      <div class="table-scroll"><table class="tbl"><thead><tr><th>구간</th><th></th><th>구분</th><th>등급</th><th class="num">금액</th><th>금액 종류</th><th></th></tr></thead><tbody>
      ${d.rows.map((r, i) => `<tr data-i="${i}"><td><input data-r="a" value="${esc(r.a)}" aria-label="출발지"></td><td><input data-r="b" value="${esc(r.b)}" aria-label="도착지"></td>
        <td><select data-r="season" aria-label="구분">${opt([['', '고르세요'], ...Fares.SEASONS], r.season)}</select></td><td><select data-r="cls" aria-label="등급">${opt(air ? ['일반석', '비즈니스'] : ['일반실', '특실'], r.cls)}</select></td>
        <td><input type="number" data-r="amount" min="0" value="${r.amount}" aria-label="금액"></td><td>${air ? `<select data-r="total" aria-label="금액 종류">${opt([['1', '총액'], ['', '운임만']], r.total ? '1' : '')}</select>` : '총액'}</td><td><button type="button" data-act="rmrow" title="이 줄 삭제">×</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="row-acts"><button type="button" data-act="addrow">+ 구간 추가</button><button type="button" class="primary" data-act="save">확인하고 저장</button><button type="button" class="ghost" data-act="cancel">취소</button></div></div>`;
  }
  function renderFares() {
    $('#v-fare-drafts').innerHTML = S.drafts.map(draftHtml).join('');
    const list = S.fares.slice().sort((a, b) => b.month.localeCompare(a.month) || fareTitle(a).localeCompare(fareTitle(b)));
    $('#v-fare-list').innerHTML = list.length ? `<table class="tbl"><thead><tr><th>운임표</th><th>구간 수</th><th>출처</th><th></th></tr></thead><tbody>${list.map(f => `<tr data-id="${esc(f.id)}"><td><b>${esc(fareTitle(f))}</b></td><td>${new Set(f.rows.map(r => [r.a, r.b].sort().join())).size}</td><td class="sub">${esc(f.name)}</td><td class="num"><button type="button" data-act="edit">보기·고치기</button> <button type="button" data-act="del">삭제</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="hint">등록된 운임표가 없습니다. 항공사 홈페이지의 월별 국내선 운임표를 PDF로 저장해 올리세요.</p>';
  }
  $('#v-fare-drafts').addEventListener('change', e => {
    const d = S.drafts.find(x => x.key === (e.target.closest('.fare-edit') || { dataset: {} }).dataset.key); if (!d) return;
    const { f, r } = e.target.dataset, v = e.target.value;
    if (f) { d[f] = /^(fuel|airport)$/.test(f) ? +v || 0 : v; if (f === 'kind') { d.rows.forEach(x => { x.cls = v === 'ktx' ? '일반실' : '일반석'; x.season = v === 'ktx' ? '기본' : x.season; x.total = v === 'ktx' || x.total; }); renderFares(); } }
    if (r) d.rows[+e.target.closest('tr').dataset.i][r] = r === 'amount' ? +v || 0 : r === 'total' ? !!v : v.trim();
  });
  $('#v-fare-drafts').addEventListener('click', async e => {
    const act = e.target.dataset.act, d = act && S.drafts.find(x => x.key === e.target.closest('.fare-edit').dataset.key); if (!d) return;
    if (act === 'rmrow') d.rows.splice(+e.target.closest('tr').dataset.i, 1);
    if (act === 'addrow') { const l = d.rows[d.rows.length - 1] || {}; d.rows.push({ a: l.a || '', b: '', season: d.kind === 'ktx' ? '기본' : '주중', cls: d.kind === 'ktx' ? '일반실' : '일반석', amount: '', total: d.kind === 'ktx' || l.total !== false }); }
    if (act === 'parse') { const p = Fares.parse($('textarea', e.target.closest('.fare-edit')).value, ''); Object.assign(d, p, { airline: p.airline || d.airline, month: p.month || d.month, paste: !p.rows.length }); }
    if (act === 'cancel') S.drafts.splice(S.drafts.indexOf(d), 1);
    if (act === 'save') {
      const rows = d.rows.filter(r => r.a && r.b && +r.amount > 0), bad = d.kind === 'air' && (!d.airline ? '항공사를 고르세요.' : !/^\d{4}-\d{2}$/.test(d.month) ? '적용 월을 입력하세요.' : rows.some(r => !r.season) ? '구분(주중·주말·성수기)이 비어 있는 줄이 있습니다.' : '');
      if (bad || !rows.length) { alert(bad || '구간과 금액이 있는 줄이 없습니다.'); return; }
      const f = { kind: d.kind, airline: d.kind === 'air' ? d.airline : '', month: d.month || '', rows: rows.map(({ a, b, season, cls, amount, total }) => ({ a, b, season, cls, amount: +amount, total: !!total })), fuel: d.fuel, airport: d.airport, weekend: d.weekend || '금토일', peak: d.peak, name: d.name, savedAt: Date.now() };
      f.id = fareId(f);
      const old = S.fares.find(x => x.id === f.id);
      if (old && d.editing !== f.id && !confirm(`${fareTitle(f)} 운임표가 이미 있습니다. 새 표로 바꿀까요?`)) return;
      S.fares = S.fares.filter(x => x.id !== f.id && x.id !== d.editing).concat(f); S.drafts.splice(S.drafts.indexOf(d), 1);
      await saveFares(); refMsg(`${fareTitle(f)} 운임표를 저장했습니다.`, 'ok'); renderRef(); refresh(); return;
    }
    renderFares();
  });
  $('#v-fare-list').addEventListener('click', async e => {
    const act = e.target.dataset.act, f = act && S.fares.find(x => x.id === e.target.closest('tr').dataset.id); if (!f) return;
    if (act === 'edit' && !S.drafts.some(d => d.editing === f.id)) { S.drafts.push(blank(Object.assign(JSON.parse(JSON.stringify(f)), { editing: f.id, notes: [] }))); renderFares(); }
    if (act === 'del' && confirm(`${fareTitle(f)} 운임표를 삭제할까요?`)) { S.fares = S.fares.filter(x => x !== f); await saveFares(); renderRef(); refresh(); }
  });

  // ───────────────────────── 내보내기 · 가져오기 ─────────────────────────
  $('#v-export').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'btd-rules', version: 1, at: Date.now(), docs: S.docs, fares: S.fares, rates: S.rates })], { type: 'application/json' }));
    a.download = 'rules-data.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  const okChunks = d => d && Array.isArray(d.chunks) && d.chunks.every(c => c && typeof c.id === 'string' && typeof c.text === 'string' && Rag.SRC[c.src]);
  const okFare = f => f && (f.kind === 'air' || f.kind === 'ktx') && Array.isArray(f.rows) && typeof f.month === 'string';
  // 더 새로운 것만 반영 → 이 PC에서 고친 내용이 옛 배포 파일로 덮이지 않음
  async function merge(j) {
    if (!j || j.type !== 'btd-rules') throw new Error('기준자료 파일(rules-data.json)이 아닙니다');
    let n = 0;
    for (const k of ['reg', 'qa']) { const d = (j.docs || {})[k]; if (okChunks(d) && (!S.docs[k] || d.at > S.docs[k].at)) { S.docs[k] = d; n++; } }
    (j.fares || []).filter(okFare).forEach(f => { f.id = fareId(f); const old = S.fares.find(x => x.id === f.id); if (!old || f.savedAt > old.savedAt) { S.fares = S.fares.filter(x => x !== old).concat(f); n++; } });
    if (j.rates && !Object.keys(S.rates).length && Object.keys(j.rates).length) { for (const k in j.rates) if (k in Verify.DEFAULTS) S.rates[k] = k === 'prevMode' ? (j.rates[k] === 'meal' ? 'meal' : 'both') : +j.rates[k] || 0; ls.set('btd.rates', S.rates); n++; }
    if (n) { await RefDocs.store.set('docs', S.docs); await saveFares(); rebuildIndex(); renderRates(); renderRef(); refresh(); }
    return n;
  }
  $('#v-import').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { const n = await merge(JSON.parse(await f.text())); refMsg(n ? `기준자료 ${n}건을 가져왔습니다.` : '이미 같거나 더 새로운 자료가 있어 바뀐 것이 없습니다.', 'ok'); } catch (err) { refMsg(`${f.name}: ${err instanceof SyntaxError ? '파일 내용을 읽을 수 없습니다' : err.message}`, 'err'); }
  });

  // ───────────────────────── 출장 정보 ─────────────────────────
  const form = $('#v-trip'), el = form.elements;
  el.kind.innerHTML = opt(Object.entries(Verify.KINDS), 'outside');
  el.grade.innerHTML = opt(Object.entries(Verify.GRADES).map(([k, g]) => [k, g.label]), 'staff');
  const me = ls.get('btd.me') || {}; el.work.value = me.work || '제주'; el.grade.value = Verify.GRADES[me.grade] ? me.grade : 'staff';
  const d0 = new Date(); el.settleDate.value = [d0.getFullYear(), d0.getMonth() + 1, d0.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const readTrip = () => Object.fromEntries([...el].filter(x => x.name).map(x => [x.name, x.type === 'checkbox' ? x.checked : x.value.trim()]));
  function autofill() {
    const g = Verify.guessTrip(S.data, el.work.value.trim());
    for (const k of ['startDate', 'startTime', 'endDate', 'endTime', 'dest']) if (!S.touched.has(k)) el[k].value = g[k] || '';
    if (!S.touched.has('route')) el.route.value = Verify.defaultRoute(el.work.value.trim(), el.dest.value.trim());
    if (!S.touched.has('kind')) el.kind.value = Verify.suggestKind(el.work.value, el.dest.value);
    $$('[data-kind]', form).forEach(x => { x.hidden = !x.dataset.kind.split(' ').includes(el.kind.value); });
    $('#v-car-ok').hidden = !(S.data && S.data.car);
  }
  // 서류를 모두 지우면(다음 출장) 이전 출장의 입력값도 비운다. 근무지·직위·정산일은 유지
  function resetTrip() {
    if (!S.touched.size && !Object.keys(S.legSet).length) return;
    const keep = { work: el.work.value, grade: el.grade.value, settleDate: el.settleDate.value };
    form.reset(); Object.keys(keep).forEach(k => { el[k].value = keep[k]; });
    S.touched.clear(); S.legSet = {}; S.basePre = S.basePost = ''; S.opinion = null; $('#v-opinion').innerHTML = '';
  }
  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('change', e => {
    const n = e.target.name; if (!n) return;
    S.touched.add(n);
    if ((n === 'dest' || n === 'route') && !e.target.value.trim()) S.touched.delete(n); // 지우면 다시 자동으로
    if (n === 'work' || n === 'grade') ls.set('btd.me', { work: el.work.value.trim(), grade: el.grade.value });
    refresh();
  });

  // ───────────────────────── 교통 구간 ─────────────────────────
  const PHASE = { pre: '행사 이전', mid: '행사 중', post: '행사 이후' };
  const CLS = [['normal', '정상경로'], ['biz', '업무상 경유'], ['personal', '개인사유(순로이탈)']];
  function renderLegs(r) {
    if (!r.legs.length) { $('#v-legs').innerHTML = '<p class="hint">취합된 교통 구간이 없습니다.</p>'; return; }
    const order = { pre: 0, mid: 1, post: 2 };
    $('#v-legs').innerHTML = `<table class="tbl"><thead><tr><th>시기</th><th>일시</th><th>구간</th><th>교통편</th><th class="num">영수증 금액</th><th>구분</th><th>사유</th></tr></thead><tbody>${r.legs.slice().sort((a, b) => order[a.phase] - order[b.phase]).map(l => {
      const c = l.cls === 'ask' ? '' : l.cls || 'normal';
      return `<tr data-id="${esc(l.id)}" class="${l.cls === 'ask' ? 'need' : ''}"><td>${PHASE[l.phase]}</td><td>${esc(l.date || '날짜 미상')} ${esc(l.time || '')}</td><td><b>${esc(l.from || '?')} → ${esc(l.to || '?')}</b></td><td class="sub">${esc([l.airline, l.vehicleNo].filter(Boolean).join(' ') || Analyze.MODE_LABEL[l.mode] || '')}</td>
      <td><input type="number" min="0" data-k="fare" value="${l.fare == null ? '' : l.fare}" placeholder="금액 없음" aria-label="${esc(l.name)} 금액"></td><td><select data-k="cls" aria-label="${esc(l.name)} 구분">${l.cls === 'ask' ? '<option value="" selected>고르세요</option>' : ''}${opt(CLS, c)}</select></td>
      <td><input data-k="why" value="${esc(l.why)}" placeholder="${l.cls === 'biz' ? '경유 사유를 적으세요' : ''}" aria-label="${esc(l.name)} 사유"></td></tr>`; }).join('')}</tbody></table>
      ${r.dirs.filter(d => d.kind === 'cap').map(d => { const k = d.phase === 'pre' ? 'basePre' : 'basePost'; return `<p class="hint">${esc(d.title)} 기준금액: <b>${d.base == null ? '확인 불가' : won(d.base)}</b> ${d.base == null ? '' : `(${esc(d.parts.map(p => p.label).join(' + '))})`} · 직접 입력 <input type="number" min="0" data-base="${k}" value="${esc(S[k] || '')}" style="width:120px" aria-label="${esc(d.title)} 기준금액 직접 입력"></p>`; }).join('')}`;
  }
  $('#v-legs').addEventListener('change', e => {
    const b = e.target.dataset.base, k = e.target.dataset.k;
    if (b) { S[b] = e.target.value; refresh(); return; }
    if (!k) return;
    const id = e.target.closest('tr').dataset.id; (S.legSet[id] = S.legSet[id] || {})[k] = e.target.value; refresh();
  });

  // ───────────────────────── 결과 ─────────────────────────
  const cites = list => list.length ? `<span class="cites">${list.map(b => `<button type="button" class="cite ${b.src}" data-ref="${esc(b.id)}">${esc(b.label)}</button>`).join('')}</span>` : '';
  const LV = { error: ['err', '보완 필요'], warn: ['warn', '확인 필요'], info: ['info', '참고'] };
  const ST = { ok: ['ok', '인정'], cut: ['warn', '일부 인정'], no: ['err', '불인정'], hold: ['warn', '확인 필요'] };
  function renderReport(r, trip) {
    const T = r.totals;
    $('#v-print-head').textContent = `${Verify.KINDS[trip.kind]} · ${Verify.GRADES[trip.grade].label} · ${trip.work} → ${trip.dest || '?'} · 행사 ${trip.startDate} ${trip.startTime} ~ ${trip.endDate} ${trip.endTime} · 정상경로 ${r.route.join('→')}`;
    $('#v-summary').innerHTML = `<div class="kpis"><div class="${r.holds ? 'mid' : 'good'}"><b>${won(T.all)}</b><span>지급 가능액${r.holds ? ` · 확인 필요 ${r.holds}건 (바뀔 수 있음)` : ''}</span></div>
      <div><b>${won(T.fare)}</b><span>운임</span></div><div><b>${won(T.perDiem)}</b><span>일비</span></div><div><b>${won(T.meal)}</b><span>식비</span></div><div><b>${won(T.lodging)}</b><span>숙박비</span></div>
      ${T.cut ? `<div class="mid"><b>${won(T.cut)}</b><span>영수증 중 인정되지 않는 금액</span></div>` : ''}</div>`;
    $('#v-missing').innerHTML = r.missingFares.length ? `<p class="missing">필요한 운임표: <b>${r.missingFares.map(m => m.kind === 'ktx' ? 'KTX 운임표' : `${esc(m.airline)} ${esc(m.month)}`).join(', ')}</b> — 위 <a href="#verify" data-open-ref>기준자료</a>에서 등록하면 다시 계산합니다.</p>` : '';
    $('#v-findings').innerHTML = r.findings.length ? `<h3>검증 의견</h3><ul class="issues">${r.findings.map(f => `<li class="${LV[f.level][0]}"><span class="lv">${LV[f.level][1]}</span><span class="area">${esc(f.area)}</span><span class="msg"><span>${esc(f.msg)}${f.ids.length ? ` <a href="#verify" data-doc-open="${esc(f.ids[0])}" class="no-print">서류 보기</a>` : ''}</span>${cites(f.basis)}</span></li>`).join('')}</ul>` : '<p class="allgood">규정에 어긋나는 항목이 없습니다.</p>';
    let g = '';
    $('#v-items').innerHTML = `<table class="tbl"><thead><tr><th>항목</th><th>계산 · 근거</th><th class="num">영수증</th><th class="num">지급 가능</th><th>판정</th></tr></thead><tbody>${r.items.map(i => {
      const h = i.group !== g ? `<tr class="grp"><td colspan="5">${esc(g = i.group)}</td></tr>` : '';
      return `${h}<tr><td>${esc(i.label)}</td><td class="sub">${esc(i.formula)}<br>${cites(i.basis)}</td><td class="num">${i.actual == null ? '-' : won(i.actual)}</td><td class="num"><b>${won(i.pay)}</b></td><td><span class="tag ${ST[i.status][0]}">${ST[i.status][1]}</span></td></tr>`; }).join('')}
      <tr class="total"><td colspan="3">합계</td><td class="num">${won(T.all)}</td><td></td></tr></tbody></table>`;
  }
  function openRef(id) {
    const c = S.index && S.index.byId.get(id), src = id.split(':')[0], lab = Rag.SRC[src] ? Rag.SRC[src].label : '';
    $('#ref-dlg .body').innerHTML = c ? `<h3>${esc(lab)} ${esc(c.ref)}${c.title && src !== 'reg' ? ` · ${esc(c.title)}` : ''}</h3>${src === 'qa' ? '<p class="hint">국가공무원 대상 해설입니다. 일비·식비·숙박비 금액과 상한은 기관 여비규정이 우선합니다.</p>' : src === 'std' ? '<p class="hint">여비규정에 직접 적혀 있지 않아 따로 정한 검증 기준입니다.</p>' : ''}<pre>${esc(c.text)}</pre>${c.rule ? `<p class="hint">관련 규정: ${esc(c.rule)}</p>` : ''}`
      : `<h3>${esc(lab)} ${esc(id.split(':')[1])}</h3><p>${esc(lab)} 파일을 [기준자료]에 등록하면 원문을 볼 수 있습니다.</p>`;
    $('#ref-dlg').showModal();
  }
  $('#ref-dlg').addEventListener('click', e => { if (e.target.id === 'ref-dlg' || e.target.classList.contains('close')) $('#ref-dlg').close(); });
  $('#view-verify').addEventListener('click', e => {
    const t = e.target.closest('[data-ref],[data-doc-open],[data-open-ref]'); if (!t) return;
    e.preventDefault();
    if (t.dataset.ref) openRef(t.dataset.ref); else if (t.dataset.docOpen) BTD.openDoc(t.dataset.docOpen); else { $('#v-ref').open = true; $('#v-ref').scrollIntoView({ behavior: 'smooth' }); }
  });
  $('#v-print').addEventListener('click', () => window.print());

  function refresh() {
    if ($('#view-verify').hidden) return;
    const llm = BTD.llm();
    $('#v-ask-mode').textContent = llm ? `AI(${llm.model})가 찾은 조문만 근거로 답합니다. 답과 함께 표시되는 원문을 꼭 확인하세요.` : 'AI가 연결되어 있지 않아 관련 조문 원문을 찾아 보여줍니다. AI는 [증빙서류 취합]의 ' + (window.BTD_HOST ? 'AI 판독' : '로컬 LLM 연결') + '에서 켤 수 있습니다.';
    S.data = Verify.fromResult(BTD.result);
    $('#v-main').hidden = !S.data; $('#v-empty').hidden = !!S.data;
    renderSamples();
    if (!S.data) { resetTrip(); return; }
    autofill();
    const trip = readTrip(); trip.basePre = S.basePre; trip.basePost = S.basePost;
    S.trip = trip;
    S.res = Verify.check(S.data, trip, S.legSet, S.fares, S.rates);
    if (BTD.pending) S.res.findings.unshift({ level: 'warn', area: '증빙', msg: `아직 ${BTD.pending}개 파일을 읽는 중입니다. 끝나면 결과가 바뀝니다.`, basis: [], ids: [] });
    renderLegs(S.res); renderReport(S.res, trip);
    $('#v-ai').hidden = !llm;
    // 입력이 바뀌면 이전 AI 의견은 지운다
    const sig = JSON.stringify([trip, S.legSet, S.res.items, S.res.findings]);
    if (S.opinion && S.opinion.sig !== sig) { S.opinion = null; $('#v-opinion').innerHTML = ''; }
    S.sig = sig;
  }
  let timer = null;
  document.addEventListener('btd:update', () => { clearTimeout(timer); timer = setTimeout(refresh, 100); });

  // ───────────────────────── 규정에 묻기 ─────────────────────────
  // 답에 나온 금액이 근거에 없는 숫자면 알린다 (작은 모델이 금액을 지어내는 경우)
  function strangeAmounts(text, context) {
    const n = s => (String(s).match(/\d[\d,.]*\s*만?\s*\d*[천]?\s*원/g) || []).map(x => { const m = /([\d,.]+)\s*(만)?/.exec(x); return Math.round(parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1e4 : 1)); });
    const ok = new Set(n(context).concat((String(context).match(/\d{1,3}(?:,\d{3})+/g) || []).map(x => +x.replace(/,/g, ''))));
    return [...new Set(n(text))].filter(v => v >= 100 && !ok.has(v));
  }
  function renderSamples() {
    const r = S.res, q = ['친척 집에서 숙박하면 숙박비를 받을 수 있나요?', '출장 정산은 언제까지 신청해야 하나요?', '식사를 제공받으면 식비가 줄어드나요?'];
    if (r && S.data) { if (r.dirs.some(d => d.kind === 'cap')) q.unshift('근무지가 아닌 곳에서 출발하면 운임은 어디까지 지급되나요?'); if (r.postDays) q.unshift('기상 악화로 하루 늦게 돌아오면 여비를 더 받을 수 있나요?'); if (S.data.car) q.unshift('자가용을 이용하면 연료비를 받을 수 있나요?'); }
    $('#v-samples').innerHTML = q.slice(0, 5).map(x => `<button type="button">${esc(x)}</button>`).join('');
  }
  $('#v-samples').addEventListener('click', e => { if (e.target.tagName === 'BUTTON') { $('#v-ask').elements.q.value = e.target.textContent; $('#v-ask').requestSubmit(); } });
  const quote = c => `<div class="quote"><b>${esc(Rag.SRC[c.src].label)} ${esc(c.ref)}${c.title ? ` (${esc(c.title)})` : ''}</b>${esc(c.text.length > 700 ? c.text.slice(0, 700) + '…' : c.text)}${c.text.length > 700 ? `<br><button type="button" class="cite ${c.src}" data-ref="${esc(c.id)}">전체 보기</button>` : ''}</div>`;
  $('#v-ask').addEventListener('submit', async e => {
    e.preventDefault();
    const q = e.target.elements.q.value.trim(), out = $('#v-answer'); if (!q) return;
    const my = ++S.askSeq, llm = BTD.llm();
    out.innerHTML = llm ? '<p class="hint">규정을 찾아 답을 정리하는 중입니다…</p>' : '';
    let a, err = '';
    try { a = await Rag.ask(S.index, q, llm && LLM, llm); } catch (x) { console.error(x); err = x.message || String(x); a = await Rag.ask(S.index, q); }
    if (my !== S.askSeq) return;
    const others = [...a.hits.reg, ...a.hits.qa].map(h => h.chunk).filter(c => !a.cites.includes(c));
    const odd = a.answer ? strangeAmounts(a.answer, a.cites.map(c => c.text).join('\n') + q) : [];
    const from = a.from === 'reg' ? ['', '여비규정·운영기준에서 확인'] : a.from === 'qa' ? ['qa', '여비규정에서 확인되지 않아 100문100답을 참고함'] : a.from === 'search' ? ['', '관련 조문 원문 — 여비규정을 먼저 보고, 거기에 없는 내용은 100문100답을 참고하세요'] : ['none', S.docs.reg || S.docs.qa ? '기준 문서에서 답을 확인하지 못했습니다' : '기준 문서가 등록되지 않았습니다'];
    out.innerHTML = `<div class="answer">${err ? `<p class="hint">AI 답변에 실패해 조문만 보여줍니다: ${esc(err)}</p>` : ''}${!S.docs.reg ? '<p class="hint">여비규정이 등록되지 않아 규정 조문은 찾지 못합니다. [기준자료]에서 등록하세요.</p>' : ''}
      <span class="from ${from[0]}">${from[1]}</span>${a.answer ? `<p>${esc(a.answer)}</p>` : ''}${odd.length ? `<p class="hint" style="color:var(--err)">근거에 없는 금액(${odd.map(won).join(', ')})이 답에 있습니다. 원문을 확인하세요.</p>` : ''}
      ${a.cites.map(quote).join('')}${a.cites.some(c => c.src === 'qa') ? '<p class="hint">100문100답은 국가공무원 기준입니다. 금액과 상한은 기관 여비규정 별표 1이 우선합니다.</p>' : ''}
      ${others.length ? `<details><summary>함께 찾은 조문 ${others.length}개</summary>${others.map(quote).join('')}</details>` : ''}</div>`;
  });

  // ───────────────────────── AI 검토 의견 ─────────────────────────
  const OPINION_SCHEMA = { type: 'object', properties: { summary: { type: 'string' }, points: { type: 'array', items: { type: 'object', properties: { msg: { type: 'string' }, cites: { type: 'array', items: { type: 'string' } } }, required: ['msg', 'cites'] } } }, required: ['summary', 'points'] };
  $('#v-ai').addEventListener('click', async e => {
    const llm = BTD.llm(), r = S.res, btn = e.currentTarget, out = $('#v-opinion'); if (!llm || !r) return;
    btn.disabled = true; out.innerHTML = '<p class="ai-line run">AI가 검증 결과와 조문을 검토하는 중입니다…</p>';
    const sig = S.sig;
    try {
      const why = r.legs.map(l => l.why).concat(S.trip.lateWhy, S.trip.overWhy).filter(Boolean).join(' ');
      const ids = new Set(r.findings.concat(r.items).flatMap(f => f.basis.map(b => b.id)));
      const chunks = [...ids].map(i => S.index.byId.get(i)).filter(Boolean).slice(0, 9);
      if (why) Rag.search(S.index, why, { src: ['reg', 'std', 'qa'], k: 3 }).forEach(h => { if (!chunks.includes(h.chunk)) chunks.push(h.chunk); });
      const facts = { 출장: { 종류: Verify.KINDS[S.trip.kind], 근무지: S.trip.work, 출장지: S.trip.dest, 행사: `${S.trip.startDate} ${S.trip.startTime} ~ ${S.trip.endDate} ${S.trip.endTime}`, 실제출발: r.firstDay, 실제복귀: r.lastDay }, 구간: r.legs.map(l => ({ 시기: PHASE[l.phase], 일시: `${l.date} ${l.time}`, 구간: l.name, 금액: l.fare, 구분: (CLS.find(c => c[0] === l.cls) || [0, '미선택'])[1], 사유: l.why })), 지급항목: r.items.map(i => ({ 항목: i.label, 영수증: i.actual, 지급가능: i.pay, 계산: i.formula, 판정: ST[i.status][1] })), 규칙검증의견: r.findings.map(f => f.msg) };
      const factsText = JSON.stringify(facts);
      let user = '', sent = chunks;
      const a = await LLM.askWithin(llm, factsText.length, n => {
        const p = LLM.pack(chunks, n, c => `[${c.id}] ${Rag.SRC[c.src].label} ${c.ref}\n${c.text.slice(0, 600)}`);
        sent = p.map(x => x.item);
        user = `근거 문서:\n${p.map(x => x.text).join('\n\n')}\n\n검증 자료:\n${factsText}`;
        return LLM.chatJSON(llm, { schema: OPINION_SCHEMA, user, system: `너는 기관의 여비 정산을 검토하는 담당자다. 규칙으로 계산한 검증 자료와 근거 문서를 보고 검토 의견을 JSON으로 쓴다.
- 금액은 이미 규칙으로 확정된 값이다. 새로 계산하거나 바꾸지 말고, 자료에 있는 숫자만 쓴다.
- summary: 이 출장의 처리 방향 2~3문장. points: 담당자가 더 확인하거나 출장자에게 요청할 점을 중요한 순서로 최대 5개. 이미 문제없는 항목은 쓰지 않는다.
- 경유·지연·초과 사유가 적혀 있으면 업무상 사유로 볼 수 있는지 근거에 비추어 의견을 낸다. 근거가 부족하면 확인이 필요하다고 쓴다.
- 여비규정이 100문100답보다 우선한다. points의 cites에는 실제로 근거가 된 대괄호 안 id만 넣고, 없으면 빈 배열로 둔다.` });
      });
      if (S.sig !== sig) { out.innerHTML = '<p class="ai-line err">검토하는 동안 입력이 바뀌었습니다. 다시 눌러 주세요.</p>'; return; }
      const pts = (Array.isArray(a.points) ? a.points : []).filter(p => p && p.msg).slice(0, 5), txt = [a.summary, ...pts.map(p => p.msg)].join('\n'), odd = strangeAmounts(txt, user + r.items.map(i => won(i.pay)).join() + won(r.totals.all) + won(r.totals.cut) + r.legs.map(l => won(l.fare || 0)).join());
      out.innerHTML = `<h3>AI 검토 의견 <small class="hint">참고용이며 지급액은 위 계산이 기준입니다</small></h3><div class="answer"><p>${esc(a.summary)}</p>${odd.length ? `<p class="hint" style="color:var(--err)">검증 자료에 없는 금액(${odd.map(won).join(', ')})이 의견에 있습니다. 무시하세요.</p>` : ''}<ul>${pts.map(p => `<li>${esc(p.msg)} ${cites((p.cites || []).map(i => sent.find(c => c.id === String(i).replace(/[\[\]]/g, '').trim())).filter(Boolean).map(c => ({ src: c.src, id: c.id, label: `${Rag.SRC[c.src].label} ${c.ref}` })))}</li>`).join('')}</ul></div>`;
      S.opinion = { sig };
    } catch (err) { console.error(err); out.innerHTML = `<p class="ai-line err">AI 검토에 실패했습니다: ${esc(err.message || err)}</p>`; } finally { btn.disabled = false; }
  });

  // ───────────────────────── 시작 ─────────────────────────
  (async () => {
    rebuildIndex(); renderRates();
    try { S.docs = Object.assign(S.docs, await RefDocs.store.get('docs')); S.fares = (await RefDocs.store.get('fares')) || []; } catch (e) { console.error(e); refMsg('이 브라우저에 기준자료를 보관할 수 없어 창을 닫으면 사라집니다. 내보내기로 저장해 두세요.', 'err'); }
    rebuildIndex();
    if (location.protocol !== 'file:') { try { const r = await fetch('rules/rules-data.json', { cache: 'no-cache' }); if (r.ok) await merge(await r.json()); } catch (e) { console.error(e); } }
    renderRef(); $('#v-ref').open = !S.docs.reg;
    refresh();
  })();
  show();
})();
