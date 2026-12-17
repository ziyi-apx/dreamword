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

console.log('\n牌包');
test('一局只用所选牌包的全部牌', () => {
  const s = setup(3); // 默认 deckSize 84
  const used = [...s.players.flatMap(p => p.hand), ...s.deck];
  assert.equal(new Set(used).size, 84, '84 张全部在牌局里且不重复');
  assert.equal(used.length, 84);
  assert.equal(s.deck.length, 84 - 3 * 6);
});

test('viewFor 会带上所选牌包 id', () => {
  const s = setup(3);
  s.packId = 'quest';
  assert.equal(Game.viewFor(s, 'p0').packId, 'quest');
});

test('viewFor 会带上可选的第二个牌包 id', () => {
  const s = setup(3);
  s.packId = 'base';
  s.packId2 = 'quest';
  const v = Game.viewFor(s, 'p0');
  assert.equal(v.packId, 'base');
  assert.equal(v.packId2, 'quest');
});

console.log('\n改名与房主转移');
test('玩家可以给自己改名，房主可以给别人改名', () => {
  const s = setup(3);
  Game.apply(s, 'p1', { type: 'rename', name: ' 新名字 ' });
  assert.equal(s.players[1].name, '新名字');
  assert.throws(() => Game.apply(s, 'p1', { type: 'rename', id: 'p2', name: '越权' }), /只有房主/);
  Game.apply(s, 'p0', { type: 'rename', id: 'p2', name: '阿黄' });
  assert.equal(s.players[2].name, '阿黄');
});
test('改名重名会自动加后缀，空名字变“玩家”', () => {
  const s = setup(3);
  Game.apply(s, 'p0', { type: 'rename', id: 'p1', name: 'P0' });
  assert.equal(s.players[1].name, 'P02');
  Game.apply(s, 'p1', { type: 'rename', name: '   ' });
  assert.equal(s.players[1].name, '玩家');
});
test('makeHost 把新房主放到 players[0] 并保持讲述者不变', () => {
  for (const teller of [0, 1, 2]) {
    const s = Game.newState('TEST');
    for (let i = 0; i < 3; i++) Game.addPlayer(s, 'p' + i, 'P' + i);
    s.teller = teller;
    assert.equal(Game.makeHost(s, 'p2'), true);
    assert.equal(s.players[0].id, 'p2');
    assert.equal(s.players[2].id, 'p0');
    assert.equal(s.players[s.teller].id, ['p0', 'p1', 'p2'][teller]);
    assert.equal(Game.viewFor(s, 'p0').hostId, 'p2');
  }
});
test('makeHost 后只有新房主能开始游戏', () => {
  const s = Game.newState('TEST');
  for (let i = 0; i < 3; i++) Game.addPlayer(s, 'p' + i, 'P' + i);
  Game.makeHost(s, 'p2');
  assert.throws(() => Game.apply(s, 'p0', { type: 'start' }), /只有房主/);
  Game.apply(s, 'p2', { type: 'start' });
  assert.equal(s.phase, 'tell');
});
test('makeHost 不存在的玩家返回 false', () => {
  const s = Game.newState('TEST');
  assert.equal(Game.makeHost(s, 'nope'), false);
});

console.log(`\nOK ${n} 项测试全部通过`);
