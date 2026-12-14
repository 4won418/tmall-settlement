// 알리페이 거래 목록(검색 후)을 한 화면 캡처용으로 정리: 행을 한 줄로 펴고 빈 ID 열·Details 열 숨김, My account를 맨 위로. 잘라낼 상자(화면 좌표)를 반환
(() => {
  const css = `table.ui-table{table-layout:auto!important;width:auto!important}
table.ui-table td,table.ui-table th{height:auto!important;line-height:18px!important;padding:4px 8px!important;font-size:13px!important;white-space:nowrap!important;width:auto!important;max-width:none!important}
table.ui-table tr{height:auto!important}
table.ui-table tr>*:nth-child(3),table.ui-table tr>*:nth-child(4),table.ui-table tr>*:nth-child(10){display:none!important}`;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  [...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed').forEach(e => e.style.display = 'none');
  const t = document.querySelector('table.ui-table');
  const a = [...document.querySelectorAll('*')].find(x => x.childElementCount === 0 && x.textContent.trim() === 'My account');
  const m = [...document.querySelectorAll('*')].filter(x => /Matching Records/.test(x.textContent)).pop();
  document.body.style.zoom = '';
  window.scrollTo(0, 0);
  const h = m.getBoundingClientRect().bottom - a.getBoundingClientRect().top + 16;
  const W = Math.max(t.getBoundingClientRect().width, Math.round(h * 1.414) - 24);
  const chain = []; for (let p = t; p && p !== document.body; p = p.parentElement) chain.push(p);
  // 원래 990px 고정 폭인 상자들만 넓힘
  [...chain, ...chain[chain.length - 1].querySelectorAll('div')].filter(e => { const w = e.getBoundingClientRect().width; return w >= 980 && w <= 1000 }).forEach(e => { e.style.width = W + 'px'; e.style.maxWidth = 'none' });
  t.style.setProperty('width', W + 'px', 'important');
  if (h > innerHeight - 8) document.body.style.zoom = (innerHeight - 8) / h;
  window.scrollTo(0, a.getBoundingClientRect().top - 8 + scrollY);
  const z = +document.body.style.zoom || 1, a2 = a.getBoundingClientRect(), t2 = t.getBoundingClientRect(), m2 = m.getBoundingClientRect();
  // shortcut: zoom<1일 때 rect 좌표계가 크롬 버전에 따라 다를 수 있음, 잘린 결과를 눈으로 확인
  return JSON.stringify({ zoom: z, x: t2.left - 12, y: a2.top - 8, w: t2.width + 24, h: m2.bottom - a2.top + 16, innerWidth, innerHeight });
})()
