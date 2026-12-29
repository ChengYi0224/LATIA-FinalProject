-- 房間建好之後，房主可以回去編輯。
-- 網站先讀帳單、算出誰的金額會變，再呼叫 update_room 寫入。
-- 中間有人改了認領或勾了「已收到」時，指紋會對不上，回 stale 讓網站重算。

create function public.room_fingerprint(p_room_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select md5(jsonb_build_array(
    (select jsonb_build_array(r.service_fee_pct, r.payer_member_id, r.expected_total)
      from public.rooms r where r.id = p_room_id),
    (select jsonb_agg(to_jsonb(m) order by m.id) from public.members m where m.room_id = p_room_id),
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.items i where i.room_id = p_room_id),
    (select jsonb_agg(to_jsonb(s) order by s.item_id, s.member_id)
      from public.item_shares s
      join public.items i on i.id = s.item_id
      where i.room_id = p_room_id)
  )::text);
$$;

-- 把整間房換成傳進來的內容。名單、品項和題目帶著 id 的是原本就有的，沒帶的是新增，
-- 原本有而沒傳的就刪掉。成員的 id 不變，大家選過的身分都留著。
-- 房主沒改過的認領由網站填成最新的，指紋對得上才會寫入。
create function public.update_room(
  p_room_id uuid,
  p_fingerprint text,
  p_name text,
  p_expected_total int,
  p_service_fee_pct numeric,
  p_payment_bank_code text,
  p_payment_account text,
  p_members jsonb,
  p_payer_index int,
  p_items jsonb,
  p_questions jsonb,
  p_unpaid_ids uuid[]
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_room public.rooms;
  v_member_ids uuid[] := '{}'::uuid[];
  v_item_ids uuid[] := '{}'::uuid[];
  v_question_ids uuid[];
  v_entry jsonb;
  v_id uuid;
  v_ord bigint;
  v_q public.questions;
  v_text text;
  v_template_id uuid;
  v_pct int;
  v_required int;
begin
  if p_name is null or p_expected_total is null or p_unpaid_ids is null
    or jsonb_typeof(p_members) is distinct from 'array'
    or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_questions) is distinct from 'array' then
    raise exception 'missing required room fields' using errcode = '23514';
  end if;

  -- 上鎖的順序和認領一樣：房間、名單，最後才是題目
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then return 'not_found'; end if;
  if v_room.status = 'closed' then return 'room_closed'; end if;
  perform 1 from public.members where room_id = p_room_id order by id for update;
  perform 1 from public.questions where room_id = p_room_id order by id for update;

  if p_fingerprint is distinct from public.room_fingerprint(p_room_id) then
    return 'stale';
  end if;

  if v_room.type = 'signal' then
    if jsonb_array_length(p_members) > 0 or jsonb_array_length(p_items) > 0
      or p_payer_index is not null then
      raise exception 'signal room cannot have members, items, or payer' using errcode = '23514';
    end if;
    if jsonb_array_length(p_questions) < 1 then
      raise exception 'signal room requires at least one question' using errcode = '23514';
    end if;
  else
    if p_expected_total <> jsonb_array_length(p_members) then
      raise exception 'expected_total must equal member count' using errcode = '23514';
    end if;
    if p_payer_index is null or p_payer_index < 0 or p_payer_index >= p_expected_total then
      raise exception 'payer_index out of range' using errcode = '23514';
    end if;
    if jsonb_array_length(p_questions) > 0 and p_expected_total < 3 then
      raise exception 'rooms with questions require at least 3 members' using errcode = '23514';
    end if;
  end if;
  if jsonb_array_length(p_items) > 100 or jsonb_array_length(p_questions) > 20 then
    raise exception 'too many items or questions' using errcode = '23514';
  end if;

  -- 帶著 id 的不能重複
  if exists (
    select 1 from (
      select 1 as kind, e ->> 'id' as id from jsonb_array_elements(p_members) as t(e)
      union all select 2, e ->> 'id' from jsonb_array_elements(p_items) as t(e)
      union all select 3, e ->> 'id' from jsonb_array_elements(p_questions) as t(e)
    ) as wanted
    where wanted.id is not null
    group by wanted.kind, wanted.id
    having count(*) > 1
  ) then
    raise exception 'duplicate id' using errcode = '23514';
  end if;

  -- 帶著 id 卻不在這間房裡，代表別台裝置刪掉了
  if exists (
    select 1 from jsonb_array_elements(p_members) as t(e)
    where e ->> 'id' is not null and not exists (
      select 1 from public.members m where m.room_id = p_room_id and m.id::text = e ->> 'id')
  ) or exists (
    select 1 from jsonb_array_elements(p_items) as t(e)
    where e ->> 'id' is not null and not exists (
      select 1 from public.items i where i.room_id = p_room_id and i.id::text = e ->> 'id')
  ) or exists (
    select 1 from jsonb_array_elements(p_questions) as t(e)
    where e ->> 'id' is not null and not exists (
      select 1 from public.questions q where q.room_id = p_room_id and q.id::text = e ->> 'id')
  ) then
    return 'gone';
  end if;

  -- 還沒揭曉的題目，投過的票不能比改完的人數多
  if exists (
    select 1 from public.questions q
    join public.votes v on v.question_id = q.id
    where q.room_id = p_room_id and q.status = 'voting'
    group by q.id
    having count(*) > p_expected_total
  ) then
    return 'too_many_votes';
  end if;

  -- 有人投過或已經揭曉的題目不能刪
  select coalesce(array_agg((e ->> 'id')::uuid), '{}') into v_question_ids
  from jsonb_array_elements(p_questions) as t(e) where e ->> 'id' is not null;
  if exists (
    select 1 from public.questions q
    where q.room_id = p_room_id
      and q.id <> all (v_question_ids)
      and (q.status = 'revealed' or exists (select 1 from public.votes v where v.question_id = q.id))
  ) then
    return 'question_locked';
  end if;
  delete from public.questions where room_id = p_room_id and id <> all (v_question_ids);

  -- 人數變少時，門檻最高只能到全部的人
  update public.questions set required_votes = p_expected_total
  where room_id = p_room_id and required_votes > p_expected_total;

  update public.rooms
  set name = btrim(p_name),
    expected_total = p_expected_total,
    service_fee_pct = p_service_fee_pct,
    payment_bank_code = p_payment_bank_code,
    payment_account = p_payment_account
  where id = p_room_id;

  -- 名單
  delete from public.members m
  where m.room_id = p_room_id
    and not exists (
      select 1 from jsonb_array_elements(p_members) as t(e) where e ->> 'id' = m.id::text
    );
  -- 兩個人互換名字時中途會撞名，先換成不會重複的暫時名字
  update public.members set name = left(md5(id::text), 12) where room_id = p_room_id;

  for v_entry, v_ord in
    select t.e, t.ord from jsonb_array_elements(p_members) with ordinality as t(e, ord) order by t.ord
  loop
    if v_entry ->> 'id' is not null then
      v_id := (v_entry ->> 'id')::uuid;
      update public.members
      set name = btrim(v_entry ->> 'name'),
        round_up = coalesce((v_entry ->> 'round_up')::boolean, false) and v_ord <> p_payer_index + 1,
        paid_at = case when id = any (p_unpaid_ids) or v_ord = p_payer_index + 1 then null else paid_at end
      where id = v_id;
    else
      insert into public.members (room_id, name, round_up)
      values (
        p_room_id,
        btrim(v_entry ->> 'name'),
        coalesce((v_entry ->> 'round_up')::boolean, false) and v_ord <> p_payer_index + 1
      )
      returning id into v_id;
    end if;
    v_member_ids := array_append(v_member_ids, v_id);
  end loop;

  if v_room.type = 'bill' then
    update public.rooms set payer_member_id = v_member_ids[p_payer_index + 1] where id = p_room_id;
  end if;

  -- 品項
  delete from public.items i
  where i.room_id = p_room_id
    and not exists (
      select 1 from jsonb_array_elements(p_items) as t(e) where e ->> 'id' = i.id::text
    );

  for v_entry, v_ord in
    select t.e, t.ord from jsonb_array_elements(p_items) with ordinality as t(e, ord) order by t.ord
  loop
    if jsonb_typeof(v_entry -> 'weights') is distinct from 'array'
      or jsonb_array_length(v_entry -> 'weights') <> cardinality(v_member_ids) then
      raise exception 'item weights length must equal member count' using errcode = '23514';
    end if;
    if not coalesce((v_entry ->> 'claimable')::boolean, false)
      and (select sum(w::int) from jsonb_array_elements_text(v_entry -> 'weights') as t(w)) = 0 then
      raise exception 'item needs at least one share' using errcode = '23514';
    end if;

    if v_entry ->> 'id' is not null then
      v_id := (v_entry ->> 'id')::uuid;
      update public.items
      set name = btrim(v_entry ->> 'name'),
        price = (v_entry ->> 'price')::int,
        split_mode = v_entry ->> 'split_mode',
        claimable = coalesce((v_entry ->> 'claimable')::boolean, false),
        quantity = coalesce((v_entry ->> 'quantity')::int, 1),
        sort_order = v_ord - 1
      where id = v_id;
    else
      insert into public.items (room_id, name, price, split_mode, sort_order, claimable, quantity)
      values (
        p_room_id,
        btrim(v_entry ->> 'name'),
        (v_entry ->> 'price')::int,
        v_entry ->> 'split_mode',
        v_ord - 1,
        coalesce((v_entry ->> 'claimable')::boolean, false),
        coalesce((v_entry ->> 'quantity')::int, 1)
      )
      returning id into v_id;
    end if;

    insert into public.item_shares (item_id, member_id, weight)
    select v_id, v_member_ids[t.ord], t.w::int
    from jsonb_array_elements_text(v_entry -> 'weights') with ordinality as t(w, ord)
    on conflict (item_id, member_id) do update
      set weight = excluded.weight;
  end loop;

  -- 題目。有人投過或已經揭曉的，內容要和原本一樣
  for v_entry, v_ord in
    select t.e, t.ord from jsonb_array_elements(p_questions) with ordinality as t(e, ord) order by t.ord
  loop
    v_q := null;
    if v_entry ->> 'id' is not null then
      select * into v_q from public.questions where id = (v_entry ->> 'id')::uuid;
      update public.questions set sort_order = v_ord - 1 where id = v_q.id;
    end if;

    v_pct := null;
    if v_entry ->> 'template_id' is not null then
      select t.id, t.text, t.default_threshold_pct into v_template_id, v_text, v_pct
      from public.question_templates t
      where t.id = (v_entry ->> 'template_id')::uuid and t.is_active
      for share;
      if not found then
        raise exception 'question template not found or inactive' using errcode = '23514';
      end if;
    else
      v_text := btrim(v_entry ->> 'text');
      -- 只改門檻、文字沒動的，仍然算原本的題目模板
      v_template_id := case when v_q.text = v_text then v_q.template_id end;
    end if;
    v_pct := coalesce((v_entry ->> 'threshold_pct')::int, v_pct);
    v_required := coalesce(
      (v_entry ->> 'required_votes')::int,
      (p_expected_total * v_pct + 99) / 100
    );

    if v_q.id is null then
      insert into public.questions (room_id, template_id, text, required_votes, sort_order)
      values (p_room_id, v_template_id, v_text, v_required, v_ord - 1);
    elsif (v_text, v_required) is distinct from (v_q.text, v_q.required_votes) then
      if v_q.status = 'revealed'
        or exists (select 1 from public.votes v where v.question_id = v_q.id) then
        -- 前面已經改過名單和品項，用例外整筆還原
        raise exception 'question already has votes' using errcode = 'QLOCK';
      end if;
      update public.questions
      set template_id = v_template_id, text = v_text, required_votes = v_required
      where id = v_q.id;
    end if;
  end loop;

  return 'ok';
exception when sqlstate 'QLOCK' then
  return 'question_locked';
end;
$$;

revoke execute on function public.room_fingerprint(uuid) from public, anon, authenticated;
revoke execute on function public.update_room(
  uuid, text, text, int, numeric, text, text, jsonb, int, jsonb, jsonb, uuid[]
) from public, anon, authenticated;
grant execute on function public.room_fingerprint(uuid) to service_role;
grant execute on function public.update_room(
  uuid, text, text, int, numeric, text, text, jsonb, int, jsonb, jsonb, uuid[]
) to service_role;
