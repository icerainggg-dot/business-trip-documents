/*
 * [증빙서류 검증] 화면
 *  취합 결과(window.BTD) + 출장 정보 + 기준자료(규정·100문100답·운임표) → Verify.check 결과 표시, 규정에 묻기(Rag)
 *  기준자료는 읽기만 한다. 등록·수정·배포는 관리자 페이지(admin.html, js/admin-app.js)에서 한다
 */
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = Verify.won;
  const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 불가: 이번 세션만 */ } } };

  const S = { index: null, data: null, res: null, legSet: {}, touched: new Set(), askSeq: 0, opinion: null };

  // ───────────────────────── 메뉴 ─────────────────────────
  function show() {
    const v = location.hash === '#verify' ? 'verify' : 'collect';
    $('#view-collect').hidden = v !== 'collect'; $('#view-verify').hidden = v !== 'verify';
    $$('.menu a').forEach(a => { const on = a.dataset.view === v; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $$('.sub[data-for]').forEach(p => { p.hidden = p.dataset.for !== v; });
    if (v === 'verify') refresh();
  }
  window.addEventListener('hashchange', () => { show(); window.scrollTo(0, 0); });

  // ───────────────────────── 기준자료 (읽기 전용 — 관리는 admin.html) ─────────────────────────
  let hasAdmin = false; // 이 폴더에 관리자 페이지가 있는지 (배포본에는 없음)
  // 다른 웹사이트 안에서는 그 사이트의 관리 화면을 새 탭으로 연다. 이 화면에 올린 서류가 사라지지 않고, 고친 내용은 바로 반영된다
  const adminUrl = (window.BTD_HOST || {}).adminUrl, adminLink = adminUrl ? `<a href="${esc(adminUrl)}" target="_blank">기준자료 관리</a>` : '<a href="admin.html">관리자 페이지</a>';
  function renderRef() {
    const s = RefStore.state, miss = RefStore.missing(), d = s.at ? new Date(s.at) : null, air = s.fares.filter(f => f.kind === 'air').sort((a, b) => b.month.localeCompare(a.month));
    $('#v-ref').innerHTML = `<b>기준자료</b> ${d ? `<span>${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()} 기준</span>` : ''}
      ${s.docs.reg ? `<span class="tag ok" title="${esc(s.docs.reg.name)}">여비규정</span>` : ''}${s.docs.qa ? `<span class="tag ok" title="${esc(s.docs.qa.name)}">100문100답</span>` : ''}
      ${air.slice(0, 6).map(f => `<span class="tag">${esc(RefStore.fareTitle(f))}</span>`).join('')}${air.length > 6 ? `<span title="${esc(air.slice(6).map(RefStore.fareTitle).join(', '))}">외 ${air.length - 6}건</span>` : ''}${s.fares.some(f => f.kind === 'ktx') ? '<span class="tag">KTX 운임표</span>' : ''}
      ${miss.length ? `<span class="tag warn">없음: ${miss.join(', ')}</span>` : ''}${RefStore.rateMismatch().length ? '<span class="tag err">지급 기준 금액이 규정 별표 1과 다름</span>' : ''}
      ${hasAdmin ? adminLink : miss.length ? '<span>여비 담당자에게 기준자료(rules-data.json)를 요청하세요.</span>' : ''}`;
  }
  const askAdmin = () => hasAdmin ? adminLink + '에서 등록하면 다시 계산합니다.' : '여비 담당자에게 최신 기준자료를 요청하세요.';

  // ───────────────────────── 출장 정보 ─────────────────────────
  const opt = (list, v) => list.map(x => { const [k, l] = Array.isArray(x) ? x : [x, x || '?']; return `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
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
    $('#v-missing').innerHTML = r.missingFares.length ? `<p class="missing">필요한 운임표: <b>${r.missingFares.map(m => m.kind === 'ktx' ? 'KTX 운임표' : `${esc(m.airline)} ${esc(m.month)}`).join(', ')}</b> — ${askAdmin()}</p>` : '';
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
      : `<h3>${esc(lab)} ${esc(id.split(':')[1])}</h3><p>${esc(lab)} 파일이 기준자료에 등록되면 원문을 볼 수 있습니다.</p>`;
    $('#ref-dlg').showModal();
  }
  $('#ref-dlg').addEventListener('click', e => { if (e.target.id === 'ref-dlg' || e.target.classList.contains('close')) $('#ref-dlg').close(); });
  $('#view-verify').addEventListener('click', e => {
    const t = e.target.closest('[data-ref],[data-doc-open]'); if (!t) return;
    e.preventDefault();
    if (t.dataset.ref) openRef(t.dataset.ref); else BTD.openDoc(t.dataset.docOpen);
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
    S.res = Verify.check(S.data, trip, S.legSet, RefStore.state.fares, RefStore.state.rates);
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
    const from = a.from === 'reg' ? ['', '여비규정·운영기준에서 확인'] : a.from === 'qa' ? ['qa', '여비규정에서 확인되지 않아 100문100답을 참고함'] : a.from === 'search' ? ['', '관련 조문 원문 — 여비규정을 먼저 보고, 거기에 없는 내용은 100문100답을 참고하세요'] : ['none', RefStore.state.docs.reg || RefStore.state.docs.qa ? '기준 문서에서 답을 확인하지 못했습니다' : '기준 문서가 등록되지 않았습니다'];
    out.innerHTML = `<div class="answer">${err ? `<p class="hint">AI 답변에 실패해 조문만 보여줍니다: ${esc(err)}</p>` : ''}${!RefStore.state.docs.reg ? '<p class="hint">여비규정이 등록되지 않아 규정 조문은 찾지 못합니다.</p>' : ''}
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
  function useRef() { S.index = RefStore.buildIndex(); renderRef(); refresh(); }
  (async () => {
    S.index = RefStore.buildIndex();
    if (location.protocol !== 'file:') { try { hasAdmin = (await fetch('admin.html', { method: 'HEAD', cache: 'no-cache' })).ok; } catch (e) { /* 없음 */ } }
    await RefStore.load({ admin: hasAdmin });
    useRef();
  })();
  RefStore.onChange(useRef); // 관리자 페이지에서 바꾸면 열려 있는 검증 화면도 바로 다시 계산
  show();
})();
