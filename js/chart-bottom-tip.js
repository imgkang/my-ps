// 모든 Chart.js 그래프 공통: (1) 휴대폰용 깔끔한 스타일 (2) 값 정보를 '그래프 카드 안'에 표시
//   - (1) 테마: 세로 격자 제거·연한 가로선·축 테두리 제거, x축 글자 눕히지 않고 띄엄띄엄(겹침 방지),
//         선은 점 없이 부드럽게, 막대는 단색·둥글게, 범례는 작은 동그라미. 그래프별 옵션은 beforeInit 에서 다듬는다.
//         (그래프가 options.mypmTheme === false 를 주면 테마를 건너뜀)
//   - (2) 그래프를 누르면 그 시점에 세로 기준선 + 그래프 바로 아래 정보 카드(제목·합계·항목 2열).
//         화면을 덮는 떠 있는 툴팁/하단 패널은 쓰지 않는다. 손가락을 끌면 시점이 따라 움직임.
//   - 그래프가 직접 tooltip.external 을 지정하면 그것이 우선
//   - tooltip.enabled:false + onClick 으로 직접 정보를 만드는 그래프는 chartBottomTip.showCard() 를 호출
//   (파일 이름은 예전 '하단 패널' 시절 그대로 — 모든 페이지가 이 이름으로 로드함)
(function () {
  const FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', 'Noto Sans KR', 'Segoe UI', sans-serif";
  const TICK = '#94a3b8', GRID = 'rgba(148,163,184,0.22)';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // ── 정보 카드 ──────────────────────────────────────────────
  function injectCss() {
    if (document.getElementById('cbtCss')) return;
    const st = document.createElement('style');
    st.id = 'cbtCss';
    st.textContent = `
.cbt-card{margin:6px 0 2px;padding:9px 12px 8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;font-family:${FONT};text-align:left;animation:cbtIn .15s ease-out}
@keyframes cbtIn{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
.cbt-h{display:flex;align-items:baseline;gap:6px;margin-bottom:5px}
.cbt-t{font-size:var(--f14,14px);font-weight:700;color:#0f172a;white-space:nowrap}
.cbt-s{font-size:var(--f11-5,11.5px);color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.cbt-tot{margin-left:auto;font-size:var(--f12,12px);color:#64748b;white-space:nowrap}
.cbt-tot b{font-size:var(--f16,16px);color:#0f172a;margin-left:4px}
.cbt-x{border:none;background:none;color:#94a3b8;font-size:var(--f18,18px);line-height:1;padding:0 0 0 8px;cursor:pointer;align-self:center}
.cbt-h .cbt-x:first-of-type{margin-left:auto}
.cbt-h .cbt-tot + .cbt-x{margin-left:0}
.cbt-g{display:grid;grid-template-columns:1fr 1fr;gap:2px 16px}
.cbt-g.one{grid-template-columns:1fr}
.cbt-r{display:flex;align-items:center;gap:6px;min-width:0;font-size:var(--f12-5,12.5px);line-height:1.6}
.cbt-r i{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.cbt-r span{color:#475569;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.cbt-r b{margin-left:auto;color:#0f172a;font-weight:600;flex-shrink:0;font-variant-numeric:tabular-nums}
.cbt-f{font-size:var(--f11,11px);color:#94a3b8;margin-top:3px}`;
    document.head.appendChild(st);
  }

  function anchorOf(canvas) {
    // 높이가 정해진 감싸개(<div style="height:..."><canvas>) 바로 다음에 붙인다
    const w = canvas.parentNode;
    if (w && w !== document.body && Math.abs(w.clientHeight - canvas.clientHeight) < 14) return w;
    return canvas;
  }
  function scrollerOf(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return null;
  }

  let _open = null;
  // refTop: 지금 누른 그래프의 화면 위치. 그보다 위에 있던 카드가 닫히면 화면이 튀지 않게 스크롤 보정
  function closeChart(chart, refTop) {
    if (!chart) return;
    const el = chart.$cbtCard;
    if (el && el.isConnected) {
      const r = el.getBoundingClientRect();
      const sc = scrollerOf(el);
      el.remove();
      if (refTop != null && r.top < refTop) {
        const h = r.height + 8;
        if (sc) sc.scrollTop -= h; else window.scrollBy(0, -h);
      }
    }
    chart.$cbtCard = null;
    if (chart.$cbtAt != null) { chart.$cbtAt = null; try { chart.draw(); } catch (_) {} }
    if (_open === chart) _open = null;
  }
  function hide() { closeChart(_open); }

  const isSolid = c => typeof c === 'string' && !/transparent/.test(c) && !/rgba?\([^)]*,\s*0(\.0*)?\s*\)/.test(c);
  function colorOf(ds, i) {
    const pick = v => Array.isArray(v) ? v[i] : v;
    const bg = pick(ds.backgroundColor), bc = pick(ds.borderColor);
    const a = c => { const m = typeof c === 'string' && c.match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/); return m ? Number(m[1]) : (isSolid(c) ? 1 : 0); };
    return a(bg) >= 0.5 ? bg : (isSolid(bc) ? bc : (typeof bg === 'string' ? bg : '#94a3b8'));
  }

  /**
   * 그래프 아래 정보 카드 표시
   * @param chart  Chart 인스턴스
   * @param o { title, sub, total:[라벨,값], rows:[{label,value,color}], foot, at: 기준선 x값(카테고리면 index) }
   */
  function showCard(chart, o) {
    if (!chart || !chart.canvas || !chart.canvas.isConnected) return;
    if (_open && _open !== chart) closeChart(_open, chart.canvas.getBoundingClientRect().top);
    let el = chart.$cbtCard;
    if (!el || !el.isConnected) {
      injectCss();
      el = document.createElement('div');
      el.className = 'cbt-card';
      const a = anchorOf(chart.canvas);
      a.parentNode.insertBefore(el, a.nextSibling);
      chart.$cbtCard = el;
    }
    _open = chart;
    const list = o.rows || [];
    const rows = list.map(r => `<div class="cbt-r"><i style="background:${esc(r.color || '#94a3b8')}"></i><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join('');
    const tot = o.total ? `<span class="cbt-tot">${esc(o.total[0])}<b>${esc(o.total[1])}</b></span>` : '';
    el.innerHTML = `<div class="cbt-h"><span class="cbt-t">${esc(o.title || '')}</span>${o.sub ? `<span class="cbt-s">${esc(o.sub)}</span>` : ''}${tot}<button class="cbt-x" aria-label="닫기">×</button></div>`
      + (rows ? `<div class="cbt-g${list.length <= 2 ? ' one' : ''}">${rows}</div>` : '')
      + (o.foot ? `<div class="cbt-f">${esc(o.foot)}</div>` : '');
    el.querySelector('.cbt-x').onclick = e => { e.stopPropagation(); closeChart(chart); };
    if (o.at !== undefined && chart.$cbtAt !== o.at) {
      chart.$cbtAt = o.at;
      requestAnimationFrame(() => { try { chart.draw(); } catch (_) {} });
    }
  }

  // 기본: Chart.js 툴팁 내용(제목·라벨 콜백)을 카드로
  function external(context) {
    const { chart, tooltip } = context;
    const opt = chart.config.options || {};
    const userTip = (opt.plugins && opt.plugins.tooltip) || {};
    if (userTip.enabled === false && opt.onClick) return;     // 그래프가 onClick 으로 직접 표시
    if (!tooltip || tooltip.opacity === 0) return;           // 손을 떼도 카드는 그대로
    const title = (tooltip.title || []).filter(t => t !== '' && t != null).join(' · ');
    const dps = tooltip.dataPoints || [];
    const rows = [];
    let total = null;
    (tooltip.body || []).forEach((b, i) => {
      const dp = dps[i];
      const color = dp ? colorOf(dp.dataset || {}, dp.dataIndex) : ((tooltip.labelColors || [])[i] || {}).backgroundColor;
      [...(b.before || []), ...(b.lines || []), ...(b.after || [])].forEach(l => {
        const s = String(l), k = s.lastIndexOf(': ');
        const label = k >= 0 ? s.slice(0, k) : '', value = k >= 0 ? s.slice(k + 2) : s;
        if (!total && /합계|총액|총잔액/.test(label) && (tooltip.body || []).length > 2) total = [label, value];
        else rows.push({ label, value, color });
      });
    });
    // 값이 0 인 항목은 생략(항목이 많을 때) — 카드를 짧게
    if (rows.length > 3) for (let i = rows.length - 1; i >= 0; i--) if (rows[i].value === '0') rows.splice(i, 1);
    const dp = dps[0];
    const xs = chart.scales && chart.scales.x;
    const at = dp ? (xs && xs.type !== 'category' && dp.parsed && dp.parsed.x != null ? dp.parsed.x : dp.dataIndex) : undefined;
    showCard(chart, { title, total, rows, foot: (tooltip.footer || []).filter(Boolean).join(' · '), at });
  }

  // 선택 시점 세로 기준선 + 그래프가 없어지면 카드도 정리
  const crosshair = {
    id: 'cbtCrosshair',
    afterDatasetsDraw(chart) {
      const v = chart.$cbtAt;
      const xs = chart.scales && chart.scales.x;
      if (v == null || !xs || !chart.chartArea) return;
      const x = xs.getPixelForValue(v);
      if (!isFinite(x) || x < chart.chartArea.left - 1 || x > chart.chartArea.right + 1) return;
      const c = chart.ctx;
      c.save();
      c.strokeStyle = 'rgba(15,23,42,0.35)';
      c.lineWidth = 1;
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(x, chart.chartArea.top); c.lineTo(x, chart.chartArea.bottom); c.stroke();
      c.restore();
    },
    beforeDestroy(chart) {
      if (chart.$cbtCard) { try { chart.$cbtCard.remove(); } catch (_) {} chart.$cbtCard = null; }
      if (_open === chart) _open = null;
    }
  };

  // ── 테마 ────────────────────────────────────────────────
  const toRgba = (c, a) => {
    if (typeof c !== 'string') return c;
    let m = c.match(/^#([0-9a-f]{3})$/i);
    if (m) c = '#' + m[1].split('').map(h => h + h).join('');
    m = c.match(/^#([0-9a-f]{6})$/i);
    if (m) { const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
    m = c.match(/^rgba?\(([^,]+),([^,]+),([^,)]+)/);
    if (m) return `rgba(${m[1].trim()},${m[2].trim()},${m[3].trim()},${a})`;
    return c;
  };
  // 화면 글자 크기 설정(--f11 등)을 그래프 글씨에도 반영
  function fsPx(n) {
    try { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--f' + String(n).replace('.', '-'))); return v > 0 ? v : n; } catch (_) { return n; }
  }
  function themeChart(chart) {
    const cfg = chart.config;
    const o = cfg.options;
    if (!o || o.mypmTheme === false) return;
    const type = cfg.type;
    const radial = ['doughnut', 'pie', 'polarArea', 'radar'].includes(type);
    const pl = o.plugins || (o.plugins = {});
    if (pl.legend !== false && !(pl.legend && pl.legend.display === false)) {
      const lg = pl.legend || (pl.legend = {});
      const lb = Object.assign({}, lg.labels);
      lg.labels = Object.assign(lb, { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, padding: 12, color: '#475569' });
      lg.labels.font = Object.assign({}, lb.font, { size: fsPx(11.5) });
    }
    if (radial) return;
    const idxAxis = o.indexAxis === 'y' ? 'y' : 'x';
    const sc = o.scales || (o.scales = {});
    const axisOf = (id, s) => s.axis || (['left', 'right'].includes(s.position) ? 'y' : ['top', 'bottom'].includes(s.position) ? 'x' : id[0]);
    if (!Object.keys(sc).some(k => sc[k] && axisOf(k, sc[k]) === idxAxis)) sc[idxAxis] = {};
    const stacked = Object.values(sc).some(s => s && s.stacked);
    for (const [id, s] of Object.entries(sc)) {
      if (!s || s.display === false) continue;
      s.border = Object.assign({}, s.border, { display: false });
      s.ticks = Object.assign({}, s.ticks, { color: TICK });
      s.ticks.font = Object.assign({}, s.ticks.font, { size: fsPx(11) });
      if (s.title) s.title = Object.assign({}, s.title, { color: TICK, font: Object.assign({}, s.title.font, { size: fsPx(10.5) }) });
      if (axisOf(id, s) === idxAxis) {
        s.grid = Object.assign({}, s.grid, { display: false });
        Object.assign(s.ticks, { maxRotation: 0, minRotation: 0, autoSkipPadding: 14 });
        if (s.ticks.autoSkip !== false) s.ticks.autoSkip = true;
        if (s.ticks.maxTicksLimit == null) s.ticks.maxTicksLimit = 6;
      } else {
        s.grid = Object.assign({}, s.grid, { color: GRID, drawTicks: false });
        s.ticks.padding = 6;
        if (s.ticks.maxTicksLimit == null) s.ticks.maxTicksLimit = 5;
      }
    }
    ((cfg.data && cfg.data.datasets) || []).forEach(ds => {
      const t = ds.type || type;
      if (t === 'line') {
        if (ds.pointRadius == null || typeof ds.pointRadius === 'number') ds.pointRadius = 0;
        if (ds.pointHoverRadius == null) ds.pointHoverRadius = 4;
        if (ds.pointHitRadius == null) ds.pointHitRadius = 8;
        if (!ds.stepped) {
          ds.cubicInterpolationMode = 'monotone';   // 부드럽게, 실제 값보다 튀어 오르거나 꺼지지 않게
          if (!ds.tension) ds.tension = 0.3;
        }
      } else if (t === 'bar') {
        const bc = ds.borderColor;
        if (!Array.isArray(ds.backgroundColor) && typeof ds.backgroundColor !== 'function'
            && typeof bc === 'string' && isSolid(bc) && !/rgba/.test(bc)) {
          ds.backgroundColor = toRgba(bc, 0.85);   // 반투명 채우기+테두리 → 단색
        }
        ds.borderWidth = 0;
        if (ds.borderRadius == null) ds.borderRadius = stacked ? 0 : 4;
        if (ds.maxBarThickness == null) ds.maxBarThickness = 26;
      }
    });
  }

  function install() {
    if (typeof window.Chart === 'undefined' || window.Chart.__bottomTip) return;
    const C = window.Chart;
    C.__bottomTip = true;
    C.defaults.font.family = FONT;
    C.defaults.color = '#64748b';
    const t = C.defaults.plugins.tooltip;
    t.enabled = false;        // 그래프 위 떠 있는 툴팁 끔
    t.external = external;    // 대신 그래프 아래 카드
    C.register({ id: 'mypmTheme', beforeInit: themeChart }, crosshair);
  }

  window.chartBottomTip = { install, external, hide, showCard, colorOf };
  install();
})();
