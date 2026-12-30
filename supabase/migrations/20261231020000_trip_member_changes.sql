-- 旅行途中可以加人、改名、停用。
-- 停用代替刪除，原本的花費、負擔和結算都留著。
-- sort_order 記住名單加入的順序，途中加人才不會因為隨機 UUID 插到前面。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

alter table public.members
  add column is_active boolean not null default true,
  add column sort_order int not null default 0;

-- 舊房間原本照 id 排，照原本的順序補上 sort_order，畫面順序才不會變
with ranked as (
  select id, row_number() over (partition by room_id order by id) - 1 as ord
  from public.members
)
update public.members m
set sort_order = ranked.ord
from ranked
where m.id = ranked.id;

create or replace function public.create_trip_room(
  p_code text,
  p_name text,
  p_owner_key_hash text,
  p_member_names text[]
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_room_id uuid;
  v_names text[];
begin
  select array_agg(btrim(t.val) order by t.ord) into v_names
  from unnest(p_member_names) with ordinality as t(val, ord);

  if coalesce(cardinality(v_names), 0) not between 2 and 200 then
    raise exception 'trip room requires 2 to 200 members' using errcode = '23514';
  end if;
  -- 名字重複會撞到唯一鍵 23505，和代碼重複分不開，所以先擋
  if (select count(distinct t.val) from unnest(v_names) as t(val)) <> cardinality(v_names) then
    raise exception 'duplicate or empty member name' using errcode = '23514';
  end if;

  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values (p_code, btrim(p_name), 'trip', cardinality(v_names), p_owner_key_hash)
  returning id into v_room_id;

  insert into public.members (room_id, name, is_active, sort_order)
  select v_room_id, t.name, true, t.ord - 1
  from unnest(v_names) with ordinality as t(name, ord);

  return jsonb_build_object('id', v_room_id, 'code', p_code);
end;
$$;

-- 新增一位旅行成員，排在最後，並替既有花費補上份數 0。
-- 同時更新 rooms.expected_total，後台清單和檢查條件才會和實際人數一致。
create function public.add_trip_member(p_room_id uuid, p_name text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_name text := btrim(p_name);
  v_member_count int;
  v_next_order int;
  v_item_count int;
  v_member_id uuid;
begin
  select status into v_status
  from public.rooms where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'room_closed');
  end if;

  if v_name is null or char_length(v_name) not between 1 and 12 then
    raise exception 'invalid member name' using errcode = '23514';
  end if;
  if exists (
    select 1 from public.members where room_id = p_room_id and name = v_name
  ) then
    return jsonb_build_object('status', 'duplicate_name');
  end if;

  select count(*), coalesce(max(sort_order) + 1, 0)
  into v_member_count, v_next_order
  from public.members where room_id = p_room_id;
  select count(*) into v_item_count
  from public.items where room_id = p_room_id;

  if v_member_count >= 200 or (v_member_count + 1) * v_item_count > 1000 then
    return jsonb_build_object('status', 'too_many_members');
  end if;

  insert into public.members (room_id, name, is_active, sort_order)
  values (p_room_id, v_name, true, v_next_order)
  returning id into v_member_id;

  update public.rooms set expected_total = v_member_count + 1 where id = p_room_id;

  insert into public.item_shares (item_id, member_id, weight)
  select i.id, v_member_id, 0
  from public.items i where i.room_id = p_room_id;

  return jsonb_build_object('status', 'ok', 'id', v_member_id);
end;
$$;

-- 修改一位旅行成員的名字或停用狀態。至少要帶其中一欄。
create function public.update_trip_member(
  p_room_id uuid,
  p_member_id uuid,
  p_name text default null,
  p_is_active boolean default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_cur_name text;
  v_cur_active boolean;
  v_next_name text;
  v_next_active boolean;
begin
  select status into v_status
  from public.rooms where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'room_closed');
  end if;

  select name, is_active into v_cur_name, v_cur_active
  from public.members
  where id = p_member_id and room_id = p_room_id
  for update;
  if not found then
    return jsonb_build_object('status', 'member_not_found');
  end if;

  if p_name is null and p_is_active is null then
    raise exception 'nothing to update' using errcode = '23514';
  end if;

  if p_name is not null then
    v_next_name := btrim(p_name);
    if char_length(v_next_name) not between 1 and 12 then
      raise exception 'invalid member name' using errcode = '23514';
    end if;
    if v_next_name <> v_cur_name and exists (
      select 1 from public.members
      where room_id = p_room_id and name = v_next_name and id <> p_member_id
    ) then
      return jsonb_build_object('status', 'duplicate_name');
    end if;
  else
    v_next_name := v_cur_name;
  end if;

  v_next_active := coalesce(p_is_active, v_cur_active);

  update public.members
  set name = v_next_name, is_active = v_next_active
  where id = p_member_id and room_id = p_room_id;

  return jsonb_build_object(
    'status', 'ok',
    'id', p_member_id,
    'name', v_next_name,
    'is_active', v_next_active
  );
end;
$$;

-- 新增或修改一筆花費。花費視窗開著時有人加進名單，沒列到的新成員會補成 0。
-- 修改時若漏送原本份數大於 0 的成員，仍會擋下；別人先改過版本則先回 stale。
create or replace function public.save_trip_item(
  p_room_id uuid,
  p_item_id uuid,
  p_revision int,
  p_editor_member_id uuid,
  p_name text,
  p_price int,
  p_payer_member_id uuid,
  p_split_mode text,
  p_weights jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_member_count int;
  v_item_count int;
  v_item_id uuid := p_item_id;
  v_revision int;
begin
  -- 鎖住房間：同時新增花費或加人時，筆數上限和「已關閉」才擋得住
  select status into v_status
  from public.rooms where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'room_closed');
  end if;

  -- 先檢查版本，別台裝置改過時才能回 stale，而不是被後面的欄位檢查擋掉
  if p_item_id is not null then
    select revision into v_revision
    from public.items where id = p_item_id and room_id = p_room_id;
    if not found then
      return jsonb_build_object('status', 'item_not_found');
    end if;
    if v_revision is distinct from p_revision then
      return jsonb_build_object('status', 'stale');
    end if;
  end if;

  if p_payer_member_id is null or p_editor_member_id is null then
    raise exception 'payer and editor are required' using errcode = '23514';
  end if;
  if p_weights is null or jsonb_typeof(p_weights) <> 'object' then
    raise exception 'weights must be an object' using errcode = '23514';
  end if;
  if exists (
    select 1 from jsonb_each(p_weights) as w(member_id, val)
    where jsonb_typeof(w.val) <> 'number'
      or w.val #>> '{}' !~ '^[0-9]{1,2}$'
      or not exists (
        select 1 from public.members m
        where m.room_id = p_room_id and m.id::text = w.member_id
      )
  ) then
    raise exception 'invalid share weight' using errcode = '23514';
  end if;
  if not exists (
    select 1 from jsonb_each_text(p_weights) as w(member_id, val) where w.val <> '0'
  ) then
    raise exception 'each item must have at least one positive share' using errcode = '23514';
  end if;
  if p_item_id is not null and exists (
    select 1 from public.item_shares s
    where s.item_id = p_item_id
      and s.weight > 0
      and not (p_weights ? s.member_id::text)
  ) then
    raise exception 'weights missing existing participant' using errcode = '23514';
  end if;

  if p_item_id is null then
    select count(*) into v_member_count from public.members where room_id = p_room_id;
    select count(*) into v_item_count from public.items where room_id = p_room_id;
    if v_item_count >= 100 or (v_item_count + 1) * v_member_count > 1000 then
      return jsonb_build_object('status', 'too_many_items');
    end if;

    insert into public.items (
      room_id, name, price, split_mode, payer_member_id, editor_member_id, sort_order
    )
    values (
      p_room_id, btrim(p_name), p_price, p_split_mode, p_payer_member_id, p_editor_member_id,
      (select coalesce(max(sort_order) + 1, 0) from public.items where room_id = p_room_id)
    )
    returning id into v_item_id;
  else
    -- 份數要先清掉，否則改成平分時，舊的份數會和新的分法對不上
    delete from public.item_shares where item_id = p_item_id;

    update public.items
    set name = btrim(p_name), price = p_price, split_mode = p_split_mode,
        payer_member_id = p_payer_member_id, editor_member_id = p_editor_member_id,
        revision = revision + 1
    where id = p_item_id;
  end if;

  insert into public.item_shares (item_id, member_id, weight)
  select v_item_id, m.id, coalesce((p_weights ->> m.id::text)::int, 0)
  from public.members m where m.room_id = p_room_id;

  return jsonb_build_object('status', 'ok', 'id', v_item_id);
end;
$$;

-- 讀出名單（照加入順序，含停用狀態和收款帳號）、花費、份數和付款紀錄。
create or replace function public.get_trip(p_room_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'members', (
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id, 'name', m.name, 'is_active', m.is_active,
          'payment_bank_code', m.payment_bank_code, 'payment_account', m.payment_account
        ) order by m.sort_order, m.id
      )
      from public.members m where m.room_id = r.id
    ),
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', i.id, 'name', i.name, 'price', i.price, 'split_mode', i.split_mode,
          'payer_member_id', i.payer_member_id, 'editor_member_id', i.editor_member_id,
          'revision', i.revision,
          'weights', (
            select jsonb_object_agg(s.member_id, s.weight)
            from public.item_shares s where s.item_id = i.id
          )
        ) order by i.sort_order
      )
      from public.items i where i.room_id = r.id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'from_member_id', p.from_member_id,
          'to_member_id', p.to_member_id,
          'amount', p.amount,
          'editor_member_id', p.editor_member_id,
          'revision', p.revision
        ) order by p.sort_order, p.id
      )
      from public.trip_payments p where p.room_id = r.id
    ), '[]'::jsonb)
  )
  from public.rooms r where r.id = p_room_id and r.type = 'trip';
$$;

revoke execute on function public.add_trip_member(uuid, text) from public, anon, authenticated;
grant execute on function public.add_trip_member(uuid, text) to service_role;
revoke execute on function public.update_trip_member(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.update_trip_member(uuid, uuid, text, boolean) to service_role;
