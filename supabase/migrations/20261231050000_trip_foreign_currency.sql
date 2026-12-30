-- 旅行花費可以記外幣，結算仍一律用台幣（ADR 0013）。
-- items.price 存換算後的台幣整數元，存進去後不重算。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

alter table public.items
  add column currency text not null default 'TWD'
    check (currency in ('TWD', 'JPY', 'USD', 'EUR', 'KRW', 'CNY', 'HKD', 'THB')),
  add column original_amount numeric(11, 2)
    check (original_amount between 0 and 100000000),
  add column exchange_rate numeric(10, 6)
    check (exchange_rate > 0 and exchange_rate <= 1000),
  add constraint items_foreign_currency_pair check (
    case when currency = 'TWD'
      then original_amount is null and exchange_rate is null
      else original_amount is not null and exchange_rate is not null
    end
  );

-- 多了三個參數，要先移除舊的，不然會有兩個同名的函式。
drop function public.save_trip_item(uuid, uuid, int, uuid, text, int, uuid, text, jsonb);

-- 和之前一樣，多存外幣。省略外幣的三個參數就是台幣，程式還沒更新時也能用。
-- 幣別、金額和匯率合不合規定，由資料表的 check 擋。
create function public.save_trip_item(
  p_room_id uuid,
  p_item_id uuid,
  p_revision int,
  p_editor_member_id uuid,
  p_name text,
  p_price int,
  p_payer_member_id uuid,
  p_split_mode text,
  p_weights jsonb,
  p_currency text default 'TWD',
  p_original_amount numeric default null,
  p_exchange_rate numeric default null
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
      room_id, name, price, split_mode, payer_member_id, editor_member_id,
      currency, original_amount, exchange_rate, sort_order
    )
    values (
      p_room_id, btrim(p_name), p_price, p_split_mode, p_payer_member_id, p_editor_member_id,
      p_currency, p_original_amount, p_exchange_rate,
      (select coalesce(max(sort_order) + 1, 0) from public.items where room_id = p_room_id)
    )
    returning id into v_item_id;
  else
    -- 份數要先清掉，否則改成平分時，舊的份數會和新的分法對不上
    delete from public.item_shares where item_id = p_item_id;

    update public.items
    set name = btrim(p_name), price = p_price, split_mode = p_split_mode,
        payer_member_id = p_payer_member_id, editor_member_id = p_editor_member_id,
        currency = p_currency, original_amount = p_original_amount,
        exchange_rate = p_exchange_rate, revision = revision + 1
    where id = p_item_id;
  end if;

  insert into public.item_shares (item_id, member_id, weight)
  select v_item_id, m.id, coalesce((p_weights ->> m.id::text)::int, 0)
  from public.members m where m.room_id = p_room_id;

  return jsonb_build_object('status', 'ok', 'id', v_item_id);
end;
$$;

-- 和之前一樣，每筆花費多回傳幣別、原幣金額和匯率。
create or replace function public.get_trip(p_room_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'settlement_method', r.settlement_method,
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
          'currency', i.currency, 'original_amount', i.original_amount,
          'exchange_rate', i.exchange_rate,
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

revoke execute on function public.save_trip_item(uuid, uuid, int, uuid, text, int, uuid, text, jsonb, text, numeric, numeric) from public, anon, authenticated;
grant execute on function public.save_trip_item(uuid, uuid, int, uuid, text, int, uuid, text, jsonb, text, numeric, numeric) to service_role;
