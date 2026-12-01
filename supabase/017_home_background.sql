-- =====================================================================
-- Ytube (Mina & Cốm) — Phần 17: Hình nền Trang chủ theo mùa/dịp lễ
-- =====================================================================
-- Cách dùng: chạy SAU 001..016. An toàn để chạy lại nhiều lần.
--
-- FILE NÀY LÀM GÌ: thêm 1 bảng nhỏ "family_settings" lưu ĐÚNG 1 lựa chọn hình nền cho cả
-- gia đình (không lưu theo từng bé — đổi 1 lần là đổi cho cả Mina lẫn Cốm, giống cách
-- time_rule_groups dùng chung cho cả 2 bé). Hình nền tự vẽ bằng CSS (không phải ảnh thật)
-- nên chỉ cần lưu ĐÚNG 1 chữ (id của hình nền, vd 'xuan', 'giangsinh'...) — null = dùng nền
-- mặc định (giao diện hiện tại, không đổi gì).
--
-- Vì sao KHÔNG dùng lại bảng "parent_settings" (bảng PIN cũ): bảng đó đã bị "nghỉ hưu" từ
-- khi chuyển sang đăng nhập Google (xem supabase/011_family_auth.sql, mục 4 — "KHÔNG đụng
-- tới parent_settings... không dùng nữa"). "families" thì có policy khoá kín (chỉ đọc được
-- đúng gia đình mình, cần đăng nhập Google) — nếu thêm cột hình nền vào đó, TV của bé (KHÔNG
-- đăng nhập gì) sẽ không đọc được để hiện hình nền. Nên tách bảng riêng, đọc mở (bé xem
-- được, giống allowed_sources/time_rule_groups), chỉ GHI mới cần đăng nhập đúng gia đình.
-- =====================================================================

create table if not exists family_settings (
  family_id uuid primary key references families(id) on delete cascade,
  -- id hình nền đang chọn (xem src/constants/backgroundThemes.ts) — null = nền mặc định.
  home_background text,
  updated_at timestamptz not null default now()
);

-- Điền sẵn 1 dòng (nền mặc định) cho gia đình đang có, để lần đọc đầu tiên khỏi phải phân
-- biệt "chưa có dòng nào" với "có dòng nhưng chọn mặc định" — cả 2 trường hợp coi như nhau
-- (home_background = null), nhưng dòng có sẵn giúp bước "đổi hình nền" sau này dùng update
-- thẳng thay vì phải tự dò insert-hay-update.
insert into family_settings (family_id)
select id from families
on conflict (family_id) do nothing;

alter table family_settings enable row level security;

-- Đọc mở cho tất cả (kể cả bé chưa đăng nhập gì) — chỉ là 1 chữ chọn hình nền, không phải
-- thông tin riêng tư, và Trang chủ của bé cần đọc được để tự hiện đúng hình nền gia đình đã
-- chọn mà không cần đăng nhập.
create policy "family_settings_select" on family_settings for select using (true);

-- Ghi (đổi hình nền) thì bắt buộc đăng nhập đúng gia đình — thực hiện trong khu Bố mẹ.
create policy "family_settings_insert" on family_settings for insert
  with check (family_id = current_family_id());
create policy "family_settings_update" on family_settings for update
  using (family_id = current_family_id()) with check (family_id = current_family_id());

-- =====================================================================
-- KIỂM TRA LẠI SAU KHI CHẠY:
--   1) select * from family_settings;  → phải thấy đúng 1 dòng, home_background = null.
--   2) Mở Trang chủ (chưa đổi gì) → giao diện y hệt trước, không có gì khác.
--   3) Vào khu Bố mẹ > Tài khoản > "Hình nền Trang chủ", chọn 1 hình bất kỳ → quay lại Trang
--      chủ (trên CHÍNH thiết bị đó lẫn TV khác của gia đình) phải thấy hình nền mới.
-- =====================================================================
