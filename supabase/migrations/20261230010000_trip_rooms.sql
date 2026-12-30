-- 新的房間類型「旅行」：建房只有名單，花費之後大家一筆一筆加，每筆各自記誰先付。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

alter table public.rooms drop constraint rooms_type_check;
alter table public.rooms add constraint rooms_type_check
  check (type in ('bill', 'signal', 'trip'));

-- 只有旅行房間會用到這三欄，分帳房間的付款人在 rooms.payer_member_id。
-- payer_member_id 是這筆誰先付，editor_member_id 是最後編輯的人。
-- revision 每改一次加 1，兩個人同時改同一筆時，後存的才擋得住
alter table public.items
  add column payer_member_id uuid,
  add column editor_member_id uuid,
  add column revision int not null default 1;
alter table public.items
  add constraint items_payer_fk
  foreign key (payer_member_id, room_id)
  references public.members (id, room_id)
  on delete cascade;
alter table public.items
  add constraint items_editor_fk
  foreign key (editor_member_id, room_id)
  references public.members (id, room_id)
  on delete set null (editor_member_id);
create index items_payer_idx on public.items (payer_member_id, room_id);
create index items_editor_idx on public.items (editor_member_id, room_id);

create function public.create_trip_room(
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

  -- 名單都是照 id 排，先把產生的 id 排好再照輸入順序發，畫面才會和輸入時一樣
  insert into public.members (id, room_id, name)
  select ids.id, v_room_id, v_names[ids.n]
  from (
    select g.id, row_number() over (order by g.id) as n
    from (select gen_random_uuid() as id from generate_series(1, cardinality(v_names))) as g
  ) as ids;

  return jsonb_build_object('id', v_room_id, 'code', p_code);
end;
$$;

-- 新增或修改一筆花費。p_item_id 空值代表新增。
-- p_revision 是打開這筆花費時的版本，和現在不同就不寫入，回 stale。新增時不看。
-- p_weights 是 {成員 id: 份數}，要列出全部的人，不用分的填 0。
create function public.save_trip_item(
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
  -- 鎖住房間：同時新增好幾筆時，筆數上限和「已關閉」才擋得住
  select status, expected_total into v_status, v_member_count
  from public.rooms where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'room_closed');
  end if;

  if p_payer_member_id is null or p_editor_member_id is null then
    raise exception 'payer and editor are required' using errcode = '23514';
  end if;
  if p_weights is null or jsonb_typeof(p_weights) <> 'object' then
    raise exception 'weights must be an object' using errcode = '23514';
  end if;
  if (select count(*) from jsonb_object_keys(p_weights)) <> v_member_count then
    raise exception 'weights must list every member' using errcode = '23514';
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

  if p_item_id is null then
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
    select revision into v_revision
    from public.items where id = p_item_id and room_id = p_room_id;
    if not found then
      return jsonb_build_object('status', 'item_not_found');
    end if;
    if v_revision is distinct from p_revision then
      return jsonb_build_object('status', 'stale');
    end if;

    -- 份數要先清掉，否則改成平分時，舊的份數會和新的分法對不上
    delete from public.item_shares where item_id = p_item_id;

    update public.items
    set name = btrim(p_name), price = p_price, split_mode = p_split_mode,
        payer_member_id = p_payer_member_id, editor_member_id = p_editor_member_id,
        revision = revision + 1
    where id = p_item_id;
  end if;

  insert into public.item_shares (item_id, member_id, weight)
  select v_item_id, m.id, (p_weights ->> m.id::text)::int
  from public.members m where m.room_id = p_room_id;

  return jsonb_build_object('status', 'ok', 'id', v_item_id);
end;
$$;

create function public.delete_trip_item(p_room_id uuid, p_item_id uuid, p_revision int)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_revision int;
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

  select revision into v_revision
  from public.items where id = p_item_id and room_id = p_room_id;
  if not found then
    return jsonb_build_object('status', 'item_not_found');
  end if;
  -- 確認刪除時看到的內容，要和現在的一樣
  if v_revision is distinct from p_revision then
    return jsonb_build_object('status', 'stale');
  end if;

  delete from public.items where id = p_item_id;
  return jsonb_build_object('status', 'ok', 'id', p_item_id);
end;
$$;

-- 一次讀完名單、花費和份數。分開讀的話，中間有人改花費，會把新舊資料混在一起算錯錢
create function public.get_trip(p_room_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'members', (
      select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) order by m.id)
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
    ), '[]'::jsonb)
  )
  from public.rooms r where r.id = p_room_id and r.type = 'trip';
$$;

revoke execute on function public.get_trip(uuid) from public, anon, authenticated;
grant execute on function public.get_trip(uuid) to service_role;
revoke execute on function public.create_trip_room(text, text, text, text[]) from public, anon, authenticated;
grant execute on function public.create_trip_room(text, text, text, text[]) to service_role;
revoke execute on function public.save_trip_item(uuid, uuid, int, uuid, text, int, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_trip_item(uuid, uuid, int, uuid, text, int, uuid, text, jsonb) to service_role;
revoke execute on function public.delete_trip_item(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.delete_trip_item(uuid, uuid, int) to service_role;
