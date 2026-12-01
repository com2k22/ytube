/**
 * memoryCache — "nhớ tạm" dữ liệu vừa tải trong SUỐT LẦN MỞ APP này (chỉ trong bộ nhớ, tắt app
 * là mất, không lưu xuống máy).
 *
 * Dùng cho kiểu "hiện ngay bản đã có, đồng thời lặng lẽ tải bản mới" (stale-while-revalidate):
 * trước đây MỖI LẦN quay về Trang chủ (vd xem xong 1 video bấm Quay lại), app tải lại TỪ ĐẦU
 * whitelist + tiến độ xem + "Bé thích" + nhãn rồi mới hiện nội dung — với máy chủ ở Nhật, bé
 * phải nhìn chữ "Đang tải nội dung..." mỗi lần. Giờ quay lại là thấy nội dung NGAY (bản vừa
 * xem lúc nãy), bản mới nhất vẫn được tải ngầm và tự thay vào nếu có gì thay đổi.
 *
 * Cố ý CHỈ giữ trong bộ nhớ (không lưu localStorage): mở app lần đầu luôn lấy đúng dữ liệu mới
 * nhất từ máy chủ — bố mẹ vừa xoá/ẩn nội dung nào thì không có chuyện lần mở app sau vẫn thấy
 * lại nội dung đó dù chỉ thoáng qua.
 */
const store = new Map<string, unknown>();

export function readMemoryCache<T>(key: string | null | undefined): T | undefined {
  if (!key) return undefined;
  return store.get(key) as T | undefined;
}

export function writeMemoryCache<T>(key: string | null | undefined, value: T): void {
  if (!key) return;
  store.set(key, value);
}

/** Xoá mọi bản nhớ có khoá bắt đầu bằng `prefix` — dùng khi dữ liệu vừa bị SỬA (thêm/xoá nội
    dung...) để không nơi nào còn hiện bản cũ, kể cả chỉ thoáng qua. */
export function clearMemoryCacheByPrefix(prefix: string): void {
  Array.from(store.keys()).forEach((key) => {
    if (key.indexOf(prefix) === 0) store.delete(key);
  });
}

/** Sửa 1 phần dữ liệu đã nhớ (vd vừa lưu tiến độ xem/bấm tim) — chưa có gì thì bỏ qua. */
export function updateMemoryCache<T>(key: string | null | undefined, update: (prev: T) => T): void {
  if (!key || !store.has(key)) return;
  store.set(key, update(store.get(key) as T));
}
