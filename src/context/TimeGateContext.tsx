import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useProfileContext } from '@/context/ProfileContext';
import { useTimeRules } from '@/hooks/useTimeRules';
import { useDailyWatchUsage } from '@/hooks/useDailyWatchUsage';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import { getFamilyId } from '@/lib/familyId';
import { checkTimeGate, type TimeGateResult } from '@/utils/timeRules';
import type { TimeRuleGroup } from '@/types';

interface TimeGateContextValue {
  /** Các nhóm ngày (khung giờ, tổng phút/ngày, phút/lượt) — dùng chung cho cả 2 bé. */
  groups: TimeRuleGroup[];
  rulesLoading: boolean;
  /** Tải lại cấu hình giờ xem (gọi sau khi bố mẹ vừa sửa ở Khu vực Bố mẹ). */
  refreshRules: () => Promise<void>;
  saveGroup: (group: TimeRuleGroup) => Promise<boolean>;
  addGroup: () => Promise<boolean>;
  deleteGroup: (id: string) => Promise<boolean>;
  /** Kết quả "bây giờ có được xem không" — tính lại mỗi 30 giây. */
  gate: TimeGateResult;
  /** Tải lại ngay số phút đã xem hôm nay. */
  refreshUsage: () => Promise<void>;
}

const TimeGateContext = createContext<TimeGateContextValue | undefined>(undefined);

const INITIAL_GATE: TimeGateResult = {
  allowed: true,
  reason: 'no_windows_defined',
  nextWindowStart: null,
  group: null,
  usedMinutes: 0,
  dailyLimitMinutes: 0,
};

/**
 * TimeGateProvider — MỘT nguồn dữ liệu DUY NHẤT cho phần quản lý giờ xem (đặt ở main.tsx, bọc
 * toàn app).
 *
 * Trước đây mỗi nơi cần biết giờ xem tự tải riêng 1 bộ: khung app (Layout — màn hình chặn),
 * huy hiệu đếm ngược trong trình phát (WatchCountdownBadge), bộ đếm nghỉ giải lao, trang Bố mẹ...
 * Lúc đang phát video có tới 2–4 bộ chạy song song, MỖI BỘ tự hỏi máy chủ "hôm nay xem bao
 * nhiêu phút rồi" 30 giây/lần — tốn mạng/pin gấp mấy lần, và các bộ có thể lệch nhau vài phút
 * (huy hiệu nói còn 3 phút, màn hình chặn đã bật). Giờ tất cả đọc chung 1 bộ ở đây: chỉ 1 lượt
 * hỏi mỗi 30 giây, mọi nơi luôn thấy cùng 1 con số.
 *
 * Bố mẹ sửa giờ xem ở Khu vực Bố mẹ cũng đi qua đây (saveGroup/addGroup/deleteGroup) → áp
 * dụng NGAY cho chính thiết bị đó, không cần tắt app mở lại như trước.
 */
export function TimeGateProvider({ children }: { children: ReactNode }) {
  const { profiles } = useProfileContext();
  const rules = useTimeRules();
  const { groups, loading: rulesLoading, error: rulesError, refresh: refreshRules } = rules;

  // Chỉ cộng giờ xem của CÁC BÉ TRONG GIA ĐÌNH NÀY (xem useDailyWatchUsage).
  const profileIds = useMemo(() => profiles.map((p) => p.id), [profiles]);
  const { usedMinutes, loading: usageLoading, refresh: refreshUsage } = useDailyWatchUsage(profileIds);

  // Thiết bị vừa "thiết lập lần đầu"/ghép sang gia đình khác (danh sách hồ sơ đổi theo) → tải
  // lại cấu hình giờ của đúng gia đình mới. Lần mở app bình thường thì useTimeRules đã tự tải
  // 1 lần rồi — nhớ gia đình đã tải để không tải trùng.
  const rulesFamilyRef = useRef(getFamilyId());
  const profilesKey = profileIds.join(',');
  useEffect(() => {
    const familyId = getFamilyId();
    if (familyId === rulesFamilyRef.current) return;
    rulesFamilyRef.current = familyId;
    refreshRules();
  }, [profilesKey, refreshRules]);

  // Không tải được cấu hình giờ xem → tự thử lại khi có mạng/mở lại màn hình (xem useAutoRetry).
  useAutoRetry(rulesError, refreshRules);

  const [gate, setGate] = useState<TimeGateResult>(INITIAL_GATE);
  useEffect(() => {
    if (rulesLoading || usageLoading) return;
    // Không tải được cấu hình giờ xem (mất mạng) VÀ máy chưa từng lưu bản nào → KHÔNG biết giờ
    // giấc thật, đừng chặn oan bé bằng "Chưa đến giờ xem" (trước đây bị chặn oan như vậy, kể cả
    // lúc nghe lại bài đã tải xuống khi không có mạng). Có mạng lại sẽ tự tải và áp dụng đúng.
    if (rulesError) {
      setGate(INITIAL_GATE);
      return;
    }
    const evaluate = () => setGate(checkTimeGate(groups, usedMinutes));
    evaluate();
    const interval = setInterval(evaluate, 30_000);
    return () => clearInterval(interval);
  }, [groups, rulesLoading, rulesError, usedMinutes, usageLoading]);

  const value = useMemo<TimeGateContextValue>(
    () => ({
      groups,
      rulesLoading,
      refreshRules,
      saveGroup: rules.saveGroup,
      addGroup: rules.addGroup,
      deleteGroup: rules.deleteGroup,
      gate,
      refreshUsage,
    }),
    // saveGroup/addGroup/deleteGroup tạo lại mỗi lần vẽ nhưng luôn làm đúng 1 việc — không cần
    // làm mới cả object chỉ vì chúng.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, rulesLoading, refreshRules, gate, refreshUsage]
  );

  return <TimeGateContext.Provider value={value}>{children}</TimeGateContext.Provider>;
}

export function useTimeGateContext(): TimeGateContextValue {
  const ctx = useContext(TimeGateContext);
  if (!ctx) throw new Error('useTimeGateContext phải được dùng bên trong <TimeGateProvider>');
  return ctx;
}
