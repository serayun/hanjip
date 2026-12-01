// 한집 앱 설치용 최소 서비스 워커. 아무것도 저장하지 않는다(화면 열쇠가 매번 바뀌므로 늘 서버에서 새로 받음).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
