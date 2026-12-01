import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabaseClient';
import type { WatchSession } from '@/types';

/** Mốc thời gian của 1 phiên (mili-giây) — để so phiên nào MỚI hơn. */
const timeOf = (s: WatchSession) => new Date(s.updated_at).getTime() || 0;

/**
 * useWatchSession — theo dõi & điều khiển phiên xem hiện tại của 1 hồ sơ theo thời gian
 * thực (Supabase Realtime), để trang "Bố mẹ" mở trên iPad có thể thấy ngay TV đang phát
 * gì, và bấm "kết thúc phiên" hoặc "xem xong rồi tắt" để điều khiển từ xa.
 *
 * Phía TV: mỗi khi bắt đầu phát 1 video, gọi `startSession(...)` (mỗi video 1 phiên riêng, xem
 * usePlayerEngine.ts); định kỳ gọi `heartbeat(...)` để cập nhật elapsed_seconds; và LẮNG NGHE
 * is_active/end_after_current đổi thành true/false do phụ huynh bấm ở xa để tự dừng phát.
 */
export function useWatchSession(profileId: string | null) {
  const [session, setSession] = useState<WatchSession | null>(null);
  // Bản sao luôn-mới-nhất của `session` cho các hàm chạy sau (heartbeat, xử lý sự kiện realtime)
  // — đọc state trực tiếp trong các hàm đó dễ dính giá trị CŨ của lần vẽ trước.
  const sessionRef = useRef<WatchSession | null>(null);

  const setCurrent = useCallback((next: WatchSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  /** Chỉ nhận phiên MỚI HƠN (hoặc chính phiên đang giữ được cập nhật) — lỡ 1 lượt tải chạy
      chậm về muộn mang theo phiên cũ thì không được đè lên phiên mới vừa bắt đầu. */
  const acceptIfNewer = useCallback(
    (row: WatchSession) => {
      const current = sessionRef.current;
      if (!current || row.id === current.id || timeOf(row) >= timeOf(current)) setCurrent(row);
    },
    [setCurrent]
  );

  const refresh = useCallback(async () => {
    if (!profileId) return;
    const { data, error } = await supabase
      .from('watch_sessions')
      .select('*')
      .eq('profile_id', profileId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error('[Ytube] Không tải được phiên xem:', error.message);
      return;
    }
    if (data) acceptIfNewer(data as WatchSession);
  }, [profileId, acceptIfNewer]);

  useEffect(() => {
    setCurrent(null);
    if (!profileId) return;
    refresh();

    // Tên kênh phải KHÁC NHAU cho mỗi chỗ dùng (giống hệt lý do ở useTimeRequests.ts): hook
    // này giờ chạy ở 2 nơi CÙNG LÚC cho CÙNG 1 bé trên điện thoại — trình phát nổi
    // (MobilePlayerHost, sống xuyên suốt lúc chuyển trang) VÀ thẻ "Phiên xem hiện tại"
    // (SessionLiveCard) khi bố mẹ mở Khu vực Bố mẹ ngay trên chính điện thoại đang phát.
    // Đặt CHUNG 1 tên kênh (`watch_session_<id>`) thì Supabase coi là 1 kênh — gọi
    // `.subscribe()` lần 2 lên kênh đã tham gia rồi sẽ THẢY LỖI ĐỒNG BỘ (throw, không phải
    // reject promise) ngay trong useEffect — đúng lỗi "vào Khu vực Bố mẹ lúc đang phát nhạc
    // thì hiện màn hình đen" từng gặp. Thêm hậu tố ngẫu nhiên là đủ: bộ lọc
    // `filter: profile_id=eq.${profileId}` bên dưới vẫn giữ nguyên, cả 2 nơi vẫn nhận đúng sự
    // kiện đổi phiên xem của bé đó.
    const channelName = `watch_session_${profileId}_${Math.random().toString(36).slice(2, 10)}`;
    let subscribedOnce = false;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'watch_sessions', filter: `profile_id=eq.${profileId}` },
        (payload: RealtimePostgresChangesPayload<WatchSession>) => {
          // TỐI ƯU: trước đây MỌI sự kiện (kể cả mỗi lần trình phát báo tiến độ, 5 giây/lần) đều
          // kéo theo 1 lượt TẢI LẠI phiên xem từ máy chủ, trên MỌI thiết bị đang theo dõi — dù
          // chính sự kiện đã mang sẵn đầy đủ dữ liệu mới. Giờ dùng thẳng dữ liệu đó; chỉ khi bị
          // XOÁ (sự kiện không kèm dữ liệu mới) mới tải lại.
          if (payload.eventType === 'DELETE') {
            refresh();
            return;
          }
          acceptIfNewer(payload.new as WatchSession);
        }
      )
      .subscribe((status) => {
        // ỔN ĐỊNH: mất mạng chốc lát (TV đổi Wi-Fi, điện thoại khoá máy...) thì kết nối tức thời
        // tự nối lại, nhưng các lệnh bố mẹ bấm ĐÚNG LÚC mất kết nối ("Kết thúc phiên ngay"...) sẽ
        // bị lỡ mất. Mỗi lần nối lại thành công (trừ lần đầu — vừa tải ở trên rồi) → hỏi lại máy
        // chủ trạng thái mới nhất, không bỏ sót lệnh nào.
        if (status !== 'SUBSCRIBED') return;
        if (subscribedOnce) refresh();
        subscribedOnce = true;
      });

    // Mở lại màn hình/quay lại app, hoặc vừa có mạng lại → cũng hỏi lại cho chắc (cùng lý do).
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', refresh);
      supabase.removeChannel(channel);
    };
  }, [profileId, refresh, acceptIfNewer, setCurrent]);

  /**
   * Bắt đầu 1 phiên xem MỚI — trả về đúng dòng vừa tạo (null nếu lỗi), và nhận nó làm phiên
   * hiện tại NGAY (không chờ sự kiện realtime vọng lại) để các lần heartbeat ngay sau đó chắc
   * chắn cập nhật ĐÚNG phiên mới này, không lỡ ghi nhầm vào phiên của video trước.
   */
  const startSession = async (videoTitle: string, sourceId: string | null): Promise<WatchSession | null> => {
    if (!profileId) return null;
    const { data, error } = await supabase
      .from('watch_sessions')
      .insert({
        profile_id: profileId,
        video_title: videoTitle,
        source_id: sourceId,
        is_active: true,
        end_after_current: false,
        elapsed_seconds: 0,
      })
      .select('*')
      .single();
    if (error || !data) {
      console.error('[Ytube] Không tạo được phiên xem:', error?.message);
      return null;
    }
    setCurrent(data as WatchSession);
    return data as WatchSession;
  };

  /** Cập nhật số giây đã xem — `sessionId` = đúng phiên do chính trình phát này tạo (xem
      usePlayerEngine.ts); bỏ trống thì cập nhật phiên đang giữ. */
  const heartbeat = useCallback(async (elapsedSeconds: number, sessionId?: string) => {
    const id = sessionId ?? sessionRef.current?.id;
    if (!id) return;
    await supabase
      .from('watch_sessions')
      .update({ elapsed_seconds: elapsedSeconds, updated_at: new Date().toISOString() })
      .eq('id', id);
  }, []);

  const stopNow = async (targetSession?: WatchSession | null) => {
    const target = targetSession ?? session;
    if (!target) return;
    await supabase
      .from('watch_sessions')
      .update({ is_active: false, end_after_current: false, updated_at: new Date().toISOString() })
      .eq('id', target.id);
  };

  const toggleStopAfterCurrent = async (targetSession?: WatchSession | null) => {
    const target = targetSession ?? session;
    if (!target) return;
    await supabase
      .from('watch_sessions')
      .update({ end_after_current: !target.end_after_current, updated_at: new Date().toISOString() })
      .eq('id', target.id);
  };

  return { session, refresh, startSession, heartbeat, stopNow, toggleStopAfterCurrent };
}
