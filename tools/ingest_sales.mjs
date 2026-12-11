// 판매내역(宝贝销售明细报表) 엑셀 업로드: node tools/ingest_sales.mjs <엑셀 경로> "2026-12-01 ~ 2026-12-06"
// 주문 행은 사이트 업로드와 같은 refineTmall()로 변환, 수집 키는 ingest.mjs와 같은 파일 사용
import { readFileSync } from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const XLSX = require('D:/claude/kangol-work-hub/tools/node_modules/xlsx');
const { refineTmall } = require('../site/core.js');
const KEY_FILE = process.env.INGEST_KEY_FILE || 'D:/TmallGlobal정산/.ingest_key';

const [file, period] = process.argv.slice(2);
if (!file || !/^\d{4}-\d{2}-\d{2} ~ \d{4}-\d{2}-\d{2}$/.test(period || '')) { console.error('사용법: node tools/ingest_sales.mjs <엑셀> "yyyy-mm-dd ~ yyyy-mm-dd"'); process.exit(1); }
const wb = XLSX.read(readFileSync(file));
const rows = refineTmall(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false }));
const r2 = v => Math.round(v * 100) / 100;
const summary = { 건수: rows.length, 수량: rows.reduce((a, r) => a + r.수량, 0), 결제금액: r2(rows.reduce((a, r) => a + r.결제금액, 0)), 환불금액: r2(rows.reduce((a, r) => a + r.환불금액, 0)) };
console.assert(summary.결제금액 >= summary.환불금액, '환불금액이 결제금액보다 큼');

const endpoint = readFileSync(new URL('../site/config.js', import.meta.url), 'utf8').match(/endpoint:\s*'([^']+)'/)[1];
const key = readFileSync(KEY_FILE, 'utf8').trim();
const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ action: 'ingest', key, kind: 'sales', period, file: file.split(/[\\/]/).pop(), summary, rows }) });
const j = await res.json();
if (!j.ok) { console.error('업로드 실패:', j.error); process.exit(1); }
console.log(`업로드 완료 · 수집ID ${j.id} · ${period} · ${summary.건수}건 · 수량 ${summary.수량} · 결제 ¥${summary.결제금액} · 환불 ¥${summary.환불금액}`);
