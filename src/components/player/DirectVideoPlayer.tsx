import { useEffect, useMemo, useRef, useState } from 'react';
// CHỈ nhập KIỂU dữ liệu (không kéo code thật vào) — thư viện hls.js nặng ~580 KB, chiếm gần
// NỬA toàn bộ app, mà chỉ cần khi gặp link .m3u8 trên trình duyệt không tự phát được HLS (rất
// hiếm: nội dung của bé chủ yếu là YouTube + Google Drive/Dropbox mp4/mp3). Trước đây nhập
// thẳng ở đây nên MỌI thiết bị (kể cả TV vốn máy yếu) phải tải + đọc hết thư viện này mỗi lần
// mở app, dù không bao giờ dùng tới. Giờ chỉ nạp thật sự lúc cần — xem loadHls() bên dưới.
import type Hls from 'hls.js';
import { SkipBack, SkipForward, Play, Pause, Captions } from 'lucide-react';
import { useTvPlayerControls, type PanelAction, type MobilePlayerAdapter } from '@/hooks/useTvPlayerControls';
import { PlayerControlBar } from './PlayerControlBar';
import { PlayerPlaylistDrawer } from './PlayerPlaylistDrawer';
import { WatchCountdownBadge } from './WatchCountdownBadge';
import { SeekOverlay } from './SeekOverlay';
import { formatClock } from '@/utils/formatClock';
import { reportError } from '@/lib/errorReporter';
import type { ResolvedVideo } from '@/types';
// toPlayableUrl (bí danh của resolvePlayableUrl) — quyết định ĐÚNG 1 NƠI DUY NHẤT link nào sẽ
// thật sự được gọi để phát: Google Drive → trạm trung chuyển Drive (/api/gdrive-file, xem
// googleDrive.ts); mọi link trực tiếp KHÁC (Dropbox, mp4/m3u8 tự host...) → trạm trung chuyển
// chung (/api/proxy-download, xem directProxy.ts + api/proxy-download.js) — NÂNG CẤP so với bản
// trước đây (chỉ đổi mỗi link Drive): giờ đây MỌI link trực tiếp đều đi qua chính máy chủ app,
// không gọi thẳng ra ngoài nữa. Lý do bắt buộc: tính năng "Tải xuống nghe offline" phải fetch()
// trọn vẹn bytes để lưu cache — nhiều máy chủ ngoài (VD Dropbox) không cho phép trang khác gốc
// đọc kiểu đó (luật CORS), đi qua gốc của chính app thì không còn vướng luật này nữa. QUAN
// TRỌNG: hàm resolvePlayableUrl() này PHẢI dùng CHUNG với lúc TẢI OFFLINE (useOfflineDownloads.
// ts) — 2 nơi tính khác nhau thì link tải và link phát thật sẽ lệch nhau, Service Worker
// (public/sw.js) sẽ không tìm thấy đúng bản đã tải trong cache lúc mất mạng, xem chú thích đầy
// đủ trong directProxy.ts.
import { resolvePlayableUrl as toPlayableUrl } from '@/lib/directProxy';

/** Nạp thư viện hls.js đúng 1 lần, chỉ khi thật sự cần (xem chú thích ở dòng import phía
    trên). Lỗi nạp (mất mạng giữa chừng...) thì xoá promise đã nhớ để lần sau còn thử lại được,
    không "kẹt" mãi ở lần lỗi đầu tiên. */
let hlsModulePromise: Promise<typeof Hls> | null = null;
function loadHls(): Promise<typeof Hls> {
  if (!hlsModulePromise) {
    hlsModulePromise = import('hls.js')
      .then((m) => m.default)
      .catch((err) => {
        hlsModulePromise = null;
        throw err;
      });
  }
  return hlsModulePromise;
}

interface Props {
  url: string;
  title: string;
  /** Gọi định kỳ với % đã xem (0-100) VÀ số giây hiện tại — dùng để hiện % đã xem trên thẻ
      video, tính giờ xem (Báo cáo tuần) và lưu chỗ đang xem dở (xem startSeconds). */
  onProgress?: (percent: number, seconds: number) => void;
  /** XEM TIẾP ĐÚNG CHỖ (v1.3.0) — cùng ý nghĩa với prop cùng tên ở SafeYouTubePlayer.tsx: mở tại
      giây này (0 = từ đầu); undefined = chưa biết, biết rồi thì tua tới nếu bé chưa xem quá 20s. */
  startSeconds?: number;
  onEnded?: () => void;
  /** true khi video được mở từ trong 1 playlist — tự vào chế độ TOÀN MÀN HÌNH CỦA TRÌNH
      DUYỆT (Fullscreen API thật). Trình phát nổi trên điện thoại (MobilePlayerHost) tự vẽ
      "toàn màn hình" riêng bằng CSS, KHÔNG dùng Fullscreen API — luôn truyền false ở đó,
      dùng riêng prop `autoplay` bên dưới để vẫn tự phát. Xem SafeYouTubePlayer.tsx (cùng ý
      nghĩa, cùng lý do tách 2 prop). */
  autoFullscreen?: boolean;
  /** true = tự phát ngay (tắt tiếng trước rồi bật lại khi chạy được). Mặc định lấy theo
      `autoFullscreen` nếu không truyền riêng — giữ nguyên hành vi cũ cho TV/desktop. */
  autoplay?: boolean;
  /** Chuyển sang video trước/sau trong playlist — chỉ còn gọi được qua nút trong bảng điều
      khiển (phím Lên) hoặc chọn thẳng trong danh sách playlist (phím Xuống), KHÔNG còn
      bấm nhả Trái/Phải nữa (xem useTvPlayerControls). */
  onPrev?: () => void;
  onNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  /** Danh sách video hiện trong bảng "bấm Xuống để xem" — hoặc toàn bộ video trong 1
      playlist THẬT (đúng thứ tự, kể cả video đang phát), hoặc — khi đang xem video LẺ,
      không thuộc playlist nào — danh sách các video lẻ KHÁC trong whitelist của bé (xem
      PlayerPage.tsx: biến drawerVideos). Component này không cần biết đang ở trường hợp
      nào, chỉ cần render đúng mảng được đưa vào. Rỗng/không truyền = không hiện gì cả. */
  playlistVideos?: ResolvedVideo[];
  /** Bé chọn 1 video khác trong danh sách đó (bấm OK khi danh sách đang mở). */
  onSelectVideo?: (v: ResolvedVideo) => void;
  /** Gọi 1 lần (mount) kèm "cầu nối" điều khiển trình phát thật — dùng cho trình phát nổi
      trên điện thoại (MobilePlayerHost). TV/desktop không truyền prop này — không đổi hành
      vi gì cả. Xem chú thích đầy đủ ở SafeYouTubePlayer.tsx (cùng ý nghĩa). */
  onAdapterReady?: (adapter: MobilePlayerAdapter) => void;
  /** Ảnh đại diện (thumbnail) — CHỈ dùng để hiện trên màn hình khoá điện thoại (Media
      Session API bên dưới), không ảnh hưởng gì tới hình trong app. null/không truyền =
      màn hình khoá không có ảnh, vẫn hiện được tên video bình thường. */
  artworkUrl?: string | null;
  /** Báo cho nơi gọi biết link vừa tải có THẬT SỰ có hình (video) hay chỉ có tiếng (audio
      thuần — mp3, hoặc file Drive không có khung hình) — dùng để trình phát điện thoại tự
      disable nút chuyển sang chế độ "Video" khi nội dung không có gì để xem (xem
      MobilePlayerHost.tsx). Link mp4/m3u8 luôn phát được qua thẻ <video>, kể cả khi thật ra
      chỉ có tiếng — trình duyệt vẫn nhận, chỉ là khung hình rộng 0 (videoWidth === 0), nên
      đây là cách đáng tin cậy duy nhất để biết có hình hay không (không thể đoán qua đuôi
      file: .mp4 vẫn có thể chỉ chứa track âm thanh). Gọi lại mỗi khi biết chắc (sau khi tải
      xong metadata) — KHÔNG gọi trước đó để tránh báo sai lúc chưa kịp tải. */
  onHasVideoChange?: (hasVideo: boolean) => void;
}

/** DirectVideoPlayer — phát link mp4 trực tiếp, hoặc m3u8 (HLS) qua thư viện hls.js khi trình duyệt chưa hỗ trợ sẵn. */
export function DirectVideoPlayer({
  url,
  title,
  onProgress,
  onEnded,
  autoFullscreen,
  autoplay = autoFullscreen,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  playlistVideos,
  onSelectVideo,
  onAdapterReady,
  artworkUrl,
  onHasVideoChange,
  startSeconds,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const startRef = useRef(startSeconds);
  startRef.current = startSeconds;
  /** url đang chờ áp vị trí xem dở (chưa áp xong) — null = đã áp/không cần nữa. */
  const pendingStartUrlRef = useRef<string | null>(null);
  const [resumeChip, setResumeChip] = useState<{ key: number; text: string } | null>(null);

  /** Áp vị trí xem dở cho video đang mở — chỉ khi đã biết vị trí VÀ video đã tải xong thông tin
      (độ dài...) VÀ bé chưa tự xem/tua quá 20 giây. Gọi từ 2 phía: lúc video tải xong thông tin,
      và lúc vị trí xem dở về muộn (xem effect [startSeconds] bên dưới). */
  const applyStart = () => {
    const video = videoRef.current;
    const start = startRef.current;
    if (!video || start === undefined || pendingStartUrlRef.current !== url) return;
    if (video.readyState < 1) return; // chưa có thông tin video — 'loadedmetadata' sẽ gọi lại
    pendingStartUrlRef.current = null;
    const duration = video.duration;
    if (start > 0 && video.currentTime < 20 && (!Number.isFinite(duration) || start < duration - 5)) {
      video.currentTime = start;
      setResumeChip({ key: Date.now(), text: `▶ Xem tiếp từ ${formatClock(start)}` });
    }
  };
  const applyStartRef = useRef(applyStart);
  applyStartRef.current = applyStart;
  useEffect(() => {
    applyStartRef.current();
  }, [startSeconds]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [paused, setPaused] = useState(false);
  /** true = còn đang tải/chưa có khung hình nào để xem — hiện đồ hoạ "Đang tải..." thay cho
      màn hình đen (xem giải thích đầy đủ ở SafeYouTubePlayer.tsx). Tắt ngay khi
      có khung hình đầu tiên (sự kiện 'loadeddata'), dù video tự phát được hay bị chặn phải
      bấm nút play bằng tay — cả 2 trường hợp đều không còn là "màn hình đen bí ẩn" nữa. */
  const [loading, setLoading] = useState(true);
  /** Thông báo lỗi khi video/âm thanh KHÔNG phát được (link hỏng, thư mục Google Drive bị tắt
      chia sẻ/tắt quyền tải xuống, mất mạng...) — khác != null thì hiện thông báo này THAY cho
      vòng tròn tải vô tận. Trước đây không bắt sự kiện 'error' của thẻ <video> nên mọi lỗi loại
      này đều hiện y hệt "đang tải" mãi mãi, không biết là đang tải chậm hay đã lỗi hẳn. */
  const [loadError, setLoadError] = useState<string | null>(null);

  // LỖI ĐÃ SỬA (video/audio không tự chuyển bài kế tiếp khi playlist còn nhiều bài): effect
  // bên dưới (phụ thuộc mỗi `[url]`) chỉ chạy lại khi ĐỔI SANG url khác — nó "chụp" (đóng gói
  // trong closure) đúng giá trị của onProgress/onEnded/onHasVideoChange TẠI THỜI ĐIỂM effect
  // đó chạy, rồi giữ nguyên y vậy cho đến khi url đổi. Trước đây các hàm này đọc THẲNG từ tham
  // số component (không qua ref) — với video ĐẦU TIÊN của 1 playlist, lúc effect chạy thì
  // playlistVideos trong usePlayerEngine.ts thường CHƯA tải xong (source.items/fetchPlaylistItems
  // chạy sau 1 nhịp render), nên "video kế tiếp" lúc đó vẫn là null → hàm handleEnded được
  // "chụp" vào closure lúc đó CŨNG mang theo nextVideo = null mãi mãi cho tới khi url đổi —
  // dù ngay sau đó (1 nhịp render nữa) playlistVideos tải xong và nextVideo đã có giá trị
  // đúng, callback cũ vẫn không hề biết, nên khi video phát hết thì không tự chuyển bài dù
  // playlist còn video khác. Cách sửa — dùng "ref" (SafeYouTubePlayer.tsx đã làm y hệt cho
  // onProgress/onEnded): gán lại `.current` ở MỖI LẦN RENDER (không phải trong effect), rồi
  // bên trong effect gọi qua `.current` — nhờ vậy dù effect không chạy lại, lúc sự kiện thật
  // sự xảy ra (video kết thúc) vẫn luôn gọi đúng hàm handleEnded MỚI NHẤT, biết đúng nextVideo.
  const onProgressRef = useRef(onProgress);
  const onEndedRef = useRef(onEnded);
  const onHasVideoChangeRef = useRef(onHasVideoChange);
  onProgressRef.current = onProgress;
  onEndedRef.current = onEnded;
  onHasVideoChangeRef.current = onHasVideoChange;

  // Bấm vào 1 video trong playlist → vào toàn màn hình ngay (càng gần cử chỉ bấm của
  // người dùng càng ít khả năng bị trình duyệt chặn quyền toàn màn hình).
  useEffect(() => {
    if (autoFullscreen) {
      wrapRef.current?.requestFullscreen?.().catch(() => {
        /* không hỗ trợ/bị chặn — bỏ qua, video vẫn phát bình thường */
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, autoFullscreen]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    setLoading(true);
    setLoadError(null);
    pendingStartUrlRef.current = url;
    // true = ĐÃ thử quay lại gọi thẳng nguồn gốc (bỏ qua trạm trung chuyển) cho đúng url hiện
    // tại — chỉ thử lại ĐÚNG 1 LẦN, tránh lặp mãi nếu cả 2 cách đều lỗi thật (link hỏng...).
    let usedFallback = false;
    // Lần gần nhất ĐÃ BÁO tiến độ ra ngoài (mốc thời gian thật, mili-giây) — xem onTimeUpdate
    // bên dưới. Khai NGAY TRONG closure của effect này (không phải 1 ref riêng) nên tự đặt lại
    // về 0 mỗi khi effect chạy lại (đổi sang url khác) — đúng ý muốn: video MỚI được báo ngay
    // lần đầu, không bị "nhớ nhầm" mốc giờ của video TRƯỚC.
    let lastProgressReportedAt = 0;
    // true = effect này đã bị dọn (đổi sang url khác / đóng trình phát) — các việc chạy chậm
    // (nạp hls.js) xong muộn phải tự bỏ qua, không được gắn nguồn CŨ vào thẻ <video> đang phát
    // bài MỚI.
    let cancelled = false;

    /** Gán nguồn phát cho thẻ <video> — tách riêng thành hàm vì cần gọi lại LẦN 2 nếu trạm
        trung chuyển lỗi (xem onVideoError bên dưới): lỡ trạm trung chuyển CHƯA cấu hình xong
        (thiếu GDRIVE_SERVICE_ACCOUNT_JSON trên Vercel, hoặc /api/proxy-download đang lỗi tạm
        thời) thì tự động quay về gọi thẳng như cách cũ — không để nội dung đứng hẳn chỉ vì
        bước nâng cấp trạm trung chuyển chưa hoàn tất phía anh. */
    //
    // `onAttached` — việc cần làm NGAY SAU khi đã gán xong nguồn (tự phát). Link thường (mp4/mp3,
    // hoặc .m3u8 mà trình duyệt tự phát được như Safari) thì gán ĐỒNG BỘ, gọi onAttached ngay —
    // giữ y nguyên hành vi cũ. Chỉ riêng .m3u8 cần hls.js thì phải chờ nạp thư viện xong (xem
    // loadHls) rồi mới gọi — gọi play() trước khi gắn nguồn thì trình duyệt báo lỗi, không phát.
    const applySrc = (src: string, onAttached: () => void) => {
      hlsRef.current?.destroy();
      hlsRef.current = null;
      const isHls = src.toLowerCase().includes('.m3u8');
      if (isHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
        loadHls()
          .then((HlsClass) => {
            if (cancelled) return;
            if (HlsClass.isSupported()) {
              const hls = new HlsClass();
              hls.loadSource(src);
              hls.attachMedia(video);
              hlsRef.current = hls;
            } else {
              video.src = src;
            }
            onAttached();
          })
          .catch(() => {
            if (cancelled) return;
            // Không nạp được thư viện (mất mạng đúng lúc...) — vẫn thử giao thẳng cho trình
            // duyệt, có thể vẫn phát được; không được thì sự kiện 'error' bên dưới tự báo lỗi.
            video.src = src;
            onAttached();
          });
        return;
      }
      video.src = src;
      onAttached();
    };

    // Trình duyệt luôn cho phép tự phát nếu video đang TẮT TIẾNG — nên chủ động tắt tiếng
    // rồi tự gọi play() (đáng tin cậy hơn nhiều so với chỉ dựa vào thuộc tính autoPlay, vốn
    // hay bị chặn khi phát có tiếng). Tự bật lại tiếng ngay khi video thật sự bắt đầu chạy.
    // Tách thành hàm riêng vì phải gọi LẦN 2 khi rơi vào nhánh dự phòng của onVideoError bên
    // dưới (xem chú thích ở đó) — trước đây chỉ gọi play() đúng 1 lần duy nhất ngay tại đây,
    // nên nếu link vừa gán (qua trạm trung chuyển) bị lỗi/timeout — dễ gặp hơn với video/audio
    // vốn đã tải lâu hơn bình thường (mạng yếu, file nặng) — code tự chuyển sang gọi thẳng link
    // gốc NHƯNG KHÔNG gọi lại play(), nên video nằm im chờ đủ dữ liệu rồi ĐỨNG YÊN ở khung hình
    // đầu, không tự chạy — bé/bố mẹ phải tự bấm nút Play mới phát được.
    const tryAutoplay = () => {
      if (!autoplay) return;
      video.muted = true;
      video.play().catch(() => {
        /* vẫn có thể bị chặn trên 1 số trình duyệt/TV — bé bấm nút play trên player là được */
      });
    };

    applySrc(toPlayableUrl(url), tryAutoplay);

    /** Tắt sẵn mọi phụ đề đi kèm video (nếu có) — mặc định app không hiện phụ đề. */
    const hideTextTracks = () => {
      const tracks = video.textTracks;
      for (let i = 0; i < tracks.length; i += 1) tracks[i].mode = 'disabled';
    };
    hideTextTracks();

    const onPlaying = () => {
      hideTextTracks();
      if (autoplay) video.muted = false;
    };
    // 'loadeddata' = đã có khung hình đầu tiên để xem, dù đã BẤM PHÁT được hay chưa (autoplay
    // bị chặn thì video vẫn đứng yên ở khung hình đó, chờ bé bấm) — cả 2 trường hợp đều
    // không còn là màn hình đen "không biết đang tải hay lỗi" nữa nên tắt đồ hoạ tải ở đây.
    const onLoadedData = () => setLoading(false);

    // Bắt lỗi thật sự (link hỏng/hết quyền chia sẻ/mất mạng...) — KHÔNG để rơi vào im lặng
    // rồi đứng mãi ở màn hình "Đang tải video..." như trước, khiến phụ huynh không biết là
    // đang chậm hay đã lỗi hẳn. `video.error` cho biết chính xác loại lỗi (theo chuẩn HTML).
    const onVideoError = () => {
      const rewritten = toPlayableUrl(url);
      if (!usedFallback && rewritten !== url) {
        usedFallback = true;
        setLoading(true);
        // LỖI ĐÃ SỬA — xem chú thích đầy đủ ở khai báo tryAutoplay(): thiếu bước tự phát lại ở
        // đây khiến video/audio rơi vào nhánh dự phòng (bỏ qua trạm trung chuyển) thì không tự
        // phát nữa, đứng yên chờ bé/bố mẹ bấm Play bằng tay dù autoplay đang bật.
        applySrc(url, tryAutoplay);
        return;
      }
      setLoading(false);
      const mediaError = video.error;
      let msg = 'Không phát được nội dung này.';
      if (mediaError) {
        if (mediaError.code === mediaError.MEDIA_ERR_NETWORK) {
          msg = 'Lỗi mạng khi tải — kiểm tra lại kết nối Internet rồi thử lại.';
        } else if (mediaError.code === mediaError.MEDIA_ERR_DECODE) {
          msg = 'Định dạng này không phát được trên thiết bị.';
        } else if (mediaError.code === mediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
          // Cùng 1 mã lỗi này còn hiện ra khi Google Drive tạm thời CHẶN do phát hiện quá
          // nhiều lượt tải liên tiếp trong thời gian ngắn (dùng API key không đăng nhập dễ bị
          // Google nghi ngờ là "truy vấn tự động" hơn tài khoản đăng nhập thật) — trình duyệt
          // không phân biệt được đây với link hỏng/mất quyền, nên liệt kê đủ cả 3 khả năng.
          msg =
            'Không tải được nội dung — có thể link đã hỏng, thư mục/file Google Drive không còn ở chế độ "Bất kỳ ai có đường liên kết", hoặc Google đang tạm chặn do có quá nhiều lượt tải liên tiếp (thử lại sau vài phút hoặc vài giờ).';
        }
      }
      setLoadError(msg);
      reportError('video', `Không phát được: ${title || url}`, `${msg}\nmã lỗi: ${mediaError?.code ?? '?'}\n${url}`);
    };

    // LỖI HIỆU NĂNG ĐÃ SỬA: sự kiện 'timeupdate' của thẻ <video> nổ ra RẤT DỒN DẬP (trình duyệt
    // tự bắn khoảng 4 lần/giây theo chuẩn HTML, không phải do app tự hẹn giờ) — trước đây gọi
    // thẳng `onProgress` ở MỌI lần, mà `onProgress` (handleProgress trong usePlayerEngine.ts)
    // lại gọi tới 2 yêu cầu mạng lên Supabase mỗi lần (heartbeat phiên xem + lưu tiến độ xem),
    // nên MỌI giây phát 1 video/audio Google Drive/Dropbox tốn hàng chục yêu cầu mạng/phút một
    // cách vô ích — tốn dữ liệu di động của gia đình (nghịch với chính mục đích tính năng "Tải
    // xuống nghe offline"), tốn pin, tốn hạn mức Supabase. Chỉ THẬT SỰ báo ra ngoài MỖI 5 GIÂY
    // THẬT — GIỐNG HỆT nhịp của SafeYouTubePlayer.tsx (setInterval 5000ms ở đó) — để 2 loại nội
    // dung tốn chi phí mạng NGANG NHAU. Sự kiện "kết thúc video" (onEndedHandler bên dưới) vẫn
    // LUÔN báo ngay lập tức, không bị chặn bởi mốc 5 giây này — đó là 1 lần bắn duy nhất, không
    // phải nhịp lặp lại cần throttle.
    const onTimeUpdate = () => {
      if (video.duration <= 0) return;
      const now = Date.now();
      if (now - lastProgressReportedAt < 5000) return;
      lastProgressReportedAt = now;
      onProgressRef.current?.((video.currentTime / video.duration) * 100, video.currentTime);
    };
    const onEndedHandler = () => {
      onProgressRef.current?.(100, 0);
      onEndedRef.current?.();
    };
    // Biết có hình hay chỉ có tiếng: chờ tới khi trình duyệt đọc xong metadata (kích thước
    // khung hình thật — 0x0 nghĩa là không có track hình nào cả) rồi mới báo ra ngoài, xem
    // chú thích đầy đủ ở khai báo prop onHasVideoChange phía trên. 'loadedmetadata' luôn xảy
    // ra TRƯỚC 'loadeddata' nên kịp báo trước khi màn hình hiện nội dung.
    const onLoadedMetadata = () => {
      onHasVideoChangeRef.current?.(video.videoWidth > 0 && video.videoHeight > 0);
      applyStartRef.current();
    };
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('error', onVideoError);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('ended', onEndedHandler);

    return () => {
      cancelled = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('error', onVideoError);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('ended', onEndedHandler);
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  /** Bấm nút OK trên điều khiển TV = tạm dừng / phát tiếp (xem giải thích ở SafeYouTubePlayer). */
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    setPaused(!video.paused);
  };

  // Giữ `paused` luôn đúng kể cả khi tạm dừng/phát bằng cách khác ngoài nút OK (nút của chính
  // trình phát, màn hình khoá điện thoại...) — thanh thời gian lúc tạm dừng dựa vào đây.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const sync = () => setPaused(video.paused);
    video.addEventListener('play', sync);
    video.addEventListener('pause', sync);
    return () => {
      video.removeEventListener('play', sync);
      video.removeEventListener('pause', sync);
    };
  }, []);

  /** Bật/tắt phụ đề đi kèm video (nếu link video có sẵn phụ đề). */
  const toggleCaptions = () => {
    const video = videoRef.current;
    if (!video) return;
    const on = !captionsOn;
    for (let i = 0; i < video.textTracks.length; i += 1) {
      video.textTracks[i].mode = on ? 'showing' : 'disabled';
    }
    setCaptionsOn(on);
  };

  // useMemo (deps rỗng): giữ ĐÚNG 1 object cho suốt vòng đời component — xem giải thích đầy
  // đủ ở SafeYouTubePlayer.tsx (cùng lý do: các hàm đọc videoRef.current lúc GỌI, không phải
  // lúc TẠO, nên luôn đúng dù đổi url; onAdapterReady chỉ bắn ra đúng 1 lần).
  const adapter = useMemo<MobilePlayerAdapter>(
    () => ({
      getCurrentTime: () => videoRef.current?.currentTime ?? 0,
      getDuration: () => videoRef.current?.duration ?? 0,
      seekTo: (seconds: number) => {
        if (videoRef.current) videoRef.current.currentTime = seconds;
      },
      isPaused: () => videoRef.current?.paused ?? true,
      play: () => videoRef.current?.play().catch(() => {}),
      pause: () => videoRef.current?.pause(),
      setPlaybackRate: (rate: number) => {
        if (videoRef.current) videoRef.current.playbackRate = rate;
      },
    }),
    []
  );

  useEffect(() => {
    onAdapterReady?.(adapter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter]);

  // --- Media Session API: cho phép hiện tên video + ảnh + nút phát/dừng/trước/sau ngay
  // trên MÀN HÌNH KHOÁ điện thoại (giống nghe nhạc/podcast bình thường) — CHỈ áp dụng cho
  // video/link trực tiếp (SafeYouTubePlayer dùng iframe khác nguồn, trình duyệt không cho
  // gắn Media Session vào đó, xem chú thích ở kế hoạch). Đây là bước cải thiện cơ hội phát
  // nền/khoá màn hình được lâu hơn, KHÔNG PHẢI đảm bảo tuyệt đối — hệ điều hành (đặc biệt
  // iOS Safari) vẫn có thể tự dừng video khi khoá máy, đây là giới hạn của nền tảng chứ
  // không phải lỗi có thể sửa được ở đây.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'Ytube',
        artwork: artworkUrl ? [{ src: artworkUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch {
      /* MediaMetadata không có sẵn trên 1 số trình duyệt cũ — bỏ qua, video vẫn phát bình thường */
    }
  }, [title, artworkUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const session = navigator.mediaSession;
    const safeSetHandler = (action: MediaSessionAction, handler: (() => void) | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        /* trình duyệt không hỗ trợ đúng action này — bỏ qua, không ảnh hưởng các nút khác */
      }
    };
    safeSetHandler('play', () => videoRef.current?.play().catch(() => {}));
    safeSetHandler('pause', () => videoRef.current?.pause());
    safeSetHandler('seekbackward', () => {
      const video = videoRef.current;
      if (video) video.currentTime = Math.max(0, video.currentTime - 10);
    });
    safeSetHandler('seekforward', () => {
      const video = videoRef.current;
      if (video) video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
    });
    safeSetHandler('previoustrack', hasPrev ? () => onPrev?.() : null);
    safeSetHandler('nexttrack', hasNext ? () => onNext?.() : null);

    return () => {
      safeSetHandler('play', null);
      safeSetHandler('pause', null);
      safeSetHandler('seekbackward', null);
      safeSetHandler('seekforward', null);
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
    };
  }, [onPrev, onNext, hasPrev, hasNext]);

  // Báo đúng trạng thái phát/dừng cho màn hình khoá (nút play/pause ở đó tự đổi hình theo).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const updatePlaybackState = () => {
      navigator.mediaSession!.playbackState = video.paused ? 'paused' : 'playing';
    };
    video.addEventListener('play', updatePlaybackState);
    video.addEventListener('pause', updatePlaybackState);
    updatePlaybackState();
    return () => {
      video.removeEventListener('play', updatePlaybackState);
      video.removeEventListener('pause', updatePlaybackState);
    };
  }, [url]);

  const hasTextTracks = (videoRef.current?.textTracks.length ?? 0) > 0;
  const actions: PanelAction[] = [
    { key: 'prev', label: 'Video trước', icon: SkipBack, disabled: !hasPrev, onSelect: () => onPrev?.() },
    { key: 'playpause', label: paused ? 'Phát tiếp' : 'Tạm dừng', icon: paused ? Play : Pause, onSelect: togglePlay },
    { key: 'next', label: 'Video tiếp', icon: SkipForward, disabled: !hasNext, onSelect: () => onNext?.() },
    {
      key: 'cc',
      label: captionsOn ? 'Phụ đề: BẬT' : 'Phụ đề: TẮT',
      icon: Captions,
      disabled: !hasTextTracks,
      keepOpen: true,
      onSelect: toggleCaptions,
    },
  ];

  const playlist = playlistVideos ?? [];

  const { panelOpen, panelIndex, seek, pauseInfo, playlistStage, playlistIndex, centerIcon } = useTvPlayerControls({
    wrapRef,
    adapter,
    actions,
    playlistCount: playlist.length,
    onSelectPlaylistItem: (i) => {
      const v = playlist[i];
      if (v && v.videoId !== url) onSelectVideo?.(v);
    },
  });

  return (
    <div className="player-wrap" ref={wrapRef} data-region="player" tabIndex={0} onClick={togglePlay}>
      <video ref={videoRef} title={title} controls playsInline />
      {(loading || loadError) && (
        <div className="player-loading" aria-hidden="true">
          {loading && !loadError && <div className="player-loading-spinner" />}
          <div className="player-loading-text">{loadError ? `⚠️ ${loadError}` : 'Đang tải...'}</div>
        </div>
      )}
      <WatchCountdownBadge />
      {centerIcon && (
        <div className="player-center-icon" aria-hidden="true">
          {centerIcon === 'pause' ? <Pause /> : <Play />}
        </div>
      )}
      {resumeChip && (
        <div key={resumeChip.key} className="player-resume-chip" onAnimationEnd={() => setResumeChip(null)}>
          {resumeChip.text}
        </div>
      )}
      {seek ? (
        <SeekOverlay
          target={seek.target}
          duration={seek.duration}
          showPreview={!seek.committed}
          preview={{ type: 'direct', src: toPlayableUrl(url), poster: artworkUrl ?? null }}
          raised={playlistStage === 1}
        />
      ) : (
        pauseInfo &&
        paused &&
        playlistStage !== 2 && (
          <SeekOverlay target={pauseInfo.current} duration={pauseInfo.duration} showPreview={false} raised={playlistStage === 1} />
        )
      )}
      <PlayerControlBar open={panelOpen} actions={actions} activeIndex={panelIndex} />
      <PlayerPlaylistDrawer stage={playlistStage} videos={playlist} activeIndex={playlistIndex} currentVideoId={url} />
    </div>
  );
}
