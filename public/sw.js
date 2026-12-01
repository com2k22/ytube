/*
  sw.js — "service worker": đoạn mã chạy NGẦM, kể cả khi app đã đóng hẳn.
  Đây là mảnh bắt buộc để điện thoại nhận được thông báo đẩy — không có file này thì
  iPhone/Android không bao giờ hiện thông báo, dù đã cấp quyền.

  LƯU SẴN GIAO DIỆN APP (từ v1.3.0) — mà KHÔNG rơi vào bẫy "deploy bản mới vẫn thấy bản cũ":
  • Trang (index.html): LUÔN hỏi mạng trước để lấy bản mới nhất. Chỉ khi mạng không trả lời
    trong SHELL_TIMEOUT_MS (Wi-Fi chập chờn, mất mạng) mới dùng bản đã lưu lần trước — app vẫn
    mở lên được (nghe lại bài đã tải xuống, xem lại nội dung đã nhớ), thay vì màn hình trắng.
    Mạng bình thường thì không khác gì không có phần này: luôn là bản mới nhất.
  • File code/giao diện trong /assets/: tên file có mã riêng theo TỪNG bản deploy (vd
    index-CwqXNJaw.js) — bản mới luôn có tên mới, nên giữ lâu dài là an toàn tuyệt đối. Lưu
    vào bộ nhớ riêng của app (bền hơn bộ nhớ đệm thường của trình duyệt, nhất là trên TV bộ
    nhớ ít hay bị dọn) → lần mở sau không phải tải lại.

  NGOẠI LỆ DUY NHẤT (thêm cho tính năng "Tải xuống nghe offline" — xem
  src/lib/offlineCache.ts + src/lib/directProxy.ts): phục vụ lại đúng bytes ĐÃ ĐƯỢC APP CHỦ
  ĐỘNG TẢI VÀ GHI VÀO CACHE khi bé bấm nút "Tải xuống" trong trình phát, CHỈ cho ĐÚNG 2 đường
  dẫn media (/api/gdrive-file, /api/proxy-download) — KHÔNG đụng tới trang/JS/CSS/API nào
  khác, nên KHÔNG phá vỡ nguyên tắc "luôn thấy bản mới nhất" ở trên: mọi request khác (kể cả
  gọi tới chính 2 đường dẫn đó nhưng CHƯA từng tải offline) vẫn rơi thẳng ra mạng bình thường,
  y hệt như không có Service Worker này. Service Worker này KHÔNG TỰ Ý cache thêm bất cứ gì —
  chỉ ĐỌC LẠI cache do chính app ghi, xem downloadAndCache() trong offlineCache.ts.
*/

// PHẢI khớp NGUYÊN VĂN với OFFLINE_CACHE_NAME trong src/lib/offlineCache.ts — 2 nơi định
// nghĩa riêng vì Service Worker là 1 file JS cổ điển tách biệt hoàn toàn khỏi bundle Vite của
// app (không import chung module được). Đổi 1 bên mà quên đổi bên kia thì tính năng tải
// offline sẽ âm thầm hỏng (tải xong nhưng lúc mất mạng lại không tìm thấy trong cache).
const OFFLINE_CACHE_NAME = 'ytube-offline-v1';

// 2 tiền tố đường dẫn coi là "media có thể tải offline" — PHẢI khớp với resolvePlayableUrl
// trong src/lib/directProxy.ts (Google Drive qua /api/gdrive-file, link trực tiếp/Dropbox
// khác qua /api/proxy-download). Mọi request KHÁC (trang, Supabase, YouTube iframe, thông
// báo đẩy...) bỏ qua hoàn toàn ở dưới, để trình duyệt tự xử lý như không có SW nào can thiệp.
const OFFLINE_URL_PREFIXES = ['/api/gdrive-file', '/api/proxy-download'];

/** Bộ nhớ giao diện app (trang + file /assets/). Đổi tên (v2, v3...) nếu cần xoá sạch bản cũ. */
const SHELL_CACHE_NAME = 'ytube-shell-v1';
/** Chờ mạng trả trang tối đa bấy lâu rồi mới dùng bản đã lưu. */
const SHELL_TIMEOUT_MS = 3500;
/** Giữ tối đa bấy nhiêu file /assets/ — quá thì xoá bớt file cũ nhất (của các bản deploy cũ). */
const MAX_ASSET_ENTRIES = 80;

function sameOriginPath(url) {
  try {
    const u = new URL(url);
    return u.origin === self.location.origin ? u.pathname : null;
  } catch {
    return null;
  }
}

async function trimAssets(cache) {
  const keys = await cache.keys();
  const assets = keys.filter((k) => (sameOriginPath(k.url) || '').indexOf('/assets/') === 0);
  for (let i = 0; i < assets.length - MAX_ASSET_ENTRIES; i += 1) await cache.delete(assets[i]);
}

/** Trang: mạng trước (bản mới nhất), quá giờ/mất mạng mới dùng bản đã lưu. */
async function handleNavigation(req) {
  const cache = await caches.open(SHELL_CACHE_NAME);
  const network = fetch(req).then((res) => {
    if (res && res.ok && (res.headers.get('content-type') || '').indexOf('text/html') >= 0) {
      cache.put('/', res.clone()).catch(() => {});
    }
    return res;
  });
  network.catch(() => {}); // lỗi mạng được xử lý bên dưới — tránh báo "lỗi chưa ai bắt"
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), SHELL_TIMEOUT_MS));
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
  } catch {
    /* mất mạng hẳn — dùng bản đã lưu bên dưới */
  }
  const cached = await cache.match('/');
  if (cached) return cached;
  return network; // chưa từng lưu bản nào → đành chờ mạng như bình thường
}

/** File /assets/ (tên có mã riêng theo bản deploy): có sẵn thì dùng luôn, chưa có thì tải + lưu. */
async function handleAsset(req) {
  const cache = await caches.open(SHELL_CACHE_NAME);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && res.ok) {
    cache.put(req, res.clone()).then(() => trimAssets(cache)).catch(() => {});
  }
  return res;
}

function isOfflineMediaRequest(url) {
  try {
    return OFFLINE_URL_PREFIXES.some((p) => new URL(url).pathname.startsWith(p));
  } catch {
    return false;
  }
}

/** Cắt đúng đoạn byte trình duyệt xin (header "Range", VD "bytes=1000-") từ 1 Response ĐẦY ĐỦ
    đã cache sẵn — cần để TUA (seek) trong video hoạt động đúng khi phát lại từ cache offline.
    Nếu cứ trả nguyên response 200 đầy đủ cho MỌI yêu cầu Range thì một số trình duyệt sẽ tua
    sai vị trí hoặc không cho tua lúc đang phát offline. */
async function servePartial(cachedResponse, rangeHeader) {
  const buffer = await cachedResponse.arrayBuffer();
  const total = buffer.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || '');
  if (!match) return new Response(buffer, { status: 200, headers: cachedResponse.headers });
  const start = match[1] ? parseInt(match[1], 10) : 0;
  const end = match[2] ? parseInt(match[2], 10) : total - 1;
  const safeStart = Math.max(0, Math.min(start, total > 0 ? total - 1 : 0));
  const safeEnd = Math.max(safeStart, Math.min(end, total > 0 ? total - 1 : 0));
  const slice = buffer.slice(safeStart, safeEnd + 1);
  const headers = new Headers(cachedResponse.headers);
  headers.set('content-range', `bytes ${safeStart}-${safeEnd}/${total}`);
  headers.set('content-length', String(slice.byteLength));
  headers.set('accept-ranges', 'bytes');
  return new Response(slice, { status: 206, statusText: 'Partial Content', headers });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'GET') {
    const path = sameOriginPath(req.url);
    if (path !== null && path.indexOf('/api/') !== 0) {
      if (req.mode === 'navigate') {
        event.respondWith(handleNavigation(req));
        return;
      }
      if (path.indexOf('/assets/') === 0) {
        event.respondWith(handleAsset(req));
        return;
      }
    }
  }
  // Không phải GET, hoặc không phải 1 trong 2 đường dẫn media offline → KHÔNG can thiệp gì cả
  // (không gọi respondWith), trình duyệt tự xử lý y hệt như không có Service Worker này.
  if (req.method !== 'GET' || !isOfflineMediaRequest(req.url)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const cached = await cache.match(req);
      if (cached) {
        const range = req.headers.get('range');
        return range ? servePartial(cached, range) : cached.clone();
      }
      // Chưa từng tải offline cho link này — cứ để mạng tự lo như bình thường, KHÔNG tự ý
      // ghi vào cache ở đây (chỉ nút "Tải xuống" trong app mới chủ động ghi — xem
      // src/lib/offlineCache.ts). Nếu đang thật sự mất mạng thì fetch() ở đây sẽ tự ném lỗi,
      // trình phát tự hiện thông báo lỗi mạng như hành vi hiện có, không có gì khác biệt.
      return fetch(req);
    })()
  );
});

// Kích hoạt bản service worker mới ngay, không chờ tab cũ đóng hết.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      // Xoá bộ nhớ giao diện của các đời cũ (đổi SHELL_CACHE_NAME) — KHÔNG đụng bộ nhớ "Tải xuống".
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.indexOf('ytube-shell-') === 0 && n !== SHELL_CACHE_NAME).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  )
);

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* nội dung lạ — vẫn hiện thông báo mặc định còn hơn im lặng */
  }

  const title = data.title || 'Ytube';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    // tag + renotify: nhiều lời xin liên tiếp thì GỘP vào 1 thông báo thay vì xếp chồng
    // một dọc dài trên màn hình khoá, nhưng vẫn rung/kêu lại để bố mẹ biết có cái mới.
    tag: data.tag || 'ytube',
    renotify: true,
    // requireInteraction: bắt thông báo nằm lại tới khi bố mẹ bấm — có người đang ngồi
    // chờ trả lời, để nó tự biến mất sau vài giây là hỏng cả tính năng.
    // (iPhone chưa hỗ trợ tuỳ chọn này, nhưng để đây thì Android được nhờ.)
    requireInteraction: true,
    data: { url: data.url || '/parent' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/parent';

  // Bấm vào thông báo → mở thẳng khu Bố mẹ. Nếu app đang mở sẵn ở đâu đó thì dùng lại
  // cửa sổ đó (đừng mở thêm cửa sổ thứ hai), chỉ khi chưa mở mới bật cửa sổ mới.
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(url);
            } catch {
              /* vài trình duyệt chặn navigate — vẫn đã focus được, coi như xong */
            }
          }
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(url);
    })()
  );
});
