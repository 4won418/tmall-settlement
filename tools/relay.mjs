// 파일 중계 (저장 창 없이 千牛 엑셀 받기)
//   node tools/relay.mjs ticket              → 10분짜리 일회용 번호 출력 (페이지가 이 번호로 서버에 파일을 올림)
//   node tools/relay.mjs pull <번호> <저장경로> → 올라온 파일을 내려받아 저장, 서버 사본은 삭제
import { readFileSync, writeFileSync } from 'fs';
const KEY_FILE = process.env.INGEST_KEY_FILE || 'D:/TmallGlobal정산/.ingest_key';
const endpoint = readFileSync(new URL('../site/config.js', import.meta.url), 'utf8').match(/endpoint:\s*'([^']+)'/)[1];
const key = readFileSync(KEY_FILE, 'utf8').trim();
const [cmd, ticket, out] = process.argv.slice(2);
if (!['ticket', 'pull'].includes(cmd) || (cmd === 'pull' && !(ticket && out))) { console.error('사용법: relay.mjs ticket | relay.mjs pull <번호> <저장경로>'); process.exit(1); }
const j = await (await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: cmd, key, ticket }) })).json();
if (!j.ok) { console.error('실패:', j.error); process.exit(1); }
if (cmd === 'ticket') console.log(j.ticket);
else { const b = Buffer.from(j.data, 'base64'); if (b.slice(0, 2).toString() !== 'PK') { console.error('실패: 엑셀(xlsx) 파일이 아님'); process.exit(1); } writeFileSync(out, b); console.log(`저장 완료 · ${out} · ${b.length}바이트`); }
