/* 시드니 여행 앱 알림용 서비스워커(범위 /trip/).
 * - 푸시를 받으면 알림 표시(아이폰은 받은 푸시마다 반드시 알림을 보여야 함)
 * - 알림을 누르면 열려 있는 앱 창으로 가거나 새로 엶
 * - fetch 는 가로채지 않음(화면·API 는 항상 네트워크) */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data ? e.data.text() : '' }; }
  var url = d.url || '/trip/';
  e.waitUntil(self.registration.showNotification(d.title || '시드니 여행', {
    body: d.body || '', icon: '/trip/icon-192.png', badge: '/trip/icon-192.png',
    tag: d.tag || 'trip', renotify: true, data: { url: url }
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || '/trip/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url.indexOf('/trip/') >= 0 && 'focus' in c) {
        if ('navigate' in c) c.navigate(url).catch(function () {});
        return c.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
