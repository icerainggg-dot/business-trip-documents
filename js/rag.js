/*
 * 기준 문서 검색(RAG) — 기관 여비규정(1순위) · 운영기준 · 공무원여비 100문100답(2순위)
 *  - 문서를 조문 / 별표·비고 / 문답 단위로 나누고(chunk), 한글 글자쌍(bigram) BM25로 찾는다 → 추가 모델·인터넷 없이 브라우저에서 동작
 *  - ask(): 1단계 규정에서 답을 찾고, 규정에서 확인되지 않을 때만 2단계로 100문100답을 참고한다
 *  - LLM이 연결돼 있으면 찾은 조문만 근거로 답을 쓰게 하고, 근거로 댄 번호가 실제로 준 조문인지 확인한다. LLM이 없으면 찾은 원문을 보여준다
 * 규정 원문은 저장소에 넣지 않는다. 화면에서 등록하면 이 PC의 브라우저에만 보관된다.
 * 브라우저(window.Rag)와 Node(module.exports) 양쪽에서 사용
 */
(function (global) {
  'use strict';

  const SRC = {
    reg: { label: '여비규정', rank: 1 },
    std: { label: '운영기준', rank: 1 },
    qa: { label: '100문100답', rank: 2 },
  };

  // 규정·100문100답에 직접 적혀 있지 않아 담당부서가 정한 검증 기준 (규정과 다르면 규정이 우선)
  const STD_CHUNKS = [
    ['1-1', '전일출발', '출장(행사) 일정이 오전에 시작하는 경우 전일출발이 허용되며, 일비와 식비를 각각 3분의 1씩 추가로 지급한다.'],
    ['1-2', '경유와 순로이탈', '출발·도착 중간에 사유에 따라 경유할 수 있다. 업무상 경유는 교통비를 실비로 지급할 수 있고, 개인사유로 경유한 경우(순로이탈)는 항공운임표 기준을 따른다.'],
    ['1-3', '순로이탈 기준 편', '출장자는 항공사를 개별적으로 선택할 수 있다. 행사 이전의 순로이탈은 출발편, 행사 이후의 순로이탈은 도착편(복귀편)의 항공사 운임표를 기준으로 한다.'],
    ['1-4', '항공운임표', '항공운임표는 각 항공사가 매월 안내하는 기준금액으로 하며, 탑승월의 운임표를 등록해 적용한다.'],
    ['1-5', '순로이탈 지급 한도', '순로이탈한 교통비와 정상경로 교통비의 합은 항공운임표의 기준금액을 넘겨 지급할 수 없다.'],
    ['1-6', '육지 간 이동', '제주가 포함되지 않은 육지 간 이동은 KTX 운임표를 기준으로 한다.'],
  ].map(([no, title, text]) => ({ id: 'std:' + no, src: 'std', ref: `운영기준 ${no}`, title, text }));

  // ───────────────────────── 문서 → 조각 ─────────────────────────
  const clean = s => String(s || '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  // 규정: '제N조(제목)' 단위 + '별표 N' (표와 비고 항목을 따로). 부칙은 마지막 시행일만
  function chunkRegulation(text) {
    const lines = clean(text).split('\n').map(s => s.trim()).filter(Boolean);
    const out = [];
    let cur = null, chapter = '', zone = 'body', lastAddenda = '';
    const push = () => { if (cur) { cur.text = clean(cur.lines.join('\n')); delete cur.lines; if (cur.text) out.push(cur); } cur = null; };
    for (const l of lines) {
      let m;
      if ((m = /^[［\[]\s*별표\s*(\d+)\s*[］\]]/.exec(l))) {
        push(); zone = 'table';
        cur = { id: 'reg:별표' + m[1], src: 'reg', ref: `별표 ${m[1]}`, title: '', lines: [l] };
        continue;
      }
      if (/^부\s*칙\s*(<|＜|\(|$)/.test(l)) { push(); zone = 'addenda'; lastAddenda = l; continue; }
      if (zone === 'addenda') { lastAddenda += '\n' + l; continue; }
      if (zone === 'table') { if (cur) { if (!cur.title && !/^[|(※]/.test(l)) cur.title = l; cur.lines.push(l); } continue; }
      if ((m = /^제\s*(\d+)\s*장\s*(.*)$/.exec(l))) { push(); chapter = `제${m[1]}장 ${m[2]}`.trim(); continue; }
      if ((m = /^제\s*(\d+)\s*조(?:의\s*(\d+))?\s*\(([^)]*)\)/.exec(l))) {
        push();
        const no = `제${m[1]}조${m[2] ? '의' + m[2] : ''}`;
        cur = { id: 'reg:' + no, src: 'reg', ref: no, title: m[3].trim(), chapter, lines: [l] };
        continue;
      }
      if (cur) cur.lines.push(l);
    }
    push();
    if (lastAddenda) out.push({ id: 'reg:부칙', src: 'reg', ref: '부칙', title: '최근 시행일', text: clean(lastAddenda) });
    // 별표의 '비고' 항목은 하나씩 근거로 쓸 수 있게 따로도 넣는다
    for (const c of out.slice()) {
      if (!/^reg:별표/.test(c.id)) continue;
      const i = c.text.search(/비\s*고/);
      if (i < 0) continue;
      const items = c.text.slice(i).replace(/\s*\/\s*(?=\d+\.\s)/g, '\n').replace(/\|/g, ' ').split('\n').map(s => s.trim()).filter(s => /^\d+\.\s*\S/.test(s));
      items.forEach(s => { const n = /^(\d+)\./.exec(s)[1]; out.push({ id: `${c.id}-비고${n}`, src: 'reg', ref: `${c.ref} 비고 ${n}`, title: c.title, text: s }); });
    }
    const seen = new Set();
    return out.filter(c => !seen.has(c.id) && seen.add(c.id));
  }

  /*
   * 100문100답: 줄 목록 [{ page, x, y, size, text }] (y는 위로 증가)
   *  질문은 본문보다 큰 글씨(14pt), 왼쪽에 'Q&A' + 번호. 큰 글씨 줄이 새로 시작하는 곳에서 끊는다.
   */
  function chunkQA(lines) {
    const out = [], intro = [];
    const labels = lines.filter(l => /^Q\s*&\s*A/i.test(l.text) && l.size > 9 || (/^\d{1,3}$/.test(l.text) && l.size >= 15 && l.x < 150));
    let cur = null, section = '';
    const push = () => { if (cur) { cur.title = clean(cur.q.join(' ')); cur.text = clean(cur.a.join('\n')); if (cur.no && cur.text) out.push({ id: 'qa:' + cur.no, src: 'qa', ref: `문답 ${cur.no}`, title: cur.title, text: cur.text, page: cur.page, section: cur.section, rule: cur.rule }); } cur = null; };
    // 목차 쪽(작은 'Q&A n' 줄이 여럿)은 본문이 아님
    const toc = {};
    lines.forEach(l => { if (/^Q\s*&\s*A\s*\d/i.test(l.text) && l.size < 9) toc[l.page] = (toc[l.page] || 0) + 1; });
    let prevBig = false, prevPage = 0;
    for (const l of lines) {
      if (l.y < 60 || l.size >= 18 || toc[l.page] >= 3) continue; // 꼬리말·표지·목차
      if (labels.includes(l)) continue;
      const big = l.size >= 13.4 && l.size < 15 && l.x > 140;
      if (big) {
        if (!prevBig || l.page !== prevPage) { push(); cur = { q: [], a: [], page: l.page, section, no: 0 }; }
        cur.q.push(l.text);
        const lab = labels.find(b => b.page === l.page && /^\d{1,3}$/.test(b.text) && b.size >= 15 && Math.abs(b.y - l.y) < 14 && !b.used) ||
          labels.find(b => b.page === l.page && /^\d{1,3}$/.test(b.text) && Math.abs(b.y - l.y) < 14);
        if (lab && !cur.no) cur.no = +lab.text;
      } else if (/^([1-9]|[가-하])\.\s/.test(l.text) && l.size > 12) { push(); section = l.text; } else if (cur) {
        const m = /^관련\s*규정\s*(.*)$/.exec(l.text);
        if (m) cur.rule = m[1]; else cur.a.push(l.text);
      } else intro.push(l);
      prevBig = big; prevPage = l.page;
    }
    push();
    // 번호를 못 읽은 문항은 앞뒤 번호로 채운다
    out.forEach((c, i) => { if (!c.id.match(/\d+$/) && out[i - 1]) c.id = out[i - 1].id + 'b'; });
    // 각 절 앞의 개념·기준 설명
    const byPage = {};
    intro.forEach(l => { (byPage[l.page] = byPage[l.page] || []).push(l.text); });
    Object.keys(byPage).forEach(p => { const t = clean(byPage[p].join('\n')); if (t.length > 80) out.push({ id: `qa:해설${p}`, src: 'qa', ref: `해설 ${p}쪽`, title: byPage[p].find(s => s.length > 3) || '', text: t, page: +p }); });
    const seen = new Set();
    return out.filter(c => !seen.has(c.id) && seen.add(c.id));
  }
  // 문답 형식이 아닌 문서: 문단을 모아 500자 안팎으로
  function chunkPlain(text, src, name) {
    const out = []; let buf = '';
    const flush = () => { if (buf.trim()) out.push({ id: `${src}:${out.length + 1}`, src, ref: `${name || SRC[src].label} ${out.length + 1}`, title: buf.trim().split('\n')[0].slice(0, 60), text: buf.trim() }); buf = ''; };
    clean(text).split('\n').forEach(l => { if (buf.length + l.length > 500) flush(); buf += l + '\n'; });
    flush();
    return out;
  }

  // ───────────────────────── 검색 (BM25) ─────────────────────────
  // 실무 용어 ↔ 규정 용어
  const SYN = [
    [/넘으면|넘은|넘어|넘었|초과/, '상한액을 초과 추가로 지급 부득이한 사유'],
    [/순로\s*이탈|개인\s*(사유|용무|일정)/, '일반적인 경로 및 방법 실제로 여행한 경로 거주지 체재지 초과하지 못한다'],
    [/경유/, '일반적인 경로 실제로 여행한 경로'],
    [/전일\s*출발|전날\s*출발|미리\s*출발/, '전일출발 출발일 여행일수 일비 식비'],
    [/렌트|렌터카|렌트카/, '차량임차 임차 렌트'],
    [/관용차|공용차|법인차|공단\s*차/, '공용차량 공단 소유의 교통수단'],
    [/자차|자가용|개인\s*차/, '자가용 승용차 연료비 통행료'],
    [/마일리지/, '항공마일리지 업무상 공적'],
    [/친척|친구|지인|친지/, '친지 친척 친구 집 숙박'],
    [/기차|열차/, '철도운임 KTX'],
    [/택시/, '택시비 대중교통'],
    [/점심|저녁|아침|조식|중식|석식|식사/, '식비 식사 제공'],
    [/정산|기한|언제까지/, '정산 신청 1주일 이내 증거서류'],
    [/호텔|숙소|모텔/, '숙박비 숙박'],
    [/비행기|항공권|항공료/, '항공운임 항공기'],
    [/교육|연수/, '교육훈련 교육출장여비 합숙'],
    [/태풍|결항|기상|눈|폭설/, '천재지변 부득이한 사유 늘어나는 일수'],
  ];
  const STOP = new Set(['경우', '때는', '어떻게', '있는', '있나요', '하나요', '되나요', '얼마', '무엇', '어떤', '지급', '방법', '가능', '가능한가요', '합니까', '하는지', '있는지', '인가요', '되는지', '여비', '출장', '출장을', '출장에서']);
  function tokens(text) {
    const out = [];
    for (const w of String(text || '').toLowerCase().match(/[가-힣]+|[a-z]+|\d+(?:[.,]\d+)*/g) || []) {
      if (/[가-힣]/.test(w)) {
        if (STOP.has(w)) continue;
        if (w.length === 1) continue;
        for (let i = 0; i + 1 < w.length; i++) out.push(w.slice(i, i + 2));
      } else out.push(w.replace(/,/g, ''));
    }
    return out;
  }
  function buildIndex(chunks) {
    const docs = chunks.map(c => {
      const tf = new Map(), add = (t, w) => t.forEach(x => tf.set(x, (tf.get(x) || 0) + w));
      const body = tokens(c.text), title = tokens(c.title);
      add(body, 1); add(title, 2.5);
      return { c, tf, len: body.length + title.length * 2 };
    });
    const df = new Map();
    docs.forEach(d => d.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
    return { docs, df, avg: docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length), byId: new Map(chunks.map(c => [c.id, c])) };
  }
  /*
   * 반환: [{ chunk, score, cover }]  cover = 질문의 (드문 말일수록 무겁게 센) 낱말 중 그 조각에 들어 있는 비율(0~1)
   */
  function search(index, query, { src, k = 5 } = {}) {
    const base = [...new Set(tokens(query))];
    const extra = [...new Set(SYN.filter(([re]) => re.test(query)).flatMap(([, t]) => tokens(t)))].filter(t => !base.includes(t));
    const N = index.docs.length, idf = t => Math.log(1 + (N - (index.df.get(t) || 0) + 0.5) / ((index.df.get(t) || 0) + 0.5));
    const total = base.reduce((s, t) => s + idf(t), 0) || 1;
    return index.docs.filter(d => !src || src.includes(d.c.src)).map(d => {
      let score = 0, hit = 0;
      const one = (t, w) => {
        const f = d.tf.get(t); if (!f) return 0;
        return w * idf(t) * f * 2.2 / (f + 1.2 * (0.35 + 0.65 * d.len / index.avg));
      };
      base.forEach(t => { const v = one(t, 1); if (v) { score += v; hit += idf(t); } });
      extra.forEach(t => { score += one(t, 0.45); });
      return { chunk: d.c, score, cover: hit / total };
    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }

  // ───────────────────────── 답변 (LLM) ─────────────────────────
  const ANSWER_SCHEMA = {
    type: 'object',
    properties: { found: { type: 'boolean' }, answer: { type: 'string' }, cites: { type: 'array', items: { type: 'string' } } },
    required: ['found', 'answer', 'cites'],
  };
  const show = c => `[${c.id}] ${SRC[c.src].label} ${c.ref}${c.title ? ` (${c.title})` : ''}\n${c.text.slice(0, 1100)}`;
  const answerSystem = second => `너는 기관의 여비 담당자다. 아래에 준 근거 문서만 보고 질문에 JSON으로 답한다.
- 근거에 답이 있으면 found=true, answer에 결론을 먼저 2~4문장의 한국어로 쓰고, cites에 실제로 사용한 근거의 대괄호 안 id를 넣는다.
- 근거에 답이 없거나 관련만 있고 결론을 낼 수 없으면 found=false, answer="" 로 둔다. 추측하거나 일반 상식으로 채우지 않는다.
- 금액은 근거에 적힌 숫자만 쓴다.${second ? '\n- 이 근거는 국가공무원 대상 해설(100문100답)이다. 기관 규정에 없는 내용의 참고용이며, 일비·식비·숙박비 금액과 상한은 기관 여비규정 별표 1이 우선한다. 해설의 금액을 기관 지급액처럼 말하지 않는다.' : ''}`;

  /*
   * 반환: { answer, from: 'reg'|'qa'|'none'|'search', cites:[chunk], hits:{ reg:[…], qa:[…] }, by:'llm'|'search' }
   */
  async function ask(index, question, llm, settings) {
    const reg = search(index, question, { src: ['reg', 'std'], k: 6 }), qa = search(index, question, { src: ['qa'], k: 4 });
    const hits = { reg, qa };
    if (llm && settings) {
      const stage = async (list, second) => {
        if (!list.length) return null;
        let sent = list;
        const r = await llm.askWithin(settings, question.length, n => {
          const p = llm.pack(list, n, h => show(h.chunk));
          sent = p.map(x => x.item);
          return llm.chatJSON(settings, { system: answerSystem(second), user: `근거 문서:\n${p.map(x => x.text).join('\n\n')}\n\n질문: ${question}`, schema: ANSWER_SCHEMA });
        });
        // 근거로 댄 id가 실제로 준 조각일 때만 인정 (지어낸 조문 차단)
        const cites = [...new Set((Array.isArray(r.cites) ? r.cites : []).map(x => String(x).replace(/[\[\]]/g, '').trim()))].map(id => (sent.find(h => h.chunk.id === id) || {}).chunk).filter(Boolean);
        return r.found && String(r.answer || '').trim() && cites.length ? { answer: String(r.answer).trim(), cites } : null;
      };
      const a = await stage(reg, false);
      if (a) return Object.assign(a, { from: 'reg', hits, by: 'llm' });
      const b = await stage(qa, true);
      if (b) return Object.assign(b, { from: 'qa', hits, by: 'llm' });
      return { answer: '', from: 'none', cites: [], hits, by: 'llm' };
    }
    // LLM 없이는 조문에 답이 있는지 판단할 수 없으므로 규정 → 100문100답 순으로 원문을 함께 보여준다
    const top = (list, n) => list.filter(h => h.score >= list[0].score * 0.6).slice(0, n).map(h => h.chunk);
    return { answer: '', from: reg.length || qa.length ? 'search' : 'none', cites: [...top(reg, 2), ...top(qa, 2)], hits, by: 'search' };
  }

  const api = { SRC, STD_CHUNKS, chunkRegulation, chunkQA, chunkPlain, tokens, buildIndex, search, ask };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Rag = api;
})(typeof window !== 'undefined' ? window : globalThis);
