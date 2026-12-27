-- 同一個網路每小時能建的房間有上限，避免有人狂建房間把資料庫塞滿。
-- 算的是寫入的資料筆數，由伺服器算好傳進來：一般的房間 30 筆，最大的約 1200 筆。
-- 不存 IP，只存用伺服器金鑰算的雜湊，每小時換一組。

create table public.room_quotas (
  client_hash text primary key check (client_hash ~ '^[0-9a-f]{64}$'),
  used int not null check (used > 0),
  -- 只記到整點，不留下建房間的確切時間
  window_start timestamptz not null default date_trunc('hour', now())
);

create index room_quotas_window_start_idx on public.room_quotas (window_start);

alter table public.room_quotas enable row level security;
revoke all on public.room_quotas from anon, authenticated, service_role;

-- 還有額度就扣掉並回 true，超過回 false
create function public.take_room_quota(p_client_hash text, p_rows int)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  c_max_rows constant int := 5000;
begin
  if p_rows is null or p_rows < 1 or p_rows > c_max_rows then
    raise exception 'rows out of range' using errcode = '23514';
  end if;

  delete from public.room_quotas where client_hash in (
    select client_hash from public.room_quotas
    where window_start < date_trunc('hour', now())
    for update skip locked
  );

  insert into public.room_quotas as q (client_hash, used)
  values (p_client_hash, p_rows)
  on conflict (client_hash) do update set used = q.used + excluded.used
  where q.used + excluded.used <= c_max_rows;
  return found;
end;
$$;

revoke execute on function public.take_room_quota(text, int) from public, anon, authenticated;
grant execute on function public.take_room_quota(text, int) to service_role;
