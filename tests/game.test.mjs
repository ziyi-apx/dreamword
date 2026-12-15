// 规则单元测试：直接加载 js/game.js（纯逻辑，不依赖浏览器）。
// 运行：node tests/game.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/game.js', import.meta.url), 'utf8');
const win = {};
new Function('window', src)(win);
const Game = win.Game;

let n = 0;
function test(name, fn) {
  fn();
  n++;
  console.log('  ✓ ' + name);
}
function setup(players) {
  const s = Game.newState('TEST');
  for (let i = 0; i < players; i++) Game.addPlayer(s, 'p' + i, 'P' + i);
  Game.apply(s, 'p0', { type: 'start' });
  return s;
}
function tellerAndOthers(s) {
  const teller = s.players[s.teller].id;
  const others = s.players.map(p => p.id).filter(id => id !== teller);
  Game.apply(s, teller, { type: 'tell', card: s.players[s.teller].hand[0], clue: '提示' });
  for (const id of others) Game.apply(s, id, { type: 'submit', card: s.players.find(p => p.id === id).hand[0] });
  return { teller, others };
}
// 投一张自己的牌和讲述者的牌以外的牌（保证合法）
function voteValid(s, id) {
  const mine = s.subs[id];
  const tellerCard = s.subs[s.players[s.teller].id];
  const card = s.table.find(c => c !== mine && c !== tellerCard);
  Game.apply(s, id, { type: 'vote', card });
}

console.log('\n计分');
test('没人猜中时，误导票依然加分（3 人互投）', () => {
  const s = setup(3);
  const { teller, others } = tellerAndOthers(s);
  // 两个人互投对方的牌：谁也没猜中讲述者
  Game.apply(s, others[0], { type: 'vote', card: s.subs[others[1]] });
  Game.apply(s, others[1], { type: 'vote', card: s.subs[others[0]] });

  assert.equal(s.result.nCorrect, 0, '没人猜中');
  assert.equal(s.result.delta[teller], 0, '讲述者 0 分');
  for (const id of others) {
    assert.equal(s.result.base[id], 2, '基础分 +2');
    assert.equal(s.result.bonus[id], 1, '被投一票 +1');
    assert.equal(s.result.delta[id], 3, '合计 +3');
  }
  assert.equal(s.result.bonus[teller], 0, '讲述者没有误导分');
});

test('没人猜中、多人投同一张牌时，误导分可以叠加', () => {
  const s = setup(5);
  const { teller, others } = tellerAndOthers(s);
  const target = others[0];
  const voters = others.filter(id => id !== target);
  for (const id of voters) Game.apply(s, id, { type: 'vote', card: s.subs[target] });
  // 出牌人自己也要投票（不能投自己），投给另一个人
  Game.apply(s, target, { type: 'vote', card: s.subs[others[1]] });

  assert.equal(s.result.nCorrect, 0);
  assert.equal(s.result.bonus[target], voters.length, `被投 ${voters.length} 票`);
  assert.equal(s.result.delta[target], 2 + voters.length, '基础 2 + 误导');
  assert.equal(s.result.delta[others[1]], 3, '被 target 投了一票的 +1');
  assert.equal(s.result.delta[others[2]], 2);
  assert.equal(s.result.delta[others[3]], 2);
  assert.equal(s.result.delta[teller], 0);
});

test('所有人都猜中时没有误导分', () => {
  const s = setup(3);
  const { teller, others } = tellerAndOthers(s);
  for (const id of others) Game.apply(s, id, { type: 'vote', card: s.subs[teller] });

  assert.equal(s.result.allOrNone, true);
  assert.equal(s.result.delta[teller], 0);
  for (const id of others) {
    assert.equal(s.result.delta[id], 2);
    assert.equal(s.result.bonus[id], 0);
  }
});

test('有人猜中有人猜错时：猜中者 +3，被误导票的人 +1', () => {
  const s = setup(4);
  const { teller, others } = tellerAndOthers(s);
  const [a, b, c] = others;
  Game.apply(s, a, { type: 'vote', card: s.subs[teller] }); // 猜中
  Game.apply(s, b, { type: 'vote', card: s.subs[c] });      // 猜错，投给 c
  Game.apply(s, c, { type: 'vote', card: s.subs[a] });      // 猜错，投给 a

  assert.equal(s.result.nCorrect, 1);
  assert.equal(s.result.delta[teller], 3);
  assert.equal(s.result.delta[a], 4, '猜中 3 + 被投 1');
  assert.equal(s.result.delta[b], 0);
  assert.equal(s.result.delta[c], 1);
});

console.log('\n准备机制');
test('所有玩家都点「准备好了」才进入下一轮', () => {
  const s = setup(3);
  const { others } = tellerAndOthers(s);
  for (const id of others) voteValid(s, id);
  assert.equal(s.phase, 'reveal');

  Game.apply(s, 'p0', { type: 'next' });
  assert.equal(s.phase, 'reveal', '1/3 时不动');
  Game.apply(s, 'p1', { type: 'next' });
  assert.equal(s.phase, 'reveal', '2/3 时不动');
  assert.throws(() => Game.apply(s, 'p1', { type: 'next' }), /准备好了/, '同一个人不能重复准备');
  const round = s.round;
  Game.apply(s, 'p2', { type: 'next' });
  assert.equal(s.phase, 'tell', '3/3 后进入下一轮');
  assert.equal(s.round, round + 1);
  assert.equal(Object.keys(s.ready).length, 0, 'ready 已清空');
});

test('拿到 30 分后同样要所有人准备好才结束', () => {
  const s = setup(3);
  const { others } = tellerAndOthers(s);
  for (const id of others) voteValid(s, id);
  s.players[0].score = 30;
  Game.apply(s, 'p0', { type: 'next' });
  Game.apply(s, 'p1', { type: 'next' });
  assert.equal(s.phase, 'reveal', '还差一个人');
  Game.apply(s, 'p2', { type: 'next' });
  assert.equal(s.phase, 'end');
});

test('viewFor 会标出谁准备好了', () => {
  const s = setup(3);
  const { others } = tellerAndOthers(s);
  for (const id of others) voteValid(s, id);
  Game.apply(s, 'p1', { type: 'next' });
  const v = Game.viewFor(s, 'p0');
  assert.equal(v.players.find(p => p.id === 'p1').done, true);
  assert.equal(v.players.find(p => p.id === 'p0').done, false);
});

console.log('\n每局牌池');
test('每局从全部牌面里随机抽 100 张', () => {
  const s = Game.newState('TEST');
  for (let i = 0; i < 4; i++) Game.addPlayer(s, 'p' + i, 'P' + i);
  s.deckSize = 840;
  Game.apply(s, 'p0', { type: 'start' });

  assert.equal(Game.PLAYSET, 100);
  assert.equal(s.playSize, 100);
  const used = [...s.players.flatMap(p => p.hand), ...s.deck];
  assert.equal(new Set(used).size, 100, '本局用到的牌正好 100 张且不重复');
  assert.equal(used.length, 100);
  assert.equal(s.deck.length, 100 - 4 * 6, '发完手牌后牌堆剩 76 张');
  assert(used.every(x => x >= 0 && x < 840), '选出的牌都在全部牌面范围内');
});

test('全部牌面不足 100 张时就用全部', () => {
  const s = setup(3); // 默认 deckSize 84
  assert.equal(s.playSize, 84);
  assert.equal(s.deck.length, 84 - 3 * 6);
});

test('每局随机换一批 100 张', () => {
  const orig = Math.random;
  let seed = 12345;
  Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  try {
    const pick = () => {
      const s = Game.newState('T');
      for (let i = 0; i < 4; i++) Game.addPlayer(s, 'p' + i, 'P' + i);
      s.deckSize = 839;
      Game.apply(s, 'p0', { type: 'start' });
      return [...s.players.flatMap(p => p.hand), ...s.deck].sort((a, b) => a - b).join(',');
    };
    const a = pick(), b = pick();
    assert.notEqual(a, b, '两局抽到的 100 张不同');
  } finally {
    Math.random = orig;
  }
});

console.log(`\nOK ${n} 项测试全部通过`);
