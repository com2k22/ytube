import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { getFamilyId } from '@/lib/familyId';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import type { Profile } from '@/types';

interface ProfileContextValue {
  profiles: Profile[];
  activeProfile: Profile | null;
  loading: boolean;
  /** true = tải danh sách hồ sơ THẤT BẠI (thường do mất mạng lúc mở app) — đang tự thử lại
      ngầm (xem useAutoRetry bên dưới). Trang chủ dùng cờ này để hiện đúng thông báo "chưa kết
      nối được" thay vì màn hình trống trơn không lời giải thích. */
  error: boolean;
  switchProfile: (profileId: string) => void;
  refreshProfiles: () => Promise<void>;
}

const ProfileContext = createContext<ProfileContextValue | undefined>(undefined);

const ACTIVE_PROFILE_STORAGE_KEY = 'ytube.activeProfileId';

export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(
    () => localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY)
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const refreshProfiles = async () => {
    // Đang ở trạng thái lỗi (thử lại ngầm) thì không bật lại "đang tải" — tránh màn hình nhấp
    // nháy qua lại giữa "đang tải" và "chưa kết nối được" mỗi lần thử lại.
    if (!error) setLoading(true);
    // Chỉ lấy hồ sơ của ĐÚNG gia đình mà thiết bị này đã "thiết lập lần đầu" (xem
    // src/lib/familyId.ts + supabase/013_multi_family.sql) — nhiều gia đình khác nhau cùng
    // dùng chung app thì không được thấy hồ sơ của nhau. Chưa thiết lập (familyId rỗng, vd
    // đang ở màn "Thiết lập lần đầu") thì trả về danh sách rỗng, không gọi Supabase.
    const familyId = getFamilyId();
    if (!familyId) {
      setProfiles([]);
      setLoading(false);
      return;
    }
    // (Thư viện Supabase tự thử lại vài lần ngay khi lỗi mạng; vẫn hỏng thì báo `error` để Trang
    // chủ hiện đúng "chưa kết nối được" và useAutoRetry bên dưới tiếp tục thử lại ngầm — trước
    // đây hỏng là Trang chủ trống trơn tới khi tắt app mở lại.)
    const { data, error: loadError } = await supabase.from('profiles').select('*').eq('family_id', familyId).order('created_at');
    if (loadError) {
      console.error('[Ytube] Không tải được danh sách hồ sơ:', loadError.message);
      setError(true);
      setLoading(false);
      return;
    }
    setError(false);
    setProfiles(data ?? []);
    if (!activeProfileId && data && data.length > 0) {
      setActiveProfileId(data[0].id);
    }
    setLoading(false);
  };

  useEffect(() => {
    refreshProfiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vẫn lỗi sau vài lần thử ngay lúc đầu → tiếp tục tự thử lại khi có mạng trở lại/mở lại màn
  // hình/mỗi 15 giây, tới khi được thì thôi (xem useAutoRetry).
  useAutoRetry(error, refreshProfiles);

  const switchProfile = (profileId: string) => {
    setActiveProfileId(profileId);
    localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profileId);
  };

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? null;

  return (
    <ProfileContext.Provider value={{ profiles, activeProfile, loading, error, switchProfile, refreshProfiles }}>
      {children}
    </ProfileContext.Provider>
  );
}

export function useProfileContext() {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error('useProfileContext phải được dùng bên trong <ProfileProvider>');
  return ctx;
}
