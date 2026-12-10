// 激励广告抽象 AdProvider（D31）：demo = 模拟广告（全屏倒计时 N 秒后可领取）；微信版换 wx.createRewardedVideoAd，接口不变
export class MockAdProvider {
  constructor({ seconds = 5, mount }) { this.sec = seconds; this.mount = mount; }
  // 返回 Promise<adToken|null>；用户看完 → token，提前关闭 → null
  show(dateKey) {
    return new Promise((res) => {
      const el = document.createElement('div'); el.id = 'meta-ad'; el.className = 'meta-ad';
      el.innerHTML = `<div class="ad-box"><div class="ad-tag">广告 · 模拟</div><div class="ad-art">《圈速狂飙》<br><small>这里将播放激励视频</small></div><div class="ad-cd" id="ad-cd">${this.sec}</div><button id="ad-close" class="mbtn ghost">关闭（不领取）</button><button id="ad-claim" class="mbtn main" disabled>领取第 2 次挑战</button></div>`;
      this.mount.appendChild(el);
      let t = this.sec; const cdEl = el.querySelector('#ad-cd'), claim = el.querySelector('#ad-claim');
      const iv = setInterval(() => { t--; cdEl.textContent = t > 0 ? t : '✓'; if (t <= 0) { clearInterval(iv); claim.disabled = false; } }, 1000);
      const done = (v) => { clearInterval(iv); el.remove(); res(v); };
      el.querySelector('#ad-close').onclick = () => done(null);
      claim.onclick = () => done(`mockad_${dateKey}_${Date.now().toString(36)}`);
    });
  }
}
