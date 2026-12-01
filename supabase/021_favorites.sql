-- =====================================================================
-- Ytube (Mina & Cốm) — Phần 21: "Yêu thích" — bé tự đánh dấu (khác nhãn của bố mẹ)
-- =====================================================================
-- Cách dùng: chạy SAU 001..020. An toàn để chạy lại nhiều lần.
--
-- BỐI CẢNH: nhãn (content_labels) do PHỤ HUYNH tự đặt trong Khu vực Bố mẹ để phân loại nội
-- dung (Truyện/Nhạc/Học tập...) — bé không tự gắn được. Tính năng này KHÁC HẲN: để chính BÉ
-- tự bấm hình trái tim ngay trên Trang chủ/Khám phá để đánh dấu playlist/video/kênh mình
-- thích, không cần vào Khu vực Bố mẹ, và theo TỪNG HỒ SƠ (Mina thích 1 playlist thì Cốm
-- không thấy playlist đó trong "Bé thích" của Cốm, dù cả 2 cùng xem chung whitelist).
--
-- BẢNG NÀY LÀM GÌ: mỗi dòng là 1 lượt 1 HỒ SƠ đánh dấu thích 1 NGUỒN (allowed_sources) —
-- chỉ có/không có, không có mức độ. Xem src/hooks/useFavorites.ts.
--
-- BẢO MẬT: bảng này do CHÍNH THIẾT BỊ CỦA BÉ ghi trực tiếp (bấm tim ngay trên Trang chủ,
-- KHÔNG cần đăng nhập Google) — giống hệt cách watch_progress (tiến độ xem) đã làm từ trước,
-- KHÔNG giống blocked_items/content_labels (những bảng đó chỉ phụ huynh ĐÃ ĐĂNG NHẬP mới
-- ghi được, dùng current_family_id()). Nên RLS ở đây mở tương tự watch_progress: ai có sẵn
-- đúng profile_id/source_id (2 uuid ngẫu nhiên, không đoán được nếu chưa từng có quyền truy
-- cập app) thì đọc/ghi được, không yêu cầu phiên đăng nhập nào.
-- =====================================================================

create table if not exists favorites (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references profiles(id) on delete cascade not null,
  source_id uuid references allowed_sources(id) on delete cascade not null,
  created_at timestamptz not null default now(),
  -- Mỗi hồ sơ chỉ thích 1 nguồn đúng 1 lần — bấm tim lần nữa là BỎ thích (xoá dòng), không
  -- tạo thêm dòng trùng.
  unique (profile_id, source_id)
);

create index if not exists idx_favorites_profile on favorites (profile_id);

-- =====================================================================
-- BẢO MẬT (Row Level Security)
-- =====================================================================
alter table favorites enable row level security;

drop policy if exists "favorites_select" on favorites;
drop policy if exists "favorites_insert" on favorites;
drop policy if exists "favorites_delete" on favorites;

create policy "favorites_select" on favorites for select using (true);
create policy "favorites_insert" on favorites for insert with check (true);
create policy "favorites_delete" on favorites for delete using (true);

-- =====================================================================
-- XONG. Kiểm tra lại:
--   1) Trên điện thoại, mở Trang chủ hoặc Khám phá — bấm hình trái tim ở 1 playlist/video/
--      kênh bất kỳ → tim phải chuyển sang trạng thái "đã thích" ngay, và mục đó phải hiện ra
--      trong kệ "Bé thích" ở Trang chủ.
--   2) Bấm lại đúng tim đó lần nữa → phải BỎ thích, biến mất khỏi kệ "Bé thích".
--   3) Đổi sang hồ sơ khác (nút avatar góc phải Trang chủ) — mục vừa thích ở hồ sơ TRƯỚC
--      không được hiện trong "Bé thích" của hồ sơ MỚI (đúng theo từng hồ sơ riêng).
-- =====================================================================
