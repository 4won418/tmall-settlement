/**
 * Tmall Global 판매정산 - 서버 (Google Apps Script, 구글시트에 연결된 스크립트)
 *
 * 웹페이지(GitHub Pages) → doPost(JSON, text/plain) → 이 시트에 누적
 *   사용자   가입·승인·비밀번호(해시)        주문     Tmall 주문(주문번호 기준 덮어쓰기)
 *   ERP      ERP 출고/반품(행 키 기준)       환율     하나은행 CNY 매매기준율(자동 수집)
 *   등록     ERP 판매등록 이력(주문번호+구분) 내부구매 후기용 내부구매 주문번호
 *   업로드   업로드 1회 = 1행 (삭제하면 그 업로드로 들어간 행만 지움)
 *   로그     로그인·등록 등 작업 기록
 *   설정     월별 매출목표·비용률 (공개 저장소에 두지 않으려고 시트에 보관)   원가  품번별 사후원가(V+)·복종
 * 주문·ERP·내부구매 행은 덮어쓰지 않고 업로드ID와 함께 쌓음 → 같은 키는 가장 최근 행 사용
 * 최초 1회: 편집기에서 setup() 실행 → 권한 승인 (트리거·비밀키 생성)
 */
const SHEETS = {
  '사용자': ['이메일', '이름', 'salt', 'hash', '상태', '권한', '가입일', '실패횟수', '잠금까지', 'resetHash', 'reset만료'],
  '주문': ['주문번호', '업로드ID', 'JSON'],
  'ERP': ['키', '업로드ID', 'JSON'],
  '환율': ['날짜', '환율'],
  '등록': ['키', '주문번호', '구분', '일자', '품번', '색상', '사이즈', '수량', 'CNY', '환율', '실판매금액', '배치', '등록일시', '등록자'],
  '내부구매': ['주문번호', '업로드ID', '등록자'],
  '업로드': ['업로드ID', '일시', '사용자', '종류', '파일명', '내용'],
  '설정': ['키', '값', '수정일시', '수정자'],
  '원가': ['품번', '원가', '복종명', '택가'],
  '로그': ['일시', '사용자', '작업', '내용'],
  '광고비': ['키', '교역일', '구분', '금액', '잔액', '비고', '수집ID'],
  '수집': ['수집ID', '일시', '종류', '기간', '요약', '파일'],
};
const SHOT_FOLDER = 'Tmall정산_캡처';
const TOKEN_DAYS = 7, LOCK_FAILS = 5, LOCK_MIN = 10, HASH_ROUNDS = 300;
const IMG_FOLDER = '상품기초정보_이미지포함';

function setup() {
  const ss = SpreadsheetApp.getActive();
  // 19자리 주문번호·날짜 문자열이 숫자/날짜로 자동 변환되지 않도록 키 열은 텍스트 형식
  const TEXT_COLS = { '주문': 'A:B', 'ERP': 'A:B', '환율': 'A:A', '등록': 'A:D', '내부구매': 'A:B', '업로드': 'A:A', '설정': 'A:A', '원가': 'A:A', '광고비': 'A:B', '수집': 'A:A' };
  Object.keys(SHEETS).forEach(n => { let sh = ss.getSheetByName(n); if (!sh) sh = ss.insertSheet(n);
    if (TEXT_COLS[n]) sh.getRange(TEXT_COLS[n]).setNumberFormat('@');
    if (sh.getLastRow() === 0) sh.appendRow(SHEETS[n]); sh.setFrozenRows(1); });
  const d = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1'); if (d && ss.getSheets().length > 1) ss.deleteSheet(d);
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SECRET')) p.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('refreshFx').timeBased().everyDays(1).atHour(10).create();
  refreshFx();
  MailApp.getRemainingDailyQuota(); DriveApp.getRootFolder(); // 권한 요청용
}

function doGet() { return out_({ ok: true, msg: 'tmall settlement endpoint' }); }

function doPost(e) {
  let req; try { req = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: '잘못된 요청' }); }
  try {
    const a = req.action;
    if (a === 'login') return out_(login_(req));
    if (a === 'signup') return out_(signup_(req));
    if (a === 'resetRequest') return out_(resetRequest_(req));
    if (a === 'resetConfirm') return out_(resetConfirm_(req));
    if (a === 'ingest') return out_(clearAfter_(withLock_(() => ingest_(req))));
    if (a === 'ticket' || a === 'pull') return out_(stageKey_(req) || (a === 'ticket' ? ticket_() : pull_(req.ticket)));
    if (a === 'stage') return out_(stage_(req));
    const u = auth_(req.token); if (!u) return out_({ ok: false, error: '로그인이 필요합니다', auth: false });
    if (a === 'me') return out_({ ok: true, user: pub_(u) });
    if (a === 'data') return out_(data_(u));
    if (a === 'upload') return out_(clearAfter_(withLock_(() => upload_(req, u))));
    if (a === 'deleteUpload') return out_(clearAfter_(withLock_(() => deleteUpload_(req.id, u))));
    if (a === 'register') return out_(clearAfter_(withLock_(() => register_(req.lines, u))));
    if (a === 'images') return out_(images_(req.codes));
    if (a === 'refreshFx') { refreshFx(); return out_({ ok: true }); }
    if (a === 'shot') return out_(shot_(req.id));
    if (u.권한 !== 'admin') return out_({ ok: false, error: '관리자 권한 필요' });
    if (a === 'users') return out_({ ok: true, users: users_().map(pub_) });
    if (a === 'setUser') return out_(withLock_(() => setUser_(req, u)));
    if (a === 'setConfig') return out_(clearAfter_(withLock_(() => setConfig_(req.key, req.value, u))));
    if (a === 'setCosts') return out_(clearAfter_(withLock_(() => setCosts_(req.rows, u))));
    if (a === 'cancelBatch') return out_(clearAfter_(withLock_(() => cancelBatch_(req.batch, u))));
    if (a === 'ingestKey') return out_(ingestKey_(u));
    return out_({ ok: false, error: '알 수 없는 작업' });
  } catch (x) { return out_({ ok: false, error: String(x.message || x) }); }
}

/* ---------- 인증 ---------- */
function hash_(salt, pw) {
  let h = salt + '|' + pw;
  for (let i = 0; i < HASH_ROUNDS; i++) h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8));
  return h;
}
function sign_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, PropertiesService.getScriptProperties().getProperty('SECRET'))); }
function token_(email) { const exp = Date.now() + TOKEN_DAYS * 864e5, body = email + '|' + exp; return Utilities.base64EncodeWebSafe(body) + '.' + sign_(body); }
function auth_(t) {
  if (!t) return null; const [b, s] = String(t).split('.'); let body; try { body = Utilities.newBlob(Utilities.base64DecodeWebSafe(b)).getDataAsString(); } catch (x) { return null; }
  if (sign_(body) !== s) return null; const [email, exp] = body.split('|'); if (+exp < Date.now()) return null;
  const u = users_().find(x => x.이메일 === email); return u && u.상태 === '승인' ? u : null;
}
function users_() { const sh = sheet_('사용자'), v = sh.getDataRange().getValues(), h = v[0];
  return v.slice(1).map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => o[k] = r[j]); return o; }); }
function saveUser_(u) { const sh = sheet_('사용자'); sh.getRange(u._row, 1, 1, SHEETS['사용자'].length).setValues([SHEETS['사용자'].map(k => u[k] === undefined ? '' : u[k])]); }
function pub_(u) { return { 이메일: u.이메일, 이름: u.이름, 상태: u.상태, 권한: u.권한, 가입일: u.가입일 }; }
const norm_ = s => String(s || '').trim().toLowerCase();
function validPw_(pw) { return String(pw || '').length >= 8; }

function login_(r) {
  const email = norm_(r.email), u = users_().find(x => x.이메일 === email);
  const fail = { ok: false, error: '이메일 또는 비밀번호가 맞지 않습니다' };
  if (!u) return fail;
  if (u.잠금까지 && +new Date(u.잠금까지) > Date.now()) return { ok: false, error: `로그인 ${LOCK_MIN}분 잠금 중입니다. 잠시 후 다시 시도해 주세요` };
  if (hash_(u.salt, r.password) !== u.hash) {
    u.실패횟수 = (+u.실패횟수 || 0) + 1; if (u.실패횟수 >= LOCK_FAILS) { u.잠금까지 = new Date(Date.now() + LOCK_MIN * 6e4); u.실패횟수 = 0; }
    saveUser_(u); return fail;
  }
  if (u.상태 === '대기') return { ok: false, error: '관리자 승인 대기 중입니다' };
  if (u.상태 !== '승인') return { ok: false, error: '사용이 허가되지 않은 계정입니다' };
  u.실패횟수 = 0; u.잠금까지 = ''; saveUser_(u);
  return { ok: true, token: token_(email), user: pub_(u) };
}
function signup_(r) {
  return withLock_(() => {
    const email = norm_(r.email), name = String(r.name || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: '이메일 형식을 확인해 주세요' };
    if (!name) return { ok: false, error: '이름을 입력해 주세요' };
    if (!validPw_(r.password)) return { ok: false, error: '비밀번호는 8자 이상' };
    const list = users_(); if (list.some(x => x.이메일 === email)) return { ok: false, error: '이미 가입된 이메일입니다' };
    const first = list.length === 0, salt = Utilities.getUuid();
    sheet_('사용자').appendRow([email, name, salt, hash_(salt, r.password), first ? '승인' : '대기', first ? 'admin' : 'user', new Date(), 0, '', '', '']);
    log_(email, '가입신청', first ? '첫 사용자 → 관리자' : '');
    if (!first) list.filter(x => x.권한 === 'admin' && x.상태 === '승인').forEach(a =>
      MailApp.sendEmail(a.이메일, '[Tmall 정산] 가입 승인 요청', `${name} (${email}) 님이 가입을 신청했습니다.\n사이트 [관리] 탭에서 승인해 주세요.`));
    return { ok: true, msg: first ? '관리자 계정으로 가입되었습니다. 로그인해 주세요' : '가입 신청 완료. 관리자 승인 후 로그인할 수 있습니다' };
  });
}
function resetRequest_(r) {
  const email = norm_(r.email), u = users_().find(x => x.이메일 === email);
  if (u && u.상태 === '승인') {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    u.resetHash = hash_(u.salt, 'reset:' + code); u.reset만료 = new Date(Date.now() + 10 * 6e4); saveUser_(u);
    MailApp.sendEmail(email, '[Tmall 정산] 비밀번호 재설정 인증코드', `인증코드: ${code}\n10분 안에 입력해 주세요. 요청하지 않았다면 무시하세요.`);
  }
  return { ok: true, msg: '가입된 이메일이면 인증코드를 보냈습니다 (10분 유효)' };
}
function resetConfirm_(r) {
  return withLock_(() => {
    const email = norm_(r.email), u = users_().find(x => x.이메일 === email), bad = { ok: false, error: '인증코드가 맞지 않거나 만료되었습니다' };
    if (!u || !u.resetHash || +new Date(u.reset만료) < Date.now()) return bad;
    if (hash_(u.salt, 'reset:' + String(r.code).trim()) !== u.resetHash) { // 5회 틀리면 코드 무효(6자리 대입 방지)
      u.실패횟수 = (+u.실패횟수 || 0) + 1; if (u.실패횟수 >= LOCK_FAILS) { u.resetHash = ''; u.실패횟수 = 0; } saveUser_(u); return bad; }
    if (!validPw_(r.password)) return { ok: false, error: '비밀번호는 8자 이상' };
    u.salt = Utilities.getUuid(); u.hash = hash_(u.salt, r.password); u.resetHash = ''; u.reset만료 = ''; u.실패횟수 = 0; u.잠금까지 = '';
    saveUser_(u); log_(email, '비밀번호 재설정', ''); return { ok: true, msg: '비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요' };
  });
}
function setUser_(r, admin) {
  const u = users_().find(x => x.이메일 === norm_(r.email)); if (!u) return { ok: false, error: '사용자 없음' };
  if (u.이메일 === admin.이메일 && (r.상태 !== '승인' || r.권한 !== 'admin')) return { ok: false, error: '본인 관리자 권한은 바꿀 수 없습니다' };
  const wasPending = u.상태 === '대기'; u.상태 = r.상태 || u.상태; u.권한 = r.권한 || u.권한; saveUser_(u);
  if (wasPending && u.상태 === '승인') MailApp.sendEmail(u.이메일, '[Tmall 정산] 가입 승인 완료', '가입이 승인되었습니다. 사이트에서 로그인해 주세요.');
  log_(admin.이메일, '사용자 변경', `${u.이메일} ${u.상태}/${u.권한}`); return { ok: true, users: users_().map(pub_) };
}

/* ---------- 데이터 ---------- */
// 매일 10시 트리거가 환율을 갱신. 트리거가 멈췄을 때만(36시간 경과) 요청 중에 갱신
function data_(u) {
  if (Date.now() - (+PropertiesService.getScriptProperties().getProperty('FX_AT') || 0) > 36 * 36e5) { try { refreshFx(); } catch (x) {} }
  return Object.assign({ ok: true, user: pub_(u) }, dataCached_());
}
// 시트 읽기 결과를 스크립트 캐시에 조각으로 보관(값 하나 100KB 제한). 쓰기 작업 뒤 dataClear_로 비움
// shortcut: 시트를 직접 고친 내용은 캐시가 끝날 때(1시간)까지 안 보임, 바로 보려면 관리자 탭에서 아무 설정이나 저장
const DATA_TTL = 3600, DATA_CHUNK = 25000;
function dataCached_() {
  const c = CacheService.getScriptCache(), n = +c.get('D:n') || 0, keys = [...Array(n).keys()].map(i => 'D:' + i);
  if (n) { const got = c.getAll(keys); if (keys.every(k => got[k] != null)) try { return JSON.parse(keys.map(k => got[k]).join('')); } catch (x) {} }
  const d = dataRead_(), str = JSON.stringify(d), parts = {};
  for (let i = 0, k = 0; i < str.length; i += DATA_CHUNK, k++) parts['D:' + k] = str.slice(i, i + DATA_CHUNK);
  try { c.putAll(parts, DATA_TTL); c.put('D:n', String(Object.keys(parts).length), DATA_TTL); } catch (x) {} // 너무 크면 캐시 없이
  return d;
}
function dataClear_() { CacheService.getScriptCache().remove('D:n'); }
function dataRead_() {
  const p = PropertiesService.getScriptProperties();
  // 같은 키는 마지막(가장 최근 업로드) 행만
  const json = n => [...new Map(sheet_(n).getDataRange().getValues().slice(1).map(r => [String(r[0]), JSON.parse(r[2])])).values()];
  const rows = n => { const v = sheet_(n).getDataRange().getValues(), h = v[0]; return v.slice(1).map(r => Object.fromEntries(h.map((k, j) => [k, r[j] instanceof Date ? fmt_(r[j], k === '일자' || k === '날짜') : r[j]]))); };
  const fx = {}; rows('환율').forEach(r => fx[r.날짜] = +r.환율);
  return { orders: json('주문'), erp: json('ERP'), fx, fxAt: p.getProperty('FX_AT'),
    regs: rows('등록'), internal: [...new Set(rows('내부구매').map(r => String(r.주문번호)))],
    uploads: rows('업로드').reverse(),
    ads: json2_('광고비'), shots: rows('수집').reverse(),
    config: Object.fromEntries(rows('설정').map(r => [r.키, JSON.parse(r.값 || 'null')])),
    costs: sheet_('원가').getDataRange().getValues().slice(1).map(r => [String(r[0]), +r[1], String(r[2]), +r[3] || 0]) };
}
const UPLOAD_KIND = { orders: ['주문', 'Tmall 주문', 3], erp: ['ERP', 'ERP 출고/반품', 3], internal: ['내부구매', '내부구매', 3] };
function upload_(r, u) {
  const k = UPLOAD_KIND[r.kind]; if (!k) return { ok: false, error: '알 수 없는 업로드 종류' };
  const list = r.kind === 'internal' ? r.ids : r.rows;
  if (!Array.isArray(list) || !list.length) return { ok: false, error: '저장할 행이 없습니다' };
  const id = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 6);
  const key = r.kind === 'orders' ? '주문번호' : '키';
  const rows = r.kind === 'internal' ? [...new Set(list.map(String))].filter(Boolean).map(x => [x, id, u.이메일])
    : list.filter(o => o && o[key]).map(o => [String(o[key]), id, JSON.stringify(o)]);
  if (!rows.length) return { ok: false, error: '저장할 행이 없습니다' };
  const sh = sheet_(k[0]), r0 = sh.getLastRow() + 1;
  sh.getRange(r0, 1, rows.length, 2).setNumberFormat('@'); sh.getRange(r0, 1, rows.length, k[2]).setValues(rows);
  const info = String(r.summary || rows.length + '행').slice(0, 300);
  const up = sheet_('업로드'), r1 = up.getLastRow() + 1; up.getRange(r1, 1).setNumberFormat('@');
  up.getRange(r1, 1, 1, 6).setValues([[id, new Date(), u.이메일, k[1], String(r.file || '').slice(0, 200), info]]);
  return { ok: true, id, rows: rows.length };
}
function deleteUpload_(id, u) {
  id = String(id || ''); if (!id) return { ok: false, error: '업로드ID 없음' };
  const up = sheet_('업로드'), v = up.getDataRange().getValues(), i = v.findIndex((r, j) => j > 0 && String(r[0]) === id);
  if (i < 0) return { ok: false, error: '이미 삭제된 업로드입니다' };
  let n = 0;
  ['주문', 'ERP', '내부구매'].forEach(name => { const sh = sheet_(name), d = sh.getDataRange().getValues();
    // 아래에서 위로, 연속 구간은 한 번에 지움
    for (let e = d.length - 1; e >= 1; e--) { if (String(d[e][1]) !== id) continue; let s0 = e; while (s0 - 1 >= 1 && String(d[s0 - 1][1]) === id) s0--; sh.deleteRows(s0 + 1, e - s0 + 1); n += e - s0 + 1; e = s0; } });
  up.deleteRow(i + 1);
  log_(u.이메일, '업로드 삭제', `${v[i][3]} · ${v[i][4]} · ${n}행`); return { ok: true, removed: n };
}
const CONFIG_KEYS = ['목표', '비용', '입금'];
function setConfig_(key, value, u) {
  if (CONFIG_KEYS.indexOf(key) < 0) return { ok: false, error: '알 수 없는 설정' };
  const sh = sheet_('설정'), v = sh.getDataRange().getValues(), i = v.findIndex((r, j) => j > 0 && r[0] === key), row = [key, JSON.stringify(value), new Date(), u.이메일];
  if (i > 0) sh.getRange(i + 1, 1, 1, 4).setValues([row]); else sh.appendRow(row);
  log_(u.이메일, '설정 변경', key); return { ok: true };
}
function setCosts_(list, u) {
  if (!Array.isArray(list) || !list.length) return { ok: false, error: '원가 행이 없습니다' };
  const rows = list.filter(r => r && r[0] && +r[1] > 0).map(r => [String(r[0]), +r[1], String(r[2] || ''), +r[3] || 0]); // 택가 = 한국 택가(원)
  const sh = sheet_('원가'); sh.getRange(1, 4).setValue('택가'); // 택가 열이 없던 기존 시트에 머리글 추가
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 4).clearContent();
  sh.getRange(2, 1, rows.length, 1).setNumberFormat('@'); sh.getRange(2, 1, rows.length, 4).setValues(rows);
  log_(u.이메일, '원가 등록', rows.length + '개 품번'); return { ok: true, n: rows.length };
}
function register_(lines, u) {
  if (!Array.isArray(lines) || !lines.length) return { ok: false, error: '등록할 행이 없습니다' };
  const sh = sheet_('등록'), have = new Set(sh.getDataRange().getValues().slice(1).map(r => String(r[0])));
  const dup = lines.filter(l => have.has(l.키)); if (dup.length) return { ok: false, error: `이미 등록된 건 ${dup.length}개가 있습니다. 새로고침 후 다시 받아 주세요` };
  const batch = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd-HHmmss'), now = new Date();
  const rows = lines.map(l => [l.키, l.주문번호, l.구분, l.일자, l.품번, l.색상, l.사이즈, l.수량, l.CNY, l.환율, l.실판매금액, batch, now, u.이메일]);
  const r0 = sh.getLastRow() + 1; sh.getRange(r0, 1, rows.length, 4).setNumberFormat('@'); sh.getRange(r0, 1, rows.length, rows[0].length).setValues(rows);
  log_(u.이메일, '판매등록 확정', `${batch} · ${rows.length}행`); return { ok: true, batch };
}
function cancelBatch_(batch, u) {
  const sh = sheet_('등록'), v = sh.getDataRange().getValues(); let n = 0;
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][11]) === String(batch)) { sh.deleteRow(i + 1); n++; }
  log_(u.이메일, '판매등록 취소', `${batch} · ${n}행`); return { ok: true, removed: n };
}

/* ---------- 자동 수집 (예약 작업이 화면 캡처·금액을 올림) ---------- */
// 수집 키: 공개 저장소에 두지 않으려고 스크립트 속성에 보관, 관리자가 사이트에서 발급
function ingestKey_(u) {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('INGEST_KEY')) p.setProperty('INGEST_KEY', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  log_(u.이메일, '수집 키 발급', ''); return { ok: true, key: p.getProperty('INGEST_KEY') };
}
const INGEST_KIND = { ads: '광고비', alipay: '알리페이 정산', sales: '판매내역' };
function ingest_(r) {
  const key = PropertiesService.getScriptProperties().getProperty('INGEST_KEY');
  if (!key || r.key !== key) return { ok: false, error: '수집 키가 맞지 않습니다' };
  if (!INGEST_KIND[r.kind]) return { ok: false, error: '알 수 없는 수집 종류' };
  const id = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 6);
  const it = DriveApp.getFoldersByName(SHOT_FOLDER), dir = it.hasNext() ? it.next() : DriveApp.createFolder(SHOT_FOLDER);
  const files = (r.images || []).slice(0, 10).map(im => dir.createFile(Utilities.newBlob(Utilities.base64Decode(im.data), im.mime || 'image/jpeg', `${r.kind}_${id}_${im.name}`)).getId());
  if (r.kind === 'ads' && Array.isArray(r.rows) && r.rows.length) {
    const rows = r.rows.filter(x => x && x.키 && x.교역일).map(x => [String(x.키), String(x.교역일), String(x.구분), +x.금액 || 0, +x.잔액 || 0, String(x.비고 || ''), id]);
    const sh = sheet_('광고비'), r0 = sh.getLastRow() + 1;
    sh.getRange(r0, 1, rows.length, 2).setNumberFormat('@'); sh.getRange(r0, 1, rows.length, rows[0].length).setValues(rows);
  }
  // 판매내역: refineTmall 결과를 사이트 업로드와 같은 주문 시트에 누적 (주문번호 기준 최신 행 사용)
  if (r.kind === 'sales') { const u = upload_({ kind: 'orders', rows: r.rows, file: r.file, summary: `${r.period || ''} · ${(r.rows || []).length}건` }, { 이메일: '자동 수집' }); if (!u.ok) return u; }
  const s = sheet_('수집'), mon = String(r.period || '').slice(0, 7);
  // 같은 종류·같은 월의 이전 캡처는 새 캡처로 교체 (행 삭제 + 드라이브 파일 휴지통)
  if (/^\d{4}-\d{2}$/.test(mon)) s.getDataRange().getValues().map((v, i) => [v, i + 1]).slice(1).reverse()
    .filter(([v]) => v[2] === INGEST_KIND[r.kind] && String(v[3]).slice(0, 7) === mon)
    .forEach(([v, n]) => { [].concat(JSON.parse(v[5] || '[]')).forEach(f => { try { DriveApp.getFileById(f).setTrashed(true); } catch (e) {} }); s.deleteRow(n); });
  const r1 = s.getLastRow() + 1; s.getRange(r1, 1).setNumberFormat('@');
  s.getRange(r1, 1, 1, 6).setValues([[id, new Date(), INGEST_KIND[r.kind], String(r.period || ''), JSON.stringify(r.summary || {}), JSON.stringify(files)]]);
  log_('자동 수집', INGEST_KIND[r.kind], `${r.period || ''} · 캡처 ${files.length}장`); return { ok: true, id, files: files.length };
}
// 파일 중계: 千牛 페이지가 받은 엑셀을 일회용 번호(10분)로 드라이브에 잠시 올리고, PC 도구가 수집 키로 내려받은 뒤 삭제
// (외부 페이지에 수집 키를 넣지 않으려는 구조, 번호는 1회 업로드만 허용)
function stageKey_(r) { const key = PropertiesService.getScriptProperties().getProperty('INGEST_KEY'); return !key || r.key !== key ? { ok: false, error: '수집 키가 맞지 않습니다' } : null; }
function ticket_() { const t = Utilities.getUuid().replace(/-/g, ''); CacheService.getScriptCache().put('stage_' + t, 'open', 600); return { ok: true, ticket: t }; }
function stage_(r) {
  const c = CacheService.getScriptCache(), k = 'stage_' + String(r.ticket || '');
  if (c.get(k) !== 'open') return { ok: false, error: '번호가 없거나 만료됨' };
  const data = String(r.data || ''); if (!data || data.length > 8e6) return { ok: false, error: '파일 없음 또는 너무 큼' };
  const it = DriveApp.getFoldersByName(SHOT_FOLDER), dir = it.hasNext() ? it.next() : DriveApp.createFolder(SHOT_FOLDER);
  const f = dir.createFile(Utilities.newBlob(Utilities.base64Decode(data), 'application/octet-stream', 'stage_' + String(r.name || 'file').replace(/[^\w.\-]/g, '').slice(0, 80)));
  c.put(k, f.getId(), 600); return { ok: true, size: f.getSize() };
}
function pull_(t) {
  const c = CacheService.getScriptCache(), k = 'stage_' + String(t || ''), id = c.get(k);
  if (!id || id === 'open') return { ok: false, error: '올라온 파일 없음' };
  const f = DriveApp.getFileById(id), out = { ok: true, name: f.getName().replace(/^stage_/, ''), data: Utilities.base64Encode(f.getBlob().getBytes()) };
  f.setTrashed(true); c.remove(k); return out;
}
// 캡처 보기: 수집 시트에 기록된 파일만 (임의 드라이브 파일 열람 방지)
function shot_(fid) {
  fid = String(fid || ''); if (!fid || !sheet_('수집').getDataRange().getValues().slice(1).some(r => String(r[5]).indexOf('"' + fid + '"') >= 0)) return { ok: false, error: '캡처 없음' };
  const b = DriveApp.getFileById(fid).getBlob(); return { ok: true, url: 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()) };
}
function json2_(n) { // 키(첫 열) 기준 마지막 행만, 머리글을 키로
  const v = sheet_(n).getDataRange().getValues(), h = v[0];
  return [...new Map(v.slice(1).map(r => [String(r[0]), Object.fromEntries(h.map((k, j) => [k, r[j] instanceof Date ? fmt_(r[j], true) : r[j]]))])).values()];
}

/* ---------- 환율 (하나은행 CNY 매매기준율, 날짜별 최종 고시 · 네이버 금융 제공) ---------- */
// shortcut: 공식 API가 아닌 네이버 금융 내부 주소, 막히거나 형식이 바뀌면 이 함수만 다른 출처로 교체
const FX_URL = 'https://api.stock.naver.com/marketindex/exchange/FX_CNYKRW/prices?pageSize=60&page=';
function refreshFx() {
  const from = Utilities.formatDate(new Date(Date.now() - 400 * 864e5), 'Asia/Seoul', 'yyyy-MM-dd'), got = new Map();
  for (let pg = 1; pg <= 10; pg++) { // 한 쪽 60영업일, 400일 전까지
    const a = JSON.parse(UrlFetchApp.fetch(FX_URL + pg, { muteHttpExceptions: true }).getContentText());
    if (!Array.isArray(a) || !a.length) break;
    a.forEach(x => { if (/^\d{4}-\d{2}-\d{2}$/.test(x.localTradedAt) && +x.closePrice > 0) got.set(x.localTradedAt, +x.closePrice); });
    if (a[a.length - 1].localTradedAt < from) break;
  }
  if (!got.size) throw new Error('환율 데이터 없음');
  // 받아 온 기간은 새 값으로 통째로 교체(이전 출처 값이 남지 않게), 그보다 오래된 날짜만 유지. 한 번에 쓰기
  const sh = sheet_('환율'), old = sh.getDataRange().getValues().slice(1).map(r => [r[0] instanceof Date ? fmt_(r[0], true) : String(r[0]), +r[1]]);
  const min = [...got.keys()].sort()[0], rows = [...old.filter(r => r[0] < min), ...got].sort((a, b) => a[0].localeCompare(b[0]));
  if (old.length > rows.length) sh.getRange(rows.length + 2, 1, old.length - rows.length, 2).clearContent();
  sh.getRange(2, 1, rows.length, 1).setNumberFormat('@'); sh.getRange(2, 1, rows.length, 2).setValues(rows);
  PropertiesService.getScriptProperties().setProperty('FX_AT', String(Date.now()));
  dataClear_();
}

/* ---------- 상품 이미지 (구글드라이브 상품기초정보_이미지포함/Image/{시즌}/{품번}.jpg) ---------- */
function images_(codes) {
  const cache = CacheService.getScriptCache(), res = {};
  (codes || []).slice(0, 20).forEach(c => {
    c = String(c).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!c) return;
    const hit = cache.get('img:' + c); if (hit) { res[c] = hit === '-' ? null : hit; return; }
    let url = null; const it = DriveApp.getFilesByName(c + '.jpg');
    while (it.hasNext()) { const f = it.next(); const path = parents_(f); if (path.indexOf(IMG_FOLDER) < 0) continue;
      const th = f.getThumbnail(); if (th) { url = 'data:' + th.getContentType() + ';base64,' + Utilities.base64Encode(th.getBytes()); break; } }
    if (url && url.length < 95000) cache.put('img:' + c, url, 21600); else if (!url) cache.put('img:' + c, '-', 3600);
    res[c] = url;
  });
  return { ok: true, images: res };
}
function parents_(f) { const out = []; let p = f.getParents(); for (let i = 0; i < 6 && p.hasNext(); i++) { const x = p.next(); out.push(x.getName()); p = x.getParents(); } return out.join('/'); }

/* ---------- 공통 ---------- */
function sheet_(n) { const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName(n);
  if (!sh && SHEETS[n]) { sh = ss.insertSheet(n); sh.appendRow(SHEETS[n]); sh.setFrozenRows(1); } // 나중에 추가된 시트(업로드)는 첫 사용 때 생성
  if (!sh) throw new Error(`시트 없음: ${n} (setup 실행 필요)`); return sh; }
function clearAfter_(r) { dataClear_(); return r; }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function withLock_(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }
function log_(who, what, detail) { sheet_('로그').appendRow([new Date(), who, what, detail]); }
// 이 시트에서 읽은 일시는 시트 시간대(America/Los_Angeles)의 벽시계 값을 UTC로 읽은 값 → 시트 시간대 오프셋만큼 되돌림 (2026-12-11 실측: 15:45 기록 → 07:45로 읽힘)
let tzFix_;
function fmt_(d, dateOnly) {
  if (tzFix_ == null) { const z = Utilities.formatDate(d, SpreadsheetApp.getActive().getSpreadsheetTimeZone(), 'Z'); tzFix_ = -(z[0] === '-' ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(3)) * 6e4; }
  return dateOnly ? Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd') : Utilities.formatDate(new Date(d.getTime() + tzFix_), 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}
