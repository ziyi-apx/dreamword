/* 联机（PeerJS / WebRTC）与界面 */
(function () {
  'use strict';
  const PREFIX = 'dreamwords-v1-';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- 本地存储 ----------
  const store = {
    get(k, area) { try { return JSON.parse((area || localStorage).getItem(k)); } catch (e) { return null; } },
    set(k, v, area) { try { (area || localStorage).setItem(k, JSON.stringify(v)); } catch (e) { } },
    del(k, area) { try { (area || localStorage).removeItem(k); } catch (e) { } },
  };
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const genCode = () => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

  // ---------- 联机网络配置 ----------
  // net-config.js 可以覆盖 ICE / 自定义 PeerServer（TURN 用于对称 NAT、跨运营商）。
  const NET = (window.DW_NET && typeof window.DW_NET === 'object') ? window.DW_NET : {};
  const ICE_SERVERS = Array.isArray(NET.iceServers) && NET.iceServers.length
    ? NET.iceServers
    : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const PEER_OPTS = Object.assign({
    debug: 1,
    config: Object.assign({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    }, NET.rtcConfig || {}),
  }, NET.peerOptions || {});
  const JOIN_RETRIES = 20;         // 进房首次找不到房主时最多重试 20 次（约 40 秒）
  const JOIN_RETRY_MS = 2000;
  const HB_MS = 6000, HB_TIMEOUT = 30000;

  // ---------- 运行时状态 ----------
  let peer = null, role = null, code = null, myId = null, myName = '';
  let hostState = null;            // 只有房主有
  const conns = {};                // 房主：玩家 id -> 连接
  let hostConn = null;             // 玩家：与房主的连接
  let view = null;                 // 当前看到的画面
  let status = '';                 // 连接状态提示
  let pick = null;                 // 本地选中的牌（弹窗）
  let retryTimer = null, everConnected = false, peerReconnectTimer = null;
  let joinTries = 0;
  let hbTimer = null, hbLast = 0;
  let transferTarget = null, transferTimer = null;   // 房主正在把房主身份转给谁
  let pendingHost = null, hostTakeoverTimer = null;  // 玩家：收到新房主状态，等待旧房主断开

  function saveSession() {
    const sess = { role, code, cid: myId, name: myName };
    store.set('dw_sess', sess, sessionStorage);
    store.set('dw_last', { ...sess, t: Date.now() });
  }
  function clearSession() {
    store.del('dw_sess', sessionStorage);
    store.del('dw_last');
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- 网络辅助 ----------
  function stopHeartbeat() {
    if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    hbLast = 0;
  }
  function startHeartbeat() {
    stopHeartbeat();
    hbLast = Date.now();
    hbTimer = setInterval(() => {
      if (role !== 'client' || !hostConn || !hostConn.open) return;
      if (!document.hidden && Date.now() - hbLast > HB_TIMEOUT) {
        status = '连接不稳定，正在重连…'; render();
        stopHeartbeat();
        try { hostConn.close(); } catch (e) { }
        scheduleRetry(1000);
        return;
      }
      try { hostConn.send({ t: 'ping' }); } catch (e) { }
    }, HB_MS);
  }
  function reconnectPeerLater(ms) {
    if (peerReconnectTimer) return;
    peerReconnectTimer = setTimeout(() => {
      peerReconnectTimer = null;
      if (!peer || peer.destroyed) return;
      if (peer.disconnected) {
        try { peer.reconnect(); } catch (e) { reconnectPeerLater(2000); }
      }
    }, ms);
  }
  function nudgeNetwork() {
    if (!role) return;
    if (peer && !peer.destroyed && peer.disconnected) {
      try { peer.reconnect(); } catch (e) { }
    }
    if (role === 'client' && peer && peer.open && (!hostConn || !hostConn.open)) connectHost();
    if (role === 'host' && peer && peer.open) {
      try { broadcast(); } catch (e) { }
    }
  }

  // ---------- 房主 ----------
  function startHost(name, restoreCode, attempt) {
    if (typeof Peer === 'undefined') { toast('联机组件加载失败，请刷新页面'); return; }
    role = 'host'; myName = name;
    myId = myId || rid();
    code = restoreCode || genCode();
    stopHeartbeat();
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
    transferTarget = null;
    if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
    pendingHost = null;
    if (hostTakeoverTimer) { clearTimeout(hostTakeoverTimer); hostTakeoverTimer = null; }
    if (restoreCode && !hostState) hostState = store.get('dw_host_' + code);
    if (!hostState) {
      hostState = Game.newState(code);
      Game.addPlayer(hostState, myId, name);
    }
    // 牌面只来自项目里的加密卡包；开房时选一个主牌包，可选再混入一个
    if (!hostState.packId || !Cards.pack(hostState.packId)) hostState.packId = Cards.packs[0].id;
    if (hostState.packId2 === hostState.packId || !Cards.pack(hostState.packId2)) hostState.packId2 = null;
    hostState.deckSize = Cards.usePacks([hostState.packId, hostState.packId2].filter(Boolean));
    status = '正在创建房间…'; render();
    openHostPeer(name, restoreCode, attempt);
  }

  function setHostPack(id) {
    if (transferTarget || !hostState || hostState.phase !== 'lobby') return;
    const pack = Cards.pack(id);
    if (!pack) return;
    hostState.packId = pack.id;
    if (hostState.packId2 === pack.id) hostState.packId2 = null;
    hostState.deckSize = Cards.usePacks([hostState.packId, hostState.packId2].filter(Boolean));
    saveHost(); broadcast();
  }

  function setHostPack2(id) {
    if (transferTarget || !hostState || hostState.phase !== 'lobby') return;
    if (id === '') hostState.packId2 = null;
    else {
      if (id === hostState.packId || !Cards.pack(id)) return;
      hostState.packId2 = id;
    }
    hostState.deckSize = Cards.usePacks([hostState.packId, hostState.packId2].filter(Boolean));
    saveHost(); broadcast();
  }

  function openHostPeer(name, restoreCode, attempt) {
    if (peer) peer.destroy();
    const p = new Peer(PREFIX + code, PEER_OPTS);
    peer = p;
    p.on('open', () => {
      if (role !== 'host' || peer !== p) return;
      if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
      status = ''; everConnected = true;
      saveSession(); saveHost(); broadcast();
    });
    p.on('connection', conn => {
      if (role !== 'host' || !hostState) { try { conn.close(); } catch (e) { } return; }
      conn.on('data', msg => onHostMsg(conn, msg));
      conn.on('close', () => onHostClose(conn));
      conn.on('error', () => onHostClose(conn));
      conn.on('iceStateChanged', s => { if (s === 'failed' || s === 'closed') onHostClose(conn); });
    });
    p.on('disconnected', () => {
      if (role !== 'host' || peer !== p) return;
      status = '与信令服务器断开，重连中…'; render(); reconnectPeerLater(1500);
    });
    p.on('error', e => {
      if (role !== 'host' || peer !== p) return;
      if (e.type === 'unavailable-id') {
        if (restoreCode) {               // 刷新后旧 ID 还没释放，稍后重试
          status = '正在恢复房间（最多约 1 分钟）…'; render();
          if ((attempt || 0) < 25) setTimeout(() => startHost(name, code, (attempt || 0) + 1), 3000);
          else { status = ''; toast('无法恢复房间，请重新创建'); }
        } else { hostState = null; startHost(name, null); }
      } else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'socket-closed') {
        status = '网络有问题，重连中…'; render(); reconnectPeerLater(2000);
      } else if (e.type !== 'peer-unavailable') {
        console.warn(e); toast('连接错误：' + e.type);
      }
    });
  }

  function saveHost() { if (hostState) store.set('dw_host_' + hostState.code, hostState); }

  function onHostMsg(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (!hostState) return;
    if (msg.t === 'hello') {
      const cid = String(msg.cid || '');
      let p = hostState.players.find(x => x.id === cid);
      if (!p) {
        if (hostState.phase !== 'lobby') return conn.send({ t: 'fatal', msg: '游戏已经开始，无法加入新玩家' });
        if (hostState.players.length >= Game.MAX) return conn.send({ t: 'fatal', msg: '房间已满（最多 6 人）' });
        Game.addPlayer(hostState, cid, msg.name);
        p = hostState.players[hostState.players.length - 1];
        toast(p.name + ' 加入了房间');
      }
      if (conns[cid] && conns[cid] !== conn) { try { conns[cid].close(); } catch (e) { } }
      conns[cid] = conn; conn.cid = cid; p.online = true;
      saveHost(); broadcast();
    } else if (msg.t === 'act' && conn.cid) {
      if (transferTarget) {
        try { conn.send({ t: 'err', msg: '正在转移房主，请稍候…' }); } catch (e) { }
        return;
      }
      doAct(conn.cid, msg.a, err => conn.send({ t: 'err', msg: err }));
    } else if (msg.t === 'hostAck') {
      if (transferTarget && conn.cid === transferTarget) {
        const p = hostState.players.find(x => x.id === transferTarget);
        const who = p ? p.name : '';
        if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
        transferTarget = null;
        if (who) toast('已把房主转给 ' + who);
        becomeClientAfterTransfer();
      }
    } else if (msg.t === 'ping') {
      try { conn.send({ t: 'pong' }); } catch (e) { }
    }
  }
  function onHostClose(conn) {
    if (!conn.cid || conns[conn.cid] !== conn) return;
    delete conns[conn.cid];
    if (!hostState) return;
    const p = hostState.players.find(x => x.id === conn.cid);
    if (p) { p.online = false; broadcast(); }
    if (transferTarget === conn.cid) {
      transferTarget = null;
      if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
      status = ''; render(); toast('房主转交失败，对方已离线');
    }
  }

  function transferHostTo(id, confirmed) {
    if (role !== 'host' || !hostState) return;
    const p = hostState.players.find(x => x.id === id);
    if (!p || id === myId) return;
    if (transferTarget) { toast('正在转移房主，请稍候…'); return; }
    const c = conns[id];
    if (!p.online || !c || !c.open) { toast('这个玩家现在不在线，没法转交房主'); return; }
    if (!confirmed && !confirm(`把房主转给 ${p.name}？\n你会变成普通玩家，所有玩家会重新连接一次。`)) return;
    transferTarget = id;
    if (transferTimer) clearTimeout(transferTimer);
    transferTimer = setTimeout(() => {
      if (transferTarget !== id) return;
      transferTarget = null; transferTimer = null; status = ''; render();
      toast('房主转交超时，请重试');
    }, 8000);
    status = `正在把房主转给 ${p.name}…`; render();
    try { c.send({ t: 'becomeHost', state: hostState, code }); }
    catch (e) {
      transferTarget = null;
      if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
      status = ''; render(); toast('房主转交失败，请重试');
    }
  }

  function transferHostPrompt() {
    if (role !== 'host' || !view) return;
    const others = view.players.filter(p => p.id !== view.me);
    if (!others.length) { toast('还没有其他玩家'); return; }
    const lines = others.map((p, i) => `${i + 1}. ${p.name}${p.online ? '' : '（离线）'}`).join('\n');
    const input = prompt('把房主转给谁？输入编号：\n' + lines, '');
    if (input == null) return;
    const target = others[Number(input) - 1];
    if (!target) { toast('编号不对'); return; }
    transferHostTo(target.id, true);
  }

  function becomeClientAfterTransfer() {
    const name = myName, id = myId, room = code;
    transferTarget = null;
    if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
    if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
    stopHeartbeat();
    for (const k in conns) delete conns[k];
    role = null; hostState = null; hostConn = null;
    if (peer) peer.destroy();
    peer = null; view = null; pick = null; status = '';
    clearTimeout(retryTimer); retryTimer = null;
    store.del('dw_host_' + room);
    startClient(name, room, id);
    saveSession();
  }

  function doAct(pid, a, onErr) {
    try {
      if (Game.apply(hostState, pid, a || {})) { saveHost(); broadcast(); }
    } catch (e) {
      if (e.userFacing) onErr(e.message); else { console.error(e); onErr('出错了'); }
    }
  }

  function broadcast() {
    if (!hostState) return;
    for (const p of hostState.players) {
      if (p.id === myId) continue;
      const c = conns[p.id];
      if (!c || !c.open) continue;
      const v = Game.viewFor(hostState, p.id);
      c.send({ t: 'state', v });
    }
    hostState.players.find(p => p.id === myId).online = true;
    setView(Game.viewFor(hostState, myId));
  }

  // ---------- 玩家 ----------
  function startClient(name, joinCode, cid) {
    if (typeof Peer === 'undefined') { toast('联机组件加载失败，请刷新页面'); return; }
    role = 'client'; myName = name; code = joinCode.toUpperCase();
    myId = cid || myId || rid();
    everConnected = false; joinTries = 0;
    stopHeartbeat();
    clearTimeout(retryTimer); retryTimer = null;
    if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
    transferTarget = null;
    if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
    pendingHost = null;
    if (hostTakeoverTimer) { clearTimeout(hostTakeoverTimer); hostTakeoverTimer = null; }
    if (hostConn) { try { hostConn.close(); } catch (e) { } hostConn = null; }
    status = '正在连接房间 ' + code + '…'; render();
    if (peer) peer.destroy();
    const p = new Peer(PEER_OPTS);
    peer = p;
    p.on('open', () => {
      if (role !== 'client' || peer !== p) return;
      if (!hostConn || !hostConn.open) connectHost();
    });
    p.on('disconnected', () => {
      if (role !== 'client' || peer !== p) return;
      status = '与信令服务器断开，重连中…'; render(); reconnectPeerLater(1500);
    });
    p.on('error', e => {
      if (role !== 'client' || peer !== p) return;
      if (e.type === 'peer-unavailable') {
        if (everConnected) { status = '房主暂时离线，等待重连…'; render(); scheduleRetry(3000); }
        else if (joinTries < JOIN_RETRIES) {
          joinTries++;
          status = `正在寻找房主…（${joinTries}/${JOIN_RETRIES}）`; render();
          scheduleRetry(JOIN_RETRY_MS);
        } else {
          status = ''; p.destroy(); peer = null; role = null; clearSession(); render();
          toast('找不到房间 ' + code + '，请检查房间号，或让房主保持页面在前台');
        }
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        status = '网络有问题，重连中…'; render(); scheduleRetry(3000);
      } else { console.warn(e); }
    });
  }
  function scheduleRetry(ms) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (!peer || peer.destroyed) return;
      if (peer.disconnected) {
        try { peer.reconnect(); } catch (e) { }
        return scheduleRetry(ms);
      }
      connectHost();
    }, ms);
  }
  function connectHost() {
    if (role !== 'client' || !peer) return;
    if (hostConn) { try { hostConn.close(); } catch (e) { } }
    const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    hostConn = c;
    const openTimeout = setTimeout(() => { if (!c.open && hostConn === c) scheduleRetry(500); }, 10000);
    c.on('open', () => {
      if (hostConn !== c || role !== 'client') return;
      clearTimeout(openTimeout);
      everConnected = true; joinTries = 0; status = '';
      c.send({ t: 'hello', cid: myId, name: myName });
      saveSession(); startHeartbeat(); render();
    });
    c.on('data', msg => {
      if (hostConn !== c || role !== 'client') return;
      hbLast = Date.now();
      if (msg.t === 'pong') return;
      if (msg.t === 'state') setView(msg.v);
      else if (msg.t === 'err') toast(msg.msg);
      else if (msg.t === 'fatal') { toast(msg.msg); leave(true); }
      else if (msg.t === 'becomeHost') acceptHostTransfer(c, msg);
    });
    c.on('close', () => {
      if (hostConn !== c || role !== 'client') return;
      if (pendingHost) { beginHostTakeover(); return; }
      stopHeartbeat(); status = '与房主断开，重连中…'; render(); scheduleRetry(2000);
    });
    c.on('error', () => {
      if (hostConn !== c || role !== 'client' || pendingHost) return;
      stopHeartbeat(); status = '与房主连接出错，重连中…'; render(); scheduleRetry(2000);
    });
    c.on('iceStateChanged', s => {
      if (hostConn !== c || role !== 'client' || pendingHost) return;
      if (s === 'failed' || s === 'closed') {
        stopHeartbeat(); status = '连接断开，重连中…'; render(); scheduleRetry(2000);
      }
    });
  }

  function acceptHostTransfer(c, msg) {
    if (role !== 'client' || !msg.state || !Array.isArray(msg.state.players)) return;
    if (msg.code && msg.code !== code) return;
    if (!msg.state.players.some(p => p.id === myId)) return;
    if (pendingHost) return;
    pendingHost = msg.state;
    try { c.send({ t: 'hostAck' }); } catch (e) { }
    status = '正在接管房主…'; render();
    if (hostTakeoverTimer) clearTimeout(hostTakeoverTimer);
    hostTakeoverTimer = setTimeout(() => {
      if (!pendingHost) return;
      pendingHost = null; hostTakeoverTimer = null;
      status = '房主转交没有完成，请重试'; render();
    }, 6000);
  }

  function beginHostTakeover() {
    const st = pendingHost;
    pendingHost = null;
    if (hostTakeoverTimer) { clearTimeout(hostTakeoverTimer); hostTakeoverTimer = null; }
    if (!st) return;
    stopHeartbeat();
    clearTimeout(retryTimer); retryTimer = null;
    if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
    if (hostConn) { try { hostConn.close(); } catch (e) { } hostConn = null; }
    if (!Game.makeHost(st, myId)) { toast('房主转交失败'); return; }
    hostState = st;
    if (st.code) code = st.code;
    myName = (st.players.find(p => p.id === myId) || {}).name || myName;
    view = null; pick = null;
    status = '你已成为房主，正在接管房间…'; render();
    saveHost();
    startHost(myName, code, 0);
    saveSession();
    toast('你已成为房主');
  }

  function act(a) {
    if (role === 'host' && transferTarget) { toast('正在转移房主，请稍候…'); return; }
    if (role === 'host') doAct(myId, a, toast);
    else if (hostConn && hostConn.open) hostConn.send({ t: 'act', a });
    else toast('还没连上房主');
  }

  function leave(silent) {
    if (!silent && !confirm(role === 'host' ? '你是房主，离开后其他人将无法继续。确定离开？' : '确定离开房间？')) return;
    clearTimeout(retryTimer);
    if (peerReconnectTimer) { clearTimeout(peerReconnectTimer); peerReconnectTimer = null; }
    if (transferTimer) { clearTimeout(transferTimer); transferTimer = null; }
    if (hostTakeoverTimer) { clearTimeout(hostTakeoverTimer); hostTakeoverTimer = null; }
    transferTarget = null; pendingHost = null;
    stopHeartbeat();
    if (role === 'host' && hostState) store.del('dw_host_' + hostState.code);
    if (peer) peer.destroy();
    peer = null; hostConn = null; role = null; hostState = null; view = null; status = ''; everConnected = false; joinTries = 0;
    for (const k in conns) delete conns[k];
    clearSession(); history.replaceState(null, '', location.pathname + (/[?&]local\b/.test(location.search) ? '?local' : ''));
    render();
  }

  // ---------- 渲染 ----------
  function setView(v) {
    const prevPhase = view && view.phase;
    view = v;
    if (v && v.me && Array.isArray(v.players)) {
      const me = v.players.find(p => p.id === v.me);
      if (me && me.name && me.name !== myName) { myName = me.name; saveSession(); }
    }
    if (v.packId) Cards.usePacks([v.packId, v.packId2].filter(Boolean));
    if (prevPhase !== v.phase) pick = null;
    render();
  }

  const card = (id, extra, attrs) => `<button class="card ${extra || ''}" data-card="${id}" ${attrs || ''}><img src="${Cards.url(id)}" data-id="${id}" alt="" draggable="false"></button>`;
  const nameOf = id => { const p = view.players.find(x => x.id === id); return p ? p.name : '?'; };

  function render() {
    const app = $('#app');
    if (!role) { app.innerHTML = homeHTML(); bindHome(); return; }
    if (!view) { app.innerHTML = `<div class="center"><div class="spinner"></div><p>${esc(status || '连接中…')}</p><button class="btn ghost" data-act="leave">取消</button></div>`; return; }
    const clue = $('#clue'), clueVal = clue ? clue.value : null, clueFocus = clue && document.activeElement === clue;
    app.innerHTML = topbar() + (status ? `<div class="status">${esc(status)}</div>` : '') + `<main>${phaseHTML()}</main>` + modalHTML();
    const clue2 = $('#clue');
    if (clue2 && clueVal != null) { clue2.value = clueVal; if (clueFocus) clue2.focus(); }
  }

  function topbar() {
    const v = view;
    const packName = packNames(v);
    const chips = v.players.map(p => {
      const cls = [p.id === v.me ? 'me' : '', p.id === v.tellerId && v.phase !== 'lobby' && v.phase !== 'end' ? 'teller' : '', p.done ? 'done' : '', p.online ? '' : 'off'].join(' ');
      return `<div class="chip ${cls}"><span class="nm">${p.id === v.tellerId && v.phase !== 'lobby' && v.phase !== 'end' ? '🪶 ' : ''}${esc(p.name)}</span>${v.phase === 'lobby' ? '' : `<b>${p.score}</b>`}${p.done ? '<i>✓</i>' : ''}</div>`;
    }).join('');
    return `<header><div class="row"><div class="room">房间 <b>${esc(v.code)}</b> <button class="link" data-act="share">分享</button> <button class="link" data-act="rename-self">改名</button></div>
      <div class="meta">${v.phase !== 'lobby' ? `第 ${v.round} 轮 · 牌堆 ${v.deckLeft} · 弃牌 ${v.discardLeft || 0}${packName ? ' · ' + esc(packName) : ''}` : ''} <button class="link" data-act="menu">⋯</button></div></div>
      <div class="chips">${chips}</div></header>`;
  }

  function clueBox(v) {
    const t = nameOf(v.tellerId);
    return `<div class="clue"><small>${esc(t)} 的提示</small><div>${v.clue ? '「' + esc(v.clue) + '」' : '<span class="muted">（口头说出的）</span>'}</div></div>`;
  }

  function phaseHTML() {
    const v = view, isTeller = v.me === v.tellerId, isHost = v.me === v.hostId;
    switch (v.phase) {
      case 'lobby': {
        const n = v.players.length;
        return `<section class="panel"><h2>等待玩家加入（${n}/6）</h2>
          <p class="muted">让朋友打开这个网页，输入房间号 <b class="big">${esc(v.code)}</b>，或直接点「分享」把链接发给他们。</p>
          <ul class="plist">${v.players.map((p, i) => `<li>${esc(p.name)}${i === 0 ? ' <span class="tag">房主</span>' : ''}${p.id === v.me ? ' <span class="tag">你</span>' : ''}${p.online ? '' : ' <span class="tag off">离线</span>'}${(isHost || p.id === v.me) ? ` <button class="link" data-act="rename" data-id="${esc(p.id)}">改名</button>` : ''}${isHost && i > 0 && p.online ? ` <button class="link" data-act="transfer" data-id="${esc(p.id)}">设为房主</button>` : ''}${isHost && i > 0 ? ` <button class="link danger" data-act="kick" data-id="${esc(p.id)}">移除</button>` : ''}</li>`).join('')}</ul>
          ${deckHTML(v, isHost)}
          ${isHost ? `<button class="btn" data-act="start" ${n < Game.MIN || n > Game.MAX ? 'disabled' : ''}>开始游戏</button>${n < Game.MIN ? `<p class="muted small">至少需要 ${Game.MIN} 人</p>` : ''}` : '<p class="muted">等待房主开始游戏…</p>'}
          </section>${rulesHTML()}`;
      }
      case 'tell':
        return isTeller
          ? `<div class="banner hi">你是本轮讲述者 🪶<br><small>选一张牌，想一句提示（一个词、一句话、一个声音都可以），可以写下来，也可以直接说出来。</small></div>${handHTML('tell')}`
          : `<div class="banner">等待 <b>${esc(nameOf(v.tellerId))}</b> 选牌并给出提示…</div>${handHTML('view')}`;
      case 'submit': {
        if (isTeller) return clueBox(v) + `<div class="banner">等待其他人出牌…</div><div class="single">${card(v.mySub, 'mine')}<p class="muted small">你出的牌</p></div>${handHTML('view')}`;
        if (v.mySub == null) return clueBox(v) + `<div class="banner hi">从手牌中选一张最符合提示的牌，迷惑其他人！</div>${handHTML('submit')}`;
        return clueBox(v) + `<div class="banner">已出牌，等待其他人…</div><div class="single">${card(v.mySub, 'mine')}<p class="muted small">你出的牌</p></div>${handHTML('view')}`;
      }
      case 'vote': {
        let head;
        if (isTeller) head = `<div class="banner">大家正在猜哪张是你的牌…</div>`;
        else if (v.myVote == null) head = `<div class="banner hi">猜猜哪一张是 <b>${esc(nameOf(v.tellerId))}</b> 的牌？</div>`;
        else head = `<div class="banner">已投票，等待其他人…</div>`;
        const grid = v.table.map((c, i) => {
          const mine = c === v.mySub, voted = c === v.myVote;
          return `<div class="tcard">${card(c, (mine ? 'mine ' : '') + (voted ? 'voted' : ''), `data-mode="${!isTeller && v.myVote == null && !mine ? 'vote' : 'zoom'}"`)}<div class="num">${i + 1}${mine ? ' · 你的牌' : ''}${voted ? ' · 你的选择' : ''}</div></div>`;
        }).join('');
        return clueBox(v) + head + `<div class="table">${grid}</div>`;
      }
      case 'reveal': {
        const r = v.result;
        const bonusOf = id => (r.bonus && r.bonus[id]) || 0;
        const bonusTotal = v.players.reduce((sum, p) => sum + bonusOf(p.id), 0);
        const bonusNote = bonusTotal ? `；误导票另算 +${bonusTotal} 分（每票 +1${r.nCorrect === 0 ? '，没人猜中也照算' : ''}）` : '';
        let msg;
        if (r.nCorrect === 0) msg = `没有人猜中，讲述者 0 分，其他人各 +2`;
        else if (r.allOrNone) msg = `所有人都猜中了，讲述者 0 分，其他人各 +2`;
        else msg = `${r.nCorrect} 人猜中，讲述者和猜中者各 +3`;
        const grid = v.table.map(c => {
          const owner = r.owner[c], isT = owner === r.tellerId;
          const voters = Object.keys(r.votes).filter(id => r.votes[id] === c);
          return `<div class="tcard ${isT ? 'answer' : ''}">${card(c, isT ? 'answer' : '', 'data-mode="zoom"')}<div class="owner">${isT ? '🪶 ' : ''}${esc(nameOf(owner))}</div><div class="voters">${voters.map(id => `<span>${esc(nameOf(id))}</span>`).join('') || '<em>无人投票</em>'}</div></div>`;
        }).join('');
        const deltas = v.players.slice().sort((a, b) => b.score - a.score).map(p => {
          const bn = bonusOf(p.id);
          const base = r.base ? r.base[p.id] : r.delta[p.id] - bn;
          const brk = bn ? `<small class="brk">基础 ${base} · 误导 +${bn}</small>` : '';
          return `<li><span>${esc(p.name)}</span>${brk}<b class="${r.delta[p.id] ? 'plus' : ''}">+${r.delta[p.id]}</b><span class="tot">${p.score}</span></li>`;
        }).join('');
        const ending = v.players.some(p => p.score >= v.target);
        const readyCount = v.players.filter(p => p.done).length;
        const meReady = v.players.some(p => p.id === v.me && p.done);
        const nextLabel = meReady
          ? `等待其他人…（${readyCount}/${v.players.length}）`
          : `准备好了${ending ? '，看最终结果' : '，下一轮'}`;
        return clueBox(v) + `<div class="banner hi">${msg}${bonusNote}</div><div class="table">${grid}</div>
          <section class="panel"><h3>本轮得分</h3><ul class="scores">${deltas}</ul>
          <button class="btn" data-act="next" ${meReady ? 'disabled' : ''}>${nextLabel}</button>
          <p class="muted small">${meReady ? '已准备好，等其他人点完就继续。' : `所有人都点「准备好了」才进入${ending ? '最终结果' : '下一轮'}。`}（${readyCount}/${v.players.length}）</p></section>`;
      }
      case 'end': {
        const list = v.players.slice().sort((a, b) => b.score - a.score);
        const top = list[0].score;
        return `<section class="panel end"><h2>游戏结束</h2><ol class="final">${list.map(p => `<li class="${p.score === top ? 'win' : ''}">${p.score === top ? '👑 ' : ''}${esc(p.name)} <b>${p.score}</b></li>`).join('')}</ol>
          ${isHost ? '<button class="btn" data-act="restart">再来一局</button>' : '<p class="muted">等待房主开始新一局…</p>'}</section>`;
      }
    }
    return '';
  }

  function packNames(v) {
    return [v.packId, v.packId2].filter(Boolean)
      .map(id => { const p = Cards.pack(id); return p ? p.name : ''; })
      .filter(Boolean).join(' + ');
  }

  function packPreviewHTML(pack) {
    if (!pack || !pack.preview) return '';
    return `<div class="packprev"><a class="packpreview" href="${esc(pack.preview)}" data-pack-preview="${esc(pack.id)}" title="点击放大"><img src="${esc(pack.preview)}" alt="${esc(pack.name)} 牌包预览"></a><div class="muted small">${esc(pack.name)}</div></div>`;
  }

  function deckHTML(v, isHost) {
    const p1 = Cards.pack(v.packId);
    const p2 = v.packId2 ? Cards.pack(v.packId2) : null;
    const previews = [p1, p2].filter(Boolean).map(packPreviewHTML).join('');
    const previewRow = previews ? `<div class="packpreviews">${previews}</div>` : '';
    if (!isHost) return `<div class="deck"><span class="muted">牌面</span> ${esc(packNames(v))} · ${v.deckSize} 张${previewRow}</div>`;
    const opts1 = Cards.packs.map(p => `<option value="${esc(p.id)}"${p.id === v.packId ? ' selected' : ''}>${esc(p.name)}（${p.files.length} 张）</option>`).join('');
    const opts2 = `<option value="">（不混入）</option>` + Cards.packs
      .filter(p => p.id !== v.packId)
      .map(p => `<option value="${esc(p.id)}"${p.id === v.packId2 ? ' selected' : ''}>${esc(p.name)}（${p.files.length} 张）</option>`).join('');
    return `<div class="deck">
      <label class="deckpick"><span class="muted">牌面</span><select data-pack-select>${opts1}</select></label>
      <label class="deckpick second"><span class="muted">再混入</span><select data-pack-select2>${opts2}</select></label>
      ${previewRow}
      <p class="muted small">开房时选一个主牌包，还可以再选一个牌包混进来（可留空）；本局会用所选牌包的全部牌，开始游戏后不能更换。想换牌请替换项目里的加密卡包（见 README）。</p></div>`;
  }

  function handHTML(mode) {
    const h = view.hand;
    return `<div class="handwrap"><div class="label">你的手牌${mode === 'view' ? '（点开可放大）' : ''}</div><div class="hand">${h.map(c => card(c, '', `data-mode="${mode === 'view' ? 'zoom' : mode}"`)).join('')}</div></div>`;
  }

  function modalHTML() {
    if (pick == null) return '';
    if (pick.preview != null) {
      const pack = Cards.pack(pick.preview);
      if (!pack || !pack.preview) return '';
      return `<div class="modal pmodal" data-act="close"><div class="pbox"><img src="${esc(pack.preview)}" alt="${esc(pack.name)} 牌包预览"><div class="mact"><span class="muted small">${esc(pack.name)} · ${pack.files.length} 张</span><button class="btn ghost" data-act="close">关闭</button></div></div></div>`;
    }
    const { id, mode } = pick;
    let actions = '';
    if (mode === 'tell') actions = `<input id="clue" maxlength="80" placeholder="写下提示（可留空，直接说出来）" autocomplete="off"><button class="btn" data-act="confirm">就用这张，出牌！</button>`;
    else if (mode === 'submit') actions = `<button class="btn" data-act="confirm">出这张牌</button>`;
    else if (mode === 'vote') actions = `<button class="btn" data-act="confirm">投给这张</button>`;
    return `<div class="modal" data-act="close"><div class="mbox"><img src="${Cards.url(id)}" data-id="${id}" alt=""><div class="mact">${actions}<button class="btn ghost" data-act="close">${actions ? '再想想' : '关闭'}</button></div></div></div>`;
  }

  function rulesHTML() {
    return `<details class="panel rules"><summary>游戏规则</summary>
      <ol>
        <li>房主开房时选一个牌包，本局只玩这个包里的牌；每人 6 张手牌，大家轮流当<b>讲述者</b>。</li>
        <li>讲述者从手牌选一张，说出一句提示（词语、句子、歌名、声音都行），不要太直白也不要太隐晦。</li>
        <li>其他人从自己手牌中各选一张最符合提示的牌交出去。</li>
        <li>所有牌打乱后亮出，除讲述者外每人投票猜哪张是讲述者的牌（不能投自己的）。</li>
        <li><b>计分：</b>如果所有人都猜中或没人猜中，讲述者 0 分，其他人各 2 分；否则讲述者和猜中的人各 3 分。另外，除讲述者外，每有一票投给你的牌，你 +1 分（误导成功；即使所有人都没猜中，这 1 分也照算）。</li>
        <li>每轮打出的牌进入弃牌堆，每人补满手牌；牌堆不够时，弃牌堆洗匀后接着用。有人达到 30 分时游戏结束。</li>
        <li>每轮结算后，<b>所有人都点一次「准备好了」</b>才会进入下一轮；有人掉线卡住时，房主可以在右上角 ⋯ 提前结束本局。</li>
      </ol></details>`;
  }

  function homeHTML() {
    const last = store.get('dw_last');
    const params = new URLSearchParams(location.search);
    const room = (params.get('room') || '').toUpperCase();
    const name = store.get('dw_name') || '';
    const canRejoin = last && last.code && Date.now() - (last.t || 0) < 1000 * 60 * 60 * 12;
    return `<div class="home">
      <div class="logo"><img src="${Cards.back}" alt=""><h1>梦语</h1><p>一个靠想象力讲故事、猜图的派对游戏 · 3–6 人</p></div>
      ${status ? `<div class="status">${esc(status)}</div>` : ''}
      <section class="panel">
        <label>你的名字<input id="name" maxlength="12" value="${esc(name)}" placeholder="例如：小明" autocomplete="off"></label>
        ${room ? `<button class="btn" data-act="join">加入房间 ${esc(room)}</button><input id="code" type="hidden" value="${esc(room)}">`
        : `<div class="joinrow"><input id="code" maxlength="4" placeholder="房间号" autocomplete="off" autocapitalize="characters"><button class="btn" data-act="join">加入</button></div>
           <div class="or">或者</div><button class="btn ghost" data-act="create">创建新房间（我当房主）</button>`}
        ${canRejoin ? `<button class="btn ghost" data-act="rejoin">回到上次的房间 ${esc(last.code)}${last.role === 'host' ? '（房主）' : ''}</button>` : ''}
      </section>
      <p class="muted small center">每个人用自己的手机打开本页即可。房主的页面请保持打开。<br><a href="gallery.html">浏览全部牌面</a></p>
      ${rulesHTML()}
    </div>`;
  }

  function getName() {
    const n = ($('#name') && $('#name').value || '').trim();
    if (!n) { toast('先写下你的名字'); $('#name') && $('#name').focus(); return null; }
    store.set('dw_name', n);
    return n;
  }
  function bindHome() {
    const c = $('#code');
    if (c && c.type !== 'hidden') c.addEventListener('input', () => { c.value = c.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  }

  // ---------- 事件 ----------
  document.addEventListener('click', e => {
    const prevEl = e.target.closest('[data-pack-preview]');
    if (prevEl) {
      e.preventDefault();
      pick = { preview: prevEl.dataset.packPreview };
      render();
      return;
    }
    const cardEl = e.target.closest('[data-card]');
    const actEl = e.target.closest('[data-act]');
    if (cardEl && !e.target.closest('.modal')) {
      const mode = cardEl.dataset.mode || 'zoom';
      pick = { id: +cardEl.dataset.card, mode };
      render();
      return;
    }
    if (!actEl) return;
    const a = actEl.dataset.act;
    if (a === 'close') {
      if (actEl.classList.contains('modal') && e.target !== actEl) return;
      pick = null; render(); return;
    }
    switch (a) {
      case 'create': { const n = getName(); if (n) { myId = rid(); startHost(n, null); } break; }
      case 'join': {
        const n = getName(); if (!n) break;
        const cd = ($('#code').value || '').trim().toUpperCase();
        if (cd.length !== 4) { toast('请输入 4 位房间号'); break; }
        myId = rid(); startClient(n, cd);
        break;
      }
      case 'rejoin': {
        const last = store.get('dw_last');
        myId = last.cid;
        if (last.role === 'host') startHost(last.name, last.code); else startClient(last.name, last.code, last.cid);
        break;
      }
      case 'start': act({ type: 'start' }); break;
      case 'kick': act({ type: 'kick', id: actEl.dataset.id }); break;
      case 'rename-self': renameSelf(); break;
      case 'rename': renamePlayer(actEl.dataset.id); break;
      case 'transfer': transferHostTo(actEl.dataset.id); break;
      case 'next': act({ type: 'next' }); break;
      case 'restart': act({ type: 'restart' }); break;
      case 'confirm': {
        const { id, mode } = pick;
        if (mode === 'tell') act({ type: 'tell', card: id, clue: ($('#clue').value || '').trim() });
        else act({ type: mode, card: id });
        pick = null; render();
        break;
      }
      case 'share': share(); break;
      case 'menu': menu(); break;
      case 'leave': leave(); break;
    }
  });
  document.addEventListener('change', e => {
    if (e.target.matches('[data-pack-select]') && role === 'host') setHostPack(e.target.value);
    if (e.target.matches('[data-pack-select2]') && role === 'host') setHostPack2(e.target.value);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'clue') { e.preventDefault(); document.querySelector('[data-act="confirm"]').click(); }
    if (e.key === 'Enter' && e.target.id === 'code') { e.preventDefault(); document.querySelector('[data-act="join"]').click(); }
    if (e.key === 'Escape' && pick) { pick = null; render(); }
  });

  function share() {
    const link = location.origin + location.pathname + '?room=' + code + (/[?&]local\b/.test(location.search) ? '&local' : '');
    if (navigator.share) navigator.share({ title: '来玩梦语', text: '房间号 ' + code, url: link }).catch(() => { });
    else if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => toast('链接已复制'), () => prompt('复制这个链接：', link));
    else prompt('复制这个链接：', link);
  }
  function menu() {
    if (!view) return;
    const isHost = role === 'host';
    const active = view.phase !== 'lobby' && view.phase !== 'end';
    const lines = [];
    let endChoice = null, transferChoice = null, renameChoice = null, leaveChoice = null;
    let i = 1;
    if (isHost && active) { endChoice = String(i++); lines.push(`${endChoice} 提前结束本局`); }
    if (isHost) { transferChoice = String(i++); lines.push(`${transferChoice} 转移房主`); }
    renameChoice = String(i++); lines.push(`${renameChoice} 改名`);
    leaveChoice = String(i++); lines.push(`${leaveChoice} 离开房间`);
    const choice = prompt('选择操作：\n' + lines.join('\n'), '');
    if (choice == null || choice === '') return;
    if (choice === endChoice) { if (confirm('确定提前结束并结算？')) act({ type: 'endnow' }); }
    else if (choice === transferChoice) transferHostPrompt();
    else if (choice === renameChoice) renameSelf();
    else if (choice === leaveChoice) leave();
  }

  function renameSelf() {
    if (!view) return;
    const me = view.players.find(p => p.id === view.me);
    if (!me) return;
    const n = prompt('你的新名字', me.name);
    if (n == null) return;
    requestRename(view.me, n);
  }

  function renamePlayer(id) {
    const p = view && view.players.find(x => x.id === id);
    if (!p) return;
    const n = prompt('把 ' + p.name + ' 改名为', p.name);
    if (n == null) return;
    requestRename(id, n);
  }

  function requestRename(id, name) {
    const clean = String(name || '').trim();
    if (!clean) { toast('名字不能为空'); return; }
    if (clean.length > 12) toast('名字最多 12 个字，已截断');
    act({ type: 'rename', id, name: clean.slice(0, 12) });
  }

  // 牌面装载失败：把原因写在页面上，不要静默换用别的牌面
  function deckError(err) {
    const msg = (err && err.message) || '未知错误';
    $('#app').innerHTML = `<div class="home">
      <div class="logo"><img src="${Cards.back}" alt=""><h1>牌面没装载成功</h1><p>这个游戏的牌面全部来自项目里的卡牌压缩包。</p></div>
      <section class="panel"><p>${esc(msg)}</p>
      <p class="muted small">请确认站点已生成 <code>cards/manifest.json</code>（本地运行 <code>bash scripts/dev.sh</code>，部署时由 GitHub Actions 生成），并且是通过 http(s) 打开网页（不能双击 index.html）。放好后刷新页面。</p></section></div>`;
  }

  // ---------- 启动 ----------
  window.addEventListener('beforeunload', e => { if (role === 'host' && view && view.phase !== 'lobby' && view.phase !== 'end') { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('offline', () => { if (role) { status = '网络已断开，等待恢复…'; render(); } });
  window.addEventListener('online', () => {
    if (!role) return;
    if ((role === 'host' && peer && peer.open) || (role === 'client' && hostConn && hostConn.open)) status = '';
    render(); nudgeNetwork();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) nudgeNetwork(); });

  Cards.init().then(() => {
    const sess = store.get('dw_sess', sessionStorage);
    if (sess && sess.code) {
      myId = sess.cid;
      if (sess.role === 'host') startHost(sess.name, sess.code);
      else startClient(sess.name, sess.code, sess.cid);
    } else render();
    if (typeof Peer === 'undefined') toast('联机组件加载失败，请检查网络后刷新');
  }).catch(deckError);
})();
