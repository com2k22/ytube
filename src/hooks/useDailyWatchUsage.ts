import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';

/**
 * useDailyWatchUsage — tổng số PHÚT đã xem trong NGÀY HÔM NAY, tính chung cho cả 2 bé.
 * Chỉ dùng qua TimeGateProvider (src/context/TimeGateContext.tsx) — 1 bộ duy nhất cho cả app.
 *
 * Vì sao tính chung: "Quản lý thời gian" là một bộ dùng chung cho cả nhà (xem useTimeRules),
 * nên hạn mức mỗi ngày cũng là hạn mức chung — Mina xem 30 phút rồi thì Cốm chỉ còn phần
 * thời gian còn lại, không phải mỗi bé một suất riêng.
 *
 * Số liệu lấy từ bảng watch_sessions: mỗi video bé xem là 1 dòng, elapsed_seconds = số giây
 * THẬT đã xem video đó (cộng dồn trong lúc phát, xem "TÍNH GIỜ XEM" trong usePlayerEngine.ts).
 * Cộng elapsed_seconds của mọi dòng bắt đầu từ 0h hôm nay là ra tổng thời gian đã xem.
 *
 * `profileIds` — id các bé của ĐÚNG gia đình này. LỖI ĐÃ SỬA: trước đây câu hỏi không lọc theo
 * gia đình, nên nếu máy chủ có thêm gia đình khác dùng chung thì giờ xem của các bé nhà khác
 * cũng bị cộng vào hạn mức của nhà mình (và phải tải về cả dữ liệu của họ).
 */
export function useDailyWatchUsage(profileIds: string[], refreshMs = 30_000) {
  const [usedMinutes, setUsedMinutes] = useState(0);
  const [loading, setLoading] = useState(true);
  // Chuỗi cố định từ danh sách id — để hàm refresh chỉ đổi khi danh sách bé THẬT SỰ đổi.
  const idsKey = profileIds.join(',');

  const refresh = useCallback(async () => {
    const ids = idsKey ? idsKey.split(',') : [];
    if (ids.length === 0) {
      setUsedMinutes(0);
      setLoading(false);
      return;
    }
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const { data, error } = await supabase
      .from('watch_sessions')
      .select('elapsed_seconds')
      .in('profile_id', ids)
      .gte('started_at', startOfToday.toISOString());

    if (error) {
      console.error('[Ytube] Không đọc được thời gian đã xem hôm nay:', error.message);
      setLoading(false);
      return;
    }
    const seconds = (data ?? []).reduce((sum, row: { elapsed_seconds: number | null }) => sum + (row.elapsed_seconds ?? 0), 0);
    setUsedMinutes(Math.floor(seconds / 60));
    setLoading(false);
  }, [idsKey]);

  useEffect(() => {
    refresh();
    // Tải lại định kỳ — nhưng CHỈ khi màn hình đang mở. Màn hình tắt/app chạy ngầm thì thôi
    // (không ai nhìn, không tốn mạng/pin vô ích); mở lại là tải ngay cho đúng số mới nhất.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, refreshMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, refreshMs]);

  return { usedMinutes, loading, refresh };
}
