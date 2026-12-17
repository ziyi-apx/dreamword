/* 纯游戏规则（只在房主设备上运行，房主是权威） */
(function () {
  'use strict';
  const HAND = 6, MIN = 3, MAX = 6, TARGET = 30;

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function newState(code) {
    return { code, phase: 'lobby', players: [], deck: [], discard: [], teller: 0, round: 0, clue: '', subs: {}, table: [], votes: {}, result: null, ready: {}, target: TARGET, deckSize: 84, packId: null, packId2: null };
  }

  function cleanName(s, raw, exceptId) {
    let name = String(raw || '').trim().slice(0, 12) || '玩家';
    const base = name;
    let k = 2;
    while (s.players.some(p => p.id !== exceptId && p.name === name)) {
      const suffix = String(k++);
      name = base.slice(0, 12 - suffix.length) + suffix;
    }
    return name;
  }

  function addPlayer(s, id, name) {
    name = cleanName(s, name, null);
    s.players.push({ id, name, score: 0, hand: [], online: true });
  }

  function fail(msg) { const e = new Error(msg); e.userFacing = true; throw e; }

  // 返回 true 表示状态有变化
  function apply(s, pid, a) {
    const pi = s.players.findIndex(p => p.id === pid);
    const me = s.players[pi];
    if (!me) fail('你不在这局游戏里');
    const n = s.players.length;
    const teller = s.players[s.teller];
    switch (a.type) {
      case 'start': {
        if (s.phase !== 'lobby') fail('游戏已经开始');
        if (pi !== 0) fail('只有房主可以开始');
        if (n < MIN || n > MAX) fail(`需要 ${MIN}-${MAX} 名玩家`);
        // 只用这一局所选牌包里的全部牌
        s.deck = shuffle(Array.from({ length: s.deckSize }, (_, i) => i));
        s.discard = []; s.reshuffles = 0;
        s.players.forEach(p => { p.score = 0; p.hand = s.deck.splice(0, HAND); });
        s.teller = Math.floor(Math.random() * n);
        s.round = 1; s.clue = ''; s.subs = {}; s.table = []; s.votes = {}; s.result = null; s.ready = {};
        s.phase = 'tell';
        return true;
      }
      case 'kick': {
        if (s.phase !== 'lobby' || pi !== 0) fail('只有房主可以在大厅移除玩家');
        const ti = s.players.findIndex(p => p.id === a.id);
        if (ti <= 0) fail('不能移除');
        s.players.splice(ti, 1);
        return true;
      }
      case 'rename': {
        const target = s.players.find(p => p.id === String(a.id || pid));
        if (!target) fail('玩家不存在');
        if (target.id !== pid && pi !== 0) fail('只有房主可以给别人改名');
        target.name = cleanName(s, a.name, target.id);
        return true;
      }
      case 'tell': {
        if (s.phase !== 'tell') fail('现在不是讲述阶段');
        if (pi !== s.teller) fail('你不是这轮的讲述者');
        if (!me.hand.includes(a.card)) fail('这张牌不在你手里');
        s.clue = String(a.clue || '').trim().slice(0, 80);
        s.subs = { [pid]: a.card };
        me.hand = me.hand.filter(c => c !== a.card);
        s.votes = {}; s.table = []; s.result = null;
        s.phase = 'submit';
        return true;
      }
      case 'submit': {
        if (s.phase !== 'submit') fail('现在不是出牌阶段');
        if (pi === s.teller) fail('讲述者已经出过牌了');
        if (s.subs[pid] != null) fail('你已经出过牌了');
        if (!me.hand.includes(a.card)) fail('这张牌不在你手里');
        s.subs[pid] = a.card;
        me.hand = me.hand.filter(c => c !== a.card);
        if (Object.keys(s.subs).length === n) {
          s.table = shuffle(Object.values(s.subs));
          s.phase = 'vote';
        }
        return true;
      }
      case 'vote': {
        if (s.phase !== 'vote') fail('现在不是投票阶段');
        if (pi === s.teller) fail('讲述者不投票');
        if (s.votes[pid] != null) fail('你已经投过票了');
        if (!s.table.includes(a.card)) fail('桌上没有这张牌');
        if (s.subs[pid] === a.card) fail('不能投自己的牌');
        s.votes[pid] = a.card;
        if (Object.keys(s.votes).length === n - 1) score(s);
        return true;
      }
      case 'next': {
        if (s.phase !== 'reveal') fail('现在不能进入下一轮');
        // 每个人都要点一次「准备好了」，最后一个人点完才真正进入下一轮
        s.ready = s.ready || {};
        if (s.ready[pid]) fail('你已经准备好了');
        s.ready[pid] = true;
        if (Object.keys(s.ready).length < n) return true;
        // 本轮打出的牌进入弃牌堆
        s.discard = (s.discard || []).concat(s.table);
        s.table = [];
        if (s.players.some(p => p.score >= s.target)) { s.ready = {}; s.phase = 'end'; return true; }
        // 牌堆不够补牌时，把弃牌堆洗匀后放到牌堆底下继续
        if (s.deck.length < n) {
          s.deck = s.deck.concat(shuffle(s.discard));
          s.discard = [];
          s.reshuffles = (s.reshuffles || 0) + 1;
        }
        s.players.forEach(p => { if (s.deck.length) p.hand.push(s.deck.shift()); });
        s.teller = (s.teller + 1) % n;
        s.round++; s.clue = ''; s.subs = {}; s.table = []; s.votes = {}; s.result = null; s.ready = {};
        s.phase = 'tell';
        return true;
      }
      case 'endnow': {
        if (pi !== 0) fail('只有房主可以结束游戏');
        if (s.phase === 'lobby') fail('游戏还没开始');
        s.ready = {};
        s.phase = 'end';
        return true;
      }
      case 'restart': {
        if (s.phase !== 'end') fail('游戏还没结束');
        if (pi !== 0) fail('只有房主可以重新开始');
        s.phase = 'lobby'; s.round = 0; s.result = null; s.subs = {}; s.votes = {}; s.table = []; s.clue = ''; s.ready = {};
        s.players.forEach(p => { p.score = 0; p.hand = []; });
        return true;
      }
    }
    fail('未知操作');
  }

  function score(s) {
    const tellerId = s.players[s.teller].id;
    const tellerCard = s.subs[tellerId];
    const others = s.players.filter(p => p.id !== tellerId);
    const owner = {};
    for (const [id, c] of Object.entries(s.subs)) owner[c] = id;
    const correct = others.filter(p => s.votes[p.id] === tellerCard).map(p => p.id);
    const base = {}, bonus = {}, delta = {};
    s.players.forEach(p => { base[p.id] = 0; bonus[p.id] = 0; delta[p.id] = 0; });
    const allOrNone = correct.length === 0 || correct.length === others.length;
    if (allOrNone) others.forEach(p => { base[p.id] += 2; });
    else { base[tellerId] += 3; correct.forEach(id => { base[id] += 3; }); }
    // 误导分：每有一票投给你的牌 +1，讲述者不算。没人猜中时同样照加。
    for (const p of others) {
      const c = s.votes[p.id];
      if (c !== tellerCard && owner[c] && owner[c] !== tellerId) bonus[owner[c]] += 1;
    }
    s.players.forEach(p => { delta[p.id] = base[p.id] + bonus[p.id]; });
    s.players.forEach(p => { p.score += delta[p.id]; });
    s.result = { delta, base, bonus, tellerId, tellerCard, owner, votes: { ...s.votes }, allOrNone, nCorrect: correct.length };
    s.ready = {};
    s.phase = 'reveal';
  }

  // 把房主身份转给 id 对应的玩家（players[0] 是房主）
  function makeHost(s, id) {
    const idx = s.players.findIndex(p => p.id === id);
    if (idx < 0) return false;
    if (idx === 0) return true;
    const teller = s.teller || 0;
    const tmp = s.players[0];
    s.players[0] = s.players[idx];
    s.players[idx] = tmp;
    if (teller === 0) s.teller = idx;
    else if (teller === idx) s.teller = 0;
    return true;
  }

  function viewFor(s, pid) {
    const me = s.players.find(p => p.id === pid);
    const tellerId = s.players[s.teller] ? s.players[s.teller].id : null;
    const show = s.phase === 'reveal' || (s.phase === 'end' && s.result);
    return {
      code: s.code, phase: s.phase, round: s.round, clue: s.phase === 'tell' ? '' : s.clue,
      tellerId, me: pid, hostId: s.players[0] && s.players[0].id,
      hand: me ? me.hand : [], deckSize: s.deckSize, packId: s.packId || null, packId2: s.packId2 || null,
      deckLeft: s.deck.length, discardLeft: (s.discard || []).length, reshuffles: s.reshuffles || 0, target: s.target,
      players: s.players.map(p => ({
        id: p.id, name: p.name, score: p.score, online: p.online,
        done: s.phase === 'submit' ? s.subs[p.id] != null
          : s.phase === 'vote' ? s.votes[p.id] != null || p.id === tellerId
          : s.phase === 'reveal' ? !!(s.ready && s.ready[p.id]) : false,
      })),
      table: (s.phase === 'vote' || show) ? s.table : [],
      mySub: s.subs[pid] != null ? s.subs[pid] : null,
      myVote: s.votes[pid] != null ? s.votes[pid] : null,
      result: show ? s.result : null,
    };
  }

  window.Game = { HAND, MIN, MAX, newState, addPlayer, apply, viewFor, makeHost };
})();
