// Node.js + Playwright. CHROMIUM_PATH로 시스템 Chromium 지정 가능.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); });
after(async () => browser?.close());

const file = name => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(name) });
async function setup(t, pause) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    localStorage.setItem('btd.llm', JSON.stringify({ enabled: true, provider: 'openai', model: 'demo' }));
    window.fetch = async () => new Response('{"data":[]}');
  });
  await page.route('http://localhost/**', route => {
    const url = new URL(route.request().url());
    return route.fulfill({ path: path.join(__dirname, '..', url.pathname) });
  });
  await page.goto('http://localhost/index.html');
  await page.evaluate(stage => {
    window.sent = [];
    const wait = () => new Promise(resolve => { window.resume = resolve; });
    Ingest.ingest = async doc => {
      if (stage === 'read' && doc.name === 'old.pdf') await wait();
      if (stage === 'image') doc.pages = ['test'];
      return doc.name;
    };
    Ingest.loadImage = async () => { await wait(); throw Error('no image'); };
    window.fetch = async (_, opts) => {
      sent.push(opts.body);
      window.signal = opts.signal;
      if (stage === 'send') await wait();
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"docType":"other"}' } }] }));
    };
    LLM.planTrip = async () => {
      if (stage === 'plan') await wait();
      return { model: 'demo', legs: [], period: { start: '2026-06-01', end: '2026-06-06' } };
    };
  }, pause);
  await page.setInputFiles('#file', file('old.pdf'));
  if (pause) await page.waitForFunction(() => !!window.resume);
  return page;
}

for (const stage of ['read', 'image', 'send']) {
  test('삭제 시 판독 방지 또는 취소: ' + stage, async t => {
    const p = await setup(t, stage);
    await p.click('[data-act=del]');
    await p.evaluate(() => resume());
    if (stage === 'send') assert.ok(await p.evaluate(() => signal.aborted));
    else assert.deepEqual(await p.evaluate(() => sent), []);
  });
}

test('읽는 중 교체하면 새 파일만 전송', async t => {
  const p = await setup(t, 'read');
  const chooser = p.waitForEvent('filechooser');
  await p.click('[data-act=replace]');
  await (await chooser).setFiles(file('new.pdf'));
  await p.waitForSelector('[title="new.pdf"]');
  await p.evaluate(() => resume());
  await p.waitForSelector('[data-k=type]');
  const sent = await p.evaluate(() => window.sent);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /new\.pdf/);
});

for (const stage of ['plan', '']) {
  test('수정 이전 AI 판단 무효화: ' + (stage || 'completed'), async t => {
    const p = await setup(t, stage);
    if (!stage) await p.waitForFunction(() => document.querySelector('#summary').innerText.includes('2026-06-01'));
    await p.selectOption('[data-k=type]', 'lodging_receipt');
    if (stage) await p.evaluate(() => resume());
    await p.waitForFunction(() => document.querySelector('#summary').innerText.includes('규칙으로 다시 계산'));
    await p.waitForFunction(() => document.querySelector('#summary').innerText.includes('미정'));
    assert.doesNotMatch(await p.innerText('#summary'), /2026-06-01/);
  });
}

test('특이사항을 수정하면 새 분석 전까지 기존 여정을 사용하지 않는다', async t => {
  const p = await setup(t, '');
  await p.waitForFunction(() => document.querySelector('#summary').innerText.includes('2026-06-01'));
  await p.fill('[name=remarkOut]', '출발일 변경');
  assert.doesNotMatch(await p.innerText('#summary'), /2026-06-01/);
  await p.click('#btn-ai');
  await p.waitForFunction(() => document.querySelector('#summary').innerText.includes('2026-06-01'));
});
