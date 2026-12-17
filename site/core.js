// Tmall Global 정산 핵심 로직 (브라우저/Node 공용)
const ORDER_ST = {'交易成功':'거래완료','卖家已发货，等待买家确认':'발송완료(수령대기)','交易关闭':'거래종료','等待卖家发货':'발송대기','等待买家付款':'결제대기'};
const REFUND_ST = {'没有申请退款':'없음','退款成功':'환불완료','买家已经申请退款，等待卖家同意':'환불요청','退款关闭':'환불철회','卖家拒绝退款':'환불거절'};
const CARRIER = {'中通':'중통(ZTO)','圆通':'위안퉁(YTO)','申通':'선퉁(STO)','韵达':'윈다(Yunda)','顺丰':'순펑(SF)','京东':'징둥(JD)','极兔':'지투(J&T)','邮政':'중국우정(EMS)','EMS':'EMS'};
const carrier = v => { v = String(v).trim(); const k = Object.keys(CARRIER).find(k => v.includes(k)); return k ? CARRIER[k] : v; };
const num = v => { const n = parseFloat(String(v).replace(/,/g,'')); return isNaN(n) ? 0 : n; };
const ymd = v => v instanceof Date
  ? `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`
  : String(v || '').trim().slice(0,10);

function refineTmall(rows) {
  if (!rows.length || !('商家编码' in rows[0])) throw new Error('Tmall 주문 파일 형식 아님 (商家编码 열 없음)');
  return rows.filter(r => r['子订单编号']).map(r => {
    const code = String(r['商家编码'] || r['外部系统编号']).trim().toUpperCase();
    const shipped = !!String(r['发货时间']).trim();
    // 매출 기준 = 买家应付货款 (Alipay 결제·生意参谋·운영사 리포트와 동일). 实付는 플랫폼 할인 차감 후 구매자 부담액
    const paid = num(r['买家应付货款']);
    const refund = Math.min(num(r['退款金额']), paid); // 환불도 应付 기준으로 나옴
    const rs = String(r['退款状态']), os = String(r['订单状态']);
    const refunding = !['没有申请退款','退款成功','退款关闭','卖家拒绝退款'].includes(rs);
    let type;
    if (shipped) type = rs === '退款成功' ? '반품' : '판매';
    else type = (os === '交易关闭' || rs === '退款成功') ? '취소' : '미발송';
    const title = String(r['商品标题']);
    return {
      주문번호: String(r['子订单编号']), 주문일: String(r['订单创建时间']).slice(0,10),
      결제일: String(r['订单付款时间']).slice(0,10), 발송일: String(r['发货时间']).slice(0,10),
      수령확인일: String(r['确认收货时间']).slice(0,10),
      택배사: carrier(r['物流公司']), 운송장번호: String(r['物流单号']).trim(),
      품번: code.slice(0,11), 색상: code.slice(11,13), 사이즈: code.slice(13) || 'OS', SKU: code.slice(0,13),
      상품명: (title.match(/^[^㐀-鿿]*/)[0]).replace(/^KANGOL\s*/i,'').replace(/\s*\d{2}\s*$/,'').trim(),
      색상명: (String(r['商品属性']).match(/颜色分类:([^\[;]+)/) || [,''])[1].trim(),
      수량: num(r['购买数量']), 정가: num(r['商品价格']), 결제금액: paid, 실결제금액: num(r['买家实付金额']), 환불금액: refund,
      주문상태: ORDER_ST[os] || os, 환불상태: REFUND_ST[rs] || rs,
      정산구분: type, 정산확정: os === '交易成功', 비고: shipped && refunding ? '환불요청중' : '',
    };
  });
}

function parseErp(aoa) {
  const h = aoa.findIndex(r => r.includes('발생일자') && r.includes('품번'));
  if (h < 0) throw new Error('ERP 출고/반품 파일 형식 아님 (발생일자·품번 헤더 없음)');
  const H = aoa[h].map(x => String(x).trim()), c = n => H.indexOf(n);
  return aoa.slice(h+1).filter(r => r[c('구분')] && r[c('품번')]).map(r => ({
    발생일자: ymd(r[c('발생일자')]), 구분: String(r[c('구분')]).trim(),
    매장코드: String(r[c('매장코드')]), 매장명: String(r[c('매장약명')]), 전표번호: String(r[c('전표번호')]),
    품번: String(r[c('품번')]).trim().toUpperCase(), 품명: String(r[c('품명')]), 색상: String(r[c('색상')]).trim().toUpperCase(),
    수량: Math.abs(num(r[c('합계')])), 현판매가: num(r[c('현판매가')]), 금액: Math.abs(num(r[c('합계금액(V+)')])),
  })).reduce((acc, e) => { // 같은 전표·SKU(사이즈 행 분리 등)는 한 행으로 합산, 키 = 누적 저장 시 중복 판별
    e.SKU = e.품번 + e.색상; e.키 = [e.발생일자, e.구분, e.매장코드, e.전표번호, e.SKU].join('|');
    const x = acc.find(a => a.키 === e.키); if (x) { x.수량 += e.수량; x.금액 += e.금액; } else acc.push(e); return acc; }, []);
}

// 월(yyyy-mm) 기준 SKU 대조: Tmall 발송월 vs ERP 발생월
function matchErp(orders, erp, month) {
  const g = {}, row = k => g[k] = g[k] || {SKU:k, 품번:k.slice(0,11), 색상:k.slice(11), 품명:'', T출고:0, T반품:0, E출고:0, E반품:0, E금액:0};
  orders.filter(o => o.발송일.startsWith(month) && (o.정산구분 === '판매' || o.정산구분 === '반품')).forEach(o => {
    const x = row(o.SKU); x.T출고 += o.수량; if (o.정산구분 === '반품') x.T반품 += o.수량; x.품명 = x.품명 || o.상품명;
  });
  erp.filter(e => e.발생일자.startsWith(month)).forEach(e => {
    const x = row(e.SKU); x.품명 = e.품명 || x.품명;
    if (e.구분 === '반품') x.E반품 += e.수량; else { x.E출고 += e.수량; x.E금액 += e.금액; }
  });
  return Object.values(g).map(x => {
    const d1 = x.T출고 - x.E출고, d2 = x.T반품 - x.E반품;
    x.출고차이 = d1; x.반품차이 = d2;
    x.결과 = !d1 && !d2 ? '일치' : [d1 > 0 ? 'ERP 출고 누락' : d1 < 0 ? 'ERP 출고 초과' : '', d2 > 0 ? 'ERP 반품 미등록' : d2 < 0 ? 'ERP 반품 초과' : ''].filter(Boolean).join(' / ');
    return x;
  }).sort((a,b) => (a.결과==='일치') - (b.결과==='일치') || a.SKU.localeCompare(b.SKU));
}

// ERP 판매등록 업로드 양식(데이터파일처리_판매등록.xlsx) 20열 그대로
const ERP_COLS = ['업무구분','일자','거래처코드','거래처존','바코드','품번','색상','사이즈','수량','실판매금액','비고','비고2','비고3','비고4','반품구분','몰주문번호','주문자명','배송비','결제방법','자사몰행사'];
// 서울외국환중개 매매기준율 텍스트(XML <set label='26.11.23' value='200.62'/> 또는 "2026-11-23 200.62" 줄) → {날짜: 환율}
function parseRates(text) {
  const r = {};
  for (const m of String(text).matchAll(/label='(\d{2})\.(\d{2})\.(\d{2})'\s+value='([\d.]+)'/g)) r[`20${m[1]}-${m[2]}-${m[3]}`] = +m[4];
  for (const m of String(text).matchAll(/^\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})[^\d\n]+([\d,]+(?:\.\d+)?)/gm))
    r[`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`] = +m[4].replace(/,/g,'');
  return r;
}
// 휴일·주말은 직전 영업일 고시 환율 적용
function rateOn(rates, date) {
  const k = Object.keys(rates).filter(d => d <= date).sort().pop();
  return k && date.slice(0,7) >= k.slice(0,7) && (new Date(date) - new Date(k)) / 864e5 <= 7 ? rates[k] : 0;
}

// Tmall 발송시각은 송장 일괄등록 시각이라 실제 출고일과 다름 → SKU별 ERP 출고일을 주문에 배정
// 이미 판매등록된 주문은 등록 일자로 고정하고 그 수량을 ERP 출고에서 먼저 차감, 남은 출고를 미등록 주문에 발송·결제순 배정
// shortcut: 같은 SKU 안에서 어느 주문이 먼저 나갔는지는 알 수 없어 결제순 배정, 일자×SKU 합계만 ERP와 일치
const isShipped = o => o.정산구분 === '판매' || o.정산구분 === '반품';
function assignErpDates(orders, erp, regs) {
  const q = {}, sold = {};
  (regs || []).filter(r => r.구분 === '판매').forEach(r => sold[String(r.주문번호)] = r.일자);
  erp.filter(e => e.구분 !== '반품').sort((a,b) => a.발생일자.localeCompare(b.발생일자))
    .forEach(e => { (q[e.SKU] = q[e.SKU] || []).push(...Array(e.수량).fill(e.발생일자)); });
  orders.forEach(o => o.ERP출고일 = '');
  orders.filter(o => sold[o.주문번호]).forEach(o => {
    o.ERP출고일 = sold[o.주문번호]; const u = q[o.SKU] || [];
    for (let n = 0; n < o.수량; n++) { const i = u.indexOf(o.ERP출고일); u.splice(i >= 0 ? i : 0, 1); }
  });
  orders.filter(o => isShipped(o) && !sold[o.주문번호])
    .sort((a,b) => a.발송일.localeCompare(b.발송일) || a.결제일.localeCompare(b.결제일) || a.주문번호.localeCompare(b.주문번호))
    .forEach(o => { const u = (q[o.SKU] || []).splice(0, o.수량); o.ERP출고일 = u.length === o.수량 ? u[0] : ''; });
}

// 미등록 판매·반품 라인 (2026-12 기준 변경: ERP 출고일 → 수령확인일)
// 판매 = 수령확인일(确认收货时间)이 기준일 이전인 미등록 주문, 금액 = 商品价格 × 수량, 일자 = 수령확인일, 환율 = 그날 매매기준율
// 반품 = 판매 등록(또는 같은 회차 판매) 뒤 환불완료인데 반품 미등록, 판매로 등록된 금액 그대로 마이너스. 일자: 같은 회차 판매와 함께면 판매일(상쇄), 아니면 기준일
// shortcut: 부분 환불도 수량·금액 전부 반품 처리, 부분 환불이 생기면 환불금액 비율로 바꿀 것
function pendingLines(orders, regs, rates, upto, storeCode) {
  const done = new Set((regs || []).map(r => r.주문번호 + '|' + r.구분)), out = [];
  const line = (o, 구분, 일자, q, cny, note) => { const fx = rateOn(rates, 일자);
    return {키: o.주문번호 + '|' + 구분, 주문번호: o.주문번호, 구분, 일자, 품번: o.품번, 색상: o.색상, 사이즈: o.사이즈, 수량: q,
      CNY: cny, 환율: fx, 실판매금액: fx ? Math.round(cny * fx) : 0, 비고2: fx ? note : '환율 없음', 운송장번호: o.운송장번호, 상품명: o.상품명}; };
  const amt = o => Math.round((o.정가 || 0) * o.수량 * 100) / 100, soldCny = new Map((regs || []).filter(r => r.구분 === '판매').map(r => [String(r.주문번호), +r.CNY]));
  orders.filter(o => o.수령확인일 || done.has(o.주문번호 + '|판매')).sort((a,b) => (a.수령확인일 || '9').localeCompare(b.수령확인일 || '9') || a.주문번호.localeCompare(b.주문번호)).forEach(o => {
    const saleNow = !done.has(o.주문번호 + '|판매') && o.수령확인일 && o.수령확인일 <= upto;
    if (saleNow) out.push(line(o, '판매', o.수령확인일, o.수량, amt(o), o.비고));
    if (o.환불상태 === '환불완료' && !done.has(o.주문번호 + '|반품') && (saleNow || done.has(o.주문번호 + '|판매')))
      out.push(line(o, '반품', saleNow ? o.수령확인일 : upto, -o.수량, -(saleNow ? amt(o) : soldCny.get(o.주문번호) ?? amt(o)), '수령 후 환불')); // 이미 등록된 판매는 등록된 금액 그대로 취소
  });
  return out;
}
const toErpRow = (l, storeCode) => ({업무구분:7, 일자:l.일자, 거래처코드:storeCode, 거래처존:'A', 바코드:'', 품번:l.품번, 색상:l.색상, 사이즈:l.사이즈,
  수량:l.수량, 실판매금액:l.실판매금액, 비고:'¥' + (+l.CNY).toLocaleString('en-US', {maximumFractionDigits: 2}), 비고2:l.운송장번호 || '', 비고3:l.환율 || '', 비고4:l.비고2 || '', 반품구분:'', // 비고 = ¥위안 금액, 비고2 = 운송장번호, 비고3 = 환율, 비고4 = 메모
  몰주문번호:l.주문번호, 주문자명:'', 배송비:'', 결제방법:'', 자사몰행사:''});

// Tmall 주문 누적 병합: 같은 주문번호는 새 파일 값으로 덮어씀(상태 갱신)
function mergeOrders(stored, fresh) { const m = new Map(stored.map(o => [o.주문번호, o])); fresh.forEach(o => m.set(o.주문번호, o)); return [...m.values()]; }

// 주(월요일 시작) 키
function weekOf(d) { const t = new Date(d + 'T00:00:00'); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return ymd(t); }

// 내부구매 주문내역서(배송메세지 = 운송장번호) → Tmall 주문번호
// 1) 운송장번호가 같은 주문  2) 없으면(LP 번호 등) 기간 내 발송된 같은 SKU 주문 중 발송일 순
function resolveInternal(rows, orders, from, to) {
  const key = o => (o.품번 + o.색상 + (o.사이즈 || 'OS')).toUpperCase(), used = new Set(), ids = [], rest = [];
  const byTrack = new Map(orders.filter(o => o.운송장번호).map(o => [String(o.운송장번호).trim(), o]));
  rows.forEach(r => { const o = byTrack.get(String(r.배송메세지).trim()); if (o && !used.has(o.주문번호)) { used.add(o.주문번호); ids.push(o.주문번호); } else rest.push(r); });
  let sku = 0;
  rest.forEach(r => {
    const k = (r.품번 + r.색상 + (r.사이즈 || 'OS')).toUpperCase();
    const o = orders.filter(o => !used.has(o.주문번호) && key(o) === k && o.발송일 && (!from || (o.발송일 >= from && o.발송일 <= to)))
      .sort((x, y) => x.발송일.localeCompare(y.발송일) || String(x.주문번호).localeCompare(String(y.주문번호)))[0];
    if (o) { used.add(o.주문번호); ids.push(o.주문번호); sku++; }
  });
  return { ids, 운송장: ids.length - sku, SKU: sku, 미확인: rows.length - ids.length };
}

// 월별 목표 대비 실적·예상 판매손익 (내부구매 제외, 원화 = 결제일 CNY 매매기준율)
// fee: {수수료(플랫폼+알리페이), TP율} 비율, TP고정 원/월, TP고정월 {월: 원} 월별 예외 · cost: {품번: 원가(V+)} · upto: 손익을 계산할 마지막 월 · adsW: {월: 광고 사용 원화} = 마케팅비 (adsLedger)
// tagKR: 품번 → 한국 택가(원, 상품기초정보) · KR택가 = 한국 택가 × 수량, 택가없음 = 택가 미등록 수량
function monthlyPerf(orders, rates, targets, fee, cost, upto, adsW = {}, tagKR = {}) {
  const M = {}, get = k => M[k] = M[k] || {월: k, 목표: 0, 결제: 0, 택가: 0, 상품가W: 0, KR택가: 0, 택가없음: 0, 매출W: 0, 환불W: 0, 수량: 0, 원가: 0, 원가없음: 0};
  Object.keys(targets || {}).forEach(k => get(k).목표 = +targets[k] || 0);
  orders.filter(o => o.결제일 && !o.내부구매).forEach(o => {
    const m = get(o.결제일.slice(0, 7)), r = rateOn(rates, o.결제일), ref = o.환불상태 === '환불완료' ? o.환불금액 : 0;
    m.결제 += o.결제금액; m.택가 += (o.정가 || 0) * o.수량; m.상품가W += Math.round((o.정가 || 0) * o.수량 * r); if (tagKR[o.품번]) m.KR택가 += tagKR[o.품번] * o.수량; else m.택가없음 += o.수량; m.매출W += Math.round(o.결제금액 * r); m.환불W += Math.round(ref * r);
    if (!ref) { m.수량 += o.수량; const c = cost[o.품번]; if (c) m.원가 += c * o.수량; else m.원가없음 += o.수량; }
  });
  return Object.values(M).sort((a, b) => a.월.localeCompare(b.월)).map(m => {
    const 순매출 = m.매출W - m.환불W, live = m.월 <= upto;
    const 수수료 = Math.round(순매출 * (fee.수수료 ?? (fee.플랫폼 || 0) + (fee.알리페이 || 0))), 고정 = (fee.TP고정월 || {})[m.월] ?? fee.TP고정;
    const TP = live ? Math.round(고정 + 순매출 * fee.TP율) : 0, 마케팅 = live ? adsW[m.월] || 0 : 0;
    return {...m, 순매출, 달성률: m.목표 ? 순매출 / m.목표 : null, 할인율: m.택가 ? 1 - m.결제 / m.택가 : null,
      수수료, TP, 마케팅, 손익: live ? 순매출 - 수수료 - TP - 마케팅 - m.원가 : null};
  });
}

// 주간(월~일) 목표·순매출: 월 목표를 그 달 일수로 나눠 날짜별 목표를 만들고 주 단위로 합침 · from~to 날짜만 포함
function weeklyPerf(orders, rates, targets, from, to) {
  const W = {}, get = k => W[k] = W[k] || {주: k, 목표: 0, 순매출: 0};
  for (let d = new Date(from + 'T00:00:00'); ymd(d) <= to; d.setDate(d.getDate() + 1)) {
    const t = +(targets || {})[ymd(d).slice(0, 7)] || 0, days = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    get(weekOf(ymd(d))).목표 += t / days;
  }
  orders.filter(o => o.결제일 >= from && o.결제일 <= to && !o.내부구매).forEach(o => {
    const r = rateOn(rates, o.결제일), ref = o.환불상태 === '환불완료' ? o.환불금액 : 0;
    get(weekOf(o.결제일)).순매출 += Math.round(o.결제금액 * r) - Math.round(ref * r);
  });
  return Object.values(W).sort((a, b) => a.주.localeCompare(b.주)).map(w => ({...w, 목표: Math.round(w.목표), 달성률: w.목표 ? w.순매출 / Math.round(w.목표) : null}));
}

// 광고비(만상대 계정 명세): 구분 소진·충전, 원화 = 교역일 CNY 매매기준율 · from~to(교역일) 포함
// 광고 월별 원장. 돈의 흐름: 입금 계좌(입금, deposits) → 충전 → 광고 계정 → 사용(소진)
// ¥: 광고 계정은 명세의 거래 후 잔액(키 = 기록 시각 순), 입금 계좌는 입금 − 충전 누계
// ₩: 입금 환율을 선입선출로 충전에 넘기고, 충전분을 다시 선입선출로 사용에 넘김. 입금 내역이 모자라면 그 날 환율
// deposits: [{일, 인보이스일, 금액, 환율}] (환율 비면 인보이스일, 없으면 입금일 환율) · 반환 {월: [{월, 이월, 충전, 사용, 잔액, 입금이월, 입금, 입금잔액 + 각 W}], rows: 소진 거래에 W(원화) 표시}
function adsLedger(ads, rates, deposits = []) {
  const tx = ads.slice().sort((a, b) => String(a.키).localeCompare(String(b.키))), dep = [], lots = [], M = {}, rows = [];
  const W = q => Math.round(q.reduce((s, l) => s + l.left * l.rate, 0));
  // 앞 lot부터 v만큼 꺼냄 → [{left: 양, rate}] (모자라면 fb 환율)
  const take = (q, v, fb) => { const out = []; while (v > 1e-9 && q.length) { const l = q[0], t = Math.min(v, l.left); out.push({left: t, rate: l.rate}); l.left -= t; v -= t; if (l.left <= 1e-9) q.shift(); } if (v > 1e-9) out.push({left: v, rate: fb}); return out; };
  const ev = [...deposits.filter(d => d.일 && +d.금액 > 0).map(d => ({키: d.일 + ' 00:00:00', 교역일: d.일, 구분: '입금', 금액: +d.금액, 환율: +d.환율 || rateOn(rates, d.인보이스일 || d.일)})), ...tx].sort((a, b) => String(a.키).localeCompare(String(b.키)));
  const open = tx.length ? +tx[0].잔액 + (tx[0].구분 === '충전' ? -tx[0].금액 : +tx[0].금액) : 0;
  if (open > 0.005) lots.push({left: open, rate: rateOn(rates, tx[0].교역일)}); // 명세 시작 전부터 있던 광고 잔액
  let bal = open, dbal = 0;
  ev.forEach(a => {
    const k = String(a.교역일).slice(0, 7), v = +a.금액 || 0;
    const m = M[k] = M[k] || {월: k, 이월: bal, 이월W: W(lots), 충전: 0, 충전W: 0, 사용: 0, 사용W: 0, 잔액: bal, 잔액W: W(lots), 입금이월: dbal, 입금이월W: W(dep), 입금: 0, 입금W: 0};
    if (a.구분 === '입금') { dep.push({left: v, rate: a.환율}); dbal += v; m.입금 += v; m.입금W += Math.round(v * a.환율); }
    else if (a.구분 === '충전') { const got = take(dep, v, rateOn(rates, a.교역일)); dbal -= v; lots.push(...got); m.충전 += v; m.충전W += Math.round(got.reduce((s, l) => s + l.left * l.rate, 0)); rows.push(a); }
    else { const w = Math.round(take(lots, v, rateOn(rates, a.교역일)).reduce((s, l) => s + l.left * l.rate, 0)); m.사용 += v; m.사용W += w; rows.push({...a, W: w}); }
    if (a.구분 !== '입금') bal = +a.잔액;
    m.잔액 = bal; m.잔액W = W(lots); m.입금잔액 = dbal; m.입금잔액W = W(dep);
  });
  // 거래 없는 달도 이월 그대로 채움
  const ks = Object.keys(M).sort(), out = [];
  for (let d = ks[0]; d && d <= ks[ks.length - 1]; d = ymd(new Date(+d.slice(0, 4), +d.slice(5), 1)).slice(0, 7)) {
    const p = out[out.length - 1]; out.push(M[d] || {월: d, 이월: p.잔액, 이월W: p.잔액W, 충전: 0, 충전W: 0, 사용: 0, 사용W: 0, 잔액: p.잔액, 잔액W: p.잔액W, 입금이월: p.입금잔액, 입금이월W: p.입금잔액W, 입금: 0, 입금W: 0, 입금잔액: p.입금잔액, 입금잔액W: p.입금잔액W});
  }
  return {월: out, rows};
}

function adsPerf(ads, rates, from, to) {
  const R = {소진: 0, 소진W: 0, 충전: 0, 충전W: 0, 일: {}, 주: {}};
  ads.filter(a => a.교역일 >= from && a.교역일 <= to).forEach(a => {
    const v = +a.금액 || 0, w = a.W ?? Math.round(v * rateOn(rates, a.교역일)), k = a.구분 === '충전' ? '충전' : '소진';
    const wk = R.주[weekOf(a.교역일)] = R.주[weekOf(a.교역일)] || {주: weekOf(a.교역일), 소진: 0, 소진W: 0, 충전: 0, 충전W: 0};
    R[k] += v; R[k + 'W'] += w; wk[k] += v; wk[k + 'W'] += w;
    if (k === '소진') R.일[a.교역일] = (R.일[a.교역일] || 0) + v;
  });
  return {...R, 일: Object.entries(R.일).sort().map(([d, v]) => ({일: d, 소진: v})), 주: Object.values(R.주).sort((a, b) => a.주.localeCompare(b.주))};
}

// 엑셀(xlsx 바이트) 첫 시트에 그림 넣기. imgs: [{data: Uint8Array, ext: 'png'|'jpeg', row, col, w, h(px)}]
function xlsxAddImages(X, bytes, imgs) {
  if (!imgs.length) return bytes;
  const z = X.CFB.read(bytes, {type: 'buffer'}), get = n => X.CFB.find(z, '/' + n), txt = n => new TextDecoder().decode(get(n).content);
  const put = (n, v) => { const b = typeof v === 'string' ? new TextEncoder().encode(v) : v, e = get(n); if (e) e.content = b; else X.CFB.utils.cfb_add(z, n, b); };
  const E = 9525, R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  imgs.forEach((m, i) => put(`xl/media/image${i + 1}.${m.ext}`, m.data));
  put('xl/drawings/drawing1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}">${imgs.map((m, i) =>
    `<xdr:oneCellAnchor><xdr:from><xdr:col>${m.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${m.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${m.w * E}" cy="${m.h * E}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="그림 ${i + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${i + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${m.w * E}" cy="${m.h * E}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`).join('')}</xdr:wsDr>`);
  put('xl/drawings/_rels/drawing1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${imgs.map((m, i) => `<Relationship Id="rId${i + 1}" Type="${R}/image" Target="../media/image${i + 1}.${m.ext}"/>`).join('')}</Relationships>`);
  const rel = 'xl/worksheets/_rels/sheet1.xml.rels', dr = `<Relationship Id="rIdDr1" Type="${R}/drawing" Target="../drawings/drawing1.xml"/>`;
  put(rel, get(rel) ? txt(rel).replace('</Relationships>', dr + '</Relationships>') : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${dr}</Relationships>`);
  put('xl/worksheets/sheet1.xml', txt('xl/worksheets/sheet1.xml').replace('</worksheet>', '<drawing r:id="rIdDr1"/></worksheet>'));
  const ct = txt('[Content_Types].xml'), add = [...new Set(imgs.map(m => m.ext))].filter(e => !ct.includes(`Extension="${e}"`)).map(e => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('');
  put('[Content_Types].xml', ct.replace('<Override', add + '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override'));
  return X.CFB.write(z, {fileType: 'zip', type: 'array'});
}

// 엑셀 첫 시트 표 서식(양식: 광고비_정산 기준). 머리글 1~hr행 회색·가운데·테두리, 데이터 hr+1~hr+nr행 테두리, fmt(열번호) = 'cny'|'krw'|'' (#,##0.00 / #,##0)
function xlsxTableStyle(X, bytes, hr, nr, fmt) {
  const z = X.CFB.read(bytes, {type: 'buffer'}), get = n => X.CFB.find(z, '/' + n), txt = n => new TextDecoder().decode(get(n).content), put = (n, v) => { get(n).content = new TextEncoder().encode(v); };
  const B = '<border><left style="thin"><color indexed="64"/></left><right style="thin"><color indexed="64"/></right><top style="thin"><color indexed="64"/></top><bottom style="thin"><color indexed="64"/></bottom><diagonal/></border>';
  put('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="12"/><color theme="1"/><name val="맑은 고딕"/><family val="2"/><scheme val="minor"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + B + '</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="표준" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  const col = s => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  put('xl/worksheets/sheet1.xml', txt('xl/worksheets/sheet1.xml').replace(/<c r="([A-Z]+)(\d+)"( s="\d+")?/g, (_, L, R) => {
    const r = +R, k = col(L), s = r <= hr ? 4 : r <= hr + nr ? ({cny: 2, krw: 3}[fmt(k)] || 1) : 0;
    return `<c r="${L}${R}"${s ? ` s="${s}"` : ''}`;
  }));
  return X.CFB.write(z, {fileType: 'zip', type: 'array'});
}

if (typeof module !== 'undefined') module.exports = {xlsxAddImages, xlsxTableStyle, adsLedger, adsPerf, weeklyPerf, monthlyPerf, resolveInternal, isShipped, assignErpDates, pendingLines, toErpRow, mergeOrders, weekOf, parseRates, rateOn, ERP_COLS, refineTmall, parseErp, matchErp, ymd};
