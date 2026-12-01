import { supabase } from '@/lib/supabaseClient';
import { getFamilyId } from '@/lib/familyId';
import { getOrCreateDeviceId, guessDeviceLabel } from '@/lib/deviceId';
import { APP_VERSION } from '@/version';

/**
 * errorReporter — GHI LỖI THIẾT BỊ (v1.3.0) vào bảng client_errors trên máy chủ, để Khu vực Bố
 * mẹ có mục "Sự cố gần đây" (xem RecentIssuesCard.tsx): biết TV/iPad nào hay gặp lỗi, lỗi gì,
 * lúc nào — không phải chờ bé kêu mới biết.
 *
 * Ghi gì: (1) app tự mở lại vì lỗi giao diện (AppErrorBoundary — loại 'crash'), (2) lỗi code
 * không ai bắt (loại 'error'), (3) video/audio không phát được (loại 'video').
 *
 * Cố ý TIẾT KIỆM: cùng 1 lỗi chỉ ghi 1 lần mỗi 10 phút, mỗi lần mở app ghi tối đa 15 lỗi; bỏ qua
 * lỗi lúc đang mất mạng (chắc chắn không gửi được, và "mất mạng" bố mẹ tự biết rồi) cùng vài lỗi
 * vô hại quen thuộc của trình duyệt. Gửi lỗi mà lỗi thì thôi — không bao giờ làm phiền bé.
 */

export type ErrorKind = 'crash' | 'error' | 'video';

const DEDUPE_MS = 10 * 60_000;
const MAX_PER_SESSION = 15;
const recent = new Map<string, number>();
let sentThisSession = 0;

/** Lỗi vô hại/không sửa được từ phía app — bỏ qua. */
const IGNORED = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i, // lỗi từ script khác nguồn (YouTube) — trình duyệt giấu hết chi tiết
  /AbortError/i,
  /The play\(\) request was interrupted/i,
  /NotAllowedError/i, // trình duyệt chặn tự phát — app đã có cách xử lý riêng
];

function clip(text: string | null | undefined, max: number): string | null {
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function reportError(kind: ErrorKind, message: string, detail?: string | null): void {
  try {
    const msg = (message || 'Lỗi không rõ').trim();
    if (IGNORED.some((re) => re.test(msg))) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (sentThisSession >= MAX_PER_SESSION) return;
    const key = `${kind}|${msg}`;
    const now = Date.now();
    const last = recent.get(key);
    if (last && now - last < DEDUPE_MS) return;
    recent.set(key, now);
    sentThisSession += 1;

    const row = {
      family_id: getFamilyId(),
      device_id: clip(getOrCreateDeviceId(), 100),
      device_label: clip(guessDeviceLabel(), 100),
      kind,
      message: clip(msg, 500) ?? 'Lỗi không rõ',
      detail: clip(detail ?? null, 4000),
      page: clip(`${window.location.pathname}${window.location.search}`, 500),
      user_agent: clip(navigator.userAgent, 400),
      app_version: APP_VERSION,
    };
    supabase
      .from('client_errors')
      .insert(row)
      .then(({ error }) => {
        if (error) console.warn('[Ytube] Không ghi được lỗi thiết bị:', error.message);
      });
  } catch {
    /* ghi lỗi mà cũng lỗi thì thôi — không bao giờ làm hỏng app vì chuyện này */
  }
}

let installed = false;

/** Bắt mọi lỗi code "không ai bắt" trên toàn app — gọi 1 lần ở main.tsx. */
export function installGlobalErrorReporting(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e: ErrorEvent) => {
    // Lỗi tải ảnh/script (không phải lỗi code) cũng bắn sự kiện 'error' nhưng không có message.
    if (!e.message) return;
    const where = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : '';
    reportError('error', e.message, [where, e.error?.stack].filter(Boolean).join('\n'));
  });
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
    const reason = e.reason as { message?: string; stack?: string } | string | undefined;
    const message = typeof reason === 'string' ? reason : reason?.message ?? 'Lỗi không rõ (promise)';
    reportError('error', message, typeof reason === 'object' ? reason?.stack ?? null : null);
  });
}
