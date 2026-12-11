// 광고비 집계 검산: node tools/test_ads.mjs
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const C = require('../site/core.js');
const assert = (ok, m) => { if (!ok) { console.error('FAIL', m); process.exit(1); } };
const rates = {'2026-11-20': 200, '2026-11-23': 210}; // 11-22(일)는 직전 영업일 11-20 환율
const ads = [
  {키: 'a', 교역일: '2026-11-20', 구분: '충전', 금액: 5550},
  {키: 'b', 교역일: '2026-11-20', 구분: '소진', 금액: 249.16},
  {키: 'c', 교역일: '2026-11-22', 구분: '소진', 금액: 302.34},
  {키: 'd', 교역일: '2026-11-23', 구분: '소진', 금액: 338.88},
  {키: 'e', 교역일: '2026-12-01', 구분: '소진', 금액: 100},
];
const r = C.adsPerf(ads, rates, '2026-11-01', '2026-11-30');
assert(Math.abs(r.소진 - 890.38) < 1e-9, '소진 합계 ' + r.소진);
assert(r.충전 === 5550 && r.충전W === 1110000, '충전 원화 ' + r.충전W);
assert(r.소진W === Math.round(249.16 * 200) + Math.round(302.34 * 200) + Math.round(338.88 * 210), '소진 원화 ' + r.소진W);
assert(r.주.length === 2 && r.주[0].주 === '2026-11-16' && r.주[1].주 === '2026-11-23', '주 구분 ' + r.주.map(w => w.주));
assert(r.일.length === 3, '일별 ' + r.일.length);
console.log('ok', r.소진.toFixed(2), r.소진W);
