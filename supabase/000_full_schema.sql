-- =====================================================================================
-- 000_full_schema.sql — TOÀN BỘ cấu trúc cơ sở dữ liệu Ytube trong ĐÚNG 1 FILE
-- =====================================================================================
-- Trích xuất NGUYÊN VẸN từ máy chủ Supabase đang chạy thật (12/2026), dùng để dựng máy chủ
-- mới ở Singapore. Đã bao gồm mọi thay đổi của các file 001 → 022 cũ (một số file cũ đã
-- thất lạc khỏi thư mục này) — muốn dựng lại cơ sở dữ liệu từ đầu thì CHỈ CẦN chạy file
-- này, KHÔNG chạy lại các file 0xx khác.
--
-- Khác bản gốc ở vài điểm TỐI ƯU (không đổi cách app hoạt động):
--  • Thêm chỉ mục (index) cho các cột app hay lọc/sắp xếp: family_id của whitelist/nhãn/
--    hồ sơ/giờ xem, (profile_id, started_at) và (profile_id, updated_at) của phiên xem,
--    và các khoá ngoại source_id — đúng các gợi ý "Unindexed foreign keys" của Supabase.
--  • Chính sách bảo mật (RLS) gọi current_family_id()/auth.jwt() qua "(select ...)" để máy
--    chủ tính 1 lần cho cả câu truy vấn thay vì tính lại từng dòng (gợi ý
--    "Auth RLS Initialization Plan" của Supabase).
--  • Hàm strip_deleted_label cố định search_path (gợi ý bảo mật của Supabase).
-- =====================================================================================

set check_function_bodies = off;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

-- ---------------------------------------------------------------- Hàm (function)

create or replace function public.current_family_id()
 returns uuid
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select id from families where owner_email = (select auth.jwt()->>'email') limit 1;
$function$;

create or replace function public.create_pairing_code()
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  fam uuid;
  new_code text;
  tries int := 0;
begin
  fam := current_family_id();
  if fam is null then
    raise exception 'Chưa đăng nhập đúng tài khoản gia đình nào.';
  end if;

  delete from pairing_codes
  where family_id = fam and (used_at is not null or expires_at < now());

  loop
    new_code := lpad((floor(random() * 1000000))::text, 6, '0');
    tries := tries + 1;
    exit when not exists (
      select 1 from pairing_codes where code = new_code and used_at is null and expires_at > now()
    );
    if tries > 10 then
      raise exception 'Không tạo được mã, thử lại nhé.';
    end if;
  end loop;

  insert into pairing_codes (family_id, code, expires_at)
  values (fam, new_code, now() + interval '15 minutes');

  return new_code;
end;
$function$;

create or replace function public.redeem_pairing_code(p_code text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  fam uuid;
begin
  update pairing_codes
  set used_at = now()
  where code = p_code and used_at is null and expires_at > now()
  returning family_id into fam;

  return fam;
end;
$function$;

create or replace function public.verify_parent_pin(input_pin text)
 returns boolean
 language sql
 security definer
 set search_path to 'public', 'extensions'
as $function$
  select exists (
    select 1 from parent_settings
    where id = 1 and pin_hash = crypt(input_pin, pin_hash)
  );
$function$;

create or replace function public.set_parent_pin(old_pin text, new_pin text)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
begin
  if not verify_parent_pin(old_pin) then
    return false;
  end if;
  update parent_settings
    set pin_hash = crypt(new_pin, gen_salt('bf')), updated_at = now()
    where id = 1;
  return true;
end;
$function$;

create or replace function public.strip_deleted_label()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  update allowed_sources
  set label_ids = array_remove(label_ids, old.id)
  where old.id = any(label_ids);
  return old;
end;
$function$;

-- ---------------------------------------------------------------- Bảng (table)

create table public.families (
  id uuid default gen_random_uuid() not null,
  owner_email text not null,
  name text default 'Gia đình'::text not null,
  created_at timestamp with time zone default now() not null
);

create table public.profiles (
  id uuid default gen_random_uuid() not null,
  name text not null,
  avatar text,
  theme_preference text default 'dark_tv'::text not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  family_id uuid default current_family_id() not null
);

create table public.allowed_sources (
  id uuid default gen_random_uuid() not null,
  profile_id uuid,
  type text not null,
  title text not null,
  url text not null,
  thumbnail text,
  created_at timestamp with time zone default now() not null,
  items jsonb default '[]'::jsonb not null,
  label_ids uuid[] default '{}'::uuid[] not null,
  family_id uuid default current_family_id() not null
);

create table public.blocked_items (
  id uuid default gen_random_uuid() not null,
  family_id uuid default current_family_id() not null,
  item_type text not null,
  item_id text not null,
  title text,
  created_at timestamp with time zone default now() not null
);

create table public.content_labels (
  id uuid default gen_random_uuid() not null,
  name text not null,
  is_priority boolean default false not null,
  is_hidden boolean default false not null,
  is_builtin boolean default false not null,
  created_at timestamp with time zone default now() not null,
  family_id uuid default current_family_id() not null,
  is_phone_only boolean default false not null,
  is_desktop_only boolean default false not null
);

create table public.family_content_devices (
  id uuid default gen_random_uuid() not null,
  family_id uuid not null,
  device_id text not null,
  label text default 'Thiết bị'::text not null,
  last_seen timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null
);

create table public.family_devices (
  id uuid default gen_random_uuid() not null,
  family_id uuid default current_family_id() not null,
  device_id text not null,
  label text default 'Thiết bị'::text not null,
  last_seen timestamp with time zone default now() not null,
  created_at timestamp with time zone default now() not null
);

create table public.family_settings (
  family_id uuid not null,
  home_background text,
  updated_at timestamp with time zone default now() not null
);

create table public.favorites (
  id uuid default gen_random_uuid() not null,
  profile_id uuid not null,
  source_id uuid not null,
  created_at timestamp with time zone default now() not null,
  video_ref text default ''::text not null
);

create table public.pairing_codes (
  id uuid default gen_random_uuid() not null,
  family_id uuid not null,
  code text not null,
  expires_at timestamp with time zone not null,
  used_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);

create table public.parent_settings (
  id integer default 1 not null,
  pin_hash text not null,
  updated_at timestamp with time zone default now() not null
);

create table public.push_subscriptions (
  id uuid default gen_random_uuid() not null,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  family_id uuid default current_family_id()
);

create table public.time_requests (
  id uuid default gen_random_uuid() not null,
  profile_id uuid not null,
  status text default 'pending'::text not null,
  requested_minutes integer default 15 not null,
  granted_minutes integer,
  reason text,
  created_at timestamp with time zone default now() not null,
  resolved_at timestamp with time zone,
  notified_at timestamp with time zone,
  family_id uuid
);

create table public.time_rule_groups (
  id uuid default gen_random_uuid() not null,
  profile_id uuid,
  days jsonb default '[]'::jsonb not null,
  daily_minutes integer default 60 not null,
  session_minutes integer default 20 not null,
  windows jsonb default '[]'::jsonb not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  family_id uuid default current_family_id() not null
);

create table public.watch_progress (
  id uuid default gen_random_uuid() not null,
  profile_id uuid not null,
  source_id uuid not null,
  video_ref text not null,
  progress_percent integer default 0 not null,
  updated_at timestamp with time zone default now() not null,
  position_seconds integer default 0 not null
);

create table public.watch_sessions (
  id uuid default gen_random_uuid() not null,
  profile_id uuid not null,
  video_title text,
  source_id uuid,
  is_active boolean default true not null,
  end_after_current boolean default false not null,
  elapsed_seconds integer default 0 not null,
  started_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null
);

-- ---------------------------------------------------------------- Khoá chính / duy nhất / kiểm tra

alter table public.families add constraint families_pkey primary key (id);
alter table public.families add constraint families_owner_email_key unique (owner_email);
alter table public.profiles add constraint profiles_pkey primary key (id);
alter table public.profiles add constraint profiles_theme_preference_check check ((theme_preference = any (array['dark_tv'::text, 'chibi_cute'::text])));
alter table public.allowed_sources add constraint allowed_sources_pkey primary key (id);
alter table public.allowed_sources add constraint allowed_sources_type_check check ((type = any (array['youtube_playlist'::text, 'youtube_video'::text, 'youtube_channel'::text, 'direct_url'::text, 'custom_playlist'::text, 'gdrive_folder'::text])));
alter table public.blocked_items add constraint blocked_items_pkey primary key (id);
alter table public.blocked_items add constraint blocked_items_family_id_item_type_item_id_key unique (family_id, item_type, item_id);
alter table public.blocked_items add constraint blocked_items_item_type_check check ((item_type = any (array['playlist'::text, 'video'::text])));
alter table public.content_labels add constraint content_labels_pkey primary key (id);
alter table public.family_content_devices add constraint family_content_devices_pkey primary key (id);
alter table public.family_content_devices add constraint family_content_devices_family_id_device_id_key unique (family_id, device_id);
alter table public.family_devices add constraint family_devices_pkey primary key (id);
alter table public.family_devices add constraint family_devices_family_id_device_id_key unique (family_id, device_id);
alter table public.family_settings add constraint family_settings_pkey primary key (family_id);
alter table public.favorites add constraint favorites_pkey primary key (id);
alter table public.favorites add constraint favorites_profile_id_source_id_video_ref_key unique (profile_id, source_id, video_ref);
alter table public.pairing_codes add constraint pairing_codes_pkey primary key (id);
alter table public.pairing_codes add constraint pairing_codes_code_key unique (code);
alter table public.parent_settings add constraint parent_settings_pkey primary key (id);
alter table public.parent_settings add constraint single_row check ((id = 1));
alter table public.push_subscriptions add constraint push_subscriptions_pkey primary key (id);
alter table public.push_subscriptions add constraint push_subscriptions_endpoint_key unique (endpoint);
alter table public.time_requests add constraint time_requests_pkey primary key (id);
alter table public.time_rule_groups add constraint time_rule_groups_pkey primary key (id);
alter table public.watch_progress add constraint watch_progress_pkey primary key (id);
alter table public.watch_progress add constraint watch_progress_profile_id_source_id_video_ref_key unique (profile_id, source_id, video_ref);
alter table public.watch_sessions add constraint watch_sessions_pkey primary key (id);

-- ---------------------------------------------------------------- Khoá ngoại

alter table public.profiles add constraint profiles_family_id_fkey foreign key (family_id) references families(id);
alter table public.allowed_sources add constraint allowed_sources_family_id_fkey foreign key (family_id) references families(id);
alter table public.allowed_sources add constraint allowed_sources_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.blocked_items add constraint blocked_items_family_id_fkey foreign key (family_id) references families(id);
alter table public.content_labels add constraint content_labels_family_id_fkey foreign key (family_id) references families(id);
alter table public.family_content_devices add constraint family_content_devices_family_id_fkey foreign key (family_id) references families(id) on delete cascade;
alter table public.family_devices add constraint family_devices_family_id_fkey foreign key (family_id) references families(id) on delete cascade;
alter table public.family_settings add constraint family_settings_family_id_fkey foreign key (family_id) references families(id) on delete cascade;
alter table public.favorites add constraint favorites_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.favorites add constraint favorites_source_id_fkey foreign key (source_id) references allowed_sources(id) on delete cascade;
alter table public.pairing_codes add constraint pairing_codes_family_id_fkey foreign key (family_id) references families(id);
alter table public.push_subscriptions add constraint push_subscriptions_family_id_fkey foreign key (family_id) references families(id);
alter table public.time_requests add constraint time_requests_family_id_fkey foreign key (family_id) references families(id);
alter table public.time_requests add constraint time_requests_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.time_rule_groups add constraint time_rule_groups_family_id_fkey foreign key (family_id) references families(id);
alter table public.time_rule_groups add constraint time_rule_groups_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.watch_progress add constraint watch_progress_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.watch_progress add constraint watch_progress_source_id_fkey foreign key (source_id) references allowed_sources(id) on delete cascade;
alter table public.watch_sessions add constraint watch_sessions_profile_id_fkey foreign key (profile_id) references profiles(id) on delete cascade;
alter table public.watch_sessions add constraint watch_sessions_source_id_fkey foreign key (source_id) references allowed_sources(id) on delete set null;

-- ---------------------------------------------------------------- Chỉ mục (index)

-- Có sẵn từ trước
create index idx_allowed_sources_label_ids on public.allowed_sources using gin (label_ids);
create index idx_allowed_sources_profile_id on public.allowed_sources using btree (profile_id);
create index idx_blocked_items_family on public.blocked_items using btree (family_id);
create index idx_favorites_profile on public.favorites using btree (profile_id);
create index idx_push_subscriptions_family on public.push_subscriptions using btree (family_id);
create index idx_time_requests_family on public.time_requests using btree (family_id, created_at desc);
create index idx_time_requests_profile on public.time_requests using btree (profile_id, created_at desc);
create index idx_time_requests_status on public.time_requests using btree (status, created_at desc);
create index idx_time_rule_groups_profile_id on public.time_rule_groups using btree (profile_id);
create index idx_watch_progress_profile_source on public.watch_progress using btree (profile_id, source_id);

-- MỚI (tối ưu tốc độ — đúng các câu truy vấn app dùng thường xuyên)
create index idx_allowed_sources_family_created on public.allowed_sources using btree (family_id, created_at desc);
create index idx_content_labels_family on public.content_labels using btree (family_id);
create index idx_profiles_family on public.profiles using btree (family_id, created_at);
create index idx_time_rule_groups_family on public.time_rule_groups using btree (family_id);
create index idx_pairing_codes_family on public.pairing_codes using btree (family_id);
create index idx_watch_sessions_profile_started on public.watch_sessions using btree (profile_id, started_at);
create index idx_watch_sessions_profile_updated on public.watch_sessions using btree (profile_id, updated_at desc);
create index idx_watch_sessions_source on public.watch_sessions using btree (source_id);
create index idx_watch_progress_source on public.watch_progress using btree (source_id);
create index idx_favorites_source on public.favorites using btree (source_id);

-- ---------------------------------------------------------------- Bảo mật theo dòng (RLS)

alter table public.families enable row level security;
alter table public.profiles enable row level security;
alter table public.allowed_sources enable row level security;
alter table public.blocked_items enable row level security;
alter table public.content_labels enable row level security;
alter table public.family_content_devices enable row level security;
alter table public.family_devices enable row level security;
alter table public.family_settings enable row level security;
alter table public.favorites enable row level security;
alter table public.pairing_codes enable row level security;
alter table public.parent_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.time_requests enable row level security;
alter table public.time_rule_groups enable row level security;
alter table public.watch_progress enable row level security;
alter table public.watch_sessions enable row level security;

create policy families_insert_self on public.families for insert to public with check ((owner_email = (select auth.jwt() ->> 'email'::text)));
create policy families_select_own on public.families for select to public using ((owner_email = (select auth.jwt() ->> 'email'::text)));

create policy profiles_select on public.profiles for select to public using (true);
create policy profiles_insert on public.profiles for insert to public with check ((family_id = (select current_family_id())));
create policy profiles_update on public.profiles for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy profiles_delete on public.profiles for delete to public using ((family_id = (select current_family_id())));

create policy sources_select on public.allowed_sources for select to public using (true);
create policy sources_insert on public.allowed_sources for insert to public with check ((family_id = (select current_family_id())));
create policy sources_update on public.allowed_sources for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy sources_delete on public.allowed_sources for delete to public using ((family_id = (select current_family_id())));

create policy blocked_items_select on public.blocked_items for select to public using (true);
create policy blocked_items_insert on public.blocked_items for insert to public with check ((family_id = (select current_family_id())));
create policy blocked_items_update on public.blocked_items for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy blocked_items_delete on public.blocked_items for delete to public using ((family_id = (select current_family_id())));

create policy content_labels_select on public.content_labels for select to public using (true);
create policy content_labels_insert on public.content_labels for insert to public with check ((family_id = (select current_family_id())));
create policy content_labels_update on public.content_labels for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy content_labels_delete on public.content_labels for delete to public using ((family_id = (select current_family_id())));

create policy content_devices_select on public.family_content_devices for select to public using (true);
create policy content_devices_insert on public.family_content_devices for insert to public with check (true);
create policy content_devices_update on public.family_content_devices for update to public using (true) with check (true);
create policy content_devices_delete on public.family_content_devices for delete to public using ((family_id = (select current_family_id())));

create policy family_devices_select on public.family_devices for select to public using ((family_id = (select current_family_id())));
create policy family_devices_insert on public.family_devices for insert to public with check ((family_id = (select current_family_id())));
create policy family_devices_update on public.family_devices for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy family_devices_delete on public.family_devices for delete to public using ((family_id = (select current_family_id())));

create policy family_settings_select on public.family_settings for select to public using (true);
create policy family_settings_insert on public.family_settings for insert to public with check ((family_id = (select current_family_id())));
create policy family_settings_update on public.family_settings for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));

create policy favorites_select on public.favorites for select to public using (true);
create policy favorites_insert on public.favorites for insert to public with check (true);
create policy favorites_delete on public.favorites for delete to public using (true);

create policy push_subscriptions_all on public.push_subscriptions for all to public using (true) with check (true);
create policy time_requests_all on public.time_requests for all to public using (true) with check (true);

create policy time_rule_groups_select on public.time_rule_groups for select to public using (true);
create policy time_rule_groups_insert on public.time_rule_groups for insert to public with check ((family_id = (select current_family_id())));
create policy time_rule_groups_update on public.time_rule_groups for update to public using ((family_id = (select current_family_id()))) with check ((family_id = (select current_family_id())));
create policy time_rule_groups_delete on public.time_rule_groups for delete to public using ((family_id = (select current_family_id())));

create policy watch_progress_all on public.watch_progress for all to public using (true) with check (true);
create policy watch_sessions_all on public.watch_sessions for all to public using (true) with check (true);

-- (pairing_codes, parent_settings: bật RLS, KHÔNG có policy — chỉ đọc/ghi được qua các hàm
--  security definer ở trên, đúng như máy chủ gốc.)

-- ---------------------------------------------------------------- Trigger

create trigger trg_strip_deleted_label before delete on public.content_labels for each row execute function strip_deleted_label();

-- ---------------------------------------------------------------- Realtime (cập nhật tức thời)

alter publication supabase_realtime add table public.watch_sessions, public.time_requests;
