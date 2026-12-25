/*
 * 관리자 페이지 (admin.html) — 기준자료 관리와 배포
 *  여비규정·100문100답 등록(RAG 조각 나누기)과 검색 확인, 월별 항공운임표·KTX 운임표, 지급 기준 금액, 배포 파일 만들기
 *  고친 내용은 이 PC에 바로 저장되고, 다른 PC에는 [배포 파일 만들기]로 만든 rules-data.json 을 나눠 줘야 반영된다
 */
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = Verify.won, { fareId, fareTitle } = RefStore;
  const AIRLINES = ['대한항공', '아시아나항공', '제주항공', '진에어', '티웨이항공', '에어부산', '에어서울', '이스타항공', '에어로케이', '에어프레미아', '파라타항공'];
  // 다른 웹사이트 안에 넣었을 때 (host.js): 메뉴는 그 사이트의 것을 쓰고, 배포 파일은 그 서버의 폴더에 넣는다
  const HOST = window.BTD_HOST || null, rulesDir = (HOST || {}).rulesDir;
  if (HOST) { document.body.classList.add('hosted'); $('.top .menu').hidden = true; $('.top h1').textContent = '출장비 기준자료 관리'; }
  if (rulesDir) $('#a-deploy-hint').innerHTML = `고친 내용은 이 브라우저에는 바로 반영됩니다. 다른 PC에도 쓰려면 <b>배포 파일 만들기</b>로 저장한 <code>rules-data.json</code>을 서버의 <code>${esc(rulesDir)}</code> 폴더에 넣어 주세요.`;
  const drafts = []; // 확인 전 운임표
  let index = null;
  let msgTimer = 0;
  function msg(t, cls) { clearTimeout(msgTimer); if (cls === 'ok') msgTimer = setTimeout(() => msg(''), 8000); const el = $('#a-msg'); el.textContent = t || ''; el.className = 'admin-msg' + (cls ? ' ' + cls : ''); el.hidden = !t; }
  const when = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };

  // ───────────────────────── 배포 ─────────────────────────
  function renderDeploy() {
    const s = RefStore.state, miss = RefStore.missing(), mm = RefStore.rateMismatch();
    $('#a-status').innerHTML = `<div class="kpis">
      <div class="${s.dirty ? 'mid' : s.at ? 'good' : ''}"><b>${s.dirty ? '배포 필요' : s.at ? '배포됨' : '자료 없음'}</b><span>${s.dirty ? `${when(s.at)}에 바뀐 내용이 아직 다른 PC에 배포되지 않았습니다` : s.at ? `${when(s.at)} 기준` : '아래에서 기준자료를 등록하세요'}</span></div>
      <div class="${miss.length ? 'mid' : 'good'}"><b>${miss.length ? `${miss.length}가지 없음` : '모두 등록됨'}</b><span>${miss.length ? miss.join(', ') : `규정 · 100문100답 · 운임표 ${s.fares.length}건`}</span></div></div>
      ${mm.length ? `<p class="missing">지급 기준 금액이 등록한 여비규정 별표 1과 다릅니다: ${mm.map(([n, v]) => `${n} ${won(v)}`).join(', ')}. 아래 [지급 기준 금액]을 규정에 맞게 고치세요.</p>` : ''}
      ${RefStore.conflict ? `<p class="missing">rules 폴더의 배포 파일(${when(RefStore.conflict.at)})이 이 PC의 자료보다 새것입니다. 이 PC에는 배포하지 않은 변경이 있어 자동으로 바꾸지 않았습니다. <button type="button" id="a-take">배포 파일로 바꾸기</button></p>` : ''}
      ${RefStore.storeError ? '<p class="missing">이 브라우저에 자료를 보관할 수 없어 창을 닫으면 사라집니다. 배포 파일을 만들어 저장해 두세요.</p>' : ''}`;
    $('#a-publish').disabled = !s.docs.reg && !s.docs.qa && !s.fares.length;
  }
  $('#a-status').addEventListener('click', async e => {
    if (e.target.id !== 'a-take' || !confirm('이 PC에서 배포하지 않은 변경은 사라집니다. 배포 파일로 바꿀까요?')) return;
    await RefStore.replace(RefStore.conflict); msg('배포 파일의 자료로 바꿨습니다.', 'ok'); renderRates(); render();
  });
  $('#a-publish').addEventListener('click', async () => {
    if (drafts.length && !confirm(`저장하지 않은 운임표가 ${drafts.length}건 있습니다. 빼고 배포 파일을 만들까요?`)) return;
    const at = Date.now(), text = RefStore.fileText(at);
    try {
      if (window.showSaveFilePicker) { // Chrome·Edge: 저장할 곳(폴더의 rules)을 바로 고름
        const h = await window.showSaveFilePicker({ suggestedName: 'rules-data.json', id: 'btd-rules', types: [{ description: '기준자료', accept: { 'application/json': ['.json'] } }] });
        const w = await h.createWritable(); await w.write(text); await w.close();
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = 'rules-data.json';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
    } catch (e) { if (e.name !== 'AbortError') { console.error(e); msg('배포 파일을 저장하지 못했습니다: ' + (e.message || e), 'err'); } return; }
    await RefStore.published(at);
    msg(`배포 파일(rules-data.json)을 저장했습니다. ${rulesDir ? `서버의 ${rulesDir} 폴더에 넣어 주세요. 다른 PC` : '프로그램 폴더의 rules 안에 넣어 각 PC에 나눠 주세요. 받는 PC'}는 화면을 열 때 자동으로 반영됩니다.`, 'ok'); render();
  });
  $('#a-import').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const s = RefStore.normalize(JSON.parse(await f.text())), cur = RefStore.state;
      if ((cur.docs.reg || cur.docs.qa || cur.fares.length) && !confirm(`${when(s.at)}에 만든 배포 파일로 이 PC의 자료를 모두 바꿀까요?${cur.dirty ? '\n배포하지 않은 변경은 사라집니다.' : ''}`)) return;
      await RefStore.replace(s); msg(`${f.name}의 자료로 바꿨습니다.`, 'ok'); renderRates(); render();
    } catch (err) { msg(`${f.name}: ${err instanceof SyntaxError ? '파일 내용을 읽을 수 없습니다' : err.message}`, 'err'); }
  });

  // ───────────────────────── 여비규정 · 100문100답 (RAG) ─────────────────────────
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
    msg(`${f.name} 읽는 중…`);
    try {
      const d = await readRef(src, f), old = RefStore.state.docs[src];
      if (old && !confirm(`등록된 '${old.name}'을(를) '${f.name}'(으)로 바꿀까요?`)) { msg(''); return; }
      await RefStore.change(s => { s.docs[src] = d; });
      msg(`${f.name}: ${d.chunks.length}개 ${src === 'reg' ? '조문·별표 항목' : '문답·해설'}으로 나눠 등록했습니다.`, 'ok'); render();
    } catch (e) { console.error(e); msg(`${f.name}: ${e.message || e}`, 'err'); }
  }));
  function renderDocs() {
    for (const k of ['reg', 'qa']) {
      const d = RefStore.state.docs[k], el = $(`#a-${k}-state`);
      el.textContent = d ? `등록됨 · ${d.name} · ${d.chunks.length}개 항목 · ${when(d.at)}` : '등록되지 않음'; el.className = d ? 'ok' : '';
    }
    index = RefStore.buildIndex(); renderChunks();
  }
  // 나뉜 조각을 살펴보고, 질문했을 때 어떤 조문이 어떤 순서로 찾아지는지 확인
  function renderChunks() {
    const q = $('#a-q').value.trim(), src = $('#a-src').value, by = src ? [src] : null;
    // 모든 문서: 실제 검증 화면과 같은 순서 — 여비규정·운영기준 먼저, 그다음 100문100답
    const find = (s, k) => Rag.search(index, q, { src: s, k }).map(h => ({ c: h.chunk, score: h.score }));
    const list = q ? by ? find(by, 10) : [...find(['reg', 'std'], 6), ...find(['qa'], 4)] : index.docs.map(d => ({ c: d.c })).filter(x => !by || by.includes(x.c.src));
    $('#a-chunks').innerHTML = `<p class="hint">${q ? `'${esc(q)}' 검색 결과 ${list.length}개${by ? '' : ' — 여비규정·운영기준 먼저, 그다음 100문100답'} (점수가 높을수록 관련이 큼)` : `전체 ${list.length}개 항목`}</p>` + list.map(({ c, score }) => `<details class="chunk"><summary><span class="cite ${c.src}">${esc(Rag.SRC[c.src].label)} ${esc(c.ref)}</span> ${esc(c.title)}${score ? ` <small class="hint">${score.toFixed(1)}점</small>` : ''}</summary><pre>${esc(c.text)}</pre></details>`).join('');
  }
  $('#a-find').addEventListener('submit', e => { e.preventDefault(); renderChunks(); });
  $('#a-src').addEventListener('change', renderChunks);

  // ───────────────────────── 지급 기준 금액 ─────────────────────────
  const RATE_FIELDS = [['perDiem', '일비 (1일)'], ['meal', '식비 (1일)'], ['capSeoul', '숙박 상한 · 서울'], ['capMetro', '숙박 상한 · 광역시'], ['capJeju', '숙박 상한 · 제주'], ['capOther', '숙박 상한 · 그 밖'],
    ['dayPerDiem', '당일출장 일비'], ['dayMeal', '당일출장 식비'], ['localOver4h', '근무지 내 4시간 이상'], ['localUnder4h', '근무지 내 4시간 미만'], ['friendNight', '친지 숙박 정액 (1박)']];
  function renderRates() {
    const R = Object.assign({}, Verify.DEFAULTS, RefStore.state.rates);
    $('#a-rates').innerHTML = RATE_FIELDS.map(([k, l]) => `<label>${l}<input name="${k}" type="number" min="0" step="10" value="${R[k]}"></label>`).join('') +
      `<label>전일출발 추가액<select name="prevMode"><option value="both"${R.prevMode === 'both' ? ' selected' : ''}>일비·식비 각각의 1/3</option><option value="meal"${R.prevMode === 'meal' ? ' selected' : ''}>일비 전액 + 식비 1/3</option></select></label>
      <label>&nbsp;<button type="button" id="a-rates-reset">기본값으로</button></label>`;
  }
  $('#a-rates').addEventListener('change', async e => { const n = e.target.name; if (!n) return; await RefStore.change(s => { s.rates[n] = n === 'prevMode' ? e.target.value : (+e.target.value || 0); }); msg('지급 기준을 저장했습니다.', 'ok'); render(); });
  $('#a-rates').addEventListener('click', async e => { if (e.target.id !== 'a-rates-reset' || !confirm('지급 기준을 모두 기본값으로 되돌릴까요?')) return; await RefStore.change(s => { s.rates = {}; }); renderRates(); msg('기본값으로 되돌렸습니다.', 'ok'); render(); });

  // ───────────────────────── 월별 운임표 ─────────────────────────
  const blank = o => Object.assign({ kind: 'air', airline: '', month: '', rows: [], fuel: 0, airport: 0, weekend: '금토일', peak: '', notes: [], name: '직접 입력', key: Math.random().toString(36).slice(2) }, o);
  $('#a-fare-file').addEventListener('change', async e => {
    const list = [...e.target.files]; e.target.value = '';
    for (const f of list) {
      msg(`${f.name} 읽는 중…`);
      try {
        let input = '';
        if (/\.pdf$/i.test(f.name)) { input = await RefDocs.pdfLines(await f.arrayBuffer()); if (input.map(l => l.text).join('').length < 30) input = ''; }
        if (!input) { // 스캔 PDF·이미지: 취합과 같은 글자 인식
          const doc = { file: f, name: f.name, ext: f.name.split('.').pop().toLowerCase() };
          input = await Ingest.ingest(doc, m => msg(`${f.name}: ${m}`));
        }
        drafts.push(blank(Object.assign(Fares.parse(input, f.name), { name: f.name })));
        msg('운임표를 읽었습니다. 아래 금액을 원본과 맞춰 본 뒤 [확인하고 저장]을 누르세요.', 'ok');
      } catch (err) { console.error(err); msg(`${f.name}: ${err.message || err}`, 'err'); }
      renderFares();
    }
  });
  $('#a-fare-paste').addEventListener('click', () => { drafts.push(blank({ paste: true, rows: [{ a: '제주', b: '김포', season: '주중', cls: '일반석', amount: '', total: true }] })); renderFares(); });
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
    $('#a-fare-drafts').innerHTML = drafts.map(draftHtml).join('');
    const list = RefStore.state.fares.slice().sort((a, b) => b.month.localeCompare(a.month) || fareTitle(a).localeCompare(fareTitle(b)));
    $('#a-fare-list').innerHTML = list.length ? `<table class="tbl"><thead><tr><th>운임표</th><th>구간 수</th><th>출처</th><th></th></tr></thead><tbody>${list.map(f => `<tr data-id="${esc(f.id)}"><td><b>${esc(fareTitle(f))}</b></td><td>${new Set(f.rows.map(r => [r.a, r.b].sort().join())).size}</td><td class="sub">${esc(f.name)}</td><td class="num"><button type="button" data-act="edit">보기·고치기</button> <button type="button" data-act="del">삭제</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="hint">등록된 운임표가 없습니다. 항공사 홈페이지의 월별 국내선 운임표를 PDF로 저장해 올리세요.</p>';
  }
  $('#a-fare-drafts').addEventListener('change', e => {
    const d = drafts.find(x => x.key === (e.target.closest('.fare-edit') || { dataset: {} }).dataset.key); if (!d) return;
    const { f, r } = e.target.dataset, v = e.target.value;
    if (f) { d[f] = /^(fuel|airport)$/.test(f) ? +v || 0 : v; if (f === 'kind') { d.rows.forEach(x => { x.cls = v === 'ktx' ? '일반실' : '일반석'; x.season = v === 'ktx' ? '기본' : x.season; x.total = v === 'ktx' || x.total; }); renderFares(); } }
    if (r) d.rows[+e.target.closest('tr').dataset.i][r] = r === 'amount' ? +v || 0 : r === 'total' ? !!v : v.trim();
  });
  $('#a-fare-drafts').addEventListener('click', async e => {
    const act = e.target.dataset.act, d = act && drafts.find(x => x.key === e.target.closest('.fare-edit').dataset.key); if (!d) return;
    if (act === 'rmrow') d.rows.splice(+e.target.closest('tr').dataset.i, 1);
    if (act === 'addrow') { const l = d.rows[d.rows.length - 1] || {}; d.rows.push({ a: l.a || '', b: '', season: d.kind === 'ktx' ? '기본' : '주중', cls: d.kind === 'ktx' ? '일반실' : '일반석', amount: '', total: d.kind === 'ktx' || l.total !== false }); }
    if (act === 'parse') { const p = Fares.parse($('textarea', e.target.closest('.fare-edit')).value, ''); Object.assign(d, p, { airline: p.airline || d.airline, month: p.month || d.month, paste: !p.rows.length }); }
    if (act === 'cancel') drafts.splice(drafts.indexOf(d), 1);
    if (act === 'save') {
      const rows = d.rows.filter(r => r.a && r.b && +r.amount > 0), bad = d.kind === 'air' && (!d.airline ? '항공사를 고르세요.' : !/^\d{4}-\d{2}$/.test(d.month) ? '적용 월을 입력하세요.' : rows.some(r => !r.season) ? '구분(주중·주말·성수기)이 비어 있는 줄이 있습니다.' : '');
      if (bad || !rows.length) { alert(bad || '구간과 금액이 있는 줄이 없습니다.'); return; }
      const f = { kind: d.kind, airline: d.kind === 'air' ? d.airline : '', month: d.month || '', rows: rows.map(({ a, b, season, cls, amount, total }) => ({ a, b, season, cls, amount: +amount, total: !!total })), fuel: d.fuel, airport: d.airport, weekend: d.weekend || '금토일', peak: d.peak, name: d.name, savedAt: Date.now() };
      f.id = fareId(f);
      const old = RefStore.state.fares.find(x => x.id === f.id);
      if (old && d.editing !== f.id && !confirm(`'${fareTitle(f)}'이(가) 이미 있습니다. 새 표로 바꿀까요?`)) return;
      await RefStore.change(s => { s.fares = s.fares.filter(x => x.id !== f.id && x.id !== d.editing).concat(f); }); drafts.splice(drafts.indexOf(d), 1);
      msg(`'${fareTitle(f)}'을(를) 저장했습니다.`, 'ok'); render(); return;
    }
    renderFares();
  });
  $('#a-fare-list').addEventListener('click', async e => {
    const act = e.target.dataset.act, f = act && RefStore.state.fares.find(x => x.id === e.target.closest('tr').dataset.id); if (!f) return;
    if (act === 'edit' && !drafts.some(d => d.editing === f.id)) { drafts.push(blank(Object.assign(JSON.parse(JSON.stringify(f)), { editing: f.id, notes: [] }))); renderFares(); }
    if (act === 'del' && confirm(`'${fareTitle(f)}'을(를) 삭제할까요?`)) { await RefStore.change(s => { s.fares = s.fares.filter(x => x.id !== f.id); }); msg(`'${fareTitle(f)}'을(를) 삭제했습니다.`, 'ok'); render(); }
  });

  // ───────────────────────── 시작 ─────────────────────────
  function render() { renderDeploy(); renderDocs(); renderFares(); }
  RefStore.load({ admin: true }).then(() => { renderRates(); render(); });
  RefStore.onChange(() => { renderRates(); render(); });
  window.addEventListener('beforeunload', e => { if (drafts.length) e.preventDefault(); }); // 확인 전 운임표가 있으면 닫기 전에 물음
})();
