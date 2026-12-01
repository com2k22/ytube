import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { readMemoryCache, updateMemoryCache, writeMemoryCache } from '@/lib/memoryCache';
import type { WatchProgress } from '@/types';

/** Khoá "nhớ tạm" (xem src/lib/memoryCache.ts) — tiến độ xem của đúng 1 bé. */
const cacheKeyOf = (profileId: string | null) => (profileId ? `watch_progress:${profileId}` : null);

/**
 * useWatchProgress — đọc & ghi tiến độ xem từng video (theo % đã xem) cho 1 hồ sơ.
 * Dùng để: (1) xác định playlist nào đang "xem dở" hiện lên trước ở Trang chủ,
 * (2) sắp xếp video đang xem dở lên đầu khi mở 1 playlist.
 */
export function useWatchProgress(profileId: string | null) {
  // Có sẵn bản "nhớ tạm" (vd quay lại Trang chủ sau khi xem) → hiện ngay, tải bản mới ngầm.
  const [rows, setRows] = useState<WatchProgress[]>(() => readMemoryCache(cacheKeyOf(profileId)) ?? []);
  /**
   * true = CHƯA tải xong lần đầu tiên. Quan trọng cho PlayerPage.tsx: video xem dở lần
   * trước có tua đúng chỗ được hay không phụ thuộc vào rows đã có sẵn hay chưa lúc trình
   * phát khởi tạo — nếu PlayerPage cứ render trình phát ngay (rows vẫn đang rỗng vì còn
   * đợi Supabase trả về), trình phát sẽ khởi tạo với "tua tới giây 0" rồi KHÔNG BAO GIỜ tua
   * lại nữa dù rows tải xong sau đó (trình phát chỉ đọc vị trí tua đúng 1 LẦN lúc khởi tạo).
   * Đây chính là lỗi "đã lưu đúng giây trong cơ sở dữ liệu nhưng vẫn phát lại từ đầu" — nên
   * PlayerPage phải đợi `loading = false` rồi mới cho trình phát khởi tạo.
   */
  const [loading, setLoading] = useState(() => !readMemoryCache(cacheKeyOf(profileId)));
  /** `rows` hiện tại là của BÉ NÀO — đổi bé (hoặc hồ sơ bé vừa tải xong) thì có 1 nhịp vẽ mà
      `rows`/`loading` vẫn còn là của trạng thái trước; nơi cần chính xác (xem tiếp đúng chỗ ở
      usePlayerEngine.ts) so khớp trường này với đúng bé đang xem trước khi tin `rows`. */
  const [loadedProfileId, setLoadedProfileId] = useState<string | null>(() =>
    readMemoryCache(cacheKeyOf(profileId)) ? profileId : null
  );

  const refresh = useCallback(async () => {
    if (!profileId) {
      setLoading(false);
      return;
    }
    const cacheKey = cacheKeyOf(profileId);
    const cached = readMemoryCache<WatchProgress[]>(cacheKey);
    if (cached) {
      setRows(cached);
      setLoadedProfileId(profileId);
      setLoading(false);
    } else {
      setLoading(true);
    }
    const { data, error } = await supabase.from('watch_progress').select('*').eq('profile_id', profileId);
    if (error) {
      console.error('[Ytube] Không tải được tiến độ xem:', error.message);
      setLoadedProfileId(profileId);
      setLoading(false);
      return;
    }
    writeMemoryCache(cacheKey, data ?? []);
    setRows(data ?? []);
    setLoadedProfileId(profileId);
    setLoading(false);
  }, [profileId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /**
   * positionSeconds — vị trí xem dở tính bằng giây, để lần sau tua trình phát tới đúng chỗ
   * (xem supabase/016_watch_progress_position.sql). Hàm này được gọi RẤT THƯỜNG XUYÊN trong
   * lúc đang phát (xem handleProgress trong usePlayerEngine.ts, và nhịp báo tiến độ đã throttle
   * còn 1 lần/5 giây ở DirectVideoPlayer.tsx/SafeYouTubePlayer.tsx) — QUAN TRỌNG cho hiệu năng.
   *
   * LỖI HIỆU NĂNG ĐÃ SỬA: trước đây upsert xong lại gọi `refresh()` — tải lại TOÀN BỘ bảng
   * watch_progress của hồ sơ này qua mạng — nghĩa là MỖI lần lưu tiến độ tốn tới 2 yêu cầu mạng
   * (ghi + đọc lại tất cả) thay vì đúng 1. Dữ liệu vừa upsert thành công CHÍNH LÀ dữ liệu mới
   * nhất rồi, không cần hỏi lại Supabase thêm 1 lượt nữa — cập nhật thẳng vào `rows` (lạc quan)
   * là đủ, y hệt cách useFavorites.ts đang làm.
   */
  const saveProgress = async (sourceId: string, videoRef: string, percent: number, positionSeconds: number) => {
    if (!profileId) return;
    const progress_percent = Math.max(0, Math.min(100, Math.round(percent)));
    const position_seconds = Math.max(0, Math.round(positionSeconds));
    const updated_at = new Date().toISOString();
    const { error } = await supabase.from('watch_progress').upsert(
      {
        profile_id: profileId,
        source_id: sourceId,
        video_ref: videoRef,
        progress_percent,
        position_seconds,
        updated_at,
      },
      { onConflict: 'profile_id,source_id,video_ref' }
    );
    if (error) {
      console.error('[Ytube] Không lưu được tiến độ xem:', error.message);
      return;
    }
    const applyTo = (prev: WatchProgress[]): WatchProgress[] => {
      const idx = prev.findIndex((r) => r.source_id === sourceId && r.video_ref === videoRef);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], progress_percent, position_seconds, updated_at };
        return next;
      }
      return [
        ...prev,
        { id: `temp-${sourceId}-${videoRef}`, profile_id: profileId, source_id: sourceId, video_ref: videoRef, progress_percent, position_seconds, updated_at },
      ];
    };
    setRows(applyTo);
    // Cập nhật luôn bản "nhớ tạm" — quay về Trang chủ là thấy ngay % mới (khối "Tiếp tục xem").
    updateMemoryCache(cacheKeyOf(profileId), applyTo);
  };

  /** Tóm tắt tiến độ của cả 1 playlist: có đang xem dở không, % và số giây của video xem dở
      gần nhất (latestPositionSeconds — để mở đúng video đó VÀ tua tới đúng chỗ luôn). */
  const summarizeSource = (sourceId: string) => {
    const forSource = rows
      .filter((r) => r.source_id === sourceId && r.progress_percent > 0 && r.progress_percent < 100)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    if (forSource.length === 0) {
      return { inProgress: false, percent: 0, latestVideoRef: null as string | null, latestPositionSeconds: 0 };
    }
    return {
      inProgress: true,
      percent: forSource[0].progress_percent,
      latestVideoRef: forSource[0].video_ref,
      latestPositionSeconds: forSource[0].position_seconds,
    };
  };

  const progressFor = (sourceId: string, videoRef: string) =>
    rows.find((r) => r.source_id === sourceId && r.video_ref === videoRef)?.progress_percent ?? 0;

  /** Vị trí xem dở (giây) của đúng 1 video — dùng để tua trình phát khi mở lại. */
  const positionFor = (sourceId: string, videoRef: string) =>
    rows.find((r) => r.source_id === sourceId && r.video_ref === videoRef)?.position_seconds ?? 0;

  return { rows, loading, loadedProfileId, refresh, saveProgress, summarizeSource, progressFor, positionFor };
}
