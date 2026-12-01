import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { getFamilyId } from '@/lib/familyId';
import type { TimeRuleGroup } from '@/types';

/**
 * Lưu lại trên máy bản cấu hình giờ xem tải thành công gần nhất (theo từng gia đình).
 *
 * LỖI ĐÃ SỬA: trước đây lỡ không tải được cấu hình (mất mạng, Wi-Fi chập chờn lúc mở app)
 * thì app coi như "không có nhóm ngày nào" → bật màn hình "Chưa đến giờ xem TV!" — bé bị
 * chặn oan, và trên điện thoại thì nghe lại các bài ĐÃ TẢI XUỐNG lúc không có mạng (đi xe,
 * máy bay...) cũng bị chặn luôn. Giờ dùng bản đã lưu (đúng giờ giấc bố mẹ đặt lần gần nhất);
 * chưa từng có bản nào thì không chặn (xem TimeGateProvider).
 */
const storageKeyOf = (familyId: string) => `ytube.timeRules.${familyId}`;

function readSaved(): TimeRuleGroup[] | null {
  const familyId = getFamilyId();
  if (!familyId) return null;
  try {
    const raw = localStorage.getItem(storageKeyOf(familyId));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? (parsed as TimeRuleGroup[]) : null;
  } catch {
    return null;
  }
}

function writeSaved(familyId: string, groups: TimeRuleGroup[]) {
  try {
    localStorage.setItem(storageKeyOf(familyId), JSON.stringify(groups));
  } catch {
    /* bộ nhớ đầy/bị chặn — bỏ qua, lần sau vẫn tải từ máy chủ như thường */
  }
}

/**
 * Đọc & chỉnh sửa các "nhóm ngày" quản lý thời gian xem.
 *
 * Từ bản này, cấu hình giờ xem là DÙNG CHUNG cho cả 2 bé — không còn chia riêng từng hồ
 * sơ nữa. Quy ước trong cơ sở dữ liệu: những dòng có profile_id để TRỐNG (null) là cấu
 * hình chung. Xem supabase/006_shared_time_rules.sql để chuyển dữ liệu cũ sang kiểu này.
 */
export function useTimeRules() {
  // Có bản đã lưu trên máy → dùng ngay từ đầu (màn hình chặn/được xem đúng ngay khi mở app,
  // không phải chờ máy chủ), đồng thời vẫn tải bản mới nhất ở refresh() bên dưới.
  const [groups, setGroups] = useState<TimeRuleGroup[]>(() => readSaved() ?? []);
  const [loading, setLoading] = useState(() => readSaved() === null);
  /** true = tải thất bại VÀ không có bản đã lưu nào — không biết giờ giấc thật (xem trên). */
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    const familyId = getFamilyId();
    if (!familyId) {
      setGroups([]);
      setLoading(false);
      setError(false);
      return;
    }
    // Bản đã lưu CHỈ dùng làm giá trị ban đầu (đã nạp sẵn lúc khởi tạo ở trên) — KHÔNG nạp lại
    // ở mỗi lần tải, kẻo vừa bấm Lưu ở Khu vực Bố mẹ thì form nhảy về giá trị cũ một nhịp.
    const saved = readSaved();
    if (saved) setLoading(false);
    else setLoading(true);
    const { data, error: loadError } = await supabase
      .from('time_rule_groups')
      .select('*')
      .eq('family_id', familyId)
      .is('profile_id', null)
      .order('created_at');
    if (loadError) {
      console.error('[Ytube] Không tải được cấu hình giờ xem:', loadError.message);
      setError(!saved);
      setLoading(false);
      return;
    }
    writeSaved(familyId, data ?? []);
    setGroups(data ?? []);
    setError(false);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const saveGroup = async (group: TimeRuleGroup) => {
    const { id, ...rest } = group;
    const { error } = await supabase
      .from('time_rule_groups')
      .update({ ...rest, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) console.error('[Ytube] Không lưu được nhóm ngày:', error.message);
    return !error;
  };

  const addGroup = async () => {
    const { error } = await supabase.from('time_rule_groups').insert({
      profile_id: null,
      days: [],
      daily_minutes: 60,
      session_minutes: 20,
      windows: [{ start: '08:00', end: '09:00' }],
    });
    if (error) console.error('[Ytube] Không thêm được nhóm ngày:', error.message);
    else await refresh();
    return !error;
  };

  const deleteGroup = async (id: string) => {
    const { error } = await supabase.from('time_rule_groups').delete().eq('id', id);
    if (error) console.error('[Ytube] Không xoá được nhóm ngày:', error.message);
    else await refresh();
    return !error;
  };

  return { groups, loading, error, refresh, saveGroup, addGroup, deleteGroup };
}
