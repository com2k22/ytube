import { useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { getFamilyId } from '@/lib/familyId';

export type PinCheckResult = 'ok' | 'wrong' | 'locked';
export type PinChangeResult = 'ok' | 'wrong' | 'locked' | 'invalid' | 'error';

/** Lỗi "chưa có hàm này trên máy chủ" — tức là chưa chạy supabase/024_family_pin.sql. */
function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '');
}

/**
 * useParentalPin — kiểm tra / đổi mã PIN phụ huynh qua các hàm bảo mật trong Supabase. PIN thật
 * KHÔNG bao giờ được gửi về thiết bị hay lưu ở localStorage — chỉ có kết quả đúng/sai.
 *
 * Từ v1.3.1 MỖI GIA ĐÌNH 1 PIN RIÊNG (supabase/024_family_pin.sql): thiết bị cho máy chủ biết
 * mình thuộc gia đình nào (mã gia đình lưu sẵn lúc ghép thiết bị), máy chủ so với PIN của đúng
 * gia đình đó. Nhập sai 8 lần trong 15 phút thì tạm khoá 5 phút (chống dò mã).
 *
 * Phòng hờ: máy chủ CHƯA chạy file 024 thì tự dùng lại cách cũ (PIN dùng chung) — app không bao
 * giờ bị kẹt không nhập được PIN chỉ vì thứ tự cập nhật.
 */
export function useParentalPin() {
  const [verifying, setVerifying] = useState(false);

  const checkPin = async (pin: string): Promise<PinCheckResult> => {
    setVerifying(true);
    try {
      const { data, error } = await supabase.rpc('check_family_pin', { p_family_id: getFamilyId(), input_pin: pin });
      if (!error) return data === 'ok' || data === 'locked' ? data : 'wrong';
      if (!isMissingFunction(error)) {
        console.error('[Ytube] Lỗi kiểm tra PIN:', error.message);
        return 'wrong';
      }
      const old = await supabase.rpc('verify_parent_pin', { input_pin: pin });
      if (old.error) console.error('[Ytube] Lỗi kiểm tra PIN:', old.error.message);
      return old.data ? 'ok' : 'wrong';
    } finally {
      setVerifying(false);
    }
  };

  /** Giữ lại cho nơi chỉ cần đúng/sai. */
  const verifyPin = async (pin: string): Promise<boolean> => (await checkPin(pin)) === 'ok';

  const changePin = async (oldPin: string, newPin: string): Promise<PinChangeResult> => {
    const { data, error } = await supabase.rpc('change_family_pin', { old_pin: oldPin, new_pin: newPin });
    if (!error) {
      return data === 'ok' || data === 'wrong' || data === 'locked' || data === 'invalid' ? data : 'error';
    }
    if (!isMissingFunction(error)) {
      console.error('[Ytube] Lỗi đổi PIN:', error.message);
      return 'error';
    }
    const old = await supabase.rpc('set_parent_pin', { old_pin: oldPin, new_pin: newPin });
    if (old.error) {
      console.error('[Ytube] Lỗi đổi PIN:', old.error.message);
      return 'error';
    }
    return old.data ? 'ok' : 'wrong';
  };

  return { checkPin, verifyPin, changePin, verifying };
}
