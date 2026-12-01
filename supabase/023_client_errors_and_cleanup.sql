-- =====================================================================================
-- 023 — v1.3.0: (1) GHI LỖI THIẾT BỊ  (2) TỰ DỌN DỮ LIỆU CŨ MỖI ĐÊM
-- Chạy 1 lần trong SQL Editor (sau 000_full_schema.sql hoặc sau 022). Chạy lại nhiều lần
-- cũng không sao (mọi lệnh đều "nếu chưa có thì tạo").
-- =====================================================================================

-- (1) Bảng ghi lỗi từ các thiết bị (TV, iPad, điện thoại...) — để Khu vực Bố mẹ có mục
--     "Sự cố gần đây": biết thiết bị nào hay lỗi, lỗi gì, không phải chờ bé kêu.
--     Thiết bị của bé KHÔNG đăng nhập (chỉ ghép cặp vào gia đình), nên ai cũng GHI được (giống
--     bảng watch_sessions), nhưng CHỈ bố mẹ đã đăng nhập mới ĐỌC/XOÁ được lỗi của gia đình mình.
--     Giới hạn độ dài từng cột để không ai nhồi được dữ liệu lớn vào.
create table if not exists public.client_errors (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references public.families(id) on delete cascade,
  device_id text check (char_length(device_id) <= 100),
  device_label text check (char_length(device_label) <= 100),
  kind text not null default 'error' check (kind in ('crash', 'error', 'video')),
  message text not null check (char_length(message) <= 500),
  detail text check (char_length(detail) <= 4000),
  page text check (char_length(page) <= 500),
  user_agent text check (char_length(user_agent) <= 400),
  app_version text check (char_length(app_version) <= 20),
  created_at timestamptz not null default now()
);
create index if not exists client_errors_family_created_idx on public.client_errors (family_id, created_at desc);

alter table public.client_errors enable row level security;
drop policy if exists client_errors_insert on public.client_errors;
create policy client_errors_insert on public.client_errors for insert to public with check (true);
drop policy if exists client_errors_select on public.client_errors;
create policy client_errors_select on public.client_errors for select to public
  using (family_id = (select public.current_family_id()));
drop policy if exists client_errors_delete on public.client_errors;
create policy client_errors_delete on public.client_errors for delete to public
  using (family_id = (select public.current_family_id()));

-- (2) Tự dọn dữ liệu cũ lúc 3 giờ sáng (giờ Việt Nam) mỗi ngày — giữ gói Supabase miễn phí
--     không đầy dần theo thời gian:
--     • phiên xem (watch_sessions) cũ hơn 90 ngày — Báo cáo tuần/chuỗi ngày chỉ cần vài tuần gần
--       nhất;
--     • lời xin thêm giờ (time_requests) cũ hơn 30 ngày;
--     • mã ghép thiết bị (pairing_codes) đã hết hạn;
--     • lỗi thiết bị (client_errors) cũ hơn 30 ngày.
create extension if not exists pg_cron;

create or replace function public.ytube_cleanup_old_data()
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  delete from public.watch_sessions where started_at < now() - interval '90 days';
  delete from public.time_requests where created_at < now() - interval '30 days';
  delete from public.pairing_codes where expires_at < now();
  delete from public.client_errors where created_at < now() - interval '30 days';
end;
$$;
revoke execute on function public.ytube_cleanup_old_data() from public, anon, authenticated;

-- 20:00 UTC = 3:00 sáng giờ Việt Nam. Đặt lại lịch (nếu đã có) để chạy lại file này không bị trùng.
select cron.unschedule(jobid) from cron.job where jobname = 'ytube-cleanup-old-data';
select cron.schedule('ytube-cleanup-old-data', '0 20 * * *', $$select public.ytube_cleanup_old_data();$$);
