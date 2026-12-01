import { useEffect, useRef } from 'react';

/**
 * useAutoRetry — trong lúc 1 lệnh tải dữ liệu đang ở trạng thái LỖI (`active = true`), tự gọi
 * lại `retry` khi: (1) thiết bị vừa có mạng trở lại (sự kiện 'online'), (2) bé/bố mẹ vừa mở lại
 * màn hình/quay lại app, (3) cứ mỗi `intervalMs` (mặc định 15 giây) trong lúc màn hình đang mở.
 *
 * Bổ sung cho cơ chế tự thử lại có sẵn của thư viện Supabase (thử lại vài lần NGAY LÚC ĐÓ, trong
 * khoảng chục giây): mất mạng lâu hơn (Wi-Fi chập chờn cả phút) thì hook này lo phần "khi nào
 * mạng ổn thì tự hiện lại nội dung", không ai phải tắt app mở lại. Hết lỗi (`active = false`)
 * là tự thôi, không chạy ngầm.
 */
export function useAutoRetry(active: boolean, retry: () => void, intervalMs = 15_000) {
  // Luôn gọi đúng hàm retry MỚI NHẤT (hàm có thể được tạo lại mỗi lần vẽ) mà không phải gỡ/gắn
  // lại các bộ lắng nghe mỗi lần vẽ.
  const retryRef = useRef(retry);
  retryRef.current = retry;

  useEffect(() => {
    if (!active) return;
    const run = () => retryRef.current();
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, intervalMs);
    return () => {
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [active, intervalMs]);
}
