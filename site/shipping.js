// 와이톤 티몰 주문내역서 → 캉골 ERP 출고지시 양식 정리 + 운송장 PDF 순번 기재
// 주문내역서 '캉골ERP출고지시양식' 시트: 색상 칸에 상품코드(품번11+색상2+사이즈)가 들어와 있음 → 품번·색상 분리, 배송메세지(운송장번호) 내림차순
const SHIP_COLS = ['품번', '색상', '사이즈', '지시수량', '받는분성명', '전화번호', '우편번호', '주소1', '주소2', '배송메세지'];

function buildShipList(aoa) {
  const h = aoa.findIndex(r => r.map(x => String(x).trim()).includes('배송메세지') && r.map(x => String(x).trim()).includes('품번'));
  if (h < 0) throw new Error("주문내역서 형식 아님 ('캉골ERP출고지시양식' 시트의 품번·배송메세지 헤더 없음)");
  const H = aoa[h].map(x => String(x).trim()), c = n => H.indexOf(n);
  return aoa.slice(h + 1).filter(r => String(r[c('배송메세지')]).trim() && String(r[c('색상')]).trim()).map(r => {
    const code = String(r[c('색상')]).trim().toUpperCase().replace(/\s/g, ''), size = String(r[c('사이즈')]).trim().toUpperCase() || 'OS';
    if (code.length < 13) throw new Error(`상품코드 형식 확인 필요: ${code}`);
    const o = {}; SHIP_COLS.forEach(k => o[k] = r[c(k)] ?? '');
    return { ...o, 품번: code.slice(0, 11), 색상: code.slice(11, 13), 사이즈: size, 배송메세지: String(r[c('배송메세지')]).trim(), 상품명: String(r[c('품번')]).trim() };
  }).sort((a, b) => b.배송메세지.length - a.배송메세지.length || b.배송메세지.localeCompare(a.배송메세지));
}

// 운송장 PDF: 가운데 바코드(=배송메세지 번호)는 벡터라 글자 추출이 안 됨 → 페이지를 그려 바코드를 판독
// shortcut: 바코드 위치는 菜鸟(ZTO) 라벨 비율 기준(가운데·하단 바코드 두 곳), 라벨 양식이 바뀌면 영역 조정 필요
const LABEL_AREAS = [[0.03, 0.36, 0.70, 0.50], [0.45, 0.68, 0.99, 0.80], [0, 0.30, 1, 0.85]]; // x0,y0,x1,y1 (위에서부터)
async function readLabels(buf, onProgress) {
  const pdfjs = await import('./lib/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.mjs', location.href).href;
  const Z = window.ZXing, reader = new Z.MultiFormatReader();
  reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128]], [Z.DecodeHintType.TRY_HARDER, true]]));
  const doc = await pdfjs.getDocument({ data: buf.slice(0) }).promise, out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p), vp = pg.getViewport({ scale: 4 }), cv = document.createElement('canvas');
    cv.width = vp.width; cv.height = vp.height; const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); await pg.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise; // print: requestAnimationFrame 없이 그림(숨은 탭에서도 동작)
    const text = (await pg.getTextContent()).items.map(i => i.str).join(' ');
    let code = '';
    for (const [x0, y0, x1, y1] of LABEL_AREAS) {
      const x = Math.round(x0 * cv.width), y = Math.round(y0 * cv.height), w = Math.round((x1 - x0) * cv.width), hh = Math.round((y1 - y0) * cv.height);
      const d = ctx.getImageData(x, y, w, hh).data, lum = new Uint8ClampedArray(w * hh);
      for (let k = 0; k < w * hh; k++) lum[k] = (d[k * 4] + d[k * 4 + 1] + d[k * 4 + 2]) / 3;
      try { const t = reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, w, hh)))).getText(); if (/^\d{10,}$/.test(t)) { code = t; break; } } catch (e) { /* 다음 영역 */ }
    }
    out.push({ page: p, code, orderNo: (text.match(/\b\d{19}\b/) || [''])[0], mailNo: (text.match(/LP\d{10,}/) || [''])[0], size: [pg.view[2] - pg.view[0], pg.view[3] - pg.view[1]] });
    onProgress && onProgress(p, doc.numPages);
  }
  return out;
}

// 배송메세지 내림차순 순번을 운송장에 매칭, 순번 순서로 페이지를 다시 묶고 QR 왼쪽 위에 번호 기재
async function stampLabels(buf, labels, list) {
  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
  const src = await PDFDocument.load(buf.slice(0)), out = await PDFDocument.create(), font = await out.embedFont(StandardFonts.HelveticaBold);
  const idx = new Map(list.map((r, i) => [r.배송메세지, i + 1]));
  const pages = labels.map(l => ({ ...l, no: idx.get(l.code) || 0 })).sort((a, b) => (a.no || 1e9) - (b.no || 1e9) || a.page - b.page);
  const copied = await out.copyPages(src, pages.map(p => p.page - 1));
  copied.forEach((pg, i) => {
    out.addPage(pg); const no = pages[i].no; if (!no) return;
    const { width: W, height: H } = pg.getSize(), size = Math.round(H * 0.045), t = String(no), tw = font.widthOfTextAtSize(t, size);
    // QR 왼쪽 위: 라벨 폭 86%·높이 위에서 50% 지점 (283×425pt 기준 x≈244, QR 상단 y≈211)
    const x = W * 0.862 - tw - 4, y = H * (1 - 0.497) - size * 0.8;
    pg.drawText(t, { x, y, size, font, color: rgb(0, 0, 0) });
  });
  return { bytes: await out.save(), pages };
}

if (typeof module !== 'undefined') module.exports = { SHIP_COLS, buildShipList };
