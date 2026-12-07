// 모든 Chart.js 그래프의 툴팁을 '그래프 위에 떠 있는 상자' 대신 화면 하단 패널에 표시한다.
//   - Chart.defaults 로 전역 적용 → 새로 만드는 그래프도 자동으로 하단 표시(별도 설정 불필요)
//   - index.html: 기존 셀 정보 패널(#wd-cell-info)을 그대로 사용 / NonK·KDeal: 자체 하단 패널 생성
//   - 그래프가 직접 tooltip.external 을 지정하면 그것이 우선
//   - tooltip.enabled:false + onClick 으로 '누르면 하단 패널'을 직접 그리는 그래프는 건드리지 않음
(function () {
  let _hideTimer = null;
  let _lastKey = '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function durationMs() {
    return (typeof window._tipDurationMs === 'function') ? window._tipDurationMs() : 4000;
  }

  function getPanel() {
    const wd = document.getElementById('wd-cell-info');
    if (wd) return { el: wd, shared: true };
    let el = document.getElementById('chartBottomTip');
    if (!el) {
      el = document.createElement('div');
      el.id = 'chartBottomTip';
      el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2000;display:none;'
        + 'background:#1e293b;color:#f1f5f9;padding:9px 14px calc(11px + env(safe-area-inset-bottom));font-size:12px;'
        + 'border-top:2px solid #3b82f6;box-shadow:0 -4px 16px rgba(0,0,0,0.3)';
      el.addEventListener('click', () => { el.style.display = 'none'; });
      document.body.appendChild(el);
    }
    return { el, shared: false };
  }

  function hide() {
    const wd = document.getElementById('wd-cell-info');
    if (wd) wd.classList.remove('visible');
    const own = document.getElementById('chartBottomTip');
    if (own) own.style.display = 'none';
  }

  function swatch(c) {
    const lc = c || {};
    // 반투명(채우기용) 배경색이면 선 색을 사용
    const alpha = c => { if (typeof c !== 'string' || c.includes('transparent')) return 0; const m = c.match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/); return m ? Number(m[1]) : 1; };
    let col = alpha(lc.backgroundColor) >= 0.5 ? lc.backgroundColor : alpha(lc.borderColor) > 0 ? lc.borderColor : lc.backgroundColor;
    if (typeof col !== 'string') col = '#888';
    return `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${esc(col)};flex-shrink:0"></span>`;
  }

  function row(line, color) {
    // "계열: 값" → 왼쪽 계열명, 오른쪽 굵은 값
    const s = String(line);
    const i = s.lastIndexOf(': ');
    const name = i >= 0 ? s.slice(0, i) : '';
    const val = i >= 0 ? s.slice(i + 2) : s;
    return `<div style="display:flex;justify-content:flex-end;gap:6px;align-items:center;margin:2px 0">`
      + `<span style="display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden">${swatch(color)}`
      + `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</span></span>`
      + `<b style="flex-shrink:0;color:#fbbf24">${esc(val)}</b></div>`;
  }

  function external(context) {
    const { chart, tooltip } = context;
    const userTip = (chart.config.options && chart.config.options.plugins && chart.config.options.plugins.tooltip) || {};
    if (userTip.enabled === false && chart.config.options && chart.config.options.onClick) return;
    if (!tooltip || tooltip.opacity === 0) return;   // 손을 떼도 패널은 표시 시간만큼 유지
    const title = (tooltip.title || []).filter(t => t !== '' && t != null).join(' · ');
    const rows = [];
    (tooltip.body || []).forEach((b, i) => {
      const color = (tooltip.labelColors || [])[i];
      [...(b.before || []), ...(b.lines || []), ...(b.after || [])].forEach(l => rows.push(row(l, color)));
    });
    const foot = (tooltip.footer || []).filter(Boolean).map(f => `<div style="color:#94a3b8;font-size:11px;margin-top:3px">${esc(f)}</div>`).join('');
    const key = chart.id + '|' + title + '|' + rows.join('');
    const { el, shared } = getPanel();
    const visible = shared ? el.classList.contains('visible') : el.style.display !== 'none';
    if (key !== _lastKey || !visible) {
      _lastKey = key;
      const t = title ? `<div class="wci-title" style="font-size:11px;font-weight:700;color:#93c5fd;margin-bottom:4px">${esc(title)}</div>` : '';
      el.innerHTML = `${t}<div class="wci-formula" style="font-size:12px;line-height:1.5">${rows.join('')}${foot}</div>`;
      if (shared) {
        document.querySelectorAll('.wd-cell-selected').forEach(e => e.classList.remove('wd-cell-selected'));
        const nav = document.querySelector('.tab-nav');
        el.style.bottom = (nav ? nav.offsetHeight : 80) + 'px';
        el.classList.add('visible');
      } else {
        el.style.display = 'block';
      }
    }
    if (shared && typeof window.wdStartDismiss === 'function') {
      window.wdStartDismiss();
    } else {
      clearTimeout(_hideTimer);
      _hideTimer = setTimeout(hide, durationMs());
    }
  }

  function install() {
    if (typeof window.Chart === 'undefined' || window.Chart.__bottomTip) return;
    window.Chart.__bottomTip = true;
    const t = window.Chart.defaults.plugins.tooltip;
    t.enabled = false;        // 그래프 위 떠 있는 툴팁 끔
    t.external = external;    // 대신 하단 패널
  }

  window.chartBottomTip = { install, external, hide };
  install();
})();
