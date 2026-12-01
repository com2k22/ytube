import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProfileContext } from '@/context/ProfileContext';
import { useSourceById } from '@/hooks/useSourceById';
import { useAllowedSources } from '@/hooks/useAllowedSources';
import { useWatchProgress } from '@/hooks/useWatchProgress';
import { useWatchSession } from '@/hooks/useWatchSession';
import { useWatchStretchTicker } from '@/hooks/useWatchStretch';
import { extractVideoId } from '@/utils/youtubeParser';
import { fetchPlaylistItems } from '@/lib/youtube';
import type { ResolvedVideo } from '@/types';

/** Tính giờ xem (xem khối "TÍNH GIỜ XEM" trong usePlayerEngine): 2 lần trình phát báo tiến độ
    cách nhau tối đa bấy nhiêu giây thì vẫn coi là "đang xem liên tục"... */
const MAX_TICK_GAP_SECONDS = 15;
/** ...cách nhau lâu hơn thế (tạm dừng lâu, máy chạy ngầm) → chỉ cộng tối đa bấy nhiêu giây,
    phòng trường hợp tua/nhảy vị trí bất thường. */
const MAX_CATCHUP_SECONDS = 120;

/** XEM TIẾP ĐÚNG CHỖ: chỉ mở lại giữa chừng khi lần trước đã xem được ít nhất bấy nhiêu giây
    (xem vài giây đầu rồi thoát thì coi như chưa xem, mở lại từ đầu)... */
const RESUME_MIN_SECONDS = 15;
/** ...và chưa xem gần hết (từ mức % này trở lên coi như đã xem xong → mở lại từ đầu). */
const RESUME_MAX_PERCENT = 95;
/** Lùi lại vài giây so với chỗ đã dừng, để bé nhớ lại mạch đang xem. */
const RESUME_REWIND_SECONDS = 3;

/** Các tham số xác định "đang phát video nào" — TRÙNG với các tham số query string mà
    PlayerPage.tsx (TV/iPad/máy tính) vẫn dùng lâu nay (?sourceId=&videoId=&directUrl=&
    title=&playlistId=), nhưng tách thành 1 object riêng để dùng được ở CẢ 2 nơi: PlayerPage
    (đọc từ URL) và trình phát nổi trên điện thoại — MobilePlayerHost (đọc từ
    MobilePlaybackContext, không đổi URL mỗi lần chuyển bài vì phải sống sót qua việc bé
    chuyển trang). */
export interface PlayerEngineParams {
  sourceId: string | null;
  videoId: string | null;
  directUrl: string | null;
  title: string | null;
  playlistId: string | null;
  /** Ảnh đại diện — CHỈ dùng để vẽ mini player/màn hình "âm thanh" trên điện thoại (xem
      MobilePlayerHost); PlayerPage (TV/iPad/máy tính) bỏ qua trường này. Không bắt buộc vì
      nơi khởi tạo lần đầu (mở trực tiếp URL /player, không qua danh sách nào) có thể không
      có sẵn ảnh. */
  thumbnail?: string | null;
}

/**
 * playerParamsToSearch — đổi PlayerEngineParams thành query string cho URL `/player?...`.
 * Dùng CHUNG cho mọi nơi cần điều hướng tới trang phát bằng URL (PlayerPage.tsx, và các
 * trang mở video từ Trang chủ/Kênh/danh sách playlist) — trước đây mỗi trang tự viết lại
 * đoạn `new URLSearchParams({...})` này riêng, dễ lệch nhau (thiếu tham số, sai thứ tự ưu
 * tiên videoId/directUrl...). `thumbnail` KHÔNG đưa vào URL (chỉ có ý nghĩa trong bộ nhớ cho
 * trình phát nổi trên điện thoại — xem PlayerEngineParams).
 */
export function playerParamsToSearch(params: PlayerEngineParams): string {
  const p = new URLSearchParams({ title: params.title ?? '' });
  if (params.directUrl) p.set('directUrl', params.directUrl);
  else if (params.videoId) p.set('videoId', params.videoId);
  if (params.playlistId) p.set('playlistId', params.playlistId);
  if (params.sourceId) p.set('sourceId', params.sourceId);
  return p.toString();
}

interface UsePlayerEngineOptions {
  params: PlayerEngineParams;
  /** Chuyển sang phát 1 video KHÁC (video trước/sau trong playlist, hoặc 1 video lẻ khác
      bé chọn trong danh sách "bấm Xuống để xem"). Nơi gọi tự quyết định làm gì với tham số
      mới: PlayerPage (TV/iPad/máy tính) đổi URL `/player?...`; trình phát nổi trên điện
      thoại chỉ cần cập nhật lại state trong MobilePlaybackContext, KHÔNG đổi URL — nhờ vậy
      trình phát không bị unmount/mount lại khi bé đang lướt sang trang khác. */
  onNavigateToVideo: (next: PlayerEngineParams) => void;
  /** Rời khỏi màn hình phát hẳn — bố mẹ đã "Kết thúc phiên xem" từ xa, hoặc bố mẹ đặt "xem
      xong video này rồi tắt" và video vừa xem xong. PlayerPage điều hướng về Trang chủ;
      trình phát nổi trên điện thoại đóng lại (ẩn mini-bar/màn hình toàn màn hình). */
  onExit: () => void;
  /** 'off' (mặc định) = giữ NGUYÊN hành vi cũ — hết playlist thì dừng lại, không có "video
      tiếp theo" nữa. 'playlist' = hết playlist thì coi video ĐẦU TIÊN là "tiếp theo" (và
      video CUỐI CÙNG là "trước đó" khi đang ở video đầu) — vòng lặp lại từ đầu. CHỈ trình
      phát điện thoại (MobilePlayerHost, nút Lặp lại) truyền 'playlist'; PlayerPage (TV/iPad/
      máy tính) không truyền gì, luôn giữ hành vi cũ. */
  repeatMode?: 'off' | 'playlist';
  /** true = "video/track tiếp theo" (cả nút Next lẫn tự chuyển khi video hiện tại kết thúc)
      chọn NGẪU NHIÊN 1 video KHÁC trong playlist, thay vì đúng thứ tự — CHỈ trình phát điện
      thoại bật được (nút Trộn bài), mặc định false giữ nguyên hành vi cũ. Không đụng tới
      "video trước" (prevVideo) — bấm Trước vẫn đi đúng thứ tự, giống hầu hết app nghe nhạc
      (trộn bài chỉ áp dụng hướng TỚI). */
  shuffle?: boolean;
}

/**
 * usePlayerEngine — TOÀN BỘ logic "nghiệp vụ" của việc phát 1 video (khác với phần GIAO
 * DIỆN): xác định video/nguồn cần phát, tải playlist, lưu tiến độ xem, phiên xem
 * (useWatchSession — dùng cho "Báo cáo tuần" + để bố mẹ thấy đang xem gì/kết thúc từ xa),
 * mạch xem liên tục (useWatchStretchTicker — nghỉ giải lao), danh sách "video tiếp theo"/
 * "video lẻ khác", và đếm ngược tự chuyển video kế tiếp.
 *
 * Tách ra từ PlayerPage.tsx (giữ NGUYÊN VĂN mọi hành vi cho TV/iPad/máy tính — xem PlayerPage
 * dùng hook này y hệt logic cũ) để dùng lại được ở trình phát nổi trên điện thoại
 * (MobilePlayerHost), thay vì viết 2 lần và có nguy cơ lệch nhau (tiến độ xem, phiên xem,
 * đếm giờ nghỉ giải lao... đều là những phần TUYỆT ĐỐI không được có 2 hệ thống riêng).
 */
export function usePlayerEngine({
  params,
  onNavigateToVideo,
  onExit,
  repeatMode = 'off',
  shuffle = false,
}: UsePlayerEngineOptions) {
  const { sourceId, videoId: videoIdParam, directUrl: directUrlParam, title: titleParam, playlistId } = params;

  const { activeProfile } = useProfileContext();
  const { source } = useSourceById(sourceId);
  // Toàn bộ whitelist của bé — chỉ dùng để dựng "danh sách video lẻ khác" bên dưới (không
  // phải chờ tải xong mới phát được video hiện tại, vì kind/ytVideoId/directUrl đã lấy
  // thẳng từ tham số truyền vào rồi).
  const { sources: allSources } = useAllowedSources(activeProfile?.id ?? null);
  const {
    saveProgress,
    rows: progressRows,
    loading: progressLoading,
    loadedProfileId: progressProfileId,
  } = useWatchProgress(activeProfile?.id ?? null);
  const { session, startSession, heartbeat } = useWatchSession(activeProfile?.id ?? null);
  /** Toàn bộ video của playlist, ĐÚNG THỨ TỰ (kể cả video đang phát). */
  const [playlistVideos, setPlaylistVideos] = useState<ResolvedVideo[]>([]);
  /** Số giây còn lại trước khi tự chuyển video kế tiếp. null = không đang đếm. */
  const [autoNextIn, setAutoNextIn] = useState<number | null>(null);

  // Xác định video/nội dung thật sự cần phát dựa trên tham số truyền vào hoặc nguồn đã lưu.
  let kind: 'youtube' | 'direct' | null = null;
  let ytVideoId: string | null = null;
  let directUrl: string | null = null;
  const title = titleParam ?? source?.title ?? '';

  if (videoIdParam) {
    kind = 'youtube';
    ytVideoId = videoIdParam;
  } else if (directUrlParam) {
    kind = 'direct';
    directUrl = directUrlParam;
  } else if (source?.type === 'youtube_video') {
    kind = 'youtube';
    ytVideoId = extractVideoId(source.url);
  } else if (source?.type === 'direct_url') {
    kind = 'direct';
    directUrl = source.url;
  }

  /** id phiên xem (bảng watch_sessions) do CHÍNH trình phát này tạo cho video đang phát — xem
      khối "TÍNH GIỜ XEM" bên dưới. */
  const mySessionIdRef = useRef<string | null>(null);
  /** MỌI phiên do trình phát này đã tạo (kể cả của các video trước trong cùng lượt xem). */
  const ownSessionIdsRef = useRef<Set<string>>(new Set());

  // Phụ huynh bấm "Kết thúc phiên xem ngay" ở xa → tự động thoát. Chỉ tính khi đúng là phiên
  // của video ĐANG PHÁT trên chính máy này — trước đây cứ thấy "phiên mới nhất của bé" đang tắt
  // là thoát, nên lỡ lúc vừa mở video, lượt tải phiên về TRƯỚC khi phiên mới kịp tạo (mang theo
  // phiên CŨ đã bị bố mẹ tắt từ hôm trước) là trình phát tự thoát ngay dù bé vừa bấm xem.
  // (Tính cả phiên của video NGAY TRƯỚC do chính máy này tạo: bố mẹ bấm "Kết thúc" đúng lúc máy
  // vừa chuyển bài, phiên mới chưa kịp tạo xong thì lệnh rơi vào phiên cũ — vẫn phải thoát.)
  useEffect(() => {
    if (session && !session.is_active && ownSessionIdsRef.current.has(session.id)) onExit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.is_active]);

  useEffect(() => {
    // Giữ NGUYÊN THỨ TỰ và giữ cả video đang phát trong danh sách — nhờ vậy mới biết được
    // "video kế tiếp" là video nào (video đứng ngay sau video đang xem), thay vì chỉ biết
    // "các video còn lại".
    if (source?.type === 'custom_playlist') {
      setPlaylistVideos(
        source.items.map((it) => ({
          videoId: it.videoId,
          title: it.title,
          thumbnail: it.thumbnail,
          // LỖI ĐÃ SỬA: playlist tự tạo có thể ghép TỪ "Nhập cả thư mục tổng" Google Drive, nên
          // 1 tập bên trong có thể là link trực tiếp (it.kind === 'direct', videoId của nó
          // CHÍNH LÀ url — xem CustomPlaylistItem trong types/index.ts), không phải videoId
          // YouTube thật. Trước đây LUÔN gắn cứng sourceType 'custom_playlist' cho mọi tập —
          // goToVideo() bên dưới đọc sourceType để quyết định gửi tập tiếp theo qua `videoId`
          // hay `directUrl`, mà chỉ nhận diện đúng kiểu 'direct_url', nên 1 tập 'direct' bị
          // gửi NHẦM qua `videoId` (giá trị thật ra là 1 url) — bé bấm "video tiếp theo"/chọn
          // trong danh sách "bấm Xuống để xem" hoặc trong khay danh sách của trình phát điện
          // thoại (mobile-player-queue-sheet) trúng đúng tập đó thì trình phát cố mở url ấy
          // bằng YouTube IFrame Player (SafeYouTubePlayer), đứng mãi ở "Đang tải", không bao
          // giờ phát được lẫn không báo lỗi gì. Sửa ĐÚNG như usePlaylistVideos.ts đã làm (dùng
          // CHUNG quy ước it.kind === 'direct' — xem chú thích ở đó), để "video kế
          // tiếp"/"trước" và khay danh sách trong trình phát luôn phát đúng, y hệt cách phát
          // trực tiếp từ trang chi tiết playlist (PlaylistVideosView.tsx).
          sourceType: it.kind === 'direct' ? ('direct_url' as const) : ('custom_playlist' as const),
        }))
      );
      return;
    }
    if (!playlistId) {
      setPlaylistVideos([]);
      return;
    }
    fetchPlaylistItems(playlistId).then((items) =>
      setPlaylistVideos(
        items.map((it) => ({
          videoId: it.videoId,
          title: it.title,
          thumbnail: it.thumbnail,
          sourceType: 'youtube_playlist' as const,
        }))
      )
    );
  }, [playlistId, source?.type, source?.items]);

  // Vị trí video đang phát trong danh sách, và video đứng ngay sau/trước nó.
  //
  // "currentKey" — SỬA LỖI: trước đây so khớp bằng đúng `ytVideoId`, mà `ytVideoId` CHỈ có
  // giá trị khi kind === 'youtube'. Với video/audio kind 'direct' (link trực tiếp — Google
  // Drive/Dropbox...), `ytVideoId` luôn là null, nên currentIndex luôn ra -1 (không bao giờ
  // khớp được), khiến nextVideo/prevVideo LUÔN là null dù đang ở giữa playlist — đúng lỗi
  // "nút Bài tiếp không hiện" ở 1 số vị trí (chính xác là MỌI vị trí đang phát 1 tập kind
  // 'direct'). `v.videoId` của 1 mục 'direct' CHÍNH LÀ url (xem chú thích goToVideo bên
  // dưới) nên phải so khớp với `directUrl`, không phải `ytVideoId`, trong trường hợp đó.
  const currentKey = kind === 'direct' ? directUrl : ytVideoId;
  const currentIndex = playlistVideos.findIndex((v) => v.videoId === currentKey);

  // ===================================================================================
  // XEM TIẾP ĐÚNG CHỖ ĐANG XEM DỞ
  // -----------------------------------------------------------------------------------
  // Mỗi lần mở 1 video (kể cả tự chuyển sang tập kế tiếp), đọc lại tiến độ đã lưu của ĐÚNG
  // video đó (bảng watch_progress) — đang xem dở thì trình phát mở thẳng tại chỗ đó (lùi 3 giây).
  // Tính ĐÚNG 1 LẦN cho mỗi video rồi giữ nguyên: trong lúc đang xem, tiến độ vẫn được lưu
  // liên tục 5 giây/lần — nếu cứ tính lại theo bản mới nhất thì trình phát sẽ bị tua đi tua lại.
  // Tiến độ chưa tải xong (mở thẳng trang phát lúc app vừa bật) thì chờ — trình phát vẫn phát
  // ngay từ đầu, tải xong mới tua tới (xem prop startSeconds của 2 trình phát).
  // ===================================================================================
  // Tính ngay trong lúc vẽ (không đợi 1 nhịp effect) để trình phát nhận được vị trí đúng ngay
  // lần khởi tạo đầu tiên; ghi vào ref để giữ nguyên cho tới khi đổi sang video khác.
  const resumeRef = useRef<{ key: string; seconds: number } | null>(null);
  // Chưa biết bé nào đang xem (hồ sơ bé còn đang tải) → chưa tính, vì tiến độ là của từng bé.
  const resumeKey = sourceId && currentKey && activeProfile?.id ? `${activeProfile.id}|${sourceId}|${currentKey}` : null;
  const progressReady = !progressLoading && !!activeProfile?.id && progressProfileId === activeProfile.id;
  if (resumeKey && progressReady && resumeRef.current?.key !== resumeKey) {
    const row = progressRows.find((r) => r.source_id === sourceId && r.video_ref === currentKey);
    const position = row?.position_seconds ?? 0;
    const percent = row?.progress_percent ?? 0;
    const seconds =
      position >= RESUME_MIN_SECONDS && percent < RESUME_MAX_PERCENT ? Math.max(0, position - RESUME_REWIND_SECONDS) : 0;
    resumeRef.current = { key: resumeKey, seconds };
  }
  /** Số giây trình phát nên mở tại (0 = từ đầu). undefined = CHƯA biết (tiến độ chưa tải xong). */
  const startSeconds = resumeKey && resumeRef.current?.key === resumeKey ? resumeRef.current.seconds : sourceId && currentKey ? undefined : 0;
  let nextVideo = currentIndex >= 0 ? playlistVideos[currentIndex + 1] ?? null : null;
  let prevVideo = currentIndex > 0 ? playlistVideos[currentIndex - 1] : null;

  // Trộn bài (shuffle) — chọn ngẫu nhiên 1 video KHÁC video đang phát làm "video tiếp theo".
  // Tính bằng useMemo (không phải biến thường) để KHÔNG bốc số ngẫu nhiên MỚI mỗi lần
  // component vẽ lại (MobilePlayerHost thăm dò vị trí phát mỗi 500ms) — chỉ bốc lại đúng 1
  // lần mỗi khi ĐỔI bài hoặc bật/tắt trộn bài, nhờ vậy trong lúc đang nghe, "bài tiếp theo"
  // đứng yên 1 chỗ chứ không nhảy số liên tục.
  const shuffledNextVideo = useMemo(() => {
    if (!shuffle || playlistVideos.length < 2) return null;
    const others = playlistVideos.filter((v) => v.videoId !== currentKey);
    if (others.length === 0) return null;
    return others[Math.floor(Math.random() * others.length)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shuffle, playlistVideos, currentKey]);

  if (shuffle) {
    nextVideo = shuffledNextVideo;
  } else if (!nextVideo && repeatMode === 'playlist' && playlistVideos.length > 0) {
    // Hết playlist mà đang bật "Lặp lại danh sách" → video ĐẦU TIÊN coi như "tiếp theo".
    nextVideo = playlistVideos[0];
  }
  if (!prevVideo && !shuffle && repeatMode === 'playlist' && playlistVideos.length > 0) {
    // Đang ở video ĐẦU mà bật "Lặp lại danh sách" → video CUỐI coi như "trước đó".
    prevVideo = playlistVideos[playlistVideos.length - 1];
  }

  /** Danh sách hiện ở dưới trang — bỏ video đang phát ra cho gọn. */
  const nextVideos = playlistVideos.filter((v) => v.videoId !== currentKey);

  /**
   * "Video lẻ khác" — dùng khi đang xem 1 video KHÔNG nằm trong playlist nào (playlistVideos
   * rỗng). Lọc & khử trùng THEO ĐÚNG logic "Video đề xuất" ở useHomeContent.ts (recommendedVideos):
   * 1 video YouTube lẻ đã được ghép sẵn vào 1 playlist tự tạo nào đó thì không tính là "lẻ"
   * nữa.
   *
   * LỖI ĐÃ SỬA: trước đây chỉ nhận `s.type === 'direct_url'`, THIẾU `'gdrive_folder'` — 2 loại
   * này đều là "1 video/audio phát thẳng" (khác `custom_playlist`/`youtube_playlist` là danh
   * sách nhiều tập), chỉ khác nguồn gốc URL lấy từ đâu, và `recommendedVideos` ở
   * useHomeContent.ts vốn đã tính GỘP CẢ 2 loại (`s.type === 'direct_url' || s.type ===
   * 'gdrive_folder'`). Thiếu `gdrive_folder` ở đây khiến bé đang xem 1 video Drive lẻ, bấm mở
   * danh sách "video lẻ khác" (khay danh sách trong trình phát điện thoại/bảng "bấm Xuống để
   * xem" trên TV) thì MỌI video Drive lẻ khác trong whitelist đều biến mất khỏi danh sách đó —
   * không phát sai, chỉ là thiếu mục, nhưng vẫn là lệch dữ liệu so với đúng whitelist.
   */
  const looseVideos = useMemo<ResolvedVideo[]>(() => {
    const idsInCustomPlaylists = new Set(
      allSources.filter((s) => s.type === 'custom_playlist').flatMap((s) => s.items.map((it) => it.videoId))
    );
    return allSources
      .filter((s) => {
        if (s.type === 'direct_url' || s.type === 'gdrive_folder') return true;
        if (s.type === 'youtube_video') {
          const vid = extractVideoId(s.url);
          return !vid || !idsInCustomPlaylists.has(vid);
        }
        return false;
      })
      .map((s): ResolvedVideo | null => {
        if (s.type === 'direct_url' || s.type === 'gdrive_folder') {
          // sourceType: 'direct_url' (không phải s.type thật, có thể là 'gdrive_folder') — vì
          // đây là trường DUY NHẤT mà goToVideo()/PlaylistVideosView dùng để biết "video này
          // phát qua directUrl", xem chú thích ở goToVideo bên dưới. Chuẩn hoá về 1 giá trị cho
          // MỌI nguồn "1 video/audio phát thẳng bằng link trực tiếp", bất kể lưu trong cột
          // allowed_sources.type là 'direct_url' hay 'gdrive_folder'.
          return { videoId: s.url, title: s.title, thumbnail: s.thumbnail, sourceType: 'direct_url', sourceId: s.id };
        }
        const vid = extractVideoId(s.url);
        if (!vid) return null;
        return { videoId: vid, title: s.title, thumbnail: s.thumbnail, sourceType: s.type, sourceId: s.id };
      })
      .filter((v): v is ResolvedVideo => v !== null);
  }, [allSources]);

  /** Danh sách đưa vào bảng "bấm Xuống để xem" (TV) / danh sách chờ (điện thoại): có
      playlist thật thì ưu tiên playlist đó; không có (đang xem video lẻ) thì dùng danh sách
      video lẻ khác. */
  const drawerVideos = playlistVideos.length > 0 ? playlistVideos : looseVideos;

  // Đếm mạch xem liên tục để biết khi nào bắt bé nghỉ giải lao (xem useWatchStretch). Chỉ
  // đếm khi cửa sổ đang hiện — bé tắt màn hình thì dừng đếm, không tính oan.
  const [windowVisible, setWindowVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const onVisible = () => setWindowVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  useWatchStretchTicker(windowVisible);

  // ===================================================================================
  // TÍNH GIỜ XEM (dùng cho giới hạn giờ xem mỗi ngày, Báo cáo tuần, chuỗi ngày giữ giờ)
  // -----------------------------------------------------------------------------------
  // LỖI ĐÃ SỬA — trước đây số giây đã xem được tính bằng "% đã xem × 6", nghĩa là video NÀO
  // cũng bị coi là dài đúng 10 phút: xem trọn 1 bài hát 2 phút vẫn bị trừ 10 phút giờ xem;
  // còn xem 1 playlist liên tục nhiều giờ thì cả chuỗi dùng CHUNG 1 phiên (chỉ tạo 1 lần lúc
  // mở trình phát) và con số bị GHI ĐÈ theo video đang phát, nên cả buổi chỉ tính tối đa ~10
  // phút — giới hạn giờ xem gần như không chặn được khi bé xem liền mạch. Thẻ "Phiên xem hiện
  // tại" của bố mẹ cũng chỉ hiện mãi tên video ĐẦU TIÊN của chuỗi.
  //
  // Giờ: (1) mỗi video là 1 phiên riêng (đúng tên video đang phát, bố mẹ thấy đúng); (2) cộng
  // dồn thời gian THẬT bé đã xem — mỗi lần trình phát báo tiến độ (~5 giây/lần, chỉ khi đang
  // phát) thì cộng thêm đúng số giây đã trôi qua kể từ lần báo trước, CHỈ KHI video thật sự có
  // chạy tiếp (vị trí phát tăng lên) — tạm dừng thì không cộng.
  // ===================================================================================
  // (2 hằng số MAX_TICK_GAP_SECONDS/MAX_CATCHUP_SECONDS khai ở đầu file.)
  /** Tổng số giây đã xem video HIỆN TẠI (đặt lại về 0 mỗi khi đổi video). */
  const watchedSecondsRef = useRef(0);
  /** Lần báo tiến độ gần nhất: lúc nào (mili-giây) và đang ở giây thứ mấy của video. */
  const lastTickRef = useRef<{ at: number; position: number } | null>(null);
  /** Video (currentKey) mà mySessionIdRef đang thuộc về — chỉ ghi giờ xem khi khớp. */
  const sessionKeyRef = useRef<string | null>(null);
  /** Video đang được tạo phiên (chống tạo trùng 2 phiên cho cùng 1 video). */
  const startingKeyRef = useRef<string | null>(null);

  const profileId = activeProfile?.id ?? null;

  // Đổi sang video khác (hoặc đổi sang bé khác trong lúc trình phát nổi trên điện thoại vẫn
  // đang phát) → bắt đầu đếm lại từ 0 cho phiên mới, không cộng trùng giây của phiên trước.
  // Mốc bắt đầu là NGAY LÚC ĐỔI (vị trí 0) chứ không để trống — nhờ vậy lần báo tiến độ đầu
  // tiên của video mới đã được cộng luôn (trước đây mất trắng tới 5 giây đầu mỗi video).
  useEffect(() => {
    watchedSecondsRef.current = 0;
    lastTickRef.current = currentKey ? { at: Date.now(), position: 0 } : null;
  }, [currentKey, profileId]);

  // Mỗi video 1 phiên xem riêng. Chờ có ĐỦ tên video (title) VÀ hồ sơ bé (profileId) mới tạo —
  // lỡ 1 trong 2 về chậm (vd mở thẳng trang phát lúc app vừa bật, danh sách hồ sơ chưa tải
  // xong) thì giờ xem vẫn đang được cộng dồn ở trên, tạo phiên xong lần báo kế tiếp ghi đủ tổng.
  // (LỖI CŨ ĐÃ SỬA LUÔN: trước đây trường hợp hồ sơ về chậm đó thì KHÔNG BAO GIỜ tạo phiên —
  // bố mẹ không thấy bé đang xem gì, giờ xem của cả lượt đó không được tính.)
  useEffect(() => {
    if (!currentKey || !title || !profileId) return;
    const startKey = `${profileId}|${currentKey}`;
    if (startingKeyRef.current === startKey) return;
    startingKeyRef.current = startKey;
    mySessionIdRef.current = null;
    sessionKeyRef.current = null;
    const key = currentKey;
    startSession(title, sourceId).then((created) => {
      if (!created) return;
      ownSessionIdsRef.current.add(created.id);
      if (startingKeyRef.current !== startKey) return;
      mySessionIdRef.current = created.id;
      sessionKeyRef.current = key;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, title, profileId]);

  /** LỖI ĐÃ SỬA: trước đây chỉ lưu tiến độ xem khi có `ytVideoId` — nội dung 'direct' (link
      Google Drive/Dropbox tải trực tiếp, xem khối if/else if ngay trên) LUÔN có `ytVideoId =
      null` (giá trị của nó nằm ở `directUrl` thay vì `ytVideoId`, xem quy ước "currentKey"
      bên trên), nên `saveProgress` KHÔNG BAO GIỜ được gọi cho loại nội dung này — tiến độ xem
      không hề được lưu vào Supabase, nên mọi nơi hiển thị thanh "đã xem bao nhiêu %"
      (progressFor/summarizeSource — xem MobileStoryDetailShell.tsx, MobileHomePage.tsx...)
      tự nhiên không có gì để hiện cho các danh sách nguồn Google Drive/Dropbox, dù giao diện
      những nơi đó vốn đã KHÔNG hề phân biệt riêng theo loại nguồn (đọc lại thì thấy hoàn toàn
      trung lập, chỉ là chưa từng nhận được dữ liệu). Dùng `currentKey` (đã tính đúng theo
      loại nội dung, xem chú thích ở khai báo "currentKey" phía trên) thay cho `ytVideoId`
      cứng — sửa xong thì cả 2 loại nội dung đều lưu/hiện tiến độ xem y hệt nhau. */
  const handleProgress = useCallback(
    (percent: number, seconds: number) => {
      // --- Cộng dồn thời gian xem THẬT (xem khối "TÍNH GIỜ XEM" phía trên) ---
      const now = Date.now();
      const last = lastTickRef.current;
      if (last) {
        const wallSeconds = Math.max(0, (now - last.at) / 1000);
        const advanced = seconds - last.position;
        // percent >= 100: báo "vừa xem hết" (vị trí gửi kèm là 0) → vẫn tính đoạn cuối vừa xem.
        if (advanced > 0 || percent >= 100) {
          // Bình thường 2 lần báo cách nhau ~5 giây → cộng đúng số giây đồng hồ đã trôi. Cách
          // nhau quá lâu (vừa tạm dừng lâu rồi phát tiếp, hoặc máy chạy ngầm bị trình duyệt
          // "bóp" nhịp hẹn giờ) → chỉ cộng đúng đoạn nội dung đã chạy thêm, không cộng cả quãng
          // thời gian đứng yên.
          const counted =
            wallSeconds <= MAX_TICK_GAP_SECONDS
              ? wallSeconds
              : Math.min(Math.max(advanced, 0), wallSeconds, MAX_CATCHUP_SECONDS);
          watchedSecondsRef.current += counted;
        }
      }
      lastTickRef.current = { at: now, position: seconds };

      // Chỉ ghi khi phiên của ĐÚNG video này đã tạo xong — lỡ báo trước lúc đó thì để lần sau
      // ghi tổng (không mất giây nào vì luôn gửi TỔNG đã cộng dồn, không phải phần chênh lệch).
      const sessionId = mySessionIdRef.current;
      if (sessionId && sessionKeyRef.current === currentKey) {
        heartbeat(Math.round(watchedSecondsRef.current), sessionId);
      }
      if (sourceId && currentKey) saveProgress(sourceId, currentKey, percent, seconds);
    },
    [heartbeat, saveProgress, sourceId, currentKey]
  );

  /**
   * Chuyển sang video khác — TRONG CÙNG playlist, hoặc sang 1 video lẻ KHÁC HẲN trong
   * whitelist (khi đang xem video lẻ và bé chọn video lẻ khác qua danh sách bấm-Xuống/mini
   * player). Tự tính sẵn sourceId đúng cho video đích rồi giao lại cho nơi gọi qua
   * `onNavigateToVideo` — PlayerPage đổi URL, trình phát điện thoại chỉ cập nhật state.
   */
  const goToVideo = useCallback(
    (v: ResolvedVideo) => {
      // v.sourceId: video lẻ khác có DÒNG WHITELIST RIÊNG của chính nó, phải dùng đúng id đó
      // (không phải id của video đang xem) để lưu tiến độ/thống kê cho đúng video. Video
      // trong cùng 1 playlist thì không có sourceId riêng — dùng lại sourceId hiện tại.
      const targetSourceId = v.sourceId ?? sourceId ?? null;
      onNavigateToVideo({
        sourceId: targetSourceId,
        title: v.title,
        // Link trực tiếp (direct_url) đi theo directUrl, video YouTube đi theo videoId — với
        // direct_url thì v.videoId CHÍNH LÀ url (xem chú thích trong types/index.ts).
        videoId: v.sourceType === 'direct_url' ? null : v.videoId,
        directUrl: v.sourceType === 'direct_url' ? v.videoId : null,
        playlistId: playlistId ?? null,
        thumbnail: v.thumbnail ?? null,
      });
    },
    [sourceId, playlistId, onNavigateToVideo]
  );

  const handleEnded = useCallback(() => {
    // Bố mẹ đã bấm "xem xong video này rồi tắt" từ xa → thoát, không phát tiếp.
    if (session?.end_after_current) {
      onExit();
      return;
    }
    if (!nextVideo) return;
    // LỖI ĐÃ SỬA (điện thoại, màn hình đang KHOÁ): nghe audio Google Drive/Dropbox hết bài
    // mà màn hình đang khoá thì trước đây KHÔNG tự chuyển bài — dù cùng tình huống này, mở
    // khoá màn hình rồi nghe tiếp thì lại hoạt động bình thường. Nguyên nhân: đường tự
    // chuyển bài bình thường (nhánh else bên dưới) đợi 3 giây — qua 3 lượt hẹn giờ
    // `setTimeout` — trước khi THẬT SỰ gọi goToVideo(). Khi màn hình khoá/app chạy ở NỀN,
    // trình duyệt di động (rõ nhất trên Safari/iPhone) CHỦ ĐỘNG "bóp" tốc độ các hẹn giờ JS
    // này, VÀ — quan trọng hơn — nếu lệnh phát (play()) của bài kế tiếp không chạy ngay
    // trong CÙNG MỘT NHỊP xử lý sự kiện "bài vừa hết" (onEnded) mà phải đợi qua nhiều bước
    // hẹn giờ như vậy, trình duyệt dễ coi đó là "tự phát không xin phép" (không còn được
    // tính là PHẦN NỐI TIẾP của phiên nghe đang được phép) và CHẶN LUÔN — audio đứng im ở
    // bài cũ dù đã hết, phải tự mở app ra bấm lại mới nghe tiếp được.
    //
    // Cách sửa: khi phát hiện màn hình đang khoá/app ở nền (document.visibilityState ===
    // 'hidden'), BỎ HẲN bước đếm ngược 3 giây — gọi goToVideo() NGAY LẬP TỨC, ngay trong
    // cùng nhịp xử lý sự kiện "bài vừa hết", để lệnh phát bài kế tiếp có cơ hội cao nhất
    // được trình duyệt coi là hợp lệ. Màn hình ĐANG MỞ (TV/iPad/máy tính, hoặc điện thoại
    // đang cầm xem) thì vẫn giữ đếm ngược 3 giây như cũ — không ảnh hưởng, vì đây là lúc bé/
    // bố mẹ có thể bấm "✋ Dừng lại" nếu không muốn nghe/xem tiếp.
    if (document.visibilityState === 'hidden') {
      goToVideo(nextVideo);
      return;
    }
    // Còn video kế tiếp trong danh sách → đếm ngược 3 giây rồi tự phát.
    setAutoNextIn(3);
  }, [session?.end_after_current, onExit, nextVideo, goToVideo]);

  /**
   * Đồng hồ đếm ngược tự chuyển video. Tách riêng khỏi handleEnded để React quản lý được
   * việc dọn dẹp: rời màn hình phát giữa chừng, hay bé bấm "Dừng lại", là bộ đếm tự huỷ.
   */
  useEffect(() => {
    if (autoNextIn === null) return;
    if (autoNextIn <= 0) {
      setAutoNextIn(null);
      // Bố mẹ bấm "xem xong video này rồi tắt" đúng trong mấy giây đếm ngược (sau khi video đã
      // hết) → lệnh nằm ở phiên của video vừa xong; phải thoát luôn, không mở tiếp bài sau
      // (trước khi sửa, bài sau mở ra với phiên mới nên lệnh đó bị bỏ qua).
      if (session?.end_after_current) {
        onExit();
        return;
      }
      if (nextVideo) goToVideo(nextVideo);
      return;
    }
    const timer = setTimeout(() => setAutoNextIn((n) => (n === null ? null : n - 1)), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoNextIn, nextVideo?.videoId]);

  // Đổi sang video khác thì huỷ bộ đếm cũ (phòng khi bé tự bấm chọn video khác lúc đang đếm).
  useEffect(() => {
    setAutoNextIn(null);
  }, [ytVideoId, directUrl]);

  // Tên playlist hiện tại (để trình phát điện thoại hiện thay cho chữ "Đang phát" — xem
  // MobilePlayerHost.tsx). CHỈ có ý nghĩa khi thật sự đang ở trong 1 playlist (còn video
  // khác cùng danh sách) — video lẻ (playlistVideos rỗng) thì không có "tên playlist" nào cả,
  // trả về null để nơi gọi tự dùng lại chữ "Đang phát/Đã tạm dừng" như cũ. `source?.title` là
  // tên của CHÍNH DÒNG WHITELIST playlist đó (đặt lúc bố mẹ thêm playlist), luôn đúng dù đang
  // xem tập nào bên trong — vì goToVideo() giữ nguyên sourceId là playlist cha khi chuyển tập.
  const listTitle = playlistVideos.length > 0 ? source?.title ?? null : null;

  return {
    kind,
    startSeconds,
    ytVideoId,
    directUrl,
    title,
    listTitle,
    handleProgress,
    handleEnded,
    goToVideo,
    prevVideo,
    nextVideo,
    nextVideos,
    drawerVideos,
    autoNextIn,
    setAutoNextIn,
  };
}
