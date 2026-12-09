// 누적·주간 판매등록 로직 테스트: node tools/test.mjs <Tmall주문.xlsx> <ERP출고반품.xlsx>
import { createRequire } from 'module';
import assert from 'assert/strict';
const require = createRequire(import.meta.url);
const X = require(process.env.XLSX_PATH || 'D:/claude/kangol-work-hub/tools/node_modules/xlsx'), C = require('../site/core.js');
const [ordersFile, erpFile] = process.argv.slice(2);
const orders = C.refineTmall(X.utils.sheet_to_json(X.readFile(ordersFile).Sheets.export, { defval: '', raw: false }));
const ew = X.readFile(erpFile, { cellDates: true });
const erpAll = C.parseErp(X.utils.sheet_to_json(ew.Sheets[ew.SheetNames[0]], { header: 1, defval: '' }));
const fx = { '2026-11-20': 199.65, '2026-11-23': 200.62, '2026-11-24': 201.76, '2026-11-25': 201.7, '2026-11-27': 201.43, '2026-11-30': 201.24 };
const regs = [], reg = lines => lines.forEach(l => { assert.ok(!regs.some(r => r.주문번호 === l.주문번호 && r.구분 === l.구분), '중복 등록 ' + l.키); regs.push({ ...l }); });

// 1주차: ERP 11-23분만 업로드, 기준일 11-23
let erp = erpAll.filter(e => e.발생일자 <= '2026-11-23');
C.assignErpDates(orders, erp, regs);
const w1 = C.pendingLines(orders, regs, fx, '2026-11-23', 'K2030');
assert.equal(w1.filter(l => l.구분 === '판매').reduce((s, l) => s + l.수량, 0), 34, '1주차 판매 = ERP 11-23 출고 34');
reg(w1);

// 같은 데이터 재업로드 → 추가 라인 없음
C.assignErpDates(orders, erp, regs);
assert.equal(C.pendingLines(orders, regs, fx, '2026-11-23', 'K2030').length, 0, '재업로드 시 중복 없음');

// 2주차: ERP 전체 업로드(겹치는 기간 포함), 기준일 11-30
erp = erpAll; C.assignErpDates(orders, erp, regs);
const w2 = C.pendingLines(orders, regs, fx, '2026-11-30', 'K2030');
reg(w2);
const sale = regs.filter(r => r.구분 === '판매'), ret = regs.filter(r => r.구분 === '반품');
assert.equal(sale.reduce((s, r) => s + r.수량, 0), 105, '누적 판매 105');
assert.equal(ret.length, 5, '반품 5');
// 일자×SKU = ERP
const g = {}, ge = {};
sale.forEach(r => { const k = r.일자 + r.품번 + r.색상; g[k] = (g[k] || 0) + r.수량; });
erpAll.filter(e => e.구분 === '출고').forEach(e => { const k = e.발생일자 + e.SKU; ge[k] = (ge[k] || 0) + e.수량; });
assert.deepEqual(Object.fromEntries(Object.entries(g).sort()), Object.fromEntries(Object.entries(ge).sort()), '일자×SKU ERP 일치');
// 금액: 应付 × 환율, 반품 상쇄
regs.forEach(r => assert.equal(r.실판매금액, Math.round(r.CNY * C.rateOn(fx, r.일자))));
ret.forEach(r => { const s = sale.find(x => x.주문번호 === r.주문번호); assert.ok(s, '반품 전 판매 등록'); });
console.log('누적 순액 ¥', regs.reduce((s, r) => s + r.CNY, 0).toFixed(2), '₩', regs.reduce((s, r) => s + r.실판매금액, 0).toLocaleString());

// 3주차: 판매 등록된 주문이 나중에 환불완료로 바뀜 → 기준일 반품 라인
const later = orders.find(o => o.정산구분 === '판매' && regs.some(r => r.주문번호 === o.주문번호));
const updated = C.mergeOrders(orders, [{ ...later, 정산구분: '반품', 환불금액: later.결제금액, 환불상태: '환불완료' }]);
assert.equal(updated.length, orders.length, '병합 시 주문 수 유지');
C.assignErpDates(updated, erp, regs);
const fx2 = { ...fx, '2026-12-07': 197.55 };
const w3 = C.pendingLines(updated, regs, fx2, '2026-12-07', 'K2030');
assert.equal(w3.length, 1); assert.equal(w3[0].구분, '반품'); assert.equal(w3[0].일자, '2026-12-07'); assert.equal(w3[0].수량, -later.수량);
assert.equal(Object.keys(C.toErpRow(w3[0], 'K2030')).join(), C.ERP_COLS.join());
assert.equal(C.weekOf('2026-11-23'), '2026-11-23'); assert.equal(C.weekOf('2026-11-29'), '2026-11-23');
console.log('OK');
