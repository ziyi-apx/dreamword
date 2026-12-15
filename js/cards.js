/* 梦语 · 牌面
 * 站点里的 cards/manifest.json 列出全部牌面文件（由 scripts/build-site.sh 从加密卡包生成）。
 * 浏览器按需加载当前要看的牌，Cards.url(id) 返回对应图片地址。
 */
(function () {
  'use strict';
  const MANIFEST_URL = 'cards/manifest.json';

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const BACK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><defs><radialGradient id="g" cx=".5" cy=".5" r=".7"><stop offset="0" stop-color="#5b3b8c"/><stop offset="1" stop-color="#1c1033"/></radialGradient></defs><rect width="200" height="300" rx="10" fill="url(#g)"/><rect x="10" y="10" width="180" height="280" rx="6" fill="none" stroke="#e8c872" stroke-width="2" opacity=".7"/><rect x="16" y="16" width="168" height="268" rx="4" fill="none" stroke="#e8c872" stroke-width=".8" opacity=".5"/><g transform="translate(100,150)" fill="none" stroke="#e8c872" opacity=".8"><circle r="46" stroke-width="1.5"/><circle r="34" stroke-width=".8"/><path d="M14,-30 A32,32 0 1 0 14,30 A25,25 0 1 1 14,-30Z" fill="#e8c872" stroke="none"/><path d="M0,-70 V-52 M0,52 V70 M-70,0 H-52 M52,0 H70" stroke-width="1.5"/></g>${(() => { const r = mulberry32(99); let s = ''; for (let k = 0; k < 40; k++) s += `<circle cx="${(20 + r() * 160).toFixed(0)}" cy="${(20 + r() * 260).toFixed(0)}" r="${(r() * 1.2 + .3).toFixed(1)}" fill="#fff" opacity=".6"/>`; return s; })()}</svg>`);

  const Cards = {
    COUNT: 0, files: null, back: BACK,
    url(id) { return (Cards.files && Cards.files[id]) ? 'cards/' + encodeURIComponent(Cards.files[id]) : BACK; },
    // 读取牌面清单；失败时抛出错误，由页面显示提示
    async init() {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('读不到 ' + MANIFEST_URL + '（HTTP ' + res.status + '）');
      let data;
      try { data = await res.json(); } catch (e) { throw new Error(MANIFEST_URL + ' 不是有效的 JSON'); }
      const list = Array.isArray(data) ? data : (data && data.files);
      if (!Array.isArray(list) || !list.length) throw new Error(MANIFEST_URL + ' 里没有牌面');
      if (list.length < 36) throw new Error('牌面只有 ' + list.length + ' 张，至少需要 36 张（最多 6 人各 6 张手牌）');
      Cards.files = list; Cards.COUNT = list.length;
      return Cards.COUNT;
    },
  };
  window.Cards = Cards;
})();
