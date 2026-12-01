/**
 * Thông báo "chưa kết nối được máy chủ" — hiện khi tải dữ liệu THẤT BẠI (mất mạng/Wi-Fi chập
 * chờn lúc mở app). Trước đây trường hợp này hoặc hiện màn hình trống trơn, hoặc báo NHẦM
 * "Chưa có nội dung nào trong whitelist" — bố mẹ dễ tưởng mất hết nội dung. App vẫn đang tự
 * thử lại ngầm (xem useAutoRetry), có mạng lại là nội dung tự hiện, không cần tắt app.
 */
export function ConnectionProblemNote() {
  return (
    <p style={{ opacity: 0.8, maxWidth: 520, lineHeight: 1.5 }}>
      📶 Chưa kết nối được máy chủ — app đang tự thử lại. Kiểm tra giúp Wi-Fi/mạng nhé, có mạng lại là nội dung
      tự hiện ra.
    </p>
  );
}
