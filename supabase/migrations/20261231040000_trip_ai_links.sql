-- 旅行房間每個人自己的 AI 專用連結：只存 SHA-256 雜湊，每人最多一條。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

create table public.trip_ai_links (
  member_id uuid primary key,
  room_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  foreign key (member_id, room_id)
    references public.members (id, room_id)
    on delete cascade
);
create index trip_ai_links_room_idx on public.trip_ai_links (room_id);

alter table public.trip_ai_links enable row level security;
-- 連伺服器也不能直接讀寫這張表，只能透過下面的函式操作
revoke all on public.trip_ai_links from public, anon, authenticated, service_role;

-- 產生或重新產生某個人的 AI 專用連結。重新產生時覆蓋舊的雜湊，舊連結立刻失效。
create function public.set_trip_ai_link(
  p_room_id uuid,
  p_member_id uuid,
  p_token_hash text
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid ai token hash' using errcode = '23514';
  end if;

  -- 鎖住房間，避免關閉房間和產生連結同時進行
  select status into v_status
  from public.rooms
  where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'open' then
    return 'room_closed';
  end if;

  if not exists (
    select 1 from public.members where id = p_member_id and room_id = p_room_id
  ) then
    return 'not_found';
  end if;

  insert into public.trip_ai_links (member_id, room_id, token_hash)
  values (p_member_id, p_room_id, p_token_hash)
  on conflict (member_id) do update
  set token_hash = excluded.token_hash,
      created_at = now();

  return 'ok';
end;
$$;

-- 停用某個人的 AI 專用連結。已經沒有有效連結時也回 ok，方便重送。
-- 房間關閉後仍然允許停用外流的連結。
create function public.revoke_trip_ai_link(
  p_room_id uuid,
  p_member_id uuid
)
returns text
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1
  from public.rooms
  where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return 'not_found';
  end if;

  if not exists (
    select 1 from public.members where id = p_member_id and room_id = p_room_id
  ) then
    return 'not_found';
  end if;

  delete from public.trip_ai_links
  where room_id = p_room_id and member_id = p_member_id;

  return 'ok';
end;
$$;

-- 依 AI 專用連結雜湊找出對應的旅行房間與成員，不回傳任何金鑰或雜湊。
create function public.resolve_trip_ai_link(
  p_token_hash text
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid ai token hash' using errcode = '23514';
  end if;

  return (
    select jsonb_build_object(
      'room_id', r.id,
      'room_name', r.name,
      'room_status', r.status,
      'member_id', m.id
    )
    from public.trip_ai_links l
    join public.members m on m.id = l.member_id and m.room_id = l.room_id
    join public.rooms r on r.id = l.room_id
    where l.token_hash = p_token_hash
      and r.type = 'trip'
  );
end;
$$;

-- 查單一成員目前是否有啟用中的 AI 專用連結。成員或房間不符回 null。
create function public.get_trip_ai_link_status(
  p_room_id uuid,
  p_member_id uuid
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (
      select 1
      from public.members m
      join public.rooms r on r.id = m.room_id
      where m.id = p_member_id and m.room_id = p_room_id and r.type = 'trip'
    )
    then exists (
      select 1
      from public.trip_ai_links l
      where l.room_id = p_room_id and l.member_id = p_member_id
    )
  end;
$$;

-- 給房主查整間旅行房間每位成員是否有啟用中的 AI 專用連結，不回傳任何雜湊或連結。
create function public.list_trip_ai_links(
  p_room_id uuid
)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'ai_link_active', exists (
          select 1 from public.trip_ai_links l
          where l.member_id = m.id and l.room_id = r.id
        )
      ) order by m.sort_order, m.id
    )
    from public.members m
    where m.room_id = r.id
  ), '[]'::jsonb)
  from public.rooms r
  where r.id = p_room_id and r.type = 'trip';
$$;

revoke execute on function public.set_trip_ai_link(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_trip_ai_link(uuid, uuid, text) to service_role;
revoke execute on function public.revoke_trip_ai_link(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_trip_ai_link(uuid, uuid) to service_role;
revoke execute on function public.resolve_trip_ai_link(text) from public, anon, authenticated;
grant execute on function public.resolve_trip_ai_link(text) to service_role;
revoke execute on function public.get_trip_ai_link_status(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_trip_ai_link_status(uuid, uuid) to service_role;
revoke execute on function public.list_trip_ai_links(uuid) from public, anon, authenticated;
grant execute on function public.list_trip_ai_links(uuid) to service_role;
