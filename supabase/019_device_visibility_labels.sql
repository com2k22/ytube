-- =====================================================================
-- Ytube (Mina & Cốm) — Phần 19: Nhãn "chỉ hiện trên 1 loại thiết bị"
-- =====================================================================
-- Cách dùng: chạy SAU 001..018. An toàn để chạy lại nhiều lần (kể cả sau khi đã chạy bản
-- trước — 2 lệnh update ở bước 3 tự đổi tên nếu vẫn còn tên cũ, không làm gì nếu đã đổi rồi).
--
-- BỐI CẢNH: bố mẹ muốn 1 số nội dung CHỈ hiện trên điện thoại (VD: truyện ngủ chỉ nghe lúc
-- đi ngủ, cầm điện thoại) và 1 số nội dung khác CHỈ hiện trên TV/iPad/máy tính (VD: phim dài
-- xem màn hình lớn cho cả nhà), thay vì hiện y hệt nhau ở mọi nơi như trước.
--
-- CÁCH LÀM: tận dụng ĐÚNG cơ chế "nhãn" đã có (content_labels + AllowedSource.label_ids —
-- xem 010_content_labels.sql), y hệt cách 2 nhãn đặc biệt "Ưu tiên"/"Ẩn" đã hoạt động —
-- không tạo bảng mới, không đổi cấu trúc allowed_sources. Thêm đúng 2 nhãn đặc biệt mới:
--   - "Mobile" (is_phone_only = true): nội dung gán nhãn này CHỈ hiện ở Trang chủ/Khám phá
--     trên ĐIỆN THOẠI — ẩn khỏi Trang chủ trên TV/iPad/máy tính.
--   - "TV" (is_desktop_only = true): ngược lại — CHỈ hiện trên TV/iPad/máy tính, ẩn khỏi
--     Trang chủ/Khám phá trên điện thoại.
-- Giống hệt "Ẩn": nội dung bị ẩn theo 2 nhãn này CHỈ ẩn khỏi Trang chủ/Khám phá, không phải
-- xoá hẳn — vẫn xem được nếu vào thẳng trang Kênh/Playlist chứa nó (xem useHomeContent.ts).
-- Không gán nhãn nào trong 2 nhãn này thì nội dung hiện Ở MỌI NƠI như trước giờ — hành vi cũ
-- giữ nguyên 100%, đây là tính năng CỘNG THÊM, không đổi mặc định của nội dung đã có sẵn.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Thêm 2 cột cờ mới, mặc định false (không đụng gì tới dữ liệu cũ).
-- ---------------------------------------------------------------------
alter table content_labels add column if not exists is_phone_only boolean not null default false;
alter table content_labels add column if not exists is_desktop_only boolean not null default false;

-- ---------------------------------------------------------------------
-- 2) Thêm 2 nhãn đặc biệt mới cho TỪNG GIA ĐÌNH đã có sẵn — chỉ chèn nếu gia đình đó CHƯA
--    có nhãn mang đúng cờ này (khác với seed gốc ở 010_content_labels.sql vốn chỉ chạy 1
--    lần lúc bảng còn trống toàn cục — giờ app đã hỗ trợ nhiều gia đình, migration chạy sau
--    khi đã có nhiều gia đình tồn tại nên phải chèn LẶP LẠI cho mỗi gia đình một).
-- ---------------------------------------------------------------------
insert into content_labels (family_id, name, is_priority, is_hidden, is_phone_only, is_desktop_only, is_builtin)
select f.id, 'Mobile', false, false, true, false, true
from families f
where not exists (
  select 1 from content_labels cl where cl.family_id = f.id and cl.is_phone_only = true
);

insert into content_labels (family_id, name, is_priority, is_hidden, is_phone_only, is_desktop_only, is_builtin)
select f.id, 'TV', false, false, false, true, true
from families f
where not exists (
  select 1 from content_labels cl where cl.family_id = f.id and cl.is_desktop_only = true
);

-- ---------------------------------------------------------------------
-- 3) Đổi tên lại nếu đã lỡ chạy bản TRƯỚC của file này (tên cũ "Chỉ điện thoại"/"Chỉ
--    TV/iPad/máy tính") — chỉ đổi tên, không đụng gì tới cờ is_phone_only/is_desktop_only
--    hay nội dung đã gán nhãn. An toàn để chạy lại nhiều lần: gia đình nào chưa từng chạy
--    bản trước thì 2 lệnh update này không tìm thấy dòng nào để đổi, không làm gì cả.
-- ---------------------------------------------------------------------
update content_labels set name = 'Mobile' where is_phone_only = true and name = 'Chỉ điện thoại';
update content_labels set name = 'TV' where is_desktop_only = true and name = 'Chỉ TV/iPad/máy tính';

-- =====================================================================
-- XONG. Nhớ mở khu Bố mẹ > Quản lý nội dung để thấy 2 nhãn mới ("Mobile"/"TV") trong khối
-- "Nhãn" và trong "Quản lý nhãn" — gán cho nội dung nào cần giới hạn theo thiết bị, còn lại
-- không gán gì thì vẫn hiện ở mọi nơi như trước.
-- =====================================================================
