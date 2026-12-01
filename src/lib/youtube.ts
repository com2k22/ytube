// Gọi YouTube Data API v3 để lấy danh sách video trong 1 playlist, hoặc danh sách
// playlist thuộc 1 kênh — dùng khi phụ huynh nhập link Playlist/Kênh vào whitelist.
//
// Cần VITE_YOUTUBE_API_KEY trong .env (xem .env.example). Nếu thiếu key, các hàm ở
// đây sẽ trả về mảng rỗng và ghi cảnh báo — UI sẽ tự hiển thị thông báo phù hợp
// thay vì crash.

const API_BASE = 'https://www.googleapis.com/youtube/v3';

function getApiKey(): string | null {
  const key = import.meta.env.VITE_YOUTUBE_API_KEY as string | undefined;
  return key && key.length > 0 ? key : null;
}

/**
 * ytGet — MỌI lượt hỏi YouTube Data API trong app đều đi qua đây.
 *
 * Từ v1.3.0: hỏi qua "trạm trung chuyển" của chính app trước (/api/yt — xem api/yt.js). Trạm
 * này dùng chung bộ nhớ đệm của Vercel cho CẢ NHÀ: TV hỏi danh sách 1 playlist xong thì iPad/
 * điện thoại hỏi lại trong 15 phút được trả ngay từ bộ nhớ đệm (gần như tức thì), KHÔNG tốn thêm
 * lượt nào trong hạn mức 10.000 lượt/ngày của YouTube. Trạm lỗi/chưa có (vd chạy thử trên máy
 * tính bằng `npm run dev` — không có /api) thì tự quay về hỏi thẳng YouTube như trước, không ai
 * phải làm gì.
 */
async function ytGet(
  endpoint: 'playlistItems' | 'videos' | 'playlists' | 'channels',
  params: Record<string, string>
): Promise<{ ok: boolean; data: any; errorText?: string }> {
  const query = new URLSearchParams(params).toString();
  try {
    const res = await fetch(`/api/yt?endpoint=${endpoint}&${query}`);
    const type = res.headers.get('content-type') ?? '';
    if (res.ok && type.indexOf('application/json') >= 0) return { ok: true, data: await res.json() };
    // 4xx do chính YouTube trả về (playlist không tồn tại...) → trả luôn, hỏi thẳng cũng vậy thôi.
    if (res.status >= 400 && res.status < 500 && res.status !== 404 && type.indexOf('application/json') >= 0) {
      return { ok: false, data: null, errorText: await res.text() };
    }
  } catch {
    /* trạm trung chuyển không với tới được — hỏi thẳng YouTube bên dưới */
  }
  const key = getApiKey();
  if (!key) {
    console.warn('[Ytube] Thiếu VITE_YOUTUBE_API_KEY — không thể hỏi YouTube.');
    return { ok: false, data: null, errorText: 'missing key' };
  }
  try {
    const res = await fetch(`${API_BASE}/${endpoint}?${query}&key=${key}`);
    if (!res.ok) return { ok: false, data: null, errorText: await res.text() };
    return { ok: true, data: await res.json() };
  } catch (err) {
    return { ok: false, data: null, errorText: String(err) };
  }
}

export interface YtPlaylistItem {
  videoId: string;
  title: string;
  thumbnail: string | null;
  position: number;
}

export interface YtPlaylistInfo {
  playlistId: string;
  title: string;
  thumbnail: string | null;
  itemCount: number;
}

// =====================================================================================
// LỌC BỎ VIDEO NGẮN (YouTube Shorts)
// -------------------------------------------------------------------------------------
// YouTube Data API KHÔNG có ô nào đánh dấu "đây là Short" — nên không thể hỏi thẳng.
// Cách nhận biết đáng tin cậy nhất mà app tự làm được: xem ĐỘ DÀI video. Short kinh điển
// dài tối đa 60 giây, nên mọi video từ 60 giây trở xuống đều bị loại.
//
// Vì sao KHÔNG đặt ngưỡng cao hơn (dù YouTube nay cho Short dài tới 3 phút): rất nhiều
// bài hát/truyện thiếu nhi bình thường chỉ dài 1-3 phút — đặt ngưỡng 3 phút sẽ xoá oan
// gần hết nội dung tử tế của bé. Nếu sau này vẫn thấy lọt Short, sửa đúng con số dưới
// đây (ví dụ lên 90) rồi deploy lại.
const SHORT_MAX_SECONDS = 60;

/** Đổi chuỗi độ dài kiểu YouTube ("PT1M30S", "PT45S", "PT1H2M3S") thành số giây. */
function parseIsoDurationToSeconds(iso: string): number {
  const m = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? '');
  if (!m) return 0;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
}

/**
 * Hỏi YouTube độ dài của 1 loạt video, trả về danh sách id của những video KHÔNG phải
 * Short (dài hơn SHORT_MAX_SECONDS). Mỗi lần hỏi được tối đa 50 video nên phải chia lô.
 * Nếu gọi lỗi thì cố ý GIỮ NGUYÊN cả danh sách (thà lọt vài Short còn hơn tự dưng mất
 * sạch nội dung của bé vì mạng chập chờn).
 */
async function filterOutShorts(videoIds: string[]): Promise<Set<string>> {
  const keep = new Set<string>(videoIds);
  for (let i = 0; i < videoIds.length; i += 50) {
    const batch = videoIds.slice(i, i + 50);
    try {
      const res = await ytGet('videos', { part: 'contentDetails', id: batch.join(',') });
      if (!res.ok) {
        console.error('[Ytube] Lỗi gọi YouTube API (videos.contentDetails):', res.errorText);
        continue;
      }
      const data = res.data;
      for (const item of data.items ?? []) {
        const seconds = parseIsoDurationToSeconds(item.contentDetails?.duration);
        if (seconds > 0 && seconds <= SHORT_MAX_SECONDS) keep.delete(item.id);
      }
    } catch (err) {
      console.error('[Ytube] Không kiểm tra được độ dài video (bỏ qua bước lọc Short):', err);
    }
  }
  return keep;
}

/**
 * "Nhớ tạm" danh sách video của từng playlist trong 15 phút (chỉ trong bộ nhớ, tắt app là mất).
 *
 * Trước đây: mở 1 playlist (trang chi tiết) rồi bấm vào 1 video → trình phát lại hỏi YouTube
 * ĐÚNG danh sách đó thêm 1 lần nữa (để biết "video kế tiếp"), mỗi lần hỏi là 2 lượt gọi nối tiếp
 * nhau (danh sách + độ dài để lọc Shorts) — vừa chậm, vừa tốn hạn mức API 10.000 lượt/ngày.
 * Giờ lần thứ 2 trở đi trong 15 phút dùng ngay kết quả đã có. Cùng lúc có 2 nơi cùng hỏi 1
 * playlist (trang chi tiết + trình phát) thì cũng chỉ gọi YouTube đúng 1 lần (dùng chung lượt
 * đang chạy dở). 15 phút là đủ ngắn để bố mẹ vừa thêm video mới vào playlist trên YouTube thì
 * không phải đợi lâu mới thấy.
 */
const PLAYLIST_CACHE_TTL_MS = 15 * 60_000;
const playlistItemsCache = new Map<string, { at: number; promise: Promise<YtPlaylistItem[]> }>();

/**
 * Lấy danh sách video trong 1 playlist YouTube (tối đa 50 video / trang, lấy 1 trang đầu).
 * ĐÃ TỰ LỌC BỎ Shorts — xem giải thích ở SHORT_MAX_SECONDS phía trên. Có "nhớ tạm" — xem
 * playlistItemsCache ngay trên.
 */
export function fetchPlaylistItems(playlistId: string): Promise<YtPlaylistItem[]> {
  const hit = playlistItemsCache.get(playlistId);
  if (hit && Date.now() - hit.at < PLAYLIST_CACHE_TTL_MS) return hit.promise;
  const promise = fetchPlaylistItemsFromApi(playlistId).then(
    (items) => {
      // Rỗng thường là do lỗi (thiếu API key, mạng, playlist riêng tư...) — KHÔNG nhớ kết quả
      // rỗng, lần sau hỏi lại thật, không bị "kẹt" 15 phút ở 1 lần lỗi.
      if (items.length === 0) playlistItemsCache.delete(playlistId);
      return items;
    },
    (err) => {
      playlistItemsCache.delete(playlistId);
      throw err;
    }
  );
  playlistItemsCache.set(playlistId, { at: Date.now(), promise });
  return promise;
}

async function fetchPlaylistItemsFromApi(playlistId: string): Promise<YtPlaylistItem[]> {
  const res = await ytGet('playlistItems', { part: 'snippet', maxResults: '50', playlistId });
  if (!res.ok) {
    console.error('[Ytube] Lỗi gọi YouTube API (playlistItems):', res.errorText);
    return [];
  }
  const data = res.data;
  // GHI CHÚ: bản trước có thử thêm "part=status" để hỏi thẳng cờ riêng tư/công khai của
  // từng video (đáng tin cậy hơn đoán qua tiêu đề) — nhưng phần "status" cần quyền cao hơn
  // 1 API key thường (phải chính chủ kênh mới xin được), nên khi gọi cho kênh/playlist BẤT
  // KỲ (không phải kênh của mình) thì cả API bị từ chối, kéo theo MẤT SẠCH danh sách video
  // (không riêng gì video riêng tư). Đã bỏ lại phần "status", CHỈ còn lọc qua tiêu đề như
  // dưới đây — không bắt được 100% trường hợp video bị chuyển riêng tư mà vẫn giữ nguyên
  // tiêu đề, nhưng vẫn hiện được đúng danh sách bình thường như trước.
  const items: YtPlaylistItem[] = (data.items ?? [])
    .map((item: any) => ({
      videoId: item.snippet?.resourceId?.videoId ?? '',
      title: item.snippet?.title ?? 'Không có tiêu đề',
      thumbnail: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
      position: item.snippet?.position ?? 0,
    }))
    // Video ĐÃ BỊ XOÁ hẳn thì YouTube trả về mà KHÔNG kèm id — bỏ luôn (dòng cũ).
    // Video bị chuyển sang RIÊNG TƯ (hoặc đã xoá nhưng vẫn còn id) thì YouTube VẪN trả về
    // đúng videoId, chỉ đổi tiêu đề thành đúng 2 chuỗi cố định "Private video"/"Deleted
    // video" (không kèm ảnh) — lọc theo đúng 2 chuỗi này (YouTube trả về tiếng Anh, không
    // đổi theo ngôn ngữ trình duyệt).
    .filter(
      (it: YtPlaylistItem) => it.videoId.length > 0 && it.title !== 'Private video' && it.title !== 'Deleted video'
    );

  if (items.length === 0) return items;
  const keep = await filterOutShorts(items.map((it) => it.videoId));
  const kept = items.filter((it) => keep.has(it.videoId));
  const removed = items.length - kept.length;
  if (removed > 0) console.info(`[Ytube] Đã lọc bỏ ${removed} video ngắn (Shorts) khỏi playlist.`);
  return kept;
}

/** Lấy thông tin cơ bản 1 playlist (tiêu đề, ảnh, số video). */
export async function fetchPlaylistInfo(playlistId: string): Promise<YtPlaylistInfo | null> {
  const res = await ytGet('playlists', { part: 'snippet,contentDetails', id: playlistId });
  if (!res.ok) return null;
  const data = res.data;
  const item = data.items?.[0];
  if (!item) return null;
  return {
    playlistId,
    title: item.snippet?.title ?? 'Playlist',
    thumbnail: item.snippet?.thumbnails?.medium?.url ?? null,
    itemCount: item.contentDetails?.itemCount ?? 0,
  };
}

/** Lấy tên + ảnh đại diện của 1 kênh YouTube từ channelId thật (UC...). */
export async function fetchChannelInfo(
  channelId: string
): Promise<{ title: string; thumbnail: string | null } | null> {
  const res = await ytGet('channels', { part: 'snippet', id: channelId });
  if (!res.ok) return null;
  const data = res.data;
  const item = data.items?.[0];
  if (!item) return null;
  return {
    title: item.snippet?.title ?? 'Kênh YouTube',
    thumbnail: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
  };
}

/**
 * Đổi @handle của 1 kênh (VD: @tenkenh) sang channelId thật (UC...), dùng tham số
 * "forHandle" của YouTube Data API v3 — không cần đổi thủ công qua trang ngoài nữa.
 */
export async function resolveChannelHandle(
  handle: string
): Promise<{ channelId: string; title: string; thumbnail: string | null } | null> {
  const cleanHandle = handle.startsWith('@') ? handle : `@${handle}`;
  const res = await ytGet('channels', { part: 'snippet', forHandle: cleanHandle });
  if (!res.ok) {
    console.error('[Ytube] Lỗi gọi YouTube API (forHandle):', res.errorText);
    return null;
  }
  const data = res.data;
  const item = data.items?.[0];
  if (!item) return null;
  return {
    channelId: item.id,
    title: item.snippet?.title ?? 'Kênh YouTube',
    thumbnail: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
  };
}

/**
 * Lấy đúng playlist "Video đã tải lên" (Uploads) của 1 kênh — đây là playlist ĐẶC BIỆT do
 * chính YouTube tự sinh ra cho mọi kênh, CHỈ chứa video do CHÍNH kênh đó tự đăng tải, không
 * lẫn video của kênh khác. TRANG KÊNH (ChannelPage.tsx) HIỆN KHÔNG DÙNG hàm này nữa — phụ
 * huynh muốn xem đủ mọi playlist của kênh (kể cả playlist "tuyển tập") và tự chặn thủ công
 * playlist nào lạc nguồn qua khối "Chặn nội dung" (xem useBlockedItems.ts), thay vì tự động
 * gộp hết về đúng 1 danh sách video như hàm này từng dùng cho. Giữ lại phòng cần dùng lại.
 */
export async function fetchChannelUploadsPlaylistId(channelId: string): Promise<string | null> {
  const res = await ytGet('channels', { part: 'contentDetails', id: channelId });
  if (!res.ok) {
    console.error('[Ytube] Lỗi gọi YouTube API (channels.contentDetails):', res.errorText);
    return null;
  }
  const data = res.data;
  const item = data.items?.[0];
  return item?.contentDetails?.relatedPlaylists?.uploads ?? null;
}

/**
 * Từ 1 kênh YouTube, lấy danh sách các playlist công khai của kênh đó — dùng cho trang Kênh
 * (ChannelPage.tsx): tin cả 1 kênh thì xem được mọi playlist công khai của kênh, kể cả
 * playlist "tuyển tập" mà kênh có thể gộp cả video của kênh khác vào (nếu phụ huynh muốn ẩn
 * riêng đúng 1 playlist kiểu đó, dùng khối "Chặn nội dung" trong khu Bố mẹ — xem
 * useBlockedItems.ts — thay vì phải chặn hẳn cả kênh).
 *
 * Đã tự lọc bỏ 2 trường hợp KHÔNG nên hiện ra:
 * (1) Playlist do chính chủ kênh đặt tên là "Shorts" (rất nhiều kênh gom video ngắn vào 1
 *     playlist riêng như vậy) — lọc theo tên, chặn ngay từ vòng ngoài khỏi phải vào trong
 *     mới lọc từng video.
 * (2) Playlist rỗng/không tải được số lượng video (itemCount = 0) — trên thực tế phần lớn
 *     rơi vào trường hợp playlist đã bị chủ kênh xoá hoặc chuyển sang riêng tư nhưng vẫn còn
 *     sót lại trong kết quả liệt kê, bấm vào sẽ chỉ thấy trống trơn. LƯU Ý: gọi API công
 *     khai qua channelId (không đăng nhập) thì bản thân YouTube ĐÃ KHÔNG trả về playlist
 *     thật sự riêng tư/đã xoá hẳn của kênh khác — 2 lớp lọc trên chỉ là phòng thêm cho các
 *     trường hợp còn sót, KHÔNG hỏi thêm quyền "status" riêng của từng playlist (thử làm
 *     vậy 1 lần trước đây từng khiến cả danh sách bị từ chối, mất trắng — xem ghi chú ở
 *     fetchPlaylistItems phía trên).
 */
export async function fetchChannelPlaylists(channelId: string): Promise<YtPlaylistInfo[]> {
  const res = await ytGet('playlists', { part: 'snippet,contentDetails', maxResults: '50', channelId });
  if (!res.ok) return [];
  const data = res.data;
  return (data.items ?? [])
    .map((item: any) => ({
      playlistId: item.id,
      title: item.snippet?.title ?? 'Playlist',
      thumbnail: item.snippet?.thumbnails?.medium?.url ?? null,
      itemCount: item.contentDetails?.itemCount ?? 0,
    }))
    .filter((pl: YtPlaylistInfo) => !/\bshorts?\b/i.test(pl.title) && pl.itemCount > 0);
}

export interface YtVideoInfo {
  title: string;
  thumbnail: string | null;
}

/** "Nhớ tạm" tên + ảnh từng video đã hỏi (chỉ trong bộ nhớ) — null = YouTube báo không có
    (video đã xoá/riêng tư). Xem fetchVideosInfo bên dưới. */
const videoInfoCache = new Map<string, YtVideoInfo | null>();

/** Bản sao những gì đã nhớ — để Trang chủ hiện NGAY tên/ảnh khi quay lại, không chờ hỏi lại. */
export function getCachedVideoInfos(): Record<string, YtVideoInfo | null> {
  const out: Record<string, YtVideoInfo | null> = {};
  videoInfoCache.forEach((info, id) => {
    out[id] = info;
  });
  return out;
}

/**
 * Lấy tên + ảnh của NHIỀU video cùng lúc — gộp tối đa 50 video vào ĐÚNG 1 lượt gọi YouTube.
 *
 * Trước đây Trang chủ (khối "Tiếp tục xem"/"Bé thích") hỏi YouTube TỪNG video một — 10 video
 * là 10 lượt gọi riêng, và mỗi lần quay về Trang chủ lại hỏi lại từ đầu. Giờ: gộp 1 lượt, và
 * video nào đã hỏi rồi thì dùng luôn kết quả nhớ tạm. Lượt gọi lỗi (mạng...) thì KHÔNG nhớ, lần
 * sau hỏi lại; video YouTube báo không tồn tại thì nhớ là null để khỏi hỏi lại vô ích.
 */
export async function fetchVideosInfo(videoIds: string[]): Promise<Record<string, YtVideoInfo | null>> {
  const result: Record<string, YtVideoInfo | null> = {};
  const missing: string[] = [];
  for (const id of videoIds) {
    if (result[id] !== undefined || missing.indexOf(id) >= 0) continue;
    if (videoInfoCache.has(id)) result[id] = videoInfoCache.get(id) ?? null;
    else missing.push(id);
  }
  for (let i = 0; i < missing.length; i += 50) {
    const batch = missing.slice(i, i + 50);
    try {
      const res = await ytGet('videos', { part: 'snippet', id: batch.join(',') });
      if (!res.ok) {
        for (const id of batch) result[id] = null;
        continue;
      }
      const data = res.data;
      const found = new Map<string, YtVideoInfo>();
      for (const item of data.items ?? []) {
        found.set(item.id, {
          title: item.snippet?.title ?? 'Video',
          thumbnail: item.snippet?.thumbnails?.medium?.url ?? null,
        });
      }
      for (const id of batch) {
        const info = found.get(id) ?? null;
        videoInfoCache.set(id, info);
        result[id] = info;
      }
    } catch {
      for (const id of batch) result[id] = null;
    }
  }
  return result;
}

/** Lấy tiêu đề + ảnh của 1 video đơn lẻ (dùng cho loại nguồn "youtube_video"). */
export async function fetchVideoInfo(
  videoId: string
): Promise<{ title: string; thumbnail: string | null } | null> {
  const res = await ytGet('videos', { part: 'snippet', id: videoId });
  if (!res.ok) return null;
  const data = res.data;
  const item = data.items?.[0];
  if (!item) return null;
  return {
    title: item.snippet?.title ?? 'Video',
    thumbnail: item.snippet?.thumbnails?.medium?.url ?? null,
  };
}

/** Ghép URL nhúng an toàn: không rel, không modestbranding không cookie theo dõi. */
export function buildSafeEmbedUrl(videoId: string): string {
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    iv_load_policy: '3',
    playsinline: '1',
  });
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}
