import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '@/lib/errorReporter';

/** Mốc thời gian (mili-giây) lần gần nhất app TỰ tải lại vì gặp lỗi — lưu ở sessionStorage
    (mất khi tắt app) để chặn vòng lặp "lỗi → tải lại → lại lỗi → tải lại..." vô tận. */
const LAST_RELOAD_KEY = 'ytube.lastCrashReloadAt';
/** Đợi bao lâu rồi tự tải lại — đủ để bé/bố mẹ kịp đọc dòng thông báo, không quá lâu. */
const AUTO_RELOAD_DELAY_MS = 3000;
/** Vừa tự tải lại trong vòng 1 phút mà lại lỗi tiếp → thôi tự tải, chờ người bấm nút. */
const RELOAD_LOOP_GUARD_MS = 60_000;

interface State {
  hasError: boolean;
  /** true = sẽ tự tải lại sau vài giây; false = đã tự tải lại gần đây rồi, chờ người bấm. */
  autoReloading: boolean;
}

/**
 * AppErrorBoundary — "lưới an toàn" bọc ngoài TOÀN BỘ app (xem main.tsx).
 *
 * Trước đây app KHÔNG có lưới này: chỉ cần 1 lỗi nhỏ ở bất kỳ màn hình nào lúc vẽ giao diện
 * (dữ liệu lạ từ YouTube/Supabase, 1 trường hợp code chưa lường trước...) là React gỡ bỏ SẠCH
 * toàn bộ giao diện — màn hình đen thui, TV đứng im, bé không biết làm gì, phải tắt hẳn app
 * mở lại (đã từng gặp đúng lỗi này, xem chú thích ở useWatchSession.ts).
 *
 * Giờ: hiện 1 màn hình thân thiện "Có trục trặc nhỏ — đang mở lại...", rồi TỰ tải lại app sau
 * 3 giây — đa số lỗi kiểu này tải lại là hết. Cũng tự xử lý luôn trường hợp vừa deploy bản mới
 * mà app đang mở dở còn đòi file của bản cũ (Khu vực Bố mẹ giờ tải riêng, xem App.tsx) — tải lại
 * là lấy đúng bản mới. Có chặn vòng lặp: lỡ tải lại xong vẫn lỗi ngay thì dừng tự tải, chỉ hiện
 * nút bấm để không quay vòng mãi.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, autoReloading: false };
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Ytube] Lỗi giao diện — app sẽ tự mở lại:', error, info.componentStack);
    // Ghi lại cho bố mẹ xem ở mục "Sự cố gần đây" (gửi ngay, trước khi app tự mở lại 3 giây sau).
    reportError('crash', error?.message || String(error), [error?.stack, info.componentStack].filter(Boolean).join('\n'));
    let lastReloadAt = 0;
    try {
      lastReloadAt = Number(sessionStorage.getItem(LAST_RELOAD_KEY) ?? 0) || 0;
    } catch {
      /* trình duyệt chặn sessionStorage — coi như chưa từng tự tải lại */
    }
    if (Date.now() - lastReloadAt > RELOAD_LOOP_GUARD_MS) {
      this.setState({ autoReloading: true });
      this.reloadTimer = setTimeout(this.reload, AUTO_RELOAD_DELAY_MS);
    }
  }

  componentWillUnmount() {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
  }

  private markReload() {
    try {
      sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()));
    } catch {
      /* bỏ qua */
    }
  }

  private reload = () => {
    this.markReload();
    window.location.reload();
  };

  /** Về hẳn Trang chủ — phòng khi chính trang đang mở (vd 1 video có dữ liệu lạ) là nơi gây lỗi. */
  private goHome = () => {
    this.markReload();
    if (window.location.protocol === 'file:') {
      window.location.hash = '#/';
      window.location.reload();
    } else {
      window.location.href = '/';
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const buttonStyle = {
      padding: '14px 26px',
      borderRadius: 14,
      border: 'none',
      fontSize: 18,
      fontWeight: 700,
      cursor: 'pointer',
    } as const;
    return (
      <div
        role="alert"
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 18,
          padding: 24,
          textAlign: 'center',
          background: '#0e0f13',
          color: '#f4f4f6',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        }}
      >
        <div style={{ fontSize: 56 }} aria-hidden="true">
          🛠️
        </div>
        <div style={{ fontSize: 24, fontWeight: 800 }}>Có trục trặc nhỏ</div>
        <div style={{ fontSize: 17, opacity: 0.8, maxWidth: 460, lineHeight: 1.5 }}>
          {this.state.autoReloading
            ? 'App đang tự mở lại, đợi một chút nhé...'
            : 'Bấm nút bên dưới để mở lại app nhé.'}
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          {/* autoFocus: trên TV, nút này được chọn sẵn — bấm OK trên điều khiển là mở lại được. */}
          <button type="button" autoFocus onClick={this.reload} style={{ ...buttonStyle, background: '#ff4d6d', color: '#fff' }}>
            Mở lại ngay
          </button>
          <button
            type="button"
            onClick={this.goHome}
            style={{ ...buttonStyle, background: 'rgba(255,255,255,0.12)', color: '#f4f4f6' }}
          >
            Về Trang chủ
          </button>
        </div>
      </div>
    );
  }
}
