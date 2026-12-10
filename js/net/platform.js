// v1.4 §16.9.1 Platform 注入：{ storage, now(), setTimer(), clearTimer(), clipboard(), shareRoom(code), launchQuery() }
// 网页版实现（只在这里碰 window / localStorage / location / navigator）；微信版见 wxPlatform（桩：wx.setStorageSync / wx.shareAppMessage / wx.getLaunchOptionsSync）
export function webPlatform() {
  const ls = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const mem = {};
  return {
    storage: { get: (k) => { try { return ls ? ls.getItem(k) : mem[k] ?? null; } catch (e) { return mem[k] ?? null; } }, set: (k, v) => { try { ls ? ls.setItem(k, v) : (mem[k] = v); } catch (e) { mem[k] = v; } } },
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h),
    clipboard: async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove(); return ok; } },
    shareUrl: (code) => `${location.origin}${location.pathname}?room=${code}`,
    shareRoom: async function (code) { const url = this.shareUrl(code); if (navigator.share) { try { await navigator.share({ title: '《圈速狂飙》联机', text: `来和我比一场！房间码 ${code}`, url }); return true; } catch (e) {} } return this.clipboard(url); },
    launchQuery: () => Object.fromEntries(new URLSearchParams(location.search)),
    wsUrl: () => { const q = new URLSearchParams(location.search).get('ws'); if (q) return q; const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'; const base = location.pathname.replace(/[^/]*$/, ''); return `${proto}//${location.host}${base}ws`; },
  };
}
export function wxPlatform(wx = globalThis.wx) {
  return {
    storage: { get: (k) => { try { const v = wx.getStorageSync(k); return v === '' ? null : v; } catch (e) { return null; } }, set: (k, v) => { try { wx.setStorageSync(k, v); } catch (e) {} } },
    now: () => (wx.getPerformance ? wx.getPerformance().now() : Date.now()),
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h),
    clipboard: (text) => new Promise((res) => wx.setClipboardData({ data: text, success: () => res(true), fail: () => res(false) })),
    shareUrl: (code) => `room=${code}`,
    shareRoom: (code) => { wx.shareAppMessage({ title: '《圈速狂飙》来比一场！', query: `room=${code}` }); return Promise.resolve(true); },
    launchQuery: () => (wx.getLaunchOptionsSync && wx.getLaunchOptionsSync().query) || {},
    wsUrl: () => 'wss://achlab.top/autorace/ws',
  };
}
