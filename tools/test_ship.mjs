// 주문내역서 정리 테스트: node tools/test_ship.mjs <주문내역서.xlsx> <기대결과.xlsx>
import { createRequire } from 'module'; import assert from 'assert/strict';
const require = createRequire(import.meta.url);
const X = require(process.env.XLSX_PATH || 'D:/claude/kangol-work-hub/tools/node_modules/xlsx'), S = require('../site/shipping.js');
const [inp, exp] = process.argv.slice(2), sh = f => X.utils.sheet_to_json(X.readFile(f).Sheets['캉골ERP출고지시양식'], { header: 1, defval: '' });
const got = S.buildShipList(sh(inp)).map(r => S.SHIP_COLS.map(k => String(r[k])));
const want = sh(exp).slice(1).map(r => r.slice(0, 10).map(String));
assert.deepEqual(got, want); console.log('OK', got.length);
