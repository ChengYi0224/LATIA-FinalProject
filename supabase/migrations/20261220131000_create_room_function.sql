-- 建房函式：在同一個資料庫交易內檢查啟用模板並寫入所有相關資料表。
-- 只有伺服器（service role）能呼叫。業務規則錯誤一律丟出 23514（對應 API 400），
-- 只有房間代碼重複時丟出 23505，讓後端重新產生代碼並重試。

create function public.create_room(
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
  v_member_id uuid;
  v_item_obj jsonb;
  v_item_name text;
  v_item_price int;
  v_split_mode text;
  v_weights jsonb;
  v_weight_val jsonb;
  v_weight int;
  v_weight_sum int;
  v_item_id uuid;
  v_q_obj jsonb;
  v_template_id uuid;
  v_tpl_text text;
  v_tpl_pct int;
  v_q_text text;
  v_has_required boolean;
  v_has_pct boolean;
  v_required_votes int;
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
    coalesce(p_service_fee_pct, 0),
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

      v_member_name := btrim(v_member_obj ->> 'name');
      if v_member_name = any (v_member_names) then
        raise exception 'duplicate member name' using errcode = '23514';
      end if;
      v_member_names := array_append(v_member_names, v_member_name);

      insert into public.members (room_id, name)
      values (v_room_id, v_member_name)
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

      if (v_item_obj ->> 'price')::numeric <> trunc((v_item_obj ->> 'price')::numeric) then
        raise exception 'item price must be an integer' using errcode = '23514';
      end if;

      v_item_name := btrim(v_item_obj ->> 'name');
      v_item_price := (v_item_obj ->> 'price')::int;
      v_split_mode := v_item_obj ->> 'split_mode';
      v_weights := v_item_obj -> 'weights';

      if jsonb_array_length(v_weights) <> v_member_count then
        raise exception 'item weights length must equal member count' using errcode = '23514';
      end if;

      v_weight_sum := 0;
      for v_w_idx in 0 .. v_member_count - 1 loop
        v_weight_val := v_weights -> v_w_idx;
        if jsonb_typeof(v_weight_val) <> 'number'
          or (v_weight_val #>> '{}')::numeric <> trunc((v_weight_val #>> '{}')::numeric) then
          raise exception 'item share weight must be an integer' using errcode = '23514';
        end if;
        v_weight := (v_weight_val #>> '{}')::int;
        if v_weight < 0 or v_weight > 99 then
          raise exception 'item share weight out of range' using errcode = '23514';
        end if;
        v_weight_sum := v_weight_sum + v_weight;
      end loop;

      if v_weight_sum <= 0 then
        raise exception 'each item must have at least one positive share' using errcode = '23514';
      end if;

      insert into public.items (room_id, name, price, split_mode, sort_order)
      values (v_room_id, v_item_name, v_item_price, v_split_mode, v_idx)
      returning id into v_item_id;

      for v_w_idx in 0 .. v_member_count - 1 loop
        v_weight := (v_weights ->> v_w_idx)::int;
        insert into public.item_shares (item_id, member_id, weight)
        values (v_item_id, v_member_ids[v_w_idx + 1], v_weight);
      end loop;
    end loop;
  end if;

  for v_q_idx in 0 .. v_question_count - 1 loop
    v_q_obj := p_questions -> v_q_idx;
    if jsonb_typeof(v_q_obj) <> 'object' then
      raise exception 'invalid question entry' using errcode = '23514';
    end if;

    v_template_id := null;
    if (v_q_obj ? 'template_id') and jsonb_typeof(v_q_obj -> 'template_id') <> 'null' then
      if jsonb_typeof(v_q_obj -> 'template_id') <> 'string' then
        raise exception 'invalid template_id' using errcode = '23514';
      end if;
      begin
        v_template_id := (v_q_obj ->> 'template_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid template_id' using errcode = '23514';
      end;
    end if;

    v_tpl_pct := null;
    if v_template_id is not null then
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
      if jsonb_typeof(v_q_obj -> 'required_votes') <> 'number'
        or (v_q_obj ->> 'required_votes')::numeric <> trunc((v_q_obj ->> 'required_votes')::numeric) then
        raise exception 'required_votes must be an integer' using errcode = '23514';
      end if;
      v_required_votes := (v_q_obj ->> 'required_votes')::int;
    elsif v_has_pct then
      if jsonb_typeof(v_q_obj -> 'threshold_pct') <> 'number'
        or (v_q_obj ->> 'threshold_pct')::numeric <> trunc((v_q_obj ->> 'threshold_pct')::numeric) then
        raise exception 'threshold_pct must be an integer' using errcode = '23514';
      end if;
      v_pct := (v_q_obj ->> 'threshold_pct')::int;
      if v_pct < 1 or v_pct > 100 then
        raise exception 'threshold_pct out of range' using errcode = '23514';
      end if;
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

revoke execute on function public.create_room(
  text, text, text, int, text, numeric, text, text, jsonb, int, jsonb, jsonb
) from public, anon, authenticated;

grant execute on function public.create_room(
  text, text, text, int, text, numeric, text, text, jsonb, int, jsonb, jsonb
) to service_role;
