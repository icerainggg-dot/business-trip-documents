/*
 * 기준자료(여비규정 · 100문100답 · 월별 운임표 · 지급 기준 금액) 보관과 배포
 *  - 관리자 페이지(admin.html)에서만 고친다. 검증 화면(index.html#verify)은 읽기만 한다
 *  - 배포: 관리자 페이지에서 rules-data.json 을 만들어 폴더의 rules 안에 넣어 나눠 준다 → 받는 PC는 열 때 자동 반영
 *  - 배포 파일이 더 새것이면 통째로 바꾼다(관리자가 지운 운임표도 함께 사라지도록).
 *    단, 관리자 PC에 아직 배포하지 않은 변경(dirty)이 있으면 덮어쓰지 않고 conflict 로 알린다
 * state: { docs:{ reg, qa }, fares:[운임표], rates:{}, at, dirty }
 */
(function (global) {
  'use strict';
  const FILE = 'rules/rules-data.json';
  const empty = () => ({ docs: { reg: null, qa: null }, fares: [], rates: {}, at: 0, dirty: false });
  let state = empty(), conflict = null, storeError = false;
  const chan = 'BroadcastChannel' in global ? new BroadcastChannel('btd-rules') : null;
  const listeners = [];

  const fareId = f => [f.kind, f.kind === 'air' ? f.airline : 'KTX', f.month].join('|');
  const fareTitle = f => f.kind === 'ktx' ? `KTX 운임표${f.month ? ' ' + f.month : ''}` : `${f.airline || '항공사?'} ${f.month || '월?'}`;

  // 배포 파일 내용 확인 (모양이 다른 항목은 버림)
  function normalize(j) {
    if (!j || j.type !== 'btd-rules') throw new Error('기준자료 파일(rules-data.json)이 아닙니다');
    const okDoc = d => d && Array.isArray(d.chunks) && d.chunks.every(c => c && typeof c.id === 'string' && typeof c.text === 'string' && Rag.SRC[c.src]);
    const okFare = f => f && (f.kind === 'air' || f.kind === 'ktx') && Array.isArray(f.rows) && typeof f.month === 'string';
    const s = empty();
    for (const k of ['reg', 'qa']) if (okDoc((j.docs || {})[k])) s.docs[k] = j.docs[k];
    s.fares = (Array.isArray(j.fares) ? j.fares : []).filter(okFare).map(f => Object.assign({}, f, { id: fareId(f) }));
    for (const k in j.rates || {}) if (k in Verify.DEFAULTS) s.rates[k] = k === 'prevMode' ? (j.rates[k] === 'meal' ? 'meal' : 'both') : +j.rates[k] || 0;
    s.at = +j.at || 0;
    return s;
  }

  async function save() {
    try { await RefDocs.store.set('state', state); storeError = false; } catch (e) { console.error(e); storeError = true; }
    if (chan) chan.postMessage('changed');
  }
  // 이전 버전(검증 화면에서 관리하던 때)의 보관 자료를 옮겨 온다
  async function legacy() {
    const docs = await RefDocs.store.get('docs'), fares = await RefDocs.store.get('fares');
    let rates = {}; try { rates = JSON.parse(localStorage.getItem('btd.rates') || '{}') || {}; } catch (e) { /* 없음 */ }
    if (!docs && !fares && !Object.keys(rates).length) return null;
    const s = Object.assign(empty(), { docs: Object.assign({ reg: null, qa: null }, docs), fares: fares || [], rates });
    s.at = Math.max(0, ...[s.docs.reg, s.docs.qa].filter(Boolean).map(d => d.at || 0), ...s.fares.map(f => f.savedAt || 0));
    s.dirty = s.fares.length > 0 || Object.keys(rates).length > 0;
    return s;
  }

  /*
   * admin: 이 폴더에 관리자 페이지가 있는지. 없으면(배포받은 PC) 배포 파일이 항상 기준이다
   */
  async function load({ admin } = {}) {
    let local = null, file = null;
    try { local = (await RefDocs.store.get('state')) || (await legacy()); } catch (e) { console.error(e); storeError = true; }
    if (location.protocol !== 'file:') { try { const r = await fetch(FILE, { cache: 'no-cache' }); if (r.ok) file = normalize(await r.json()); } catch (e) { console.error('기준자료 파일을 읽지 못했습니다', e); } }
    conflict = null;
    if (file && (!admin || !local || (file.at > local.at && !local.dirty))) { state = file; if (!local || local.at !== file.at) await save(); } else {
      state = local || empty();
      if (file && local.dirty && file.at > local.at) conflict = file;
    }
    return state;
  }
  // 다른 탭(관리자 페이지)에서 바뀐 내용을 다시 읽는다
  if (chan) chan.onmessage = async () => { try { state = (await RefDocs.store.get('state')) || state; listeners.forEach(f => f()); } catch (e) { console.error(e); } };

  async function change(fn) { fn(state); state.at = Date.now(); state.dirty = true; await save(); }
  const fileText = at => JSON.stringify({ type: 'btd-rules', version: 1, at, docs: state.docs, fares: state.fares, rates: state.rates });
  async function published(at) { state.at = at; state.dirty = false; conflict = null; await save(); }
  async function replace(s) { state = Object.assign(s, { dirty: false }); conflict = null; await save(); }

  // 등록한 규정의 별표 1에 지급 기준 금액이 그대로 있는지 (규정이 개정됐는데 금액 설정이 옛것인 경우를 잡음)
  function rateMismatch() {
    const t1 = ((state.docs.reg || {}).chunks || []).find(c => c.id === 'reg:별표1');
    if (!t1) return [];
    const R = Object.assign({}, Verify.DEFAULTS, state.rates), has = n => t1.text.includes(Number(n).toLocaleString('en-US'));
    return [['일비', R.perDiem], ['식비', R.meal], ['숙박비 상한(서울)', R.capSeoul], ['숙박비 상한(광역시)', R.capMetro], ['숙박비 상한(제주)', R.capJeju], ['숙박비 상한(그 밖)', R.capOther]].filter(([, n]) => !has(n));
  }
  const missing = () => [!state.docs.reg && '여비규정', !state.docs.qa && '100문100답', !state.fares.some(f => f.kind === 'air') && '항공운임표', !state.fares.some(f => f.kind === 'ktx') && 'KTX 운임표'].filter(Boolean);
  const buildIndex = () => Rag.buildIndex([...((state.docs.reg || {}).chunks || []), ...Rag.STD_CHUNKS, ...((state.docs.qa || {}).chunks || [])]);

  global.RefStore = {
    get state() { return state; }, get conflict() { return conflict; }, get storeError() { return storeError; },
    load, change, fileText, published, replace, normalize, rateMismatch, missing, buildIndex, fareId, fareTitle, onChange: f => listeners.push(f),
  };
})(window);
