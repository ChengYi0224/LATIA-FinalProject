-- 旅行房間支援兩種結算方式：互相抵銷（net，預設）與還給付款的人（direct）。
-- 合併進 main 時，Supabase 會自動套用這份檔案。

alter table public.rooms
  add column settlement_method text not null default 'net'
  check (settlement_method in ('net', 'direct'));

alter table public.rooms
  add constraint rooms_non_trip_settlement
  check (type = 'trip' or settlement_method = 'net');

-- 多回傳 settlement_method，讀旅行房間時一起拿到結算方式。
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

-- 切換旅行房間的結算方式。誰是房主由 API 用房主金鑰檢查。
-- 這裡鎖住房間確認尚未關閉；若已有付款紀錄且尚未確認（p_confirmed = false），回 payments_exist。
create function public.set_trip_settlement_method(
  p_room_id uuid,
  p_method text,
  p_confirmed boolean
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
  v_current_method text;
begin
  select status, settlement_method into v_status, v_current_method
  from public.rooms where id = p_room_id and type = 'trip'
  for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'room_closed');
  end if;
  if p_method is null or p_method not in ('net', 'direct') then
    raise exception 'invalid settlement method' using errcode = '23514';
  end if;
  if p_confirmed is null then
    raise exception 'confirmed flag is required' using errcode = '23514';
  end if;

  if v_current_method is distinct from p_method
    and not p_confirmed
    and exists (select 1 from public.trip_payments where room_id = p_room_id)
  then
    return jsonb_build_object('status', 'payments_exist');
  end if;

  update public.rooms
  set settlement_method = p_method
  where id = p_room_id;

  return jsonb_build_object('status', 'ok', 'settlement_method', p_method);
end;
$$;

revoke execute on function public.set_trip_settlement_method(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.set_trip_settlement_method(uuid, text, boolean) to service_role;
