import { useTimeGateContext } from '@/context/TimeGateContext';

/**
 * useTimeGate — BÂY GIỜ có được xem hay không, dựa trên cấu hình ở trang "Bố mẹ": đúng khung
 * giờ chưa, và đã dùng hết tổng thời gian của hôm nay chưa. Cấu hình này dùng CHUNG cho cả 2 bé.
 *
 * Layout dùng kết quả này để bật màn hình chặn tương ứng:
 *  - reason 'daily_limit'  → "Đã hết thời gian xem hôm nay"
 *  - các trường hợp còn lại → "Chưa đến giờ xem TV"
 *
 * Giờ chỉ ĐỌC từ TimeGateProvider (src/context/TimeGateContext.tsx) — 1 bộ tính toán dùng
 * chung cho cả app, thay vì mỗi nơi gọi hook này lại tự tải + tự tính riêng 1 bộ như trước
 * (xem lý do ở TimeGateProvider). Cách dùng giữ NGUYÊN như cũ.
 */
export function useTimeGate() {
  const { gate, refreshUsage } = useTimeGateContext();
  return { ...gate, refreshUsage };
}
