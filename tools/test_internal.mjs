// 내부구매 주문내역서 → 주문번호 확인: node tools/test_internal.mjs <내부구매 주문내역서.xlsx> <ExportOrderList.xlsx>
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const X = require(process.env.XLSX_PATH || 'D:/claude/kangol-work-hub/tools/node_modules/xlsx');
const C = require('../site/core.js'), { buildShipList } = require('../site/shipping.js');
const [ibF, orderF] = process.argv.slice(2);
const assert = (ok, m) => { if (!ok) { console.error('FAIL', m); process.exit(1); } };
const wb = X.readFile(ibF);
const rows = wb.SheetNames.flatMap(n => { try { return buildShipList(X.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '' })); } catch (x) { return []; } });
const ow = X.readFile(orderF, { cellDates: true });
const orders = C.refineTmall(X.utils.sheet_to_json(ow.Sheets[ow.SheetNames[0]], { defval: '' }));
const r = C.resolveInternal(rows, orders, '2026-11-21', '2026-11-27');
const hit = orders.filter(o => r.ids.includes(o.주문번호));
console.log(`주문내역서 ${rows.length} · 확인 ${r.ids.length} (운송장 ${r.운송장} · 품목 ${r.SKU} · 미확인 ${r.미확인}) · ¥${hit.reduce((s, o) => s + o.결제금액, 0).toFixed(2)}`);
assert(new Set(r.ids).size === r.ids.length, '주문번호 중복');
assert(r.ids.length + r.미확인 === rows.length, '건수');
// 품목으로 찾은 주문도 SKU별 개수가 주문내역서와 같아야 함
const key = o => (o.품번 + o.색상 + (o.사이즈 || 'OS')).toUpperCase(), cnt = (a, f) => a.reduce((m, x) => (m[f(x)] = (m[f(x)] || 0) + 1, m), {});
const A = cnt(rows, x => (x.품번 + x.색상 + x.사이즈).toUpperCase()), B = cnt(hit, key);
Object.keys(A).forEach(k => assert(A[k] === B[k], 'SKU 개수 ' + k));
console.log('발송일', cnt(hit, o => o.발송일));
// 같은 결과를 두 번 넣어도 내부구매 집합은 그대로 (서버는 Set으로 합침)
assert(new Set([...r.ids, ...r.ids]).size === r.ids.length, '재업로드');
console.log('OK');
