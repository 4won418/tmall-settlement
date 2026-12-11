// 예약 작업 수집 결과 업로드: node tools/ingest.mjs <spec.json>
// spec = {kind:'ads'|'alipay'|'sales', period:'2026-11-01 ~ 2026-11-30', summary:{...}, rows:[...], images:['C:/.../a.jpg', ...]}
// 수집 키 = 사이트 관리 탭에서 받은 파일, 저장소 밖 D:/TmallGlobal정산/.ingest_key
import { readFileSync } from 'fs';
const KEY_FILE = process.env.INGEST_KEY_FILE || 'D:/TmallGlobal정산/.ingest_key';
const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const endpoint = readFileSync(new URL('../site/config.js', import.meta.url), 'utf8').match(/endpoint:\s*'([^']+)'/)[1];
const key = readFileSync(KEY_FILE, 'utf8').trim();
const images = (spec.images || []).map(p => ({ name: p.split(/[\\/]/).pop(), mime: /\.png$/i.test(p) ? 'image/png' : 'image/jpeg', data: readFileSync(p).toString('base64') }));
const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'ingest', key, ...spec, images }) });
const j = await r.json();
if (!j.ok) { console.error('업로드 실패:', j.error); process.exit(1); }
console.log(`업로드 완료 · 수집ID ${j.id} · 캡처 ${j.files}장 · 행 ${(spec.rows || []).length}`);
