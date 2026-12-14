/* 仅用于本地测试：网址带 ?local 时，用 BroadcastChannel 在同一浏览器的多个标签页之间模拟 PeerJS。 */
(function () {
  'use strict';
  if (!/[?&]local\b/.test(location.search)) return;
  const bc = new BroadcastChannel('dw-local');
  class Emitter {
    constructor() { this._h = {}; }
    on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }
    emit(e, ...a) { (this._h[e] || []).slice().forEach(f => { try { f(...a); } catch (x) { console.error(x); } }); }
  }
  class Conn extends Emitter {
    constructor(peer, remote, cid) { super(); this.peer = peer; this.remote = remote; this.cid_ = cid; this.open = false; }
    send(d) { if (this.open) bc.postMessage({ k: 'data', to: this.remote, from: this.peer.id, c: this.cid_, d: JSON.parse(JSON.stringify(d)) }); }
    close() {
      if (this.closed) return;
      this.open = false; this.closed = true;
      bc.postMessage({ k: 'close', to: this.remote, from: this.peer.id, c: this.cid_ });
      delete this.peer.conns[this.cid_]; this.emit('close');
    }
  }
  const all = new Set();
  class LocalPeer extends Emitter {
    constructor(id) {
      super();
      if (typeof id !== 'string') id = 'p' + Math.random().toString(36).slice(2);
      this.id = id; this.conns = {}; this.destroyed = false; this.disconnected = false; this.open = false; this._dup = false;
      all.add(this);
      bc.postMessage({ k: 'who', id });
      setTimeout(() => {
        if (this.destroyed) return;
        if (this._dup) this.emit('error', { type: 'unavailable-id' });
        else { this.open = true; this.emit('open', id); }
      }, 300);
    }
    connect(remote) {
      const cid = Math.random().toString(36).slice(2), c = new Conn(this, remote, cid);
      this.conns[cid] = c;
      bc.postMessage({ k: 'conn', to: remote, from: this.id, c: cid });
      c._t = setTimeout(() => { if (!c.open && !this.destroyed) this.emit('error', { type: 'peer-unavailable' }); }, 1500);
      return c;
    }
    destroy() { Object.values(this.conns).forEach(c => c.close()); this.destroyed = true; this.open = false; all.delete(this); }
    reconnect() { }
  }
  bc.onmessage = ({ data: m }) => {
    for (const p of all) {
      if (m.k === 'who' && m.id === p.id && p.open) bc.postMessage({ k: 'dup', id: m.id });
      if (m.k === 'dup' && m.id === p.id && !p.open) p._dup = true;
      if (m.to !== p.id) continue;
      if (m.k === 'conn') {
        const c = new Conn(p, m.from, m.c); c.open = true; p.conns[m.c] = c;
        bc.postMessage({ k: 'ack', to: m.from, from: p.id, c: m.c });
        p.emit('connection', c); setTimeout(() => c.emit('open'), 0);
      } else if (m.k === 'ack') { const c = p.conns[m.c]; if (c) { clearTimeout(c._t); c.open = true; c.emit('open'); } }
      else if (m.k === 'data') { const c = p.conns[m.c]; if (c && c.open) c.emit('data', m.d); }
      else if (m.k === 'close') { const c = p.conns[m.c]; if (c && !c.closed) { c.open = false; c.closed = true; delete p.conns[m.c]; c.emit('close'); } }
    }
  };
  window.addEventListener('pagehide', () => all.forEach(p => p.destroy()));
  window.Peer = LocalPeer;
  console.info('[梦语] 本地测试模式：仅同一浏览器的标签页之间互通');
})();
