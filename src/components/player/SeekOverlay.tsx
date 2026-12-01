import { useEffect, useRef, useState } from 'react';
import { formatClock } from '@/utils/formatClock';

/**
 * Nguồn ảnh xem trước khi tua:
 *  - youtube: 3 ảnh YouTube chụp sẵn ở 1/4, 1/2, 3/4 video — chọn ảnh gần mốc đang tua nhất.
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
// YouTube: ảnh chụp sẵn
// ---------------------------------------------------------------------------------------
/**
 * YouTube tự chụp sẵn 3 ảnh cho mọi video, ở khoảng 1/4, 1/2 và 3/4 độ dài (hq1/hq2/hq3.jpg —
 * địa chỉ công khai, cùng chỗ với ảnh đại diện video). Tua tới đoạn nào thì hiện ảnh gần đoạn đó
 * nhất — đủ để bé hình dung đang ở đầu, giữa hay cuối video.
 *
 * GHI CHÚ: app YouTube trên TV dùng "bảng ảnh tua" chi tiết hơn (mỗi vài giây 1 ảnh), nhưng bảng
 * đó chỉ lấy được qua dịch vụ nội bộ của YouTube và YouTube chặn máy chủ hỏi (bắt xác minh "không
 * phải robot") — đã thử ở v1.3.0, không dùng được, nên dùng 3 ảnh chính thức này.
 */
function YoutubeFrame({ videoId, target, duration }: { videoId: string; target: number; duration: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [videoId]);
  if (failed) return null;
  const f = duration > 0 ? target / duration : 0;
  const which = f < 0.375 ? 'hq1' : f < 0.625 ? 'hq2' : 'hq3';
  return (
    <img
      className="seek-preview-img"
      src={`https://i.ytimg.com/vi/${videoId}/${which}.jpg`}
      alt=""
      onError={() => setFailed(true)}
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
