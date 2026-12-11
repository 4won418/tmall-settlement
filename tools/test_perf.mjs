// 목표 대비 실적·예상손익 계산 확인 (숫자는 가상값): node tools/test_perf.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { monthlyPerf } = require('../site/core.js');
const assert = (ok, m) => { if (!ok) { console.error('FAIL', m); process.exit(1); } };
const o = (일, 품번, 결제, 정가, 환불 = 0, 내부 = false) => ({ 결제일: 일, 품번, 수량: 1, 결제금액: 결제, 정가, 환불금액: 환불, 환불상태: 환불 ? '환불완료' : '없음', 내부구매: 내부 });
const orders = [o('2026-11-20', 'A', 100, 125), o('2026-11-21', 'B', 100, 100, 100), o('2026-11-22', 'A', 100, 125, 0, true), o('2026-11-23', 'C', 50, 100)];
const rates = { '2026-11-20': 200 };
const fee = { 플랫폼: 0.05, 알리페이: 0.01, TP율: 0.06, TP고정: 1000 };
const [nov, dec] = monthlyPerf(orders, rates, { '2026-11': 50000, '2026-12': 90000 }, fee, { A: 3000, B: 2000 }, '2026-11');
// 결제 250(내부구매 제외) → ₩50,000, 환불 ₩20,000, 순매출 ₩30,000
assert(nov.매출W === 50000 && nov.환불W === 20000 && nov.순매출 === 30000, '원화');
assert(nov.달성률 === 0.6, '달성률');
assert(Math.abs(nov.할인율 - (1 - 250 / 325)) < 1e-9, '할인율');
assert(nov.원가 === 3000 && nov.원가없음 === 1 && nov.수량 === 2, '원가(환불 제외, C 원가 없음)');
assert(nov.손익 === 30000 - 1500 - 300 - (1000 + 1800) - 3000, '손익');
assert(dec.목표 === 90000 && dec.순매출 === 0 && dec.손익 === null && dec.TP === 0, '미래 월');
// 주간: 11월 목표 30만(일 1만), 12월 31만(일 1만) → 11/30(월)~12/6(일) 주는 7만, 11/23 주는 11/20~11/29 중 11/23~29 = 7만
const { weeklyPerf } = require('../site/core.js');
const wk = weeklyPerf(orders, rates, { '2026-11': 300000, '2026-12': 310000 }, '2026-11-20', '2026-12-06');
assert(wk.map(w => w.주).join() === '2026-11-16,2026-11-23,2026-11-30', '주 구분 ' + wk.map(w => w.주));
assert(wk[0].목표 === 30000 && wk[1].목표 === 70000 && wk[2].목표 === 70000, '주간 목표 ' + wk.map(w => w.목표));
// 11/20·11/21(환불)·11/22(내부구매 제외) → 11/16 주 순매출 = 20000 + (20000-20000) = 20000, 11/23 주 = 10000
assert(wk[0].순매출 === 20000 && wk[1].순매출 === 10000 && wk[2].순매출 === 0, '주간 순매출 ' + wk.map(w => w.순매출));
assert(Math.abs(wk[0].달성률 - 2 / 3) < 1e-9, '주간 달성률');
console.log('OK');
