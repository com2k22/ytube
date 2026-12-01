/*
  /api/yt — "trạm trung chuyển" YouTube Data API v3, chạy TRÊN MÁY CHỦ (Vercel Edge Function).

  VÌ SAO CẦN (từ v1.3.0): trước đây MỖI thiết bị (TV, iPad, điện thoại...) tự hỏi YouTube danh
  sách video của playlist/kênh — cùng 1 playlist, 3 thiết bị mở là 3 lượt tính vào hạn mức
  10.000 lượt/ngày của API key, và thiết bị nào cũng phải chờ YouTube trả lời. Giờ mọi thiết bị
  hỏi qua đây: câu trả lời được bộ nhớ đệm (CDN) của Vercel GIỮ CHUNG cho cả nhà 15 phút — thiết
  bị thứ 2 trở đi nhận ngay từ bộ nhớ đệm (nhanh hơn hẳn), không tốn thêm lượt nào của YouTube.

  An toàn: CHỈ cho hỏi đúng 4 loại thông tin app đang dùng (playlistItems/videos/playlists/
  channels) với đúng các tham số cần thiết — không phải proxy mở cho mọi API của Google. API key
  nằm ở máy chủ (biến YOUTUBE_API_KEY, không có thì dùng lại VITE_YOUTUBE_API_KEY sẵn có).

  Lỗi gì (thiếu key, YouTube từ chối...) thì app tự quay về hỏi thẳng YouTube như cách cũ — xem
  ytGet() trong src/lib/youtube.ts — nên trạm này hỏng cũng không làm app mất nội dung.
*/

export const config = { runtime: 'edge' };

const ALLOWED_ENDPOINTS = new Set(['playlistItems', 'videos', 'playlists', 'channels']);
const ALLOWED_PARAMS = new Set(['part', 'id', 'playlistId', 'channelId', 'forHandle', 'maxResults', 'pageToken']);

/** Giữ câu trả lời thành công 15 phút (bố mẹ vừa thêm video vào playlist trên YouTube thì tối đa
    15 phút sau app thấy), sau đó vẫn được dùng tạm bản cũ thêm 1 ngày TRONG LÚC lặng lẽ hỏi bản
    mới (stale-while-revalidate) — bé không bao giờ phải chờ. */
const CACHE_OK = 'public, max-age=0, s-maxage=900, stale-while-revalidate=86400';

function json(status, body, cache = 'no-store') {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

export default async function handler(req) {
  if (req.method !== 'GET') return json(405, { error: 'method not allowed' });
  const key = process.env.YOUTUBE_API_KEY || process.env.VITE_YOUTUBE_API_KEY;
  // 503 (không phải 4xx) → app tự quay về hỏi thẳng YouTube bằng key của trình duyệt.
  if (!key) return json(503, { error: 'missing YOUTUBE_API_KEY' });

  const url = new URL(req.url);
  const endpoint = url.searchParams.get('endpoint') || '';
  if (!ALLOWED_ENDPOINTS.has(endpoint)) return json(400, { error: 'endpoint not allowed' });

  // Sắp xếp tham số theo tên → cùng 1 câu hỏi luôn ra cùng 1 địa chỉ, bộ nhớ đệm trúng nhiều hơn.
  const params = [];
  url.searchParams.forEach((value, name) => {
    if (ALLOWED_PARAMS.has(name) && value.length <= 600) params.push([name, value]);
  });
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const query = new URLSearchParams(params);
  query.set('key', key);

  let upstream;
  try {
    upstream = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${query.toString()}`, {
      // API key có thể đang giới hạn theo tên miền (HTTP referrer) — xưng đúng tên miền của app.
      headers: { Referer: `${url.origin}/` },
    });
  } catch {
    return json(502, { error: 'upstream unreachable' });
  }
  const text = await upstream.text();
  if (!upstream.ok) {
    // 403 thường là do API key giới hạn sai/ hết hạn mức → trả 503 để app tự hỏi thẳng YouTube.
    return json(upstream.status === 403 ? 503 : upstream.status, text);
  }
  return json(200, text, CACHE_OK);
}
