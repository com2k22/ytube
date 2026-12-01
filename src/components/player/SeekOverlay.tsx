import { useEffect, useRef, useState } from 'react';
import { formatClock } from '@/utils/formatClock';

/**
 * Nguồn ảnh xem trước khi tua:
 *  - youtube: bảng ảnh "storyboard" của YouTube (giống app YouTube trên TV) — lấy qua
 *    /api/yt-storyboard; không lấy được thì dùng 3 ảnh chụp sẵn của YouTube (1/4, 1/2, 3/4 video).
 *  - direct: video/audio link trực tiếp (Google Drive/Dropbox/mp4...) — 1 thẻ <video> nhỏ, tắt
 *    tiếng, tự nhảy tới đúng mốc đang tua để hiện khung hình ở đó. Audio thuần (không có hình)
 *    thì hiện ảnh đại diện nếu có.
 */
export type SeekPreviewSource =
  | { type: 'youtube'; videoId: string }
  | { type: 'direct'; src: string; poster?: string | null };

interface Props {
  target: number;
  duration: number;
  /** true = có ảnh xem trước (đang tua). false = chỉ thanh thời gian (lúc tạm dừng). */
  showPreview: boolean;
  preview?: SeekPreviewSource;
  /** true = thanh playlist "lấp ló" đang mở ở đáy — đẩy thanh tua lên cao hơn cho khỏi đè. */
  raised?: boolean;
}

/**
 * SeekOverlay — thanh tua kiểu app YouTube trên TV: thanh thời gian chạy ngang đáy video, chấm
 * tròn ở đúng mốc đang tua tới, PHÍA TRÊN chấm là ảnh xem trước của đoạn video ở mốc đó kèm giờ
 * to rõ — bé nhìn là biết đang tua tới đâu. Nằm BÊN TRONG khung trình phát để lúc toàn màn hình
 * vẫn thấy (giống mọi lớp phủ khác của trình phát).
 */
export function SeekOverlay({ target, duration, showPreview, preview, raised }: Props) {
  const pct = duration > 0 ? Math.max(0, Math.min(100, (target / duration) * 100)) : 0;
  // Ô ảnh xem trước đi theo chấm tròn, nhưng không được lòi ra ngoài 2 mép.
  const boxLeft = Math.max(13, Math.min(87, pct));

  return (
    <div className={`seek-overlay ${raised ? 'is-raised' : ''}`} aria-hidden="true">
      <div className="seek-preview" style={{ left: `${boxLeft}%` }}>
        {showPreview && preview && (
          <div className="seek-preview-frame">
            {preview.type === 'youtube' ? (
              <YoutubeFrame videoId={preview.videoId} target={target} duration={duration} />
            ) : (
              <DirectFrame src={preview.src} poster={preview.poster ?? null} target={target} />
            )}
          </div>
        )}
        <div className="seek-preview-time">{formatClock(target)}</div>
      </div>
      <div className="seek-bar">
        <div className="seek-bar-fill" style={{ width: `${pct}%` }} />
        <div className="seek-bar-knob" style={{ left: `${pct}%` }} />
      </div>
      <div className="seek-times">
        <span>{formatClock(target)}</span>
        <span>{duration > 0 ? formatClock(duration) : ''}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// YouTube: storyboard
// ---------------------------------------------------------------------------------------
interface StoryboardLevel {
  url: string;
  width: number;
  height: number;
  count: number;
  cols: number;
  rows: number;
  intervalMs: number;
}

/** Nhớ storyboard đã hỏi của từng video (suốt lần mở app) — null = không có, dùng ảnh dự phòng. */
const storyboardCache = new Map<string, Promise<StoryboardLevel | null>>();

function loadStoryboard(videoId: string): Promise<StoryboardLevel | null> {
  const hit = storyboardCache.get(videoId);
  if (hit) return hit;
  const promise = fetch(`/api/yt-storyboard?v=${encodeURIComponent(videoId)}`)
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').indexOf('json') >= 0 ? r.json() : null))
    .then((data: { levels?: StoryboardLevel[] } | null) => {
      const levels = (data?.levels ?? []).filter((l) => l && l.width > 0 && l.intervalMs > 0);
      if (levels.length === 0) return null;
      // Chọn mức ảnh vừa đủ nét cho ô xem trước: rộng nhất nhưng không quá 320px (tấm ảnh lớn
      // hơn tải lâu mà ô xem trước cũng không hiện hết được).
      const sorted = levels.slice().sort((a, b) => a.width - b.width);
      let pick = sorted[0];
      for (const l of sorted) if (l.width <= 320) pick = l;
      return pick;
    })
    .catch(() => null);
  storyboardCache.set(videoId, promise);
  return promise;
}

function YoutubeFrame({ videoId, target, duration }: { videoId: string; target: number; duration: number }) {
  const [level, setLevel] = useState<StoryboardLevel | null | undefined>(undefined);
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setLevel(undefined);
    setFallbackFailed(false);
    loadStoryboard(videoId).then((l) => {
      if (alive) setLevel(l);
    });
    return () => {
      alive = false;
    };
  }, [videoId]);

  if (level) {
    const perSheet = level.cols * level.rows;
    const index = Math.max(0, Math.min(level.count - 1, Math.floor((target * 1000) / level.intervalMs)));
    const sheet = Math.floor(index / perSheet);
    const within = index % perSheet;
    const col = within % level.cols;
    const row = Math.floor(within / level.cols);
    const url = level.url.replace('$M', String(sheet));
    return (
      <div
        className="seek-preview-img"
        style={{
          backgroundImage: `url("${url}")`,
          backgroundSize: `${level.cols * 100}% ${level.rows * 100}%`,
          backgroundPosition: `${level.cols > 1 ? (col / (level.cols - 1)) * 100 : 0}% ${
            level.rows > 1 ? (row / (level.rows - 1)) * 100 : 0
          }%`,
        }}
      />
    );
  }

  // Chưa có/không có storyboard → 3 ảnh YouTube tự chụp sẵn ở 1/4, 1/2, 3/4 video (gần đúng).
  if (fallbackFailed) return null;
  const f = duration > 0 ? target / duration : 0;
  const which = f < 0.375 ? 'hq1' : f < 0.625 ? 'hq2' : 'hq3';
  return (
    <img
      className="seek-preview-img"
      src={`https://i.ytimg.com/vi/${videoId}/${which}.jpg`}
      alt=""
      onError={() => setFallbackFailed(true)}
    />
  );
}

// ---------------------------------------------------------------------------------------
// Link trực tiếp: 1 thẻ <video> nhỏ tự nhảy tới mốc đang tua
// ---------------------------------------------------------------------------------------
function DirectFrame({ src, poster, target }: { src: string; poster: string | null; target: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [hasPicture, setHasPicture] = useState<boolean | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const onMeta = () => setHasPicture(v.videoWidth > 0 && v.videoHeight > 0);
    v.addEventListener('loadedmetadata', onMeta);
    return () => v.removeEventListener('loadedmetadata', onMeta);
  }, [src]);

  // Đợi bé ngừng bấm một nhịp ngắn rồi mới nhảy (mỗi lần nhảy là 1 lượt tải 1 đoạn nhỏ của video).
  useEffect(() => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const v = ref.current;
      if (!v) return;
      try {
        v.currentTime = target;
      } catch {
        /* chưa tải xong thông tin video — lần sau sẽ nhảy */
      }
    }, 120);
    return () => clearTimeout(timerRef.current);
  }, [target]);

  return (
    <>
      <video
        ref={ref}
        className="seek-preview-img"
        src={src}
        muted
        playsInline
        preload="metadata"
        style={hasPicture === false ? { display: 'none' } : undefined}
      />
      {hasPicture === false && poster && <img className="seek-preview-img" src={poster} alt="" />}
    </>
  );
}
