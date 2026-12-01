/*
  /api/yt-storyboard?v=<videoId> — lấy "bảng ảnh xem trước khi tua" (storyboard) của 1 video
  YouTube, chạy TRÊN MÁY CHỦ (Vercel Edge Function).

  Storyboard là các tấm ảnh lớn, mỗi tấm ghép sẵn nhiều khung hình nhỏ chụp đều đặn suốt video —
  CHÍNH là thứ app YouTube trên TV dùng để hiện ảnh nhỏ phía trên thanh thời gian khi tua. Địa
  chỉ các tấm ảnh này chỉ có trong thông tin trình phát của YouTube (không có trong YouTube Data
  API chính thức), nên phải hỏi ở máy chủ rồi trả lại cho app dạng gọn.

  ⚠️ Đây KHÔNG phải API chính thức — YouTube có thể đổi bất cứ lúc nào. Không lấy được thì trả
  { levels: [] } và app tự dùng 3 ảnh chụp sẵn của YouTube (ở 1/4, 1/2, 3/4 video) thay thế —
  xem src/components/player/SeekOverlay.tsx. Không ảnh hưởng gì tới việc xem video.

  Kết quả được bộ nhớ đệm của Vercel giữ 1 ngày cho mỗi video (cùng 1 video không phải hỏi lại).
*/

export const config = { runtime: 'edge' };

const OK_CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
const MISS_CACHE = 'public, max-age=600, s-maxage=3600';

function json(body, cache) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache },
  });
}

/**
 * Đọc chuỗi spec dạng:
 *   https://i.ytimg.com/sb/ID/storyboard3_L$L/$N.jpg?sqp=...|48#27#100#10#10#0#default#rs$...|80#45#...#M$M#rs$...
 * Phần đầu là mẫu địa chỉ; mỗi phần sau (cách nhau "|") là 1 "mức" ảnh:
 *   rộng#cao#tổng số khung#số cột#số hàng#khoảng cách (ms, 0 = chia đều)#tên tấm#chữ ký
 */
function parseSpec(spec, durationSeconds) {
  const parts = String(spec).split('|');
  const base = parts.shift();
  if (!base || parts.length === 0) return [];
  return parts
    .map((p, levelIndex) => {
      const f = p.split('#');
      if (f.length < 8) return null;
      const [w, h, count, cols, rows, interval, name, sigh] = f;
      const width = Number(w);
      const height = Number(h);
      const total = Number(count);
      const columns = Number(cols);
      const rowsN = Number(rows);
      if (!width || !height || !total || !columns || !rowsN) return null;
      let url = base.replace('$L', String(levelIndex)).replace('$N', name);
      if (sigh) url += (url.indexOf('?') >= 0 ? '&' : '?') + 'sigh=' + encodeURIComponent(sigh);
      const intervalMs = Number(interval) || (durationSeconds > 0 ? (durationSeconds * 1000) / total : 0);
      // "$M" còn lại trong url = số thứ tự tấm ảnh — app tự thay khi cần tấm nào.
      return { url, width, height, count: total, cols: columns, rows: rowsN, intervalMs };
    })
    .filter(Boolean);
}

export default async function handler(req) {
  const url = new URL(req.url);
  const v = url.searchParams.get('v') || '';
  if (!/^[\w-]{11}$/.test(v)) return json({ levels: [] }, MISS_CACHE);

  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': 'vi,en;q=0.8' },
      body: JSON.stringify({
        videoId: v,
        context: { client: { clientName: 'WEB', clientVersion: '2.20241126.01.00', hl: 'vi', gl: 'VN' } },
      }),
    });
    if (!res.ok) return json({ levels: [] }, MISS_CACHE);
    const data = await res.json();
    const duration = Number(data?.videoDetails?.lengthSeconds) || 0;
    const spec = data?.storyboards?.playerStoryboardSpecRenderer?.spec;
    if (!spec) return json({ levels: [], duration }, MISS_CACHE);
    const levels = parseSpec(spec, duration).filter((l) => l.url.indexOf('$M') >= 0 || l.count <= l.cols * l.rows);
    return json({ levels, duration }, levels.length > 0 ? OK_CACHE : MISS_CACHE);
  } catch {
    return json({ levels: [] }, MISS_CACHE);
  }
}
