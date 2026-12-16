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
// 사이트 다운로드용: 원본 시트를 한 줄 내리고 맨 위에 한국어 항목 행 추가 (모르는 항목은 원문 그대로)
const KO = { 子订单编号: '하위 주문번호', 主订单编号: '주문번호', 商品标题: '상품명', 商品价格: '상품 가격', 购买数量: '구매 수량', 外部系统编号: '외부 시스템 코드',
  商品属性: '상품 속성', 套餐信息: '세트 정보', 联系方式备注: '연락처 메모', 订单状态: '주문 상태', 商家编码: '판매자 상품코드', 支付单号: '결제번호',
  买家应付货款: '결제금액(应付)', 买家实付金额: '실결제금액(实付)', 退款状态: '환불 상태', 退款金额: '환불 금액', 订单创建时间: '주문 생성일시', 订单付款时间: '결제일시',
  淘鲜达渠道: '타오셴다 채널', 商品ID: '상품 ID', 分阶段信息: '단계별 결제 정보', 备注标签: '메모 태그', 商家备注: '판매자 메모', 主订单买家留言: '구매자 메시지',
  发货时间: '발송일시', 物流单号: '운송장번호', 物流公司: '택배사', 是否主动赔付: '자발적 보상 여부', 主动赔付金额: '자발적 보상 금액', 主动赔付出账时间: '자발적 보상 지급일시',
  应发货时间: '발송 기한', 飞猪购订单信息: '페이주 주문 정보', 免单资格: '무료 주문 자격', 免单金额: '무료 주문 금액', 百亿补贴超链订单信息: '백억 보조금 연결 주문 정보',
  超链半托管订单信息: '반위탁 연결 주문 정보', 确认收货时间: '수령 확인일시', 潮玩用户标识: '트렌디 토이 사용자 표시' };
function withKorean(wb) {
  const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
  const ws = XLSX.utils.aoa_to_sheet([aoa[0].map(h => KO[String(h).trim()] || h), ...aoa]);
  ws['!cols'] = aoa[0].map(() => ({ wch: 16 })); ws['!freeze'] = { xSplit: 0, ySplit: 2 };
  const out = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(out, ws, wb.SheetNames[0]);
  return XLSX.write(out, { bookType: 'xlsx', type: 'buffer' });
}
const r2 = v => Math.round(v * 100) / 100;
const summary = { 건수: rows.length, 수량: rows.reduce((a, r) => a + r.수량, 0), 결제금액: r2(rows.reduce((a, r) => a + r.결제금액, 0)), 환불금액: r2(rows.reduce((a, r) => a + r.환불금액, 0)) };
console.assert(summary.결제금액 >= summary.환불금액, '환불금액이 결제금액보다 큼');

const endpoint = readFileSync(new URL('../site/config.js', import.meta.url), 'utf8').match(/endpoint:\s*'([^']+)'/)[1];
const key = readFileSync(KEY_FILE, 'utf8').trim();
const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ action: 'ingest', key, kind: 'sales', period, file: file.split(/[\\/]/).pop(), summary, rows,
    images: [{ name: file.split(/[\\/]/).pop(), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: withKorean(wb).toString('base64') }] }) });
const j = await res.json();
if (!j.ok) { console.error('업로드 실패:', j.error); process.exit(1); }
console.log(`업로드 완료 · 수집ID ${j.id} · ${period} · ${summary.건수}건 · 수량 ${summary.수량} · 결제 ¥${summary.결제금액} · 환불 ¥${summary.환불금액}`);
