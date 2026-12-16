/* 梦语 · 牌面
 * cards/manifest.json 由 scripts/build-site.sh 生成，列出每个牌包和牌面文件。
 * 浏览器只加载当前选中的牌包，并按需加载当前要看的牌。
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

  function normalize(data) {
    let list = [];
    if (data && Array.isArray(data.packs)) list = data.packs;
    else if (Array.isArray(data)) list = [{ id: 'all', name: '全部牌面', files: data }];
    else if (data && Array.isArray(data.files)) list = [{ id: 'all', name: '全部牌面', files: data.files }];
    return list.map(p => ({
      id: String(p.id),
      name: String(p.name || p.id),
      files: Array.isArray(p.files) ? p.files.slice() : [],
      preview: typeof p.preview === 'string' ? p.preview : '',
    })).filter(p => p.id && p.files.length);
  }

  const Cards = {
    COUNT: 0, packs: [], packId: null, packIds: [], entries: null, back: BACK,
    url(id) {
      const e = Cards.entries && Cards.entries[id];
      if (!e) return BACK;
      return 'cards/' + encodeURIComponent(e.pack) + '/' + encodeURIComponent(e.file);
    },
    pack(id) { return Cards.packs.find(p => p.id === id) || null; },
    // 选中 1 个或 2 个牌包（按传入顺序合并）；找不到就沿用当前/第一个
    usePacks(ids) {
      const list = [];
      for (const id of (Array.isArray(ids) ? ids : [ids])) {
        const p = Cards.packs.find(x => x.id === id);
        if (p && !list.some(x => x.id === p.id)) list.push(p);
      }
      if (!list.length) {
        const fb = Cards.packs.find(x => x.id === Cards.packId) || Cards.packs[0];
        if (fb) list.push(fb);
      }
      const entries = [];
      for (const p of list) for (const f of p.files) entries.push({ pack: p.id, file: f });
      Cards.packIds = list.map(p => p.id);
      Cards.packId = list.length ? list[0].id : null;
      Cards.entries = entries;
      Cards.COUNT = entries.length;
      return Cards.COUNT;
    },
    usePack(id) { return Cards.usePacks([id]); },
    // 读取牌面清单；失败时抛出错误，由页面显示提示
    async init() {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) throw new Error('读不到 ' + MANIFEST_URL + '（HTTP ' + res.status + '）');
      let data;
      try { data = await res.json(); } catch (e) { throw new Error(MANIFEST_URL + ' 不是有效的 JSON'); }
      const packs = normalize(data);
      if (!packs.length) throw new Error(MANIFEST_URL + ' 里没有牌面');
      for (const p of packs) {
        if (p.files.length < 36) throw new Error('牌包 ' + p.name + ' 只有 ' + p.files.length + ' 张，至少需要 36 张（最多 6 人各 6 张手牌）');
      }
      Cards.packs = packs;
      Cards.usePack(packs[0].id);
      return packs.length;
    },
  };
  window.Cards = Cards;
})();
