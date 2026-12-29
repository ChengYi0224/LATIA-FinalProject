-- 編輯房間測試：指紋 room_fingerprint、版本 room_edit_version 和寫入函式 update_room。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_hash text := repeat('a', 64);
  v_room uuid;
  v_signal uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_new uuid;
  v_pot uuid;
  v_beer uuid;
  v_other_item uuid;
  v_q1 uuid;
  v_q2 uuid;
  v_fp text;
  v_version text;
  v_sql text;
  v_members jsonb;
  v_items jsonb;
  v_questions jsonb;
  v_bad jsonb;
  r text;
begin
  v_room := (public.create_room(
    'EDTAAA', '編輯測試', 'bill', 3, v_hash, 10, null, null,
    '[{"name":"甲"},{"name":"乙"},{"name":"丙"}]', 0,
    '[{"name":"鍋底","price":300,"split_mode":"equal","weights":[1,1,1]},
      {"name":"啤酒","price":240,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":6}]',
    '[{"text":"續攤嗎","required_votes":3},{"text":"唱歌嗎","required_votes":2}]'
  ) ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '甲';
  select id into v_b from public.members where room_id = v_room and name = '乙';
  select id into v_c from public.members where room_id = v_room and name = '丙';
  select id into v_pot from public.items where room_id = v_room and name = '鍋底';
  select id into v_beer from public.items where room_id = v_room and name = '啤酒';
  select id into v_q1 from public.questions where room_id = v_room and text = '續攤嗎';
  select id into v_q2 from public.questions where room_id = v_room and text = '唱歌嗎';
  perform public.claim_items(v_room, v_b, array[v_beer], array[2]);
  update public.members set paid_at = now() where id in (v_b, v_c);

  -- 1 互換名字、加一個人、換付款人、改品項、加品項、改題目，一次存好
  v_members := jsonb_build_array(
    jsonb_build_object('id', v_a, 'name', '乙', 'round_up', true),
    jsonb_build_object('id', v_b, 'name', '甲', 'round_up', true),
    jsonb_build_object('id', v_c, 'name', '丙'),
    jsonb_build_object('name', ' 丁 ')
  );
  v_items := jsonb_build_array(
    jsonb_build_object('name', '小菜', 'price', 40, 'split_mode', 'ratio', 'weights', '[0,0,3,1]'::jsonb),
    jsonb_build_object('id', v_beer, 'name', '生啤', 'price', 260, 'split_mode', 'ratio',
      'weights', '[0,2,0,1]'::jsonb, 'claimable', true, 'quantity', 8),
    jsonb_build_object('id', v_pot, 'name', '鍋底', 'price', 320, 'split_mode', 'equal', 'weights', '[1,0,0,1]'::jsonb)
  );
  v_questions := jsonb_build_array(
    jsonb_build_object('text', '回家嗎', 'threshold_pct', 50),
    jsonb_build_object('id', v_q1, 'text', '再續攤嗎', 'required_votes', 4)
  );
  r := public.update_room(v_room, public.room_fingerprint(v_room), ' 改名 ', 4, 5, '812', '12345678',
    v_members, 1, v_items, v_questions, array[v_c]);
  if r <> 'ok' then raise exception 'FAIL 1a: %', r; end if;
  if not exists (
    select 1 from public.rooms where id = v_room and name = '改名' and expected_total = 4
      and service_fee_pct = 5 and payment_account = '12345678' and payer_member_id = v_b
      and code = 'EDTAAA' and owner_key_hash = v_hash
  ) then raise exception 'FAIL 1b: 房間存錯'; end if;
  if (select name from public.members where id = v_a) <> '乙' or (select name from public.members where id = v_b) <> '甲' then
    raise exception 'FAIL 1c: 名字沒有互換';
  end if;
  if (select round_up from public.members where id = v_b) or not (select round_up from public.members where id = v_a) then
    raise exception 'FAIL 1d: 付款人不能進位';
  end if;
  if exists (select 1 from public.members where room_id = v_room and paid_at is not null) then
    raise exception 'FAIL 1e: 新的付款人和指定的人要取消已收到';
  end if;
  select id into v_new from public.members where room_id = v_room and name = '丁';
  if (select array_agg(i.name order by i.sort_order) from public.items i where i.room_id = v_room) <> array['小菜', '生啤', '鍋底'] then
    raise exception 'FAIL 1f: 品項順序存錯';
  end if;
  if (select weight from public.item_shares where item_id = v_beer and member_id = v_b) <> 2
    or (select weight from public.item_shares where item_id = v_beer and member_id = v_new) <> 1 then
    raise exception 'FAIL 1g: 認領的個數存錯';
  end if;
  if (select weight from public.item_shares where item_id = v_pot and member_id = v_b) <> 0
    or (select weight from public.item_shares where item_id = v_pot and member_id = v_new) <> 1 then
    raise exception 'FAIL 1h: 份數存錯';
  end if;
  if (select array_agg(q.text || q.required_votes order by q.sort_order) from public.questions q where q.room_id = v_room)
    <> array['回家嗎2', '再續攤嗎4'] then raise exception 'FAIL 1i: 題目存錯'; end if;
  n := n + 1;

  -- 2-1 版本：認領、付款、投票不影響，房主能改的內容改了就不同
  begin
    v_version := public.room_edit_version(v_room);
    perform public.claim_items(v_room, v_c, array[v_beer], array[1]);
    update public.members set paid_at = now() where id = v_a;
    perform public.cast_vote(v_q1, repeat('2', 64), 'yes');
    if public.room_edit_version(v_room) <> v_version then raise exception 'FAIL 2-1a: 版本不該變'; end if;
    foreach v_sql in array array[
      'update public.rooms set name = ''別的'' where id = $1',
      'update public.rooms set payment_bank_code = ''700'', payment_account = ''1234'' where id = $1',
      'update public.members set name = ''別人'' where room_id = $1 and name = ''丙''',
      'insert into public.members (room_id, name) values ($1, ''新人'')',
      'update public.items set price = price + 1 where room_id = $1 and name = ''鍋底''',
      'update public.item_shares set weight = weight + 1 where weight > 0 and item_id in
        (select id from public.items where room_id = $1 and name = ''小菜'')',
      'insert into public.items (room_id, name, price, sort_order) values ($1, ''甜點'', 300, 9)',
      'delete from public.items where room_id = $1 and name = ''小菜''',
      'update public.questions set required_votes = 2 where room_id = $1 and text = ''再續攤嗎'''
    ] loop
      v_version := public.room_edit_version(v_room);
      v_fp := public.room_fingerprint(v_room);
      execute v_sql using v_room;
      if public.room_edit_version(v_room) = v_version or public.room_fingerprint(v_room) = v_fp then
        raise exception 'FAIL 2-1b: 版本應該變 %', v_sql;
      end if;
    end loop;
    raise exception 'undo' using errcode = 'UNDO1';
  exception when sqlstate 'UNDO1' then
    n := n + 1;
  end;

  -- 2-2 指紋：有人認領或勾已收到之後，舊的不能用。只投票不影響
  v_fp := public.room_fingerprint(v_room);
  perform public.claim_items(v_room, v_c, array[v_beer], array[1]);
  if public.update_room(v_room, v_fp, 'x', 4, 5, null, null, v_members, 1, v_items, '[]', '{}') <> 'stale' then
    raise exception 'FAIL 2a';
  end if;
  v_fp := public.room_fingerprint(v_room);
  update public.members set paid_at = now() where id = v_a;
  if public.room_fingerprint(v_room) = v_fp then raise exception 'FAIL 2b'; end if;
  v_fp := public.room_fingerprint(v_room);
  perform public.cast_vote(v_q1, repeat('1', 64), 'yes');
  if public.room_fingerprint(v_room) <> v_fp then raise exception 'FAIL 2c'; end if;
  n := n + 1;

  -- 3 有人投過的題目：不能刪、不能改，沒動就照存。被擋時什麼都不寫
  v_members := jsonb_build_array(
    jsonb_build_object('id', v_a, 'name', '乙'), jsonb_build_object('id', v_b, 'name', '甲'),
    jsonb_build_object('id', v_c, 'name', '丙'), jsonb_build_object('id', v_new, 'name', '丁'));
  if public.update_room(v_room, v_fp, 'x', 4, 5, null, null, v_members, 1, '[]', '[]', '{}') <> 'question_locked' then
    raise exception 'FAIL 3a';
  end if;
  foreach v_bad in array array[
    jsonb_build_object('id', v_q1, 'text', '換一題', 'required_votes', 4),
    jsonb_build_object('id', v_q1, 'text', '再續攤嗎', 'required_votes', 1)
  ] loop
    if public.update_room(v_room, v_fp, 'x', 4, 5, null, null, v_members, 1, '[]', jsonb_build_array(v_bad), '{}') <> 'question_locked' then
      raise exception 'FAIL 3b: %', v_bad;
    end if;
  end loop;
  if (select count(*) from public.items where room_id = v_room) <> 3 or (select name from public.rooms where id = v_room) <> '改名' then
    raise exception 'FAIL 3c: 被擋時不該寫入';
  end if;
  v_questions := jsonb_build_array(jsonb_build_object('id', v_q1, 'text', '再續攤嗎', 'required_votes', 4));
  if public.update_room(v_room, v_fp, '改名', 4, 5, null, null, v_members, 1, v_items, v_questions, '{}') <> 'ok' then
    raise exception 'FAIL 3d';
  end if;
  if (select paid_at from public.members where id = v_a) is null then raise exception 'FAIL 3e: 沒指定的人要留著已收到'; end if;
  if (select count(*) from public.votes where question_id = v_q1) <> 1 then raise exception 'FAIL 3f: 票不能不見'; end if;
  n := n + 1;

  -- 4 人數變少：門檻跟著降到全部的人，票比人多就擋
  v_members := jsonb_build_array(
    jsonb_build_object('id', v_a, 'name', '乙'), jsonb_build_object('id', v_b, 'name', '甲'), jsonb_build_object('id', v_c, 'name', '丙'));
  v_questions := jsonb_build_array(jsonb_build_object('id', v_q1, 'text', '再續攤嗎', 'required_votes', 3));
  v_items := jsonb_build_array(jsonb_build_object('id', v_beer, 'name', '生啤', 'price', 260, 'split_mode', 'ratio',
    'weights', '[0,2,1]'::jsonb, 'claimable', false));
  if public.update_room(v_room, public.room_fingerprint(v_room), '改名', 3, 5, null, null, v_members, 1, v_items, v_questions, '{}') <> 'ok' then
    raise exception 'FAIL 4a';
  end if;
  if (select required_votes from public.questions where id = v_q1) <> 3 then raise exception 'FAIL 4b'; end if;
  if exists (select 1 from public.members where id = v_new) or (select count(*) from public.items where room_id = v_room) <> 1 then
    raise exception 'FAIL 4c: 沒傳的要刪掉';
  end if;
  v_signal := (public.create_room('EDTBBB', '投票', 'signal', 4, v_hash, p_questions => '[{"text":"走嗎","required_votes":4}]') ->> 'id')::uuid;
  select id into v_q2 from public.questions where room_id = v_signal;
  for i in 1..4 loop perform public.cast_vote(v_q2, repeat(i::text, 64), 'yes'); end loop;
  v_questions := jsonb_build_array(jsonb_build_object('id', v_q2, 'text', '走嗎', 'required_votes', 3));
  if public.update_room(v_signal, public.room_fingerprint(v_signal), '投票', 3, 0, null, null, '[]', null, '[]', v_questions, '{}') <> 'too_many_votes' then
    raise exception 'FAIL 4d';
  end if;
  -- 揭曉後人數可以改，揭曉的題目不能刪
  perform public.reveal_question(v_q2);
  if public.update_room(v_signal, public.room_fingerprint(v_signal), '改名', 3, 0, null, null, '[]', null, '[]', v_questions, '{}') <> 'ok' then
    raise exception 'FAIL 4e';
  end if;
  if public.update_room(v_signal, public.room_fingerprint(v_signal), '改名', 3, 0, null, null, '[]', null, '[]',
    '[{"text":"新的","required_votes":1}]', '{}') <> 'question_locked' then raise exception 'FAIL 4f'; end if;
  n := n + 1;

  -- 5 改成讓大家認領，可以一個都不先填
  if (select weight from public.item_shares where item_id = v_beer and member_id = v_c) <> 1 then raise exception 'FAIL 5a'; end if;
  v_items := jsonb_build_array(jsonb_build_object('id', v_beer, 'name', '生啤', 'price', 260, 'split_mode', 'ratio',
    'weights', '[0,0,0]'::jsonb, 'claimable', true, 'quantity', 3));
  v_questions := jsonb_build_array(jsonb_build_object('id', v_q1, 'text', '再續攤嗎', 'required_votes', 3));
  if public.update_room(v_room, public.room_fingerprint(v_room), '改名', 3, 5, null, null, v_members, 1, v_items, v_questions, '{}') <> 'ok' then
    raise exception 'FAIL 5b';
  end if;
  if (select sum(weight) from public.item_shares where item_id = v_beer) <> 0 then raise exception 'FAIL 5c'; end if;
  n := n + 1;

  -- 6 重複的 id、沒分給人的品項、重複的名字都被擋，不在這間房的 id 回 gone
  v_fp := public.room_fingerprint(v_room);
  v_other_item := gen_random_uuid();
  foreach v_bad in array array[
    jsonb_build_object('name', 'x', 'price', 1, 'split_mode', 'equal', 'weights', '[0,0,0]'::jsonb),
    jsonb_build_object('name', 'x', 'price', 1, 'split_mode', 'equal', 'weights', '[1,1]'::jsonb),
    jsonb_build_object('name', 'x', 'price', 1, 'split_mode', 'equal', 'weights', '[2,1,1]'::jsonb),
    jsonb_build_object('name', 'x', 'price', -1, 'split_mode', 'equal', 'weights', '[1,1,1]'::jsonb)
  ] loop
    v_ok := false;
    begin
      perform public.update_room(v_room, v_fp, 'x', 3, 5, null, null, v_members, 1, jsonb_build_array(v_bad), v_questions, '{}');
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 6a: 應該被擋 %', v_bad; end if;
  end loop;
  foreach v_bad in array array[
    jsonb_build_array(jsonb_build_object('id', v_a, 'name', 'x'), jsonb_build_object('id', v_a, 'name', 'y'), jsonb_build_object('name', 'z')),
    jsonb_build_array(jsonb_build_object('id', v_a, 'name', 'x'), jsonb_build_object('name', 'x'), jsonb_build_object('name', 'z'))
  ] loop
    v_ok := false;
    begin
      perform public.update_room(v_room, v_fp, 'x', 3, 5, null, null, v_bad, 1, '[]', v_questions, '{}');
    exception when check_violation or unique_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 6b: 應該被擋 %', v_bad; end if;
  end loop;
  if public.update_room(v_room, v_fp, 'x', 3, 5, null, null, v_members, 1, jsonb_build_array(jsonb_build_object(
      'id', v_other_item, 'name', 'x', 'price', 1, 'split_mode', 'equal', 'weights', '[1,1,1]'::jsonb)), v_questions, '{}') <> 'gone'
    or public.update_room(v_room, v_fp, 'x', 3, 5, null, null, jsonb_build_array(jsonb_build_object('id', v_other_item, 'name', 'x'),
      jsonb_build_object('name', 'y'), jsonb_build_object('name', 'z')), 1, '[]', v_questions, '{}') <> 'gone'
    or public.update_room(v_room, v_fp, 'x', 3, 5, null, null, v_members, 1, v_items,
      jsonb_build_array(jsonb_build_object('id', v_other_item, 'text', 'x', 'required_votes', 1)), '{}') <> 'gone' then
    raise exception 'FAIL 6c: 不在這間房的要回 gone';
  end if;
  if public.room_fingerprint(v_room) <> v_fp then raise exception 'FAIL 6d: 被擋時不該寫入'; end if;
  n := n + 1;

  -- 7 房間關閉或不存在
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if public.update_room(v_room, v_fp, 'x', 3, 5, null, null, v_members, 1, v_items, v_questions, '{}') <> 'room_closed' then raise exception 'FAIL 7a'; end if;
  if public.update_room(gen_random_uuid(), v_fp, 'x', 3, 5, null, null, v_members, 1, v_items, v_questions, '{}') <> 'not_found' then raise exception 'FAIL 7b'; end if;
  n := n + 1;

  -- 8 手機和登入的人不能呼叫，伺服器可以
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.room_fingerprint(uuid)', 'execute')
      or has_function_privilege(r, 'public.room_edit_version(uuid)', 'execute') or has_function_privilege(
      r, 'public.update_room(uuid, text, text, int, numeric, text, text, jsonb, int, jsonb, jsonb, uuid[])', 'execute') then
      raise exception 'FAIL 8a: % 不能呼叫', r;
    end if;
  end loop;
  if not has_function_privilege('service_role',
    'public.update_room(uuid, text, text, int, numeric, text, text, jsonb, int, jsonb, jsonb, uuid[])', 'execute') then
    raise exception 'FAIL 8b: 伺服器應該可以呼叫';
  end if;
  n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
