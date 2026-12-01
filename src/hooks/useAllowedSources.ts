import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { getFamilyId } from '@/lib/familyId';
import { withProxiedThumbnails } from '@/lib/googleDrive';
import { clearMemoryCacheByPrefix, readMemoryCache, writeMemoryCache } from '@/lib/memoryCache';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import type { AllowedSource, CustomPlaylistItem, SourceType } from '@/types';

/**
 * Đọc & thêm nguồn nội dung (playlist / kênh / video lẻ / link trực tiếp).
 *
 * `scope` quyết định lấy dữ liệu gì:
 * - 1 profile id thật (uuid) → nội dung riêng của bé đó CỘNG nội dung dùng chung
 *   (profile_id = NULL) — dùng ở Trang chủ.
 * - 'all' → TOÀN BỘ nội dung của cả nhà (không lọc theo bé) — dùng ở tab
 *   "Thêm nội dung" trong khu Bố mẹ, để phụ huynh thấy/sửa/xoá mọi thứ 1 chỗ.
 * - null → chưa sẵn sàng (chưa chọn hồ sơ), trả về danh sách rỗng.
 */
/** Khoá "nhớ tạm" (xem src/lib/memoryCache.ts) — theo ĐÚNG gia đình + phạm vi đang xem. */
function cacheKeyOf(scope: string | null): string | null {
  const familyId = getFamilyId();
  return scope && familyId ? `allowed_sources:${familyId}:${scope}` : null;
}

/**
 * Bố mẹ vừa thêm/sửa/xoá nội dung → xoá SẠCH mọi bản nhớ tạm whitelist của gia đình (của từng bé
 * lẫn bản "tất cả"), không riêng bản đang dùng ở Khu vực Bố mẹ. Thiếu bước này thì quay sang
 * Trang chủ vẫn thấy thoáng qua nội dung VỪA BỊ XOÁ (lỡ mạng lỗi thì thấy luôn tới lúc tải lại
 * được) — với app cho trẻ em thì không được phép.
 */
function invalidateFamilySources() {
  const familyId = getFamilyId();
  if (familyId) clearMemoryCacheByPrefix(`allowed_sources:${familyId}:`);
}

export function useAllowedSources(scope: string | 'all' | null) {
  // Có sẵn bản "nhớ tạm" từ lần xem trước (vd vừa từ trình phát quay về Trang chủ) → hiện NGAY,
  // không phải chờ "Đang tải nội dung..." — bản mới nhất vẫn được tải ngầm ở refresh() bên dưới.
  const [sources, setSources] = useState<AllowedSource[]>(
    () => readMemoryCache<AllowedSource[]>(cacheKeyOf(scope)) ?? []
  );
  const [loading, setLoading] = useState(() => !readMemoryCache(cacheKeyOf(scope)));
  /** true = tải THẤT BẠI (thường do mất mạng) và CHƯA có bản nhớ tạm nào để hiện — Trang chủ
      dùng cờ này để báo đúng "chưa kết nối được, đang thử lại" thay vì báo nhầm "chưa có nội
      dung nào trong whitelist" như trước. */
  const [error, setError] = useState(false);
  // Số thứ tự lượt tải — chỉ nhận kết quả của lượt MỚI NHẤT (lỡ đổi bé/phạm vi liên tục, lượt
  // cũ về muộn hơn lượt mới thì không được đè lên).
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!scope) {
      setSources([]);
      setLoading(false);
      setError(false);
      return;
    }
    const familyId = getFamilyId();
    if (!familyId) {
      // Chưa "thiết lập lần đầu" (xem src/lib/familyId.ts) → chưa biết lấy của gia đình
      // nào, trả về rỗng thay vì lỡ lấy lẫn của gia đình khác.
      setSources([]);
      setLoading(false);
      setError(false);
      return;
    }
    const cacheKey = cacheKeyOf(scope);
    const cached = readMemoryCache<AllowedSource[]>(cacheKey);
    if (cached) {
      setSources(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    let query = supabase
      .from('allowed_sources')
      .select('*')
      .eq('family_id', familyId)
      .order('created_at', { ascending: false });
    if (scope !== 'all') {
      query = query.or(`profile_id.eq.${scope},profile_id.is.null`);
    }
    const { data, error: loadError } = await query;
    if (requestId !== requestIdRef.current) return;
    if (loadError) {
      console.error('[Ytube] Không tải được whitelist:', loadError.message);
      // Đang có bản nhớ tạm để hiện thì không coi là lỗi (bé vẫn xem được bình thường).
      setError(!cached);
      setLoading(false);
      return;
    }
    // withProxiedThumbnails: ảnh bìa Google Drive (nếu có) đi qua trạm trung chuyển giống hệt
    // file media lúc phát — không thì ảnh vẫn gọi thẳng bằng API key ẩn danh từ máy bé, dễ bị
    // Google tạm chặn dù audio/video đã phát ổn qua trạm trung chuyển (xem googleDrive.ts).
    const next = (data ?? []).map(withProxiedThumbnails);
    writeMemoryCache(cacheKey, next);
    setSources(next);
    setError(false);
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Vẫn lỗi sau vài lần thử ngay lúc đầu → tự thử lại khi có mạng trở lại/mở lại màn hình.
  useAutoRetry(error, refresh);

  const addSource = async (input: {
    /** null = dùng chung cho cả 2 bé. */
    profileId: string | null;
    type: SourceType;
    title: string;
    url: string;
    thumbnail?: string | null;
    /** Chỉ cần khi type = 'custom_playlist'. */
    items?: CustomPlaylistItem[];
    /** id các nhãn đã gán (xem useContentLabels.ts) — bỏ trống = chưa gán nhãn nào. */
    labelIds?: string[];
  }) => {
    const { error } = await supabase.from('allowed_sources').insert({
      profile_id: input.profileId,
      type: input.type,
      title: input.title,
      url: input.url,
      thumbnail: input.thumbnail ?? null,
      items: input.items ?? [],
      label_ids: input.labelIds ?? [],
    });
    if (error) {
      console.error('[Ytube] Không thêm được nguồn:', error.message);
      return false;
    }
    invalidateFamilySources();
    await refresh();
    return true;
  };

  const removeSource = async (id: string) => {
    const { error } = await supabase.from('allowed_sources').delete().eq('id', id);
    if (error) {
      console.error('[Ytube] Không xoá được nguồn:', error.message);
      return false;
    }
    invalidateFamilySources();
    await refresh();
    return true;
  };

  const updateSource = async (
    id: string,
    input: {
      profileId: string | null;
      type: SourceType;
      title: string;
      url: string;
      thumbnail?: string | null;
      /** Chỉ cần khi type = 'custom_playlist'. */
      items?: CustomPlaylistItem[];
      /** id các nhãn đã gán (xem useContentLabels.ts) — bỏ trống = xoá hết nhãn đang gán. */
      labelIds?: string[];
    }
  ) => {
    const { error } = await supabase
      .from('allowed_sources')
      .update({
        profile_id: input.profileId,
        type: input.type,
        title: input.title,
        url: input.url,
        thumbnail: input.thumbnail ?? null,
        items: input.items ?? [],
        label_ids: input.labelIds ?? [],
      })
      .eq('id', id);
    if (error) {
      console.error('[Ytube] Không sửa được nguồn:', error.message);
      return false;
    }
    invalidateFamilySources();
    await refresh();
    return true;
  };

  return { sources, loading, error, addSource, updateSource, removeSource, refresh };
}
