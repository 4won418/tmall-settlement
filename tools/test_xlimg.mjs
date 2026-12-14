// xlsxAddImages: 그림 넣은 엑셀이 다시 읽히고 그림·드로잉 연결이 있는지
import {createRequire} from 'module'; 
const require = createRequire(import.meta.url), X = require('../site/xlsx.full.min.js'), {xlsxAddImages} = require('../site/core.js');
const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['월', '입금'], ['2026-11', 30550]]), '광고비 정산');
const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const out = xlsxAddImages(X, new Uint8Array(X.write(wb, {bookType: 'xlsx', type: 'array'})), [{data: png, ext: 'png', row: 4, col: 0, w: 100, h: 50}, {data: png, ext: 'png', row: 10, col: 0, w: 100, h: 50}]);
const z = X.CFB.read(new Uint8Array(out), {type: 'buffer'}), t = n => new TextDecoder().decode(X.CFB.find(z, '/' + n).content);
const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
ok(X.read(new Uint8Array(out), {type: 'array'}).Sheets['광고비 정산'].B2.v === 30550, '시트 값');
ok(X.CFB.find(z, '/xl/media/image2.png'), '그림 파일');
ok(t('xl/worksheets/sheet1.xml').includes('<drawing r:id="rIdDr1"/></worksheet>'), '시트-드로잉 연결');
ok(t('[Content_Types].xml').includes('Extension="png"') && t('[Content_Types].xml').includes('drawing1.xml'), '콘텐츠 유형');
ok((t('xl/drawings/drawing1.xml').match(/oneCellAnchor>/g) || []).length === 4, '그림 2개 위치');
console.log('OK');
