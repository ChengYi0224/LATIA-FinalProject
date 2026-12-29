-- 品項可以讓大家自己認領：開房的人可以先幫人填幾個，其他的成員進房後自己選。
-- 還沒有人認領的先算付款人的，認領的總數超過 quantity 時照各自的個數分。

alter table public.items add column claimable boolean not null default false;
alter table public.items add column quantity int not null default 1
  check (quantity between 1 and 99);
-- 平分的份數只有 0 和 1，認領要記個數，所以一律用按比例
alter table public.items add constraint items_claimable_ratio
  check (not claimable or split_mode = 'ratio');

-- 建房函式多收品項的 claimable 和 quantity，其他和原本一樣。省略時是 false 和 1
create or replace function public.create_room(
  p_code text,
  p_name text,
  p_type text,
  p_expected_total int,
  p_owner_key_hash text,
  p_service_fee_pct numeric default 0,
  p_payment_bank_code text default null,
  p_payment_account text default null,
  p_members jsonb default '[]'::jsonb,
  p_payer_index int default null,
  p_items jsonb default '[]'::jsonb,
  p_questions jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_room_id uuid;
  v_room_code text;
  v_member_count int;
  v_item_count int;
  v_question_count int;
  v_member_ids uuid[] := '{}'::uuid[];
  v_member_names text[] := '{}'::text[];
  v_member_obj jsonb;
  v_member_name text;
  v_member_round_up boolean;
  v_member_id uuid;
  v_service_fee_pct numeric;
  v_item_obj jsonb;
  v_item_name text;
  v_item_price_num numeric;
  v_item_price int;
  v_split_mode text;
  v_claimable boolean;
  v_quantity_num numeric;
  v_weights jsonb;
  v_weight_val jsonb;
  v_weight_num numeric;
  v_weight int;
  v_weight_sum int;
  v_item_id uuid;
  v_q_obj jsonb;
  v_template_id uuid;
  v_tpl_text text;
  v_tpl_pct int;
  v_has_template boolean;
  v_has_text boolean;
  v_q_text text;
  v_has_required boolean;
  v_has_pct boolean;
  v_req_num numeric;
  v_required_votes int;
  v_pct_num numeric;
  v_pct int;
  v_idx int;
  v_w_idx int;
  v_q_idx int;
begin
  if p_type is null or p_type not in ('bill', 'signal') then
    raise exception 'invalid room type' using errcode = '23514';
  end if;
  if p_code is null or p_name is null or p_expected_total is null or p_owner_key_hash is null then
    raise exception 'missing required room fields' using errcode = '23514';
  end if;

  v_service_fee_pct := coalesce(p_service_fee_pct, 0);
  if v_service_fee_pct < 0
    or v_service_fee_pct > 100
    or (v_service_fee_pct * 100) <> trunc(v_service_fee_pct * 100) then
    raise exception 'invalid service_fee_pct' using errcode = '23514';
  end if;

  if p_members is null or jsonb_typeof(p_members) <> 'array' then
    raise exception 'members must be an array' using errcode = '23514';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be an array' using errcode = '23514';
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'questions must be an array' using errcode = '23514';
  end if;

  v_member_count := jsonb_array_length(p_members);
  v_item_count := jsonb_array_length(p_items);
  v_question_count := jsonb_array_length(p_questions);

  if v_item_count > 100 then
    raise exception 'too many items' using errcode = '23514';
  end if;
  if v_question_count > 20 then
    raise exception 'too many questions' using errcode = '23514';
  end if;

  if p_type = 'signal' then
    if v_member_count > 0 or v_item_count > 0 or p_payer_index is not null then
      raise exception 'signal room cannot have members, items, or payer' using errcode = '23514';
    end if;
    if v_question_count < 1 then
      raise exception 'signal room requires at least one question' using errcode = '23514';
    end if;
  else
    if v_member_count < 2 or v_member_count > 200 then
      raise exception 'bill room requires 2 to 200 members' using errcode = '23514';
    end if;
    if p_expected_total <> v_member_count then
      raise exception 'expected_total must equal member count' using errcode = '23514';
    end if;
    if p_payer_index is null or p_payer_index < 0 or p_payer_index >= v_member_count then
      raise exception 'payer_index out of range' using errcode = '23514';
    end if;
    if v_question_count > 0 and v_member_count < 3 then
      raise exception 'rooms with questions require at least 3 members' using errcode = '23514';
    end if;
  end if;

  insert into public.rooms (
    code,
    name,
    type,
    expected_total,
    service_fee_pct,
    payment_bank_code,
    payment_account,
    payer_member_id,
    owner_key_hash
  ) values (
    p_code,
    btrim(p_name),
    p_type,
    p_expected_total,
    v_service_fee_pct::numeric(5, 2),
    p_payment_bank_code,
    p_payment_account,
    null,
    p_owner_key_hash
  )
  returning id, code into v_room_id, v_room_code;

  if p_type = 'bill' then
    for v_idx in 0 .. v_member_count - 1 loop
      v_member_obj := p_members -> v_idx;
      if jsonb_typeof(v_member_obj) <> 'object'
        or jsonb_typeof(v_member_obj -> 'name') <> 'string' then
        raise exception 'invalid member entry' using errcode = '23514';
      end if;

      if (v_member_obj ? 'round_up') and jsonb_typeof(v_member_obj -> 'round_up') <> 'null' then
        if jsonb_typeof(v_member_obj -> 'round_up') <> 'boolean' then
          raise exception 'invalid member round_up' using errcode = '23514';
        end if;
        v_member_round_up := (v_member_obj ->> 'round_up')::boolean;
      else
        v_member_round_up := false;
      end if;

      -- 付款人吸收差額，強制不啟用無條件進位
      if v_idx = p_payer_index then
        v_member_round_up := false;
      end if;

      v_member_name := btrim(v_member_obj ->> 'name');
      if v_member_name = any (v_member_names) then
        raise exception 'duplicate member name' using errcode = '23514';
      end if;
      v_member_names := array_append(v_member_names, v_member_name);

      insert into public.members (room_id, name, round_up)
      values (v_room_id, v_member_name, v_member_round_up)
      returning id into v_member_id;

      v_member_ids := array_append(v_member_ids, v_member_id);
    end loop;

    update public.rooms
    set payer_member_id = v_member_ids[p_payer_index + 1]
    where id = v_room_id;

    for v_idx in 0 .. v_item_count - 1 loop
      v_item_obj := p_items -> v_idx;
      if jsonb_typeof(v_item_obj) <> 'object'
        or jsonb_typeof(v_item_obj -> 'name') <> 'string'
        or jsonb_typeof(v_item_obj -> 'price') <> 'number'
        or jsonb_typeof(v_item_obj -> 'split_mode') <> 'string'
        or jsonb_typeof(v_item_obj -> 'weights') <> 'array' then
        raise exception 'invalid item entry' using errcode = '23514';
      end if;

      begin
        v_item_price_num := (v_item_obj ->> 'price')::numeric;
      exception when numeric_value_out_of_range or invalid_text_representation then
        raise exception 'invalid item price' using errcode = '23514';
      end;

      if v_item_price_num <> trunc(v_item_price_num)
        or v_item_price_num < 0
        or v_item_price_num > 100000 then
        raise exception 'item price out of range' using errcode = '23514';
      end if;

      v_item_name := btrim(v_item_obj ->> 'name');
      v_item_price := v_item_price_num::int;
      v_split_mode := v_item_obj ->> 'split_mode';

      v_claimable := false;
      if (v_item_obj ? 'claimable') and jsonb_typeof(v_item_obj -> 'claimable') <> 'null' then
        if jsonb_typeof(v_item_obj -> 'claimable') <> 'boolean' then
          raise exception 'invalid claimable value' using errcode = '23514';
        end if;
        v_claimable := (v_item_obj ->> 'claimable')::boolean;
      end if;

      v_quantity_num := 1;
      if (v_item_obj ? 'quantity') and jsonb_typeof(v_item_obj -> 'quantity') <> 'null' then
        if jsonb_typeof(v_item_obj -> 'quantity') <> 'number' then
          raise exception 'invalid quantity value' using errcode = '23514';
        end if;
        v_quantity_num := (v_item_obj ->> 'quantity')::numeric;
        if v_quantity_num <> trunc(v_quantity_num) or v_quantity_num < 1 or v_quantity_num > 99 then
          raise exception 'item quantity out of range' using errcode = '23514';
        end if;
      end if;
      v_weights := v_item_obj -> 'weights';

      if jsonb_array_length(v_weights) <> v_member_count then
        raise exception 'item weights length must equal member count' using errcode = '23514';
      end if;

      v_weight_sum := 0;
      for v_w_idx in 0 .. v_member_count - 1 loop
        v_weight_val := v_weights -> v_w_idx;
        if jsonb_typeof(v_weight_val) <> 'number' then
          raise exception 'item share weight must be a number' using errcode = '23514';
        end if;

        begin
          v_weight_num := (v_weight_val #>> '{}')::numeric;
        exception when numeric_value_out_of_range or invalid_text_representation then
          raise exception 'invalid item share weight' using errcode = '23514';
        end;

        if v_weight_num <> trunc(v_weight_num)
          or v_weight_num < 0
          or v_weight_num > 99 then
          raise exception 'item share weight out of range' using errcode = '23514';
        end if;

        v_weight := v_weight_num::int;
        v_weight_sum := v_weight_sum + v_weight;
      end loop;

      if not v_claimable and v_weight_sum <= 0 then
        raise exception 'each item must have at least one positive share' using errcode = '23514';
      end if;

      insert into public.items (room_id, name, price, split_mode, sort_order, claimable, quantity)
      values (v_room_id, v_item_name, v_item_price, v_split_mode, v_idx, v_claimable, v_quantity_num::int)
      returning id into v_item_id;

      insert into public.item_shares (item_id, member_id, weight)
      select v_item_id, v_member_ids[t.ord], t.val::int
      from jsonb_array_elements_text(v_weights) with ordinality as t(val, ord);
    end loop;
  end if;

  for v_q_idx in 0 .. v_question_count - 1 loop
    v_q_obj := p_questions -> v_q_idx;
    if jsonb_typeof(v_q_obj) <> 'object' then
      raise exception 'invalid question entry' using errcode = '23514';
    end if;

    v_has_template := (v_q_obj ? 'template_id') and jsonb_typeof(v_q_obj -> 'template_id') <> 'null';
    v_has_text := (v_q_obj ? 'text') and jsonb_typeof(v_q_obj -> 'text') <> 'null';

    if v_has_template and v_has_text then
      raise exception 'specify either template_id or text' using errcode = '23514';
    end if;
    if not v_has_template and not v_has_text then
      raise exception 'question requires template_id or text' using errcode = '23514';
    end if;

    v_template_id := null;
    v_tpl_pct := null;

    if v_has_template then
      if jsonb_typeof(v_q_obj -> 'template_id') <> 'string' then
        raise exception 'invalid template_id' using errcode = '23514';
      end if;
      begin
        v_template_id := (v_q_obj ->> 'template_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid template_id' using errcode = '23514';
      end;

      select text, default_threshold_pct
        into v_tpl_text, v_tpl_pct
      from public.question_templates
      where id = v_template_id and is_active
      for share;

      if not found then
        raise exception 'question template not found or inactive' using errcode = '23514';
      end if;

      v_q_text := v_tpl_text;
    else
      if jsonb_typeof(v_q_obj -> 'text') <> 'string' then
        raise exception 'custom question text is required' using errcode = '23514';
      end if;
      v_q_text := btrim(v_q_obj ->> 'text');
    end if;

    v_has_required := (v_q_obj ? 'required_votes') and jsonb_typeof(v_q_obj -> 'required_votes') <> 'null';
    v_has_pct := (v_q_obj ? 'threshold_pct') and jsonb_typeof(v_q_obj -> 'threshold_pct') <> 'null';

    if v_has_required and v_has_pct then
      raise exception 'specify either required_votes or threshold_pct' using errcode = '23514';
    end if;

    if v_has_required then
      if jsonb_typeof(v_q_obj -> 'required_votes') <> 'number' then
        raise exception 'required_votes must be a number' using errcode = '23514';
      end if;
      begin
        v_req_num := (v_q_obj ->> 'required_votes')::numeric;
      exception when numeric_value_out_of_range or invalid_text_representation then
        raise exception 'invalid required_votes' using errcode = '23514';
      end;
      if v_req_num <> trunc(v_req_num)
        or v_req_num < 1
        or v_req_num > p_expected_total then
        raise exception 'required_votes out of range' using errcode = '23514';
      end if;
      v_required_votes := v_req_num::int;
    elsif v_has_pct then
      if jsonb_typeof(v_q_obj -> 'threshold_pct') <> 'number' then
        raise exception 'threshold_pct must be a number' using errcode = '23514';
      end if;
      begin
        v_pct_num := (v_q_obj ->> 'threshold_pct')::numeric;
      exception when numeric_value_out_of_range or invalid_text_representation then
        raise exception 'invalid threshold_pct' using errcode = '23514';
      end;
      if v_pct_num <> trunc(v_pct_num)
        or v_pct_num < 1
        or v_pct_num > 100 then
        raise exception 'threshold_pct out of range' using errcode = '23514';
      end if;
      v_pct := v_pct_num::int;
      v_required_votes := ((p_expected_total * v_pct + 99) / 100)::int;
    elsif v_tpl_pct is not null then
      v_required_votes := ((p_expected_total * v_tpl_pct + 99) / 100)::int;
    else
      raise exception 'custom question requires required_votes or threshold_pct' using errcode = '23514';
    end if;

    insert into public.questions (room_id, template_id, text, required_votes, sort_order)
    values (v_room_id, v_template_id, v_q_text, v_required_votes, v_q_idx);
  end loop;

  return jsonb_build_object('id', v_room_id, 'code', v_room_code);
end;
$$;

-- 把一個成員認領的品項和個數換成傳進來的這些，沒列出來的就是不認領。
-- 已收到款項的人金額不能再變：他自己不能改，別人的改動也不能動到他的金額。
create function public.claim_items(
  p_room_id uuid,
  p_member_id uuid,
  p_item_ids uuid[],
  p_counts int[]
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_room public.rooms;
begin
  if p_item_ids is null or p_counts is null
    or cardinality(p_item_ids) <> cardinality(p_counts)
    or array_position(p_item_ids, null) is not null
    or (select count(distinct id) from unnest(p_item_ids) as t(id)) <> cardinality(p_item_ids)
    or exists (select 1 from unnest(p_counts) as t(n) where n is null or n < 1 or n > 99) then
    raise exception 'invalid claims' using errcode = '23514';
  end if;

  -- 鎖住房間，同一間房的認領和關閉一次只做一件
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then return 'not_found'; end if;

  -- 鎖住名單，房主同時勾「已收到」時要等這次認領做完
  perform 1 from public.members where room_id = p_room_id order by id for share;
  if not exists (
    select 1 from public.members where id = p_member_id and room_id = p_room_id
  ) then
    return 'not_found';
  end if;

  if v_room.status = 'closed' then return 'room_closed'; end if;

  if exists (
    select 1 from unnest(p_item_ids) as wanted(id)
    where not exists (
      select 1 from public.items i
      where i.id = wanted.id and i.room_id = p_room_id and i.claimable
    )
  ) then
    raise exception 'item is not claimable' using errcode = '23514';
  end if;

  -- 每個有變動的品項，看已收到款項的人會不會受影響。
  -- 分母是數量和「認領了幾個」比較大的那個，分母沒變，別人的金額就沒變。
  -- 付款人的金額本來就會跟著別人變，所以不算在內
  if exists (
    select 1
    from public.items i
    join public.item_shares mine on mine.item_id = i.id and mine.member_id = p_member_id
    left join unnest(p_item_ids, p_counts) as wanted(id, n) on wanted.id = i.id
    cross join lateral (
      select sum(s.weight)::int as total from public.item_shares s where s.item_id = i.id
    ) as before
    join public.members m
      on m.room_id = p_room_id
      and m.paid_at is not null
      and m.id is distinct from v_room.payer_member_id
    where i.room_id = p_room_id
      and i.claimable
      and mine.weight <> coalesce(wanted.n, 0)
      and (
        m.id = p_member_id
        or (
          greatest(i.quantity, before.total)
            <> greatest(i.quantity, before.total - mine.weight + coalesce(wanted.n, 0))
          and exists (
            select 1 from public.item_shares s
            where s.item_id = i.id and s.member_id = m.id and s.weight > 0
          )
        )
      )
  ) then
    return 'claim_locked';
  end if;

  update public.item_shares as mine
  set weight = coalesce(
    (select w.n from unnest(p_item_ids, p_counts) as w(id, n) where w.id = mine.item_id), 0
  )
  from public.items i
  where mine.member_id = p_member_id
    and i.id = mine.item_id
    and i.room_id = p_room_id
    and i.claimable;
  return 'ok';
end;
$$;

revoke execute on function public.claim_items(uuid, uuid, uuid[], int[]) from public, anon, authenticated;
grant execute on function public.claim_items(uuid, uuid, uuid[], int[]) to service_role;

-- 每個人的金額由哪些內容決定。網站讀帳單之前先拿一份，寫入時不同就代表金額可能變了。
-- 誰已經付款不影響金額，不算在內，同時勾好幾個人才不會互相擋到。
create function public.bill_fingerprint(p_room_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select md5(jsonb_build_array(
    (select jsonb_build_array(r.service_fee_pct, r.payer_member_id)
      from public.rooms r where r.id = p_room_id),
    (select jsonb_agg(jsonb_build_array(m.id, m.round_up) order by m.id)
      from public.members m where m.room_id = p_room_id),
    (select jsonb_agg(jsonb_build_array(i.id, i.price, i.claimable, i.quantity, i.sort_order) order by i.id)
      from public.items i where i.room_id = p_room_id),
    (select jsonb_agg(jsonb_build_array(s.item_id, s.member_id, s.weight) order by s.item_id, s.member_id)
      from public.item_shares s
      join public.items i on i.id = s.item_id
      where i.room_id = p_room_id)
  )::text);
$$;

-- 勾「已收到」。金額由網站算好比對過，這裡鎖住房間確認帳單沒變才寫入。
-- 已經勾過的留著原本的時間。
create function public.mark_member_paid(
  p_room_id uuid,
  p_member_id uuid,
  p_fingerprint text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_payer_id uuid;
  v_paid_at timestamptz;
begin
  -- 和認領鎖同一列，兩件事一次只做一件
  select payer_member_id into v_payer_id from public.rooms where id = p_room_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if p_member_id = v_payer_id then
    raise exception 'payer cannot be marked paid' using errcode = '23514';
  end if;
  if p_fingerprint is distinct from public.bill_fingerprint(p_room_id) then
    return jsonb_build_object('status', 'stale');
  end if;

  update public.members set paid_at = coalesce(paid_at, now())
  where id = p_member_id and room_id = p_room_id
  returning paid_at into v_paid_at;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  return jsonb_build_object('status', 'ok', 'paid_at', v_paid_at);
end;
$$;

revoke execute on function public.bill_fingerprint(uuid) from public, anon, authenticated;
revoke execute on function public.mark_member_paid(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.bill_fingerprint(uuid) to service_role;
grant execute on function public.mark_member_paid(uuid, uuid, text) to service_role;
