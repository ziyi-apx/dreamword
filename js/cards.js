/* 梦语 · 牌面
 * 唯一来源：项目里的卡牌压缩包 cards/dreamword.zip（84 张 jpg）。
 * 打开网页时把 zip 解到内存，Cards.url(id) 返回本机的 blob: 地址；
 * 换牌只要用同样结构的 zip 覆盖这个文件即可（图片按文件名自然排序）。
 */
(function () {
  'use strict';
  const ZIP_URL = 'cards/dreamword.zip';
  const IMG_RE = /\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i;
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml' };
  const natCmp = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  const baseName = n => String(n).split('/').pop();
  const mimeOf = n => MIME[(baseName(n).split('.').pop() || '').toLowerCase()] || '';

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

  // 压缩包里有哪些图片：忽略目录、隐藏文件与 __MACOSX 垃圾，按文件名自然排序（001…084）
  function zipEntries(zip) {
    return Object.keys(zip.files).filter(n => {
      const f = zip.files[n];
      if (f.dir || !IMG_RE.test(n)) return false;
      if (/(^|\/)__MACOSX\//.test(n)) return false;
      const base = baseName(n);
      return !base.startsWith('.');
    }).sort(natCmp);
  }

  const Cards = {
    ZIP_URL, COUNT: 0, images: null, zipName: null, back: BACK,
    url(id) { return (Cards.images && Cards.images[id]) || BACK; },
    // 装载项目里的卡牌压缩包；失败时抛出错误，由页面显示提示
    async init() {
      if (typeof JSZip === 'undefined') throw new Error('牌面组件 jszip.min.js 没有加载');
      const res = await fetch(ZIP_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('读不到 ' + ZIP_URL + '（HTTP ' + res.status + '）');
      const zip = await JSZip.loadAsync(await res.arrayBuffer());
      const names = zipEntries(zip);
      if (!names.length) throw new Error(ZIP_URL + ' 里没有图片');
      if (names.length < 36) throw new Error(ZIP_URL + ' 里只有 ' + names.length + ' 张图片，至少需要 36 张（最多 6 人各 6 张手牌）');
      const imgs = [];
      try {
        for (const n of names) {
          const blob = await zip.files[n].async('blob');
          imgs.push(URL.createObjectURL(blob.slice(0, blob.size, mimeOf(n))));
        }
      } catch (e) {
        imgs.forEach(u => { try { URL.revokeObjectURL(u); } catch (_) { } });
        throw e;
      }
      Cards.images = imgs; Cards.COUNT = imgs.length; Cards.zipName = baseName(ZIP_URL);
      return Cards.COUNT;
    },
  };
  window.Cards = Cards;
})();
