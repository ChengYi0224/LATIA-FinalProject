-- 房主用兩台裝置同時編輯時，後存的不能蓋掉先存的。
-- 打開編輯時記下版本，儲存時不同就不寫入。

-- 只算房主在編輯頁能改的內容。大家認領、付款、投票都不會讓版本改變，才不會打斷編輯。
create function public.room_edit_version(p_room_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select md5(jsonb_build_array(
    (select jsonb_build_array(r.name, r.expected_total, r.service_fee_pct, r.payment_bank_code,
        r.payment_account, r.payer_member_id)
      from public.rooms r where r.id = p_room_id),
    (select jsonb_agg(jsonb_build_array(m.id, m.name, m.round_up) order by m.id)
      from public.members m where m.room_id = p_room_id),
    (select jsonb_agg(jsonb_build_array(i.id, i.name, i.price, i.split_mode, i.sort_order,
        i.claimable, i.quantity) order by i.id)
      from public.items i where i.room_id = p_room_id),
    (select jsonb_agg(jsonb_build_array(s.item_id, s.member_id, s.weight) order by s.item_id, s.member_id)
      from public.item_shares s
      join public.items i on i.id = s.item_id
      where i.room_id = p_room_id and not i.claimable),
    (select jsonb_agg(jsonb_build_array(q.id, q.text, q.required_votes, q.sort_order) order by q.id)
      from public.questions q where q.room_id = p_room_id)
  )::text);
$$;

-- 指紋多算版本，網站比對完版本到寫入之間又有人存過，update_room 會回 stale。
create or replace function public.room_fingerprint(p_room_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select md5(jsonb_build_array(
    public.room_edit_version(p_room_id),
    (select jsonb_agg(to_jsonb(m) order by m.id) from public.members m where m.room_id = p_room_id),
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.items i where i.room_id = p_room_id),
    (select jsonb_agg(to_jsonb(s) order by s.item_id, s.member_id)
      from public.item_shares s
      join public.items i on i.id = s.item_id
      where i.room_id = p_room_id)
  )::text);
$$;

revoke execute on function public.room_edit_version(uuid) from public, anon, authenticated;
grant execute on function public.room_edit_version(uuid) to service_role;
