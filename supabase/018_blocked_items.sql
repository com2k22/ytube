-- =====================================================================
-- Ytube (Mina & Cốm) — Phần 18: "Chặn nội dung" thủ công (blacklist)
-- =====================================================================
-- Cách dùng: chạy SAU 001..017. An toàn để chạy lại nhiều lần.
--
-- BỐI CẢNH: 1 kênh YouTube đã cho vào whitelist có thể có NHIỀU playlist do chính kênh đó
-- tự tạo (xem trang Kênh, ChannelPage.tsx) — trong số đó, đôi khi có 1-2 playlist kiểu
-- "tuyển tập" mà kênh gộp cả video của KÊNH KHÁC vào (nguồn bên ngoài), dù các playlist
-- còn lại vẫn hoàn toàn là nội dung do chính kênh làm ra. Không muốn chặn hẳn cả kênh chỉ vì
-- 1-2 playlist "lạc nguồn" đó — nên cần 1 cách CHẶN THỦ CÔNG từng playlist/video cụ thể,
-- tách riêng khỏi việc xoá cả dòng "Kênh YouTube" trong whitelist.
--
-- BẢNG NÀY LÀM GÌ: mỗi dòng là 1 playlist HOẶC 1 video YouTube cụ thể (nhận theo đúng
-- playlistId/videoId thật trên YouTube) mà phụ huynh đã CHỦ ĐỘNG chặn — app sẽ ẩn nó đi ở
-- mọi nơi hiển thị (trang Kênh, trang xem playlist...), dù nó thuộc về 1 kênh/nguồn đã được
-- cho phép. Xem src/hooks/useBlockedItems.ts + src/components/parental/AddSourceForm.tsx
-- (khối "Chặn nội dung").
-- =====================================================================

create table if not exists blocked_items (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references families(id) not null default current_family_id(),
  -- 'playlist' = chặn theo playlistId YouTube; 'video' = chặn theo videoId YouTube.
  item_type text not null check (item_type in ('playlist', 'video')),
  -- playlistId/videoId THẬT trên YouTube (không phải id trong bảng allowed_sources).
  item_id text not null,
  -- Tên hiển thị lúc chặn (dò được từ YouTube lúc thêm) — chỉ để phụ huynh dễ nhận ra trong
  -- danh sách đã chặn, không dùng để so khớp lúc lọc.
  title text,
  created_at timestamptz not null default now(),
  -- Mỗi gia đình chỉ chặn 1 lần cho đúng 1 playlist/video — tránh chặn trùng.
  unique (family_id, item_type, item_id)
);

create index if not exists idx_blocked_items_family on blocked_items (family_id);

-- =====================================================================
-- BẢO MẬT (Row Level Security)
-- =====================================================================
-- ĐỌC vẫn mở như cũ (using (true)) — TV/điện thoại của bé cần đọc danh sách chặn để tự lọc
-- mà KHÔNG cần đăng nhập, y hệt cách allowed_sources/content_labels đang làm (xem
-- 011_family_auth.sql). GHI (thêm/xoá) thì bắt buộc đã đăng nhập đúng gia đình.
alter table blocked_items enable row level security;

drop policy if exists "blocked_items_select" on blocked_items;
drop policy if exists "blocked_items_insert" on blocked_items;
drop policy if exists "blocked_items_update" on blocked_items;
drop policy if exists "blocked_items_delete" on blocked_items;

create policy "blocked_items_select" on blocked_items for select using (true);
create policy "blocked_items_insert" on blocked_items for insert with check (family_id = current_family_id());
create policy "blocked_items_update" on blocked_items for update
  using (family_id = current_family_id()) with check (family_id = current_family_id());
create policy "blocked_items_delete" on blocked_items for delete using (family_id = current_family_id());

-- =====================================================================
-- XONG. Kiểm tra lại:
--   1) Trong khu Bố mẹ > tab Nội dung > khối "Chặn nội dung" — dán 1 link playlist/video
--      YouTube rồi bấm "Chặn" → phải thấy nó hiện ra trong danh sách đã chặn ngay bên dưới.
--   2) Mở trang Kênh (bấm vào 1 kênh đã thêm) — nếu playlist vừa chặn thuộc kênh đó, playlist
--      đó phải BIẾN MẤT khỏi lưới playlist hiển thị cho bé.
--   3) Bấm nút thùng rác cạnh 1 mục đã chặn để bỏ chặn — playlist/video đó phải hiện lại
--      bình thường sau khi tải lại trang.
-- =====================================================================
