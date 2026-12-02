/* 가족여행 앱 덧붙임 기능 — 서버가 앱 화면 끝에 끼워 넣는 스크립트(비공개 index.html 수정 없이 동작).
 * ① 「여기로 집합」(+ 잠금화면 알림 켜기) ④ 내 위치 알리기(가족 위치 지도) ② 새 버전 알림 ③ 영수증 뷰어 ⑤ 채팅 이름 기본값
 * ── ① 여기로 집합 ──
 * - 장소 탭 맨 위: 진행 중인 집합 요청을 강조 카드(지도·길찾기·완료/취소)로, 없으면 「지금 내 위치로 집합 요청」 버튼
 * - 진행 중이면 장소 탭 버튼에 빨간 점
 * - 서버 API: api/rally (조회 15초마다), POST api/rally, POST api/rally/:id/done|cancel
 * 개인정보·비밀값 없음(로그인 쿠키로 API 호출만 함). */
(function () {
  'use strict';
  if (window.__rallyLoaded) return; window.__rallyLoaded = true;
  var API = (window.TRIP_CONFIG && window.TRIP_CONFIG.apiBase) || 'api';
  var me = null, active = null, timer = null, busy = false, lastSig = '';
  var notif = 'checking';   /* 알림 상태: checking | unsupported | ios-browser | off | denied | on | busy */

  var css = document.createElement('style');
  css.textContent = [
    '.rl-box{display:flex;flex-direction:column;gap:10px}',
    '.rl-ask{display:flex;align-items:center;gap:10px;background:var(--surface,#fff);border:1px dashed var(--accent,#0f6b4f);border-radius:12px;padding:10px 12px}',
    '.rl-ask p{margin:0;flex:1;font-size:13px;color:var(--muted,#5b6f6b)}',
    '.rl-on{background:var(--gold-soft,#fbf1d6);border:2px solid var(--gold,#e3a91b);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;box-shadow:0 0 0 4px color-mix(in srgb,var(--gold,#e3a91b) 18%,transparent)}',
    '.rl-hd{display:flex;align-items:center;gap:8px;font-family:var(--font-display,serif);font-size:19px;color:var(--ink,#15302b)}',
    '.rl-dot{width:10px;height:10px;border-radius:50%;background:#e5484d;box-shadow:0 0 0 0 rgba(229,72,77,.6);animation:rlp 1.6s infinite;flex:none}',
    '@keyframes rlp{0%{box-shadow:0 0 0 0 rgba(229,72,77,.55)}70%{box-shadow:0 0 0 10px rgba(229,72,77,0)}100%{box-shadow:0 0 0 0 rgba(229,72,77,0)}}',
    '@media (prefers-reduced-motion: reduce){.rl-dot{animation:none}}',
    '.rl-meta{font-size:14px;color:var(--ink,#15302b)}.rl-meta b{font-size:16px}.rl-sub{font-size:12px;color:var(--muted,#5b6f6b)}',
    '.rl-map{width:100%;height:190px;border:0;border-radius:10px;background:var(--bg,#eef3f2)}',
    '.rl-row{display:flex;gap:6px;flex-wrap:wrap}',
    '.rl-btn{border:1px solid var(--line,#d9e2e0);background:var(--surface,#fff);color:var(--ink,#15302b);border-radius:999px;padding:7px 13px;font:inherit;font-size:13px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:4px;cursor:pointer}',
    '.rl-btn.go{background:var(--accent,#0f6b4f);border-color:var(--accent,#0f6b4f);color:var(--accent-ink,#fff)}',
    '.rl-btn.warn{color:#b42318}',
    '.rl-btn:disabled{opacity:.5}',
    '.rl-badge{position:relative}.rl-badge::after{content:"";position:absolute;top:6px;right:calc(50% - 18px);width:9px;height:9px;border-radius:50%;background:#e5484d;border:2px solid var(--surface,#fff)}',
    '.rl-sheet-bg{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;z-index:40}',
    '.rl-sheet{background:var(--surface,#fff);color:var(--ink,#15302b);width:100%;max-width:520px;border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:10px;max-height:90%;overflow-y:auto}',
    '.rl-sheet h3{margin:0;font-family:var(--font-display,serif);font-size:18px}',
    '.rl-f{display:flex;flex-direction:column;gap:3px}.rl-f label{font-size:12px;color:var(--muted,#5b6f6b)}',
    '.rl-f input{border:1px solid var(--line,#d9e2e0);border-radius:8px;padding:9px 10px;background:var(--bg,#f3f6f6);color:var(--ink,#15302b);font:inherit}',
    '.up-bar{position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 10px);z-index:60;display:flex;align-items:center;gap:10px;background:#111827;color:#fff;border-radius:14px;padding:10px 12px;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:520px;margin:0 auto;font-size:14px}',
    '.up-bar span{flex:1}.up-bar small{opacity:.7;margin-left:4px}',
    '.up-bar button{border:0;border-radius:999px;padding:7px 13px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}',
    '.up-bar .up-go{background:var(--gold,#e3a91b);color:#2a1d00}.up-bar .up-x{background:transparent;color:#fff;opacity:.75;padding:7px 8px}',
    '.rv-bg{position:fixed;inset:0;z-index:70;background:var(--bg,#f3f6f6);display:flex;flex-direction:column}',
    '.rv-bar{display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 8px) 10px 8px;background:var(--accent,#0f6b4f);color:var(--accent-ink,#fff)}',
    '.rv-bar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px}',
    '.rv-bar button,.rv-bar a{border:0;border-radius:999px;padding:8px 13px;font:inherit;font-size:14px;font-weight:700;background:rgba(255,255,255,.18);color:inherit;text-decoration:none;cursor:pointer;flex:none}',
    '.rv-body{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 8px calc(16px + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:10px}',
    '.rv-body img,.rv-body canvas{max-width:100%;height:auto;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);border-radius:4px}',
    '.rv-msg{margin:auto;color:var(--muted,#5b6f6b);font-size:14px;text-align:center;padding:24px;line-height:1.6}',
    '.nt-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--muted,#5b6f6b);padding:0 2px}',
    '.nt-row span{flex:1;min-width:0}',
    '.lv-box{background:var(--surface,#fff);border:1px solid var(--line,#d9e2e0);border-radius:14px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}',
    '.lv-hd{display:flex;align-items:center;gap:10px}',
    '.lv-hd b{font-size:15px;color:var(--ink,#15302b)}.lv-hd .lv-st{flex:1;min-width:0;font-size:12px;color:var(--muted,#5b6f6b)}',
    '.lv-sw{position:relative;width:52px;height:30px;border-radius:999px;border:0;background:var(--line,#c9d3d1);cursor:pointer;flex:none;transition:background .2s}',
    '.lv-sw::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:left .2s}',
    '.lv-sw[aria-checked="true"]{background:var(--accent,#0f6b4f)}.lv-sw[aria-checked="true"]::after{left:25px}',
    '.lv-map{width:100%;height:260px;border-radius:10px;overflow:hidden;background:var(--bg,#eef3f2);z-index:0}',
    '.lv-list{display:flex;flex-wrap:wrap;gap:6px}',
    '.lv-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line,#d9e2e0);background:var(--bg,#f3f6f6);color:var(--ink,#15302b);border-radius:999px;padding:4px 10px 4px 4px;font:inherit;font-size:12px;cursor:pointer}',
    '.lv-chip i{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;font-style:normal;font-weight:700;font-size:12px}',
    '.lv-chip.old{opacity:.55}',
    '.lv-pin{width:34px;height:34px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);display:grid;place-items:center;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)}',
    '.lv-pin span{transform:rotate(45deg);color:#fff;font-weight:800;font-size:13px}',
    '.lv-pin.old{filter:grayscale(.7);opacity:.75}',
    '.lv-me{outline:3px solid var(--gold,#e3a91b);outline-offset:1px}',
    '.lv-rally{font-size:26px;line-height:1;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}',
    '.lv-empty{font-size:13px;color:var(--muted,#5b6f6b);padding:4px 2px}',
    '#nick-chips{display:none!important}',   /* ⑤ 「아빠·엄마…」 고르기 버튼 숨김 — 아래 입력칸(기본값: 구글 아이디)만 사용 */
    '.rl-toast{position:fixed;left:50%;bottom:calc(84px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#111827;color:#fff;border-radius:20px;padding:9px 16px;z-index:50;max-width:90%;width:max-content;font-size:14px}'
  ].join('');
  document.head.appendChild(css);

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function toast(t, ms) { var n = el('div', 'rl-toast', t); n.setAttribute('role', 'status'); document.body.appendChild(n); setTimeout(function () { n.remove(); }, ms || 2600); }
  function req(path, opts) {
    opts = opts || {};
    var h = { 'Accept': 'application/json' }; if (opts.body) h['Content-Type'] = 'application/json';
    return fetch(API + path, { method: opts.method || 'GET', credentials: 'same-origin', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) { var e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j; }); });
  }
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var mapsQ = function (a) { return a.lat.toFixed(6) + ',' + a.lng.toFixed(6); };
  var embed = function (lat, lng) { return 'https://maps.google.com/maps?q=' + lat.toFixed(6) + ',' + lng.toFixed(6) + '&z=17&output=embed'; };
  function ago(ms) { var m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? '방금' : m < 60 ? m + '분 전' : Math.floor(m / 60) + '시간 ' + (m % 60) + '분 전'; }
  function nick() { try { return localStorage.getItem('syd27-nick') || ''; } catch (_) { return ''; } }
  function nickOrId() { return nick() || (me && me.loginId ? String(me.loginId).slice(0, 12) : ''); }

  // 장소 탭 맨 위: #rl-wrap = #rl-box(집합 카드) + #lv-box(내 위치 알리기·지도 — 지도는 한 번만 만들고 유지) + #nt-box(알림 설정)
  function host() {
    var v = document.getElementById('v-places') || document.querySelector('section[aria-label="장소"],section[aria-label="집합장소"]') || document.getElementById('main');
    if (!v) return null;
    var w = document.getElementById('rl-wrap');
    if (!w) {
      w = el('div', 'rl-box'); w.id = 'rl-wrap';
      var b = el('div', 'rl-box'); b.id = 'rl-box';
      var l = el('div', 'lv-box'); l.id = 'lv-box';
      var n = el('div'); n.id = 'nt-box';
      w.appendChild(b); w.appendChild(l); w.appendChild(n); v.insertBefore(w, v.firstChild);
      if (window.__tripLiveMount) window.__tripLiveMount(l);
    }
    return document.getElementById('rl-box');
  }
  function ntBox() { return document.getElementById('nt-box'); }
  function placesTab() { return document.querySelector('nav.tabs button[data-v="places"]'); }

  function render() {
    var box = host(); if (!box) return;
    var sig = JSON.stringify(active) + '|' + (me && me.id) + '|' + notif;
    if (sig === lastSig && box.childNodes.length) { var a0 = box.querySelector('.rl-ago'); if (a0 && active) a0.textContent = ago(active.createdAt); return; }
    lastSig = sig; box.textContent = '';
    var tab = placesTab(); if (tab) tab.classList.toggle('rl-badge', !!active);
    if (!active) {
      var ask = el('div', 'rl-ask');
      ask.appendChild(el('p', '', '일행과 흩어졌나요? 지금 내 위치를 집합 장소로 알릴 수 있어요.'));
      var go = el('button', 'rl-btn go', '📍 여기로 집합'); go.type = 'button'; go.onclick = openSheet; ask.appendChild(go);
      box.appendChild(ask); renderNt(); if (window.__tripLiveRally) window.__tripLiveRally(null); return;
    }
    var a = active, card = el('div', 'rl-on'); card.setAttribute('role', 'alert');
    var hd = el('div', 'rl-hd'); hd.appendChild(el('span', 'rl-dot')); hd.appendChild(el('span', '', '여기로 집합')); card.appendChild(hd);
    var meta = el('div', 'rl-meta');
    if (a.tm) { meta.appendChild(el('b', '', a.tm + '까지')); meta.appendChild(document.createTextNode(' ')); }
    meta.appendChild(document.createTextNode(a.memo || '요청한 사람의 현재 위치'));
    card.appendChild(meta);
    var sub = el('div', 'rl-sub'); sub.appendChild(document.createTextNode(a.byName + '님 요청 · ')); sub.appendChild(el('span', 'rl-ago', ago(a.createdAt)));
    if (a.acc) sub.appendChild(document.createTextNode(' · 위치 오차 약 ' + a.acc + 'm')); card.appendChild(sub);
    var fr = el('iframe', 'rl-map'); fr.src = embed(a.lat, a.lng); fr.loading = 'lazy'; fr.title = '집합 위치 지도'; fr.referrerPolicy = 'strict-origin'; card.appendChild(fr);
    var row = el('div', 'rl-row');
    var m = el('a', 'rl-btn', '📍 구글지도'); m.href = 'https://www.google.com/maps/search/?api=1&query=' + mapsQ(a); m.target = '_blank'; m.rel = 'noopener'; row.appendChild(m);
    var d = el('a', 'rl-btn go', '↗ 길찾기(도보)'); d.href = 'https://www.google.com/maps/dir/?api=1&destination=' + mapsQ(a) + '&travelmode=walking'; d.target = '_blank'; d.rel = 'noopener'; row.appendChild(d);
    var mine = me && (String(me.id) === String(a.byUid) || me.isOwner);
    if (mine) {
      var ok = el('button', 'rl-btn', '✅ 집합 완료'); ok.type = 'button'; ok.onclick = function () { finish('done'); }; row.appendChild(ok);
      var cx = el('button', 'rl-btn warn', '취소'); cx.type = 'button'; cx.onclick = function () { finish('cancel'); }; row.appendChild(cx);
    }
    card.appendChild(row);
    if (mine) card.appendChild(el('div', 'rl-sub', '「집합 완료」를 누르면 이 표시는 사라지고, 일정에 「여기서 집합」(시간·메모·위치)이 자동으로 기록돼요.'));
    box.appendChild(card); renderNt(); if (window.__tripLiveRally) window.__tripLiveRally(a);
  }

  /* ── 잠금화면 알림(웹 푸시) ──
   * 서비스워커(/trip/sw.js, 범위 /trip/) + 브라우저 푸시 구독 → 서버(api/push/*)에 저장.
   * 「여기로 집합」이 만들어지면 서버가 알림을 켠 가족(보낸 사람 제외)에게 보낸다.
   * 아이폰은 홈 화면에 추가한 앱(iOS 16.4+)에서만, 버튼을 눌러 직접 허용해야 함. */
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  var swReg = null;
  function b64ToBytes(b) { var s = atob((b + '==='.slice((b.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
  function setNotif(v) { notif = v; lastSig = ''; render(); }
  function sendSub(sub) { return req('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON ? sub.toJSON() : sub } }); }
  function subscribe() {
    return req('/push/key').then(function (j) {
      return swReg.pushManager.getSubscription().then(function (old) {
        if (old) return old;
        return swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(j.key) });
      });
    }).then(sendSub);
  }
  function initNotif() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      return setNotif(isIOS && !standalone ? 'ios-browser' : 'unsupported');
    }
    navigator.serviceWorker.register('/trip/sw.js', { scope: '/trip/' }).then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
      swReg = reg;
      if (Notification.permission === 'denied') return setNotif('denied');
      if (Notification.permission !== 'granted') return setNotif('off');
      // 이미 허용됨 → 구독을 서버와 다시 맞춤(기기·계정이 바뀌었거나 만료됐을 수 있음)
      return subscribe().then(function () { setNotif('on'); }, function () { setNotif('off'); });
    }).catch(function () { setNotif('unsupported'); });
  }
  function enableNotif() {
    if (!swReg || notif === 'busy') return;
    setNotif('busy');
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') return setNotif(p === 'denied' ? 'denied' : 'off');
      return subscribe().then(function () { setNotif('on'); toast('알림을 켰어요. 「테스트」로 확인해 보세요'); });
    }).catch(function () { setNotif('off'); toast('알림을 켜지 못했어요 — 잠시 후 다시 시도해 주세요'); });
  }
  function testNotif() {
    req('/push/test', { method: 'POST' }).then(function (r) {
      toast(r.ok ? '테스트 알림을 보냈어요 (잠금화면을 확인해 보세요)' : '보내지 못했어요 — 알림을 다시 켜 주세요', 3500);
      if (!r.ok && !r.total) setNotif('off');
    }).catch(function (e) { toast(e.message || '보내지 못했어요'); });
  }
  function renderNt() { var n = ntBox(); if (n) { n.textContent = ''; n.appendChild(notifRow()); } }
  function notifRow() {
    var row = el('div', 'nt-row');
    if (notif === 'on') {
      row.appendChild(el('span', '', '🔔 이 기기는 집합 알림을 받아요'));
      var t = el('button', 'rl-btn', '테스트'); t.type = 'button'; t.onclick = testNotif; row.appendChild(t);
    } else if (notif === 'off' || notif === 'busy') {
      row.appendChild(el('span', '', '누가 「여기로 집합」을 보내면 잠금화면 알림으로 받을 수 있어요.'));
      var b = el('button', 'rl-btn go', notif === 'busy' ? '켜는 중…' : '🔔 집합 알림 받기'); b.type = 'button'; b.disabled = notif === 'busy'; b.onclick = enableNotif; row.appendChild(b);
    } else if (notif === 'denied') {
      row.appendChild(el('span', '', '🔕 알림이 꺼져 있어요. 휴대폰 설정 → 알림에서 「시드니 여행」(또는 이 브라우저)을 허용해 주세요.'));
    } else if (notif === 'ios-browser') {
      row.appendChild(el('span', '', '🔔 아이폰은 「홈 화면에 추가」한 앱에서 열어야 집합 알림을 받을 수 있어요.'));
    }
    return row;
  }

  function load() {
    return req('/rally').then(function (j) { active = j.active || null; render(); }).catch(function (e) { if (e.status === 401) stop(); });
  }
  function stop() { clearTimeout(timer); timer = null; }
  function loop() { stop(); timer = setTimeout(function () { load().then(loop, loop); }, document.hidden ? 60000 : 15000); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { load(); loop(); } });

  function finish(kind) {
    if (!active || busy) return;
    var q = kind === 'done' ? '집합 완료로 표시할까요?\n이 표시는 사라지고 일정에 「여기서 집합」이 기록돼요.' : '집합 요청을 취소할까요? (일정에는 기록하지 않아요)';
    if (!confirm(q)) return;
    busy = true;
    req('/rally/' + encodeURIComponent(active.id) + '/' + kind, { method: 'POST' }).then(function (j) {
      active = j.active || null; lastSig = ''; render();
      if (kind === 'cancel') { toast('집합 요청을 취소했어요'); return; }
      var s = j.schedule || {};
      if (s.itemId) { toast('집합 완료 · 일정에 「여기서 집합」을 기록했어요', 2200); setTimeout(function () { location.reload(); }, 1600); }
      else toast('집합 완료 · ' + (s.skipped || '일정 기록은 건너뛰었어요'), 4500);
    }).catch(function (e) { toast(e.message || '처리하지 못했어요'); load(); }).then(function () { busy = false; });
  }

  // 보낸 사람에게: 잠금화면 알림이 몇 명(기기 몇 대)에게 갔는지
  function notifyText(n) {
    var base = '집합 위치를 알렸어요 · ';
    if (!n || n.error) return base + '채팅에 남겼어요 (알림 전송 결과는 확인하지 못했어요)';
    if (n.pending) return base + '알림을 보내는 중이에요 · 채팅에도 남겼어요';
    if (!n.devices) return base + '알림을 켠 가족이 아직 없어요 — 채팅에만 남겼어요';
    if (!n.ok) return base + '알림을 보내지 못했어요(' + n.devices + '대) — 채팅에는 남겼어요';
    return base + '알림을 ' + n.okPeople + '명(기기 ' + n.ok + '대)에게 보냈어요' + (n.fail ? ' · ' + n.fail + '대 실패' : '');
  }
  window.__tripNotifyText = notifyText;   /* 테스트용 */

  function openSheet() {
    if (!navigator.geolocation) { toast('이 기기에서는 위치를 쓸 수 없어요'); return; }
    var bg = el('div', 'rl-sheet-bg'), sh = el('div', 'rl-sheet'); bg.appendChild(sh);
    bg.addEventListener('click', function (e) { if (e.target === bg) bg.remove(); });
    sh.appendChild(el('h3', '', '📍 여기로 집합'));
    var st = el('div', 'rl-sub', '현재 위치를 찾는 중…'); sh.appendChild(st);
    var fr = el('iframe', 'rl-map'); fr.title = '내 위치 지도'; fr.hidden = true; sh.appendChild(fr);
    var now = new Date(Date.now() + 15 * 60000); now.setMinutes(Math.ceil(now.getMinutes() / 5) * 5, 0, 0);
    var f1 = el('div', 'rl-f'), l1 = el('label', '', '집합 시각 (비우면 「지금」)'), tm = el('input'); tm.type = 'time'; tm.value = pad(now.getHours()) + ':' + pad(now.getMinutes()); l1.htmlFor = tm.id = 'rl-tm'; f1.appendChild(l1); f1.appendChild(tm); sh.appendChild(f1);
    var f2 = el('div', 'rl-f'), l2 = el('label', '', '메모 (어디서·무엇 앞에서)'), memo = el('input'); memo.maxLength = 80; memo.placeholder = '예: 서큘러 키 스타벅스 앞'; l2.htmlFor = memo.id = 'rl-memo'; f2.appendChild(l2); f2.appendChild(memo); sh.appendChild(f2);
    var row = el('div', 'rl-row'), send = el('button', 'rl-btn go', '이 위치로 집합 알리기'), no = el('button', 'rl-btn', '닫기');
    send.type = no.type = 'button'; send.disabled = true; no.onclick = function () { bg.remove(); };
    row.appendChild(send); row.appendChild(no); sh.appendChild(row);
    if (active) sh.appendChild(el('div', 'rl-sub', '지금 진행 중인 집합 요청은 새 요청으로 바뀌어요.'));
    document.body.appendChild(bg);
    var pos = null;
    navigator.geolocation.getCurrentPosition(function (p) {
      pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) };
      st.textContent = '현재 위치 (오차 약 ' + pos.acc + 'm) — 이 위치를 모두에게 알려요.';
      fr.src = embed(pos.lat, pos.lng); fr.hidden = false; send.disabled = false;
    }, function (err) {
      st.textContent = err && err.code === 1 ? '위치 권한이 꺼져 있어요. 휴대폰 설정에서 이 브라우저(또는 앱)의 위치 권한을 허용해 주세요.' : '현재 위치를 찾지 못했어요. 잠시 후 다시 시도해 주세요.';
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    send.onclick = function () {
      if (!pos || busy) return; busy = true; send.disabled = true;
      req('/rally', { method: 'POST', body: { lat: pos.lat, lng: pos.lng, acc: pos.acc, tm: tm.value || '', memo: memo.value.trim(), nick: nickOrId() } })
        .then(function (j) { active = j.active; lastSig = ''; render(); bg.remove(); toast(notifyText(j.notify), 5000); })
        .catch(function (e) { toast(e.message || '보내지 못했어요'); send.disabled = false; })
        .then(function () { busy = false; });
    };
  }

  /* ── ② 새 버전 알림 ──
   * 화면을 받을 때 서버가 찍어 준 빌드 번호(window.__TRIP_BUILD)와 지금 서버의 빌드 번호(/api/me 의 build)를 비교.
   * 다르면(서버 업데이트 또는 관리 페이지에서 index.html 등 새로 올림) 맨 위에 「새 버전이 있어요 · 새로고침」.
   * 홈 화면 앱은 새로고침 버튼이 없고, 다른 앱에 다녀와도 예전 화면이 그대로라 필요. 확인: 앱으로 돌아올 때 + 1분마다. */
  var built = window.__TRIP_BUILD || '', upState = '';   /* upState: '' | 'shown' | 'closed' */
  function showUpdate(ver) {
    if (upState) return; upState = 'shown';
    var bar = el('div', 'up-bar'); bar.setAttribute('role', 'status');
    var t = el('span', '', '새 버전이 있어요'); if (ver) t.appendChild(el('small', '', ver)); bar.appendChild(t);
    var go = el('button', 'up-go', '새로고침'); go.type = 'button'; go.onclick = function () { go.disabled = true; go.textContent = '불러오는 중…'; location.reload(); };
    var x = el('button', 'up-x', '✕'); x.type = 'button'; x.setAttribute('aria-label', '나중에'); x.onclick = function () { bar.remove(); upState = 'closed'; };
    bar.appendChild(go); bar.appendChild(x); document.body.appendChild(bar);
  }
  function checkUpdate(j) {
    if (j && j.build && built && j.build !== built) showUpdate(j.version);
  }
  function pollUpdate() { if (!document.hidden && upState !== 'shown') req('/me').then(function (j) { me = j; checkUpdate(j); }).catch(function () {}); }
  document.addEventListener('visibilitychange', pollUpdate);
  window.addEventListener('pageshow', function (e) { if (e.persisted) pollUpdate(); });   /* 뒤로가기 캐시로 되살아난 화면 */
  setInterval(pollUpdate, 60000);
  window.__tripCheckUpdate = pollUpdate;   /* 테스트·수동 확인용 */

  /* ── ④ 내 위치 알리기 ──
   * 켜면 이 기기의 위치를 서버(api/live)에 보내고, 켠 가족 모두를 한 지도(Leaflet + OpenStreetMap)에 표시.
   * 웹앱은 앱이 화면 앞에 있을 때만 위치를 보낼 수 있음(v0.022):
   *  - 다른 앱으로 가면 서버에 「멈춤」(가족 지도에서 바로 사라짐), 돌아오면 바로 다시 알림
   *  - 화면에 있는 동안 30초마다 「아직 여기 있어요」(멈춤을 못 보내고 꺼져도 서버가 90초 뒤 감춤)
   *  - 같은 계정은 마지막에 스위치를 켠 기기 하나만: 다른 기기가 켜면 이 기기는 스스로 꺼지고 안내
   * 켬/끔 상태는 이 기기에 기억(다시 열면 이어서 알림). 끄면 서버에서 내 위치를 바로 지움. */
  var LIVE_KEY = 'syd27-live-on', DEV_KEY = 'syd27-dev';
  var DEV = (function () {
    var d = ''; try { d = localStorage.getItem(DEV_KEY) || ''; } catch (_) {}
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(d)) {
      d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(DEV_KEY, d); } catch (_) {}
    }
    return d;
  })();
  var LV = { on: false, watch: null, last: null, lastSent: 0, people: [], rally: null, map: null, layer: null, fitted: false, box: null, timer: null, takeover: false, replaced: false };
  var COLORS = ['#0f6b4f', '#2563eb', '#c2410c', '#7c3aed', '#be123c', '#0e7490', '#4d7c0f', '#a16207'];
  function colorOf(uid) { var h = 0; String(uid).split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) >>> 0; }); return COLORS[h % COLORS.length]; }
  function lsOn() { try { return localStorage.getItem(LIVE_KEY) === '1'; } catch (_) { return false; } }
  function lsSet(v) { try { v ? localStorage.setItem(LIVE_KEY, '1') : localStorage.removeItem(LIVE_KEY); } catch (_) {} }
  function initial(n) { return (String(n || '?').trim()[0] || '?').toUpperCase(); }
  function since(ms) { var m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? '방금' : m < 60 ? m + '분 전' : Math.floor(m / 60) + '시간 ' + (m % 60) + '분 전'; }
  var leafletP = null;   /* 한 번만 불러옴(동시에 두 번 불러오면 Leaflet 이 두 벌 실행돼 지도가 깨짐) */
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletP) return leafletP;
    return (leafletP = new Promise(function (ok, fail) {
      var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/trip/vendor/leaflet/leaflet.css'; document.head.appendChild(css);
      var sc = document.createElement('script'); sc.src = '/trip/vendor/leaflet/leaflet.js';
      sc.onload = function () { window.L ? ok(window.L) : fail(new Error('지도')); }; sc.onerror = function () { leafletP = null; fail(new Error('지도를 불러오지 못했어요')); };
      document.head.appendChild(sc);
    }));
  }
  function lvSend(pos, force) {
    var now = Date.now();
    LV.last = pos;
    if (!force && now - LV.lastSent < 15000) return;   /* 15초에 한 번 */
    LV.lastSent = now;
    var take = LV.takeover;
    req('/live', { method: 'POST', body: { lat: pos.lat, lng: pos.lng, acc: pos.acc, nick: nickOrId(), dev: DEV, takeover: take } }).then(function () {
      if (take) LV.takeover = false;   /* 넘겨받기 완료 — 이후엔 이 기기가 알리는 기기 */
      lvLoad();
    }).catch(function (e) {
      if (e.status === 409) lvReplaced();
      else if (e.status === 401) lvStop(true);
    });
  }
  // 같은 계정의 다른 기기가 스위치를 켜서 넘겨받음 → 이 기기는 끄고 안내(서버 위치는 새 기기 것이므로 지우지 않음)
  function lvReplaced() {
    if (!LV.on) return;
    lsSet(false); lvStop(false); LV.replaced = true;
    lvRenderHead('꺼짐 · 다른 기기에서 내 위치 알리기를 켜서 이 기기는 꺼졌어요');
    toast('다른 기기에서 내 위치 알리기를 켜서 이 기기는 꺼졌어요', 4500);
  }
  // 앱이 화면 뒤로 감 → 가족 지도에서 바로 감춤(알리는 기기는 그대로라 돌아오면 바로 재개)
  function lvPause() {
    if (!LV.on) return;
    try {
      fetch(API + '/live/pause', { method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify({ dev: DEV }) }).catch(function () {});
    } catch (_) {}
  }
  function lvStart(fromToggle) {
    if (!navigator.geolocation) { toast('이 기기에서는 위치를 쓸 수 없어요'); return; }
    LV.on = true; LV.replaced = false; LV.takeover = !!fromToggle; lsSet(true); lvRenderHead('위치를 찾는 중…');
    if (LV.watch != null) navigator.geolocation.clearWatch(LV.watch);
    LV.watch = navigator.geolocation.watchPosition(function (p) {
      var first = !LV.last;
      lvSend({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0) }, first);
      lvRenderHead();
    }, function (err) {
      if (err && err.code === 1) { lvStop(false); lsSet(false); toast('위치 권한이 꺼져 있어요. 휴대폰 설정에서 이 앱(브라우저)의 위치 권한을 허용해 주세요.', 4500); }
      else lvRenderHead('위치를 아직 못 찾았어요 — 하늘이 보이는 곳에서 잠시 기다려 주세요');
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    if (fromToggle) toast('내 위치 알리기를 켰어요 · 이 앱을 화면에 띄워 둔 동안 가족에게 보여요', 3500);
  }
  function lvStop(remove) {
    LV.on = false; LV.last = null; LV.lastSent = 0;
    if (LV.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(LV.watch);
    LV.watch = null;
    if (remove) req('/live?dev=' + encodeURIComponent(DEV), { method: 'DELETE' }).then(lvLoad).catch(function () {});
    lvRenderHead();
  }
  function lvToggle() {
    if (LV.on) { lsSet(false); lvStop(true); toast('내 위치 알리기를 껐어요 · 서버에서 내 위치를 지웠어요', 3000); }
    else lvStart(true);
  }
  function lvRenderHead(msg) {
    if (!LV.box) return;
    var sw = LV.box.querySelector('.lv-sw'), st = LV.box.querySelector('.lv-st');
    sw.setAttribute('aria-checked', String(LV.on));
    st.textContent = msg || (LV.on ? (LV.last ? '켜짐 · 이 앱을 화면에 띄워 둔 동안만 보여요(다른 앱으로 가면 잠시 꺼지고, 돌아오면 다시 켜져요)' : '켜짐 · 위치를 찾는 중…') : (LV.replaced ? '꺼짐 · 다른 기기에서 내 위치 알리기를 켜서 이 기기는 꺼졌어요' : '꺼짐 · 켜면 가족에게 내 위치가 보여요'));
  }
  function lvLoad() {
    return req('/live').then(function (j) {
      LV.people = j.people || []; lvDraw();
      /* 이 기기가 알리던 중인데 서버의 알리는 기기가 바뀌었으면(다른 기기가 넘겨받음) 끔 */
      if (LV.on && !LV.takeover && LV.lastSent && j.myDev && j.myDev !== DEV) lvReplaced();
    }).catch(function () {});
  }
  function lvDraw() {
    if (!LV.box) return;
    var mapEl = LV.box.querySelector('.lv-map'), list = LV.box.querySelector('.lv-list'), empty = LV.box.querySelector('.lv-empty');
    var ppl = LV.people, has = ppl.length > 0 || !!LV.rally;
    mapEl.hidden = !has; empty.hidden = has;
    list.textContent = '';
    ppl.forEach(function (p) {
      var old = Date.now() - p.updatedAt > 10 * 60000;
      var c = el('button', 'lv-chip' + (old ? ' old' : '')); c.type = 'button';
      var dot = el('i', '', initial(p.name)); dot.style.background = colorOf(p.uid); c.appendChild(dot);
      c.appendChild(document.createTextNode((p.me ? '나(' + p.name + ')' : p.name) + ' · ' + since(p.updatedAt)));
      c.onclick = function () { if (LV.map) LV.map.setView([p.lat, p.lng], Math.max(LV.map.getZoom(), 16)); };
      list.appendChild(c);
    });
    if (!has) return;
    loadLeaflet().then(function (L) {
      /* 그리는 시점의 최신 상태로(늦게 끝난 예전 호출이 새 목록을 덮어쓰지 않게) */
      var ppl = LV.people;
      if (!LV.people.length && !LV.rally) return;
      if (!LV.map) {
        LV.map = L.map(mapEl, { zoomControl: true, attributionControl: true });
        /* OpenStreetMap 타일 서버는 출처(Referer)가 없는 요청을 「Access blocked」로 막는다.
           앱은 보안상 외부로 주소를 안 보내도록(Referrer-Policy: same-origin) 되어 있어, 지도 그림 요청에만
           사이트 주소(https://mypm.growpension.com/)만 보내게 한다 — /trip/ 같은 경로는 안 보냄. */
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap', referrerPolicy: 'strict-origin' }).addTo(LV.map);
        LV.layer = L.layerGroup().addTo(LV.map);
        LV.map.setView([-33.8688, 151.2093], 13);
      }
      if (mapEl.clientWidth) LV.map.invalidateSize(false);
      LV.layer.clearLayers();
      var pts = [];
      if (LV.rally) {
        var rp = [LV.rally.lat, LV.rally.lng]; pts.push(rp);
        L.marker(rp, { icon: L.divIcon({ className: '', html: '<div class="lv-rally">⭐</div>', iconSize: [28, 28], iconAnchor: [14, 14] }), zIndexOffset: 500 })
          .bindPopup('<b>📍 여기로 집합</b><br>' + (LV.rally.tm ? LV.rally.tm + '까지 · ' : '') + escHtml(LV.rally.memo || '')).addTo(LV.layer);
      }
      ppl.forEach(function (p) {
        var ll = [p.lat, p.lng], old = Date.now() - p.updatedAt > 10 * 60000; pts.push(ll);
        if (p.acc && p.acc < 300) L.circle(ll, { radius: p.acc, color: colorOf(p.uid), weight: 1, fillOpacity: .08 }).addTo(LV.layer);
        var html = '<div class="lv-pin' + (old ? ' old' : '') + (p.me ? ' lv-me' : '') + '" style="background:' + colorOf(p.uid) + '"><span>' + escHtml(initial(p.name)) + '</span></div>';
        var dir = 'https://www.google.com/maps/dir/?api=1&destination=' + p.lat.toFixed(6) + ',' + p.lng.toFixed(6) + '&travelmode=walking';
        L.marker(ll, { icon: L.divIcon({ className: '', html: html, iconSize: [34, 34], iconAnchor: [17, 34], popupAnchor: [0, -30] }), zIndexOffset: p.me ? 400 : 0 })
          .bindPopup('<b>' + escHtml(p.me ? '나 (' + p.name + ')' : p.name) + '</b><br>' + since(p.updatedAt) + (p.acc ? ' · 오차 약 ' + p.acc + 'm' : '') + (p.me ? '' : '<br><a href="' + dir + '" target="_blank" rel="noopener">↗ 길찾기(도보)</a>'))
          .addTo(LV.layer);
      });
      LV.pts = pts; lvFit();
    }).catch(function (e) { empty.hidden = false; empty.textContent = e.message || '지도를 불러오지 못했어요'; });
  }
  // 모든 사람·집합 지점이 보이게 맞춤. 지도가 아직 화면에 안 보여 크기가 0이면(다른 탭) 보일 때까지 미룸.
  function lvFit() {
    if (!LV.map || LV.fitted || !LV.pts || !LV.pts.length) return;
    var mapEl = LV.box && LV.box.querySelector('.lv-map');
    if (!mapEl || !mapEl.clientWidth || !mapEl.clientHeight) return;
    LV.map.invalidateSize(false);
    LV.fitted = true;
    LV.pts.length === 1 ? LV.map.setView(LV.pts[0], 16) : LV.map.fitBounds(LV.pts, { padding: [36, 36], maxZoom: 17 });
  }
  function escHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  window.__tripLiveMount = function (box) {
    LV.box = box; LV.map = null; LV.fitted = false; box.textContent = '';
    var hd = el('div', 'lv-hd'); hd.appendChild(el('b', '', '📡 내 위치 알리기')); hd.appendChild(el('span', 'lv-st'));
    var sw = el('button', 'lv-sw'); sw.type = 'button'; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-label', '내 위치 알리기'); sw.onclick = lvToggle; hd.appendChild(sw);
    box.appendChild(hd);
    var m = el('div', 'lv-map'); m.hidden = true; box.appendChild(m);
    // 탭 전환 등으로 지도 크기가 바뀌면(0 → 실제 크기) 다시 맞춤
    if (window.ResizeObserver) new ResizeObserver(function () { if (LV.map && m.clientWidth) { LV.map.invalidateSize(false); lvFit(); } }).observe(m);
    var all = el('button', 'rl-btn', '모두 보기'); all.type = 'button'; all.style.alignSelf = 'flex-start';
    all.onclick = function () { LV.fitted = false; lvDraw(); };
    box.appendChild(el('div', 'lv-list')); box.appendChild(all);
    box.appendChild(el('div', 'lv-empty', '지금 위치를 알리는 가족이 없어요. 켜면 여기 지도에 함께 보여요.'));
    lvRenderHead(); lvDraw();
  };
  window.__tripLiveRally = function (a) {
    var nr = a ? { lat: a.lat, lng: a.lng, tm: a.tm, memo: a.memo } : null;
    if (JSON.stringify(nr) !== JSON.stringify(LV.rally)) { LV.rally = nr; LV.fitted = false; lvDraw(); }
  };
  function lvLoop() { clearTimeout(LV.timer); LV.timer = setTimeout(function () { (document.hidden ? Promise.resolve() : lvLoad()).then(lvLoop, lvLoop); }, 12000); }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { lvPause(); return; }   /* 다른 앱으로 감 → 가족 지도에서 감춤 */
    lvLoad();
    if (LV.on && LV.last) lvSend(LV.last, true);   /* 앱으로 돌아오면 바로 다시 알림 */
  });
  window.addEventListener('pagehide', lvPause);
  /* 화면에 있는 동안 30초마다 「아직 여기 있어요」(가만히 있어도 사라지지 않게, 서버는 90초 소식 없으면 감춤) */
  setInterval(function () { if (LV.on && LV.last && !document.hidden) lvSend(LV.last, true); }, 30000);

  /* ── ③ 영수증 뷰어 ──
   * 홈 화면 앱(특히 아이폰)에서 영수증 링크를 그대로 열면 앱 창이 파일로 바뀌고 뒤로가기도 없어 돌아올 수 없었음.
   * → 영수증 링크(…/api/receipts/<id>) 클릭을 가로채 앱 안 전체 화면 뷰어로 연다. 「✕ 닫기」·안드로이드 뒤로가기로 닫힘.
   *   사진은 그대로, PDF 는 pdf.js(서버에 함께 넣은 3.11.174)로 모든 페이지를 그림. 「공유」로 다른 앱에 보내기·저장. */
  var RC_RE = /\/trip\/api\/receipts\/([A-Za-z0-9_-]+)$/;
  var PDFJS = '/trip/vendor/pdfjs/';
  var viewer = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise(function (ok, fail) {
      var sc = document.createElement('script'); sc.src = PDFJS + 'pdf.min.js';
      sc.onload = function () { if (!window.pdfjsLib) return fail(new Error('pdf.js')); window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
      sc.onerror = function () { fail(new Error('pdf.js 를 불러오지 못했어요')); };
      document.head.appendChild(sc);
    });
  }
  function closeViewer(fromPop) {
    if (!viewer) return;
    var v = viewer; viewer = null;
    v.bg.remove(); document.body.style.overflow = v.ov;
    v.urls.forEach(function (u) { URL.revokeObjectURL(u); });
    if (!fromPop && history.state && history.state.tripViewer) history.back();
  }
  window.addEventListener('popstate', function () { if (viewer) closeViewer(true); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && viewer) closeViewer(false); });
  function openViewer(url, name) {
    closeViewer(false);
    var bg = el('div', 'rv-bg'); bg.setAttribute('role', 'dialog'); bg.setAttribute('aria-modal', 'true'); bg.setAttribute('aria-label', name);
    var bar = el('div', 'rv-bar'), x = el('button', '', '✕ 닫기'); x.type = 'button'; x.onclick = function () { closeViewer(false); };
    bar.appendChild(x); bar.appendChild(el('b', '', name));
    var share = el('button', '', '공유'); share.type = 'button'; share.hidden = true; bar.appendChild(share);
    var body = el('div', 'rv-body'), msg = el('div', 'rv-msg', '불러오는 중…'); body.appendChild(msg);
    bg.appendChild(bar); bg.appendChild(body); document.body.appendChild(bg);
    viewer = { bg: bg, urls: [], ov: document.body.style.overflow };
    document.body.style.overflow = 'hidden';
    try { history.pushState({ tripViewer: 1 }, '', location.href); } catch (_) {}
    x.focus();
    var mine = viewer;
    fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error(r.status === 401 ? '로그인이 필요해요. 새로고침해 주세요.' : '파일을 불러오지 못했어요 (' + r.status + ')');
      return r.blob();
    }).then(function (blob) {
      if (viewer !== mine) return;
      var type = blob.type || '';
      // 공유(카톡·파일 앱 저장 등) — 지원 기기만, 아니면 내려받기 링크
      try {
        var file = new File([blob], name, { type: type });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          share.hidden = false;
          share.onclick = function () { navigator.share({ files: [file], title: name }).catch(function () {}); };
        } else {
          var u0 = URL.createObjectURL(blob); mine.urls.push(u0);
          var dl = el('a', '', '저장'); dl.href = u0; dl.download = name; bar.replaceChild(dl, share);
        }
      } catch (_) {}
      if (/^image\//.test(type)) {
        var u = URL.createObjectURL(blob); mine.urls.push(u);
        var img = el('img'); img.alt = name; img.src = u;
        img.onerror = function () { msg.textContent = '이 기기에서는 이 사진 형식(' + type + ')을 표시할 수 없어요. 「공유」·「저장」으로 다른 앱에서 열어 주세요.'; if (!msg.parentNode) body.appendChild(msg); img.remove(); };
        msg.remove(); body.appendChild(img); return;
      }
      if (type !== 'application/pdf') { msg.textContent = '미리보기를 지원하지 않는 파일이에요. 「공유」·「저장」으로 열어 주세요.'; return; }
      return blob.arrayBuffer().then(function (buf) {
        return loadPdfJs().then(function (lib) {
          return lib.getDocument({ data: new Uint8Array(buf), cMapUrl: PDFJS + 'cmaps/', cMapPacked: true }).promise;
        });
      }).then(function (pdf) {
        if (viewer !== mine) return;
        msg.textContent = '페이지 그리는 중… (총 ' + pdf.numPages + '쪽)';
        var w = Math.max(280, body.clientWidth - 16), dpr = Math.min(window.devicePixelRatio || 1, 3), n = 0;
        function next() {
          if (viewer !== mine || n >= pdf.numPages) { if (viewer === mine) msg.remove(); return; }
          n++;
          return pdf.getPage(n).then(function (page) {
            var v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (w / v1.width) * dpr });
            var c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
            c.style.width = Math.floor(vp.width / dpr) + 'px'; c.setAttribute('aria-label', name + ' ' + n + '쪽');
            body.insertBefore(c, msg);
            return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
          }).then(next);
        }
        return next();
      });
    }).catch(function (e) {
      if (viewer !== mine) return;
      msg.textContent = (e && e.message) || '파일을 열지 못했어요';
      if (!msg.parentNode) body.appendChild(msg);
    });
  }
  // 영수증 링크 클릭 가로채기(앱의 일정 화면·편집 창 어디서든). 새 창(target=_blank) 대신 뷰어.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    var a = e.target && e.target.closest && e.target.closest('a[href]'); if (!a) return;
    var path; try { path = new URL(a.href, location.href).pathname; } catch (_) { return; }
    if (!RC_RE.test(path)) return;
    e.preventDefault(); e.stopPropagation();
    openViewer(a.href, (a.textContent || '영수증').replace(/^\s*📎\s*/, '').trim() || '영수증');
  }, true);
  window.__tripOpenReceipt = openViewer;   /* 테스트용 */

  /* ── ⑤ 채팅 이름 기본값 ──
   * 「채팅에서 쓸 이름」 창의 가족 호칭 버튼(아빠·엄마…)은 숨기고, 입력칸 기본값을 로그인한 구글 아이디(@ 앞부분, 최대 12자)로.
   * 이미 정한 이름이 있으면 그 이름을 그대로 보여 줌. 앱의 이름 창(#sheet-nick)이 열릴 때마다 맞춤. */
  function prepNickSheet() {
    var sh = document.getElementById('sheet-nick'), inp = document.getElementById('nick-custom');
    if (!sh || !inp) return;
    var lab = sh.querySelector('label[for="nick-custom"]'); if (lab) lab.textContent = '이름 (기본: 내 구글 아이디)';
    if (sh.classList.contains('on')) {
      var want = nick() || (me && me.loginId ? String(me.loginId).slice(0, 12) : '');
      if (want && !sh.__rlFilled) { inp.value = want; sh.__rlFilled = true; }
    } else sh.__rlFilled = false;
  }
  (function () {
    var sh = document.getElementById('sheet-nick'); if (!sh) return;
    new MutationObserver(prepNickSheet).observe(sh, { attributes: true, attributeFilter: ['class'] });
    prepNickSheet();
  })();

  initNotif();
  if (lsOn()) lvStart(false);   /* 지난번에 켜 둔 기기면 이어서 알림 */
  lvLoad(); lvLoop();
  req('/me').then(function (j) { me = j; checkUpdate(j); var sh = document.getElementById('sheet-nick'); if (sh) { sh.__rlFilled = false; prepNickSheet(); } }).catch(function () {}).then(function () { load(); loop(); });
  // 장소 탭이 다시 그려져도 카드가 유지되게(앱이 장소 목록을 새로 그릴 때)
  var mo = new MutationObserver(function () { if (!document.getElementById('rl-wrap')) { lastSig = ''; render(); } });
  var v = document.getElementById('v-places') || document.getElementById('main'); if (v) mo.observe(v, { childList: true });
})();
