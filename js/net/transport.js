// v1.4 D17：Transport 抽象（§16.9.1）。不依赖 DOM / window：Lockstep / Room / Protocol 只经由它收发
// interface Transport { connect(url); send(data); onOpen(cb); onMessage(cb); onClose(cb); onError(cb); close(code?, reason?); readonly state }
class BaseTransport {
  constructor() { this.state = 'idle'; this._open = []; this._msg = []; this._close = []; this._err = []; }
  onOpen(cb) { this._open.push(cb); } onMessage(cb) { this._msg.push(cb); } onClose(cb) { this._close.push(cb); } onError(cb) { this._err.push(cb); }
  _fireOpen() { this.state = 'open'; for (const f of this._open) f(); }
  _fireMsg(d) { for (const f of this._msg) f(d); }
  _fireClose(code, reason) { if (this.state === 'closed') return; this.state = 'closed'; for (const f of this._close) f(code, reason); }
  _fireErr(e) { for (const f of this._err) f(e); }
}
// 网页版：包装 WebSocket（浏览器全局，或 Node ≥ 22 的全局 WebSocket；也可注入 ws 库的构造函数）
export class WebSocketTransport extends BaseTransport {
  constructor(WS = globalThis.WebSocket) { super(); this.WS = WS; this.ws = null; }
  connect(url) {
    this.state = 'connecting';
    const ws = this.ws = new this.WS(url);
    ws.onopen = () => this._fireOpen();
    ws.onmessage = (ev) => this._fireMsg(ev.data);
    ws.onclose = (ev) => this._fireClose(ev.code, ev.reason);
    ws.onerror = (e) => this._fireErr(e);
  }
  send(data) { if (this.ws && this.state === 'open') this.ws.send(data); }
  close(code = 1000, reason = '') { if (!this.ws) return; this.state = 'closing'; try { this.ws.close(code, reason); } catch (e) { this._fireClose(code, reason); } }
}
// 微信小游戏：wx.connectSocket 返回的 SocketTask（同一时间最多 5 个 socket，本游戏只开 1 个；不用 ping/pong 控制帧，只用应用层心跳）
export class WxSocketTransport extends BaseTransport {
  constructor(wx = globalThis.wx) { super(); this.wx = wx; this.task = null; }
  connect(url) {
    this.state = 'connecting';
    const t = this.task = this.wx.connectSocket({ url, fail: (e) => { this._fireErr(e); this._fireClose(1006, 'connect fail'); } });
    t.onOpen(() => this._fireOpen());
    t.onMessage((res) => this._fireMsg(res.data));
    t.onClose((res) => this._fireClose(res && res.code, res && res.reason));
    t.onError((e) => this._fireErr(e));
  }
  send(data) { if (this.task && this.state === 'open') this.task.send({ data }); }
  close(code = 1000, reason = '') { if (!this.task) return; this.state = 'closing'; this.task.close({ code, reason }); }
}
