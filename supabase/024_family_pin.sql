-- =====================================================================================
-- 024 — v1.3.1: MÃ PIN BỐ MẸ RIÊNG CHO TỪNG GIA ĐÌNH + dọn "lối nhập dữ liệu tạm"
-- Chạy 1 lần trong SQL Editor (sau 023). Chạy lại nhiều lần cũng không sao.
-- =====================================================================================

-- (1) Trước đây cả hệ thống chỉ có ĐÚNG 1 mã PIN (bảng parent_settings, 1 dòng duy nhất) — mọi
--     gia đình dùng chung, nhà này đổi PIN thì nhà kia cũng bị đổi theo. Giờ mỗi gia đình 1 PIN
--     riêng (bảng family_pins). Không ai đọc/ghi thẳng được bảng này (bật RLS, không có quyền
--     nào) — chỉ đi qua 2 hàm bên dưới, và mã PIN chỉ lưu dạng đã mã hoá (không đọc ngược được).
create table if not exists public.family_pins (
  family_id uuid primary key references public.families(id) on delete cascade,
  pin_hash text not null,
  failed_count integer not null default 0,
  failed_since timestamptz,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.family_pins enable row level security;

-- Mỗi gia đình đang có bắt đầu với ĐÚNG mã PIN đang dùng hiện nay (không ai bị đổi PIN bất ngờ);
-- từ giờ đổi PIN ở nhà nào chỉ ảnh hưởng nhà đó.
do $$
declare
  shared_hash text;
begin
  if to_regclass('public.parent_settings') is not null then
    execute 'select pin_hash from public.parent_settings where id = 1' into shared_hash;
  end if;
  insert into public.family_pins (family_id, pin_hash)
  select f.id, coalesce(shared_hash, extensions.crypt('1234', extensions.gen_salt('bf')))
  from public.families f
  on conflict (family_id) do nothing;
end;
$$;

-- Gia đình mới tạo sau này: PIN mặc định 1234 (giống trước), đổi được trong Khu vực Bố mẹ.
create or replace function public.family_pins_init()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
begin
  insert into public.family_pins (family_id, pin_hash)
  values (new.id, crypt('1234', gen_salt('bf')))
  on conflict (family_id) do nothing;
  return new;
end;
$$;
drop trigger if exists families_init_pin on public.families;
create trigger families_init_pin after insert on public.families
  for each row execute function public.family_pins_init();

-- (2) Kiểm tra PIN — gọi từ MỌI thiết bị (kể cả TV/điện thoại của bé, không đăng nhập), nên
--     thiết bị tự cho biết mình thuộc gia đình nào. Chống dò mã: sai 8 lần trong 15 phút thì
--     tạm khoá 5 phút. Trả về: 'ok' | 'wrong' | 'locked'.
create or replace function public.check_family_pin(p_family_id uuid, input_pin text)
returns text
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  fam uuid := coalesce(p_family_id, current_family_id());
  rec public.family_pins%rowtype;
begin
  if fam is null or input_pin is null then
    return 'wrong';
  end if;
  select * into rec from public.family_pins where family_id = fam for update;
  if not found then
    return 'wrong';
  end if;
  if rec.locked_until is not null and rec.locked_until > now() then
    return 'locked';
  end if;
  if rec.pin_hash = crypt(input_pin, rec.pin_hash) then
    update public.family_pins set failed_count = 0, failed_since = null, locked_until = null where family_id = fam;
    return 'ok';
  end if;
  if rec.failed_since is null or rec.failed_since < now() - interval '15 minutes' then
    update public.family_pins set failed_count = 1, failed_since = now(), locked_until = null where family_id = fam;
  elsif rec.failed_count + 1 >= 8 then
    update public.family_pins set failed_count = 0, failed_since = null, locked_until = now() + interval '5 minutes'
      where family_id = fam;
    return 'locked';
  else
    update public.family_pins set failed_count = rec.failed_count + 1 where family_id = fam;
  end if;
  return 'wrong';
end;
$$;

-- (3) Đổi PIN — CHỈ bố mẹ đã đăng nhập Google (Khu vực Bố mẹ), đổi đúng PIN của gia đình mình,
--     phải nhập đúng PIN cũ. Trả về: 'ok' | 'wrong' | 'locked' | 'invalid' | 'no_family'.
create or replace function public.change_family_pin(old_pin text, new_pin text)
returns text
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare
  fam uuid := current_family_id();
  result text;
begin
  if fam is null then
    return 'no_family';
  end if;
  if new_pin is null or new_pin !~ '^[0-9]{4}$' then
    return 'invalid';
  end if;
  result := check_family_pin(fam, old_pin);
  if result <> 'ok' then
    return result;
  end if;
  update public.family_pins set pin_hash = crypt(new_pin, gen_salt('bf')), updated_at = now() where family_id = fam;
  return 'ok';
end;
$$;

revoke all on function public.check_family_pin(uuid, text) from public;
-- Supabase tự cấp quyền chạy cho anon với mọi hàm mới — thu lại: đổi PIN chỉ dành cho bố mẹ đã đăng nhập.
revoke all on function public.change_family_pin(text, text) from public, anon;
revoke all on function public.family_pins_init() from public, anon, authenticated;
grant execute on function public.check_family_pin(uuid, text) to anon, authenticated;
grant execute on function public.change_family_pin(text, text) to authenticated;

-- (4) Bỏ hẳn PIN dùng chung cũ (2 hàm + bảng 1 dòng) — app từ v1.3.1 không dùng nữa.
drop function if exists public.set_parent_pin(text, text);
drop function if exists public.verify_parent_pin(text);
drop table if exists public.parent_settings;

-- (5) Dọn "lối nhập dữ liệu tạm" dùng lúc chuyển dữ liệu từ máy chủ Tokyo sang Singapore
--     (đã khoá từ trước, giờ xoá hẳn).
drop function if exists public._ytube_import(text, text, json);

notify pgrst, 'reload schema';
