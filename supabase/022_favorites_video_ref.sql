-- =====================================================================
-- Ytube (Mina & Cốm) — Phần 22: "Yêu thích" phân biệt TỪNG TẬP trong playlist
-- =====================================================================
-- Cách dùng: chạy SAU 021_favorites.sql. An toàn để chạy lại nhiều lần.
--
-- BỐI CẢNH: bảng favorites (021) trước đây chỉ lưu (profile_id, source_id) — với 1 video/
-- audio đứng RIÊNG LẺ thì source_id đã đủ xác định (mỗi dòng whitelist là đúng 1 nội dung),
-- nhưng với 1 TẬP nằm TRONG 1 playlist (youtube_playlist/custom_playlist) thì MỌI tập trong
-- cùng playlist đó dùng CHUNG đúng 1 source_id (dòng whitelist của CẢ playlist, không có
-- dòng riêng cho từng tập) — nên trước đây bấm thích 1 tập sẽ khiến MỌI tập khác cùng
-- playlist cũng tự hiện "đã thích" theo, không phân biệt được tập nào với tập nào.
--
-- CÁCH SỬA: thêm cột `video_ref` — GIỐNG HỆT cách bảng watch_progress (016/xem
-- supabase/002_time_management.sql hoặc file tạo watch_progress gốc) đã dùng để phân biệt
-- "tiến độ xem tới đâu" theo TỪNG TẬP: với YouTube là videoId, với link trực tiếp (Google
-- Drive/Dropbox...) là chính url đó (xem currentKey trong usePlayerEngine.ts — CÙNG giá trị
-- này được dùng để lưu tiến độ xem VÀ để đánh dấu thích, cho đồng bộ). Video/audio đứng riêng
-- lẻ vẫn có video_ref bình thường (chính là videoId/url của nó) — không ảnh hưởng gì, chỉ dư
-- ra 1 cột thêm chính xác chứ không đổi hành vi.
--
-- Khoá duy nhất đổi từ (profile_id, source_id) sang (profile_id, source_id, video_ref) — 1 hồ
-- sơ vẫn chỉ thích đúng 1 tập/1 video đúng 1 lần, nhưng nhiều tập KHÁC NHAU trong CÙNG 1
-- playlist giờ thích được ĐỘC LẬP với nhau.
--
-- Dữ liệu CŨ (đã lỡ tạo trước khi có cột này, nếu có): video_ref mặc định '' — vẫn còn đó,
-- không mất, chỉ là không khớp video_ref thật nào nữa nên sẽ không tự hiện "đã thích" ở tập
-- cụ thể nào trong playlist (coi như thích chung chung, không còn ý nghĩa hiển thị) — nếu
-- muốn dọn sạch, xoá tay: delete from favorites where video_ref = '';
-- =====================================================================

alter table favorites add column if not exists video_ref text not null default '';

-- Đổi khoá duy nhất — xoá ràng buộc cũ (tên do Postgres tự đặt khi tạo bảng ở 021, đúng quy
-- ước "<bảng>_<cột1>_<cột2>_key"), thêm ràng buộc mới có thêm video_ref. An toàn để chạy lại
-- nhiều lần (drop ... if exists, rồi add lại — nếu ràng buộc mới đã có từ lần chạy trước, lệnh
-- add bên dưới sẽ báo lỗi "đã tồn tại"; bọc trong DO block để bỏ qua lỗi đó).
alter table favorites drop constraint if exists favorites_profile_id_source_id_key;

do $$
begin
  alter table favorites add constraint favorites_profile_id_source_id_video_ref_key
    unique (profile_id, source_id, video_ref);
exception when duplicate_object then
  null; -- ràng buộc đã có sẵn (chạy lại migration này lần 2 trở đi) — bỏ qua, không phải lỗi.
end $$;

-- =====================================================================
-- XONG. Kiểm tra lại:
--   1) Mở 1 playlist bất kỳ có từ 2 tập trở lên trong trình phát → bấm tim ở tập ĐẦU → chỉ
--      đúng tập đó hiện "đã thích" (tim sáng), mở sang tập KHÁC trong CÙNG playlist đó → tim
--      phải TẮT (chưa thích) ở tập này.
--   2) Bấm tim ở tập thứ 2 → giờ CẢ 2 tập đều "đã thích" độc lập với nhau.
--   3) Kệ "Bé thích" ở Trang chủ phải hiện ĐÚNG TÊN/ẢNH của từng TẬP đã thích (không phải tên/
--      ảnh chung của playlist) — bấm vào 1 mục trong kệ này phải mở ĐÚNG tập đó, không phải
--      tập đầu tiên của playlist.
-- =====================================================================
