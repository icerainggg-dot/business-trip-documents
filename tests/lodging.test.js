const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../js/analyze');

const receipt = { id: 'a', name: 'a', status: 'done', f: {
  type: 'lodging_receipt', checkin: '2026-06-05', checkout: '2026-06-03', amount: 50000,
} };
test('날짜 역전 금액은 정정 후 한 번만 합산', () => {
  const doc = structuredClone(receipt);
  const invalid = analyze({}, [doc]);
  assert.equal(invalid.lodgings[0].nights, null);
  assert.equal(invalid.totals.all, 0);
  assert.equal(invalid.totals.pendingLodging, 50000);
  assert.ok(invalid.issues.some(i => i.level === 'error' && i.msg.includes('합계에서 제외')));
  assert.equal(invalid.period.days, null);
  doc.f.checkout = '2026-06-07';
  const fixed = analyze({}, [doc]);
  assert.equal(fixed.totals.all, 50000);
  assert.equal(fixed.totals.pendingLodging, 0);
  assert.equal(fixed.lodgings[0].nights, 2);
});

test('확인서 날짜가 정상이더라도 영수증 날짜 역전을 놓치지 않는다', () => {
  const confirm = { id: 'b', name: 'b', status: 'done', f: {
    type: 'lodging_confirm', checkin: '2026-06-05', checkout: '2026-06-07',
  } };
  assert.equal(analyze({}, [receipt, confirm]).totals.lodging, 0);
});

test('당일 숙박과 날짜 누락은 역전으로 취급하지 않는다', () => {
  for (const checkout of ['2026-06-05', '']) {
    const r = analyze({}, [{ ...receipt, f: { ...receipt.f, checkout } }]);
    assert.equal(r.totals.lodging, 50000);
    assert.equal(r.lodgings[0].nights, checkout ? 0 : null);
  }
});
