-- 旅行房間的付款紀錄與成員收款帳號。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

-- 每個成員可以留自己的銀行代碼和帳號，規則和 rooms 的付款資訊相同
alter table public.members
  add column payment_bank_code text check (payment_bank_code ~ '^[0-9]{3}$'),
  add column payment_account text check (payment_account ~ '^[0-9]{4,20}$'),
  add constraint members_payment_pair
    check ((payment_bank_code is null) = (payment_account is null));

-- 旅行房間的付款紀錄：誰付給誰、多少錢。隨時都能記，金額可以改。
-- revision 每改一次加 1，兩個人同時改同一筆時，後存的才擋得住。
create table public.trip_payments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  from_member_id uuid not null,
  to_member_id uuid not null,
  amount int not null check (amount between 1 and 10000000),
  editor_member_id uuid,
  revision int not null default 1 check (revision >= 1),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  constraint trip_payments_distinct_members check (from_member_id <> to_member_id),
  constraint trip_payments_from_fk
    foreign key (from_member_id, room_id)
    references public.members (id, room_id)
    on delete cascade,
  constraint trip_payments_to_fk
    foreign key (to_member_id, room_id)
    references public.members (id, room_id)
    on delete cascade,
  constraint trip_payments_editor_fk
    foreign key (editor_member_id, room_id)
    references public.members (id, room_id)
    on delete set null (editor_member_id)
);

create index trip_payments_room_idx on public.trip_payments (room_id, sort_order, id);
create index trip_payments_from_idx on public.trip_payments (from_member_id, room_id);
create index trip_payments_to_idx on public.trip_payments (to_member_id, room_id);
create index trip_payments_editor_idx on public.trip_payments (editor_member_id, room_id);

alter table public.trip_payments enable row level security;
revoke all on public.trip_payments from anon, authenticated;

-- 一次讀完名單（含收款帳號）、花費、份數和付款紀錄
create or replace function public.get_trip(p_room_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'members', (
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'name', m.name,
          'payment_bank_code', m.payment_bank_code,
          'payment_account', m.payment_account
        ) order by m.id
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

-- 新增或修改一筆付款紀錄。p_payment_id 空值代表新增。
-- 非房主時，新增只能記自己付出的款項；修改則是原本的付款人或收款人都能改，且改完仍須包含自己。
create function public.save_trip_payment(
  p_room_id uuid,
  p_payment_id uuid,
  p_revision int,
  p_is_owner boolean,
  p_actor_member_id uuid,
  p_from_member_id uuid,
  p_to_member_id uuid,
  p_amount int
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_payment_count int;
  v_payment_id uuid := p_payment_id;
  v_existing_from uuid;
  v_existing_to uuid;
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

  if p_is_owner is null then
    raise exception 'is_owner is required' using errcode = '23514';
  end if;
  if p_from_member_id is null or p_to_member_id is null or p_from_member_id = p_to_member_id then
    raise exception 'invalid payment members' using errcode = '23514';
  end if;
  if p_amount is null or p_amount not between 1 and 10000000 then
    raise exception 'payment amount out of range' using errcode = '23514';
  end if;
  if not p_is_owner and p_actor_member_id is null then
    raise exception 'actor is required' using errcode = '23514';
  end if;
  if not exists (select 1 from public.members where id = p_from_member_id and room_id = p_room_id)
    or not exists (select 1 from public.members where id = p_to_member_id and room_id = p_room_id)
    or (
      p_actor_member_id is not null
      and not exists (select 1 from public.members where id = p_actor_member_id and room_id = p_room_id)
    ) then
    raise exception 'member not in room' using errcode = '23514';
  end if;

  if p_payment_id is null then
    if not p_is_owner and p_actor_member_id <> p_from_member_id then
      return jsonb_build_object('status', 'forbidden');
    end if;

    select count(*) into v_payment_count from public.trip_payments where room_id = p_room_id;
    if v_payment_count >= 200 then
      return jsonb_build_object('status', 'too_many_payments');
    end if;

    insert into public.trip_payments (
      room_id, from_member_id, to_member_id, amount, editor_member_id, sort_order
    )
    values (
      p_room_id, p_from_member_id, p_to_member_id, p_amount, p_actor_member_id,
      (select coalesce(max(sort_order) + 1, 0) from public.trip_payments where room_id = p_room_id)
    )
    returning id into v_payment_id;
  else
    select from_member_id, to_member_id, revision into v_existing_from, v_existing_to, v_revision
    from public.trip_payments where id = p_payment_id and room_id = p_room_id;
    if not found then
      return jsonb_build_object('status', 'payment_not_found');
    end if;
    -- 先比版本。對象剛被換掉的人要看到最新的內容，不是沒有權限
    if v_revision is distinct from p_revision then
      return jsonb_build_object('status', 'stale');
    end if;
    if not p_is_owner and (
      p_actor_member_id not in (v_existing_from, v_existing_to)
      or p_actor_member_id not in (p_from_member_id, p_to_member_id)
    ) then
      return jsonb_build_object('status', 'forbidden');
    end if;

    update public.trip_payments
    set from_member_id = p_from_member_id,
        to_member_id = p_to_member_id,
        amount = p_amount,
        editor_member_id = p_actor_member_id,
        revision = revision + 1
    where id = p_payment_id;
  end if;

  return jsonb_build_object('status', 'ok', 'id', v_payment_id);
end;
$$;

-- 刪除一筆付款紀錄。非房主時，只有付錢的人或收錢的人能刪。
create function public.delete_trip_payment(
  p_room_id uuid,
  p_payment_id uuid,
  p_revision int,
  p_is_owner boolean,
  p_actor_member_id uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_from uuid;
  v_to uuid;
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

  if p_is_owner is null then
    raise exception 'is_owner is required' using errcode = '23514';
  end if;
  if not p_is_owner and p_actor_member_id is null then
    raise exception 'actor is required' using errcode = '23514';
  end if;
  if p_actor_member_id is not null
    and not exists (select 1 from public.members where id = p_actor_member_id and room_id = p_room_id) then
    raise exception 'member not in room' using errcode = '23514';
  end if;

  select from_member_id, to_member_id, revision into v_from, v_to, v_revision
  from public.trip_payments where id = p_payment_id and room_id = p_room_id;
  if not found then
    return jsonb_build_object('status', 'payment_not_found');
  end if;
  if v_revision is distinct from p_revision then
    return jsonb_build_object('status', 'stale');
  end if;
  if not p_is_owner and p_actor_member_id not in (v_from, v_to) then
    return jsonb_build_object('status', 'forbidden');
  end if;

  delete from public.trip_payments where id = p_payment_id;
  return jsonb_build_object('status', 'ok', 'id', p_payment_id);
end;
$$;

-- 更新旅行房間成員的收款帳號。非房主時只能改自己的帳號，房主可代填。
-- p_bank_code、p_account 都傳 null 代表清除。
-- p_previous_* 是打開當下的帳號，和現在不同就不寫入，才不會蓋掉別人剛填的。
create function public.set_trip_member_account(
  p_room_id uuid,
  p_member_id uuid,
  p_is_owner boolean,
  p_actor_member_id uuid,
  p_bank_code text,
  p_account text,
  p_previous_bank_code text,
  p_previous_account text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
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

  if p_is_owner is null then
    raise exception 'is_owner is required' using errcode = '23514';
  end if;
  if not p_is_owner and p_actor_member_id is null then
    raise exception 'actor is required' using errcode = '23514';
  end if;
  if p_actor_member_id is not null
    and not exists (select 1 from public.members where id = p_actor_member_id and room_id = p_room_id) then
    raise exception 'member not in room' using errcode = '23514';
  end if;
  if not exists (select 1 from public.members where id = p_member_id and room_id = p_room_id) then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not p_is_owner and p_actor_member_id <> p_member_id then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if exists (
    select 1 from public.members
    where id = p_member_id
      and (
        payment_bank_code is distinct from p_previous_bank_code
        or payment_account is distinct from p_previous_account
      )
  ) then
    return jsonb_build_object('status', 'stale');
  end if;

  update public.members
  set payment_bank_code = p_bank_code,
      payment_account = p_account
  where id = p_member_id and room_id = p_room_id;

  return jsonb_build_object('status', 'ok', 'id', p_member_id);
end;
$$;

revoke execute on function public.save_trip_payment(uuid, uuid, int, boolean, uuid, uuid, uuid, int)
  from public, anon, authenticated;
grant execute on function public.save_trip_payment(uuid, uuid, int, boolean, uuid, uuid, uuid, int)
  to service_role;

revoke execute on function public.delete_trip_payment(uuid, uuid, int, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.delete_trip_payment(uuid, uuid, int, boolean, uuid)
  to service_role;

revoke execute on function public.set_trip_member_account(uuid, uuid, boolean, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.set_trip_member_account(uuid, uuid, boolean, uuid, text, text, text, text)
  to service_role;
