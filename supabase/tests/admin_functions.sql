-- 後台函式與管理員權限測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_admin uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_room uuid;
  v_room2 uuid;
  v_tpl uuid;
  v_q uuid;
  v_q2 uuid;
  v_cnt int;
  v_cols text;
  v_stats jsonb;
  v_item jsonb;
  t1 text := encode(sha256('t1'::bytea), 'hex');
  t2 text := encode(sha256('t2'::bytea), 'hex');
  t3 text := encode(sha256('t3'::bytea), 'hex');
begin
  insert into auth.users (id, email) values (v_admin, 'admin-test@example.test'), (v_user, 'user-test@example.test');
  insert into public.admin_users (user_id) values (v_admin);

  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('WXYZCC', '房間一', 'signal', 5, repeat('a', 64)) returning id into v_room;
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('WXYZDD', '房間二', 'bill', 5, repeat('a', 64)) returning id into v_room2;
  insert into public.question_templates (key, text) values ('zz_test', '測試題') returning id into v_tpl;
  insert into public.questions (room_id, template_id, text, required_votes) values (v_room, v_tpl, '題一', 2) returning id into v_q;
  insert into public.questions (room_id, template_id, text, required_votes) values (v_room, v_tpl, '題二', 2) returning id into v_q2;
  -- 題一揭曉成立，題二還在投票中
  perform public.cast_vote(v_q, t1, 'yes');
  perform public.cast_vote(v_q, t2, 'yes');
  perform public.cast_vote(v_q, t3, 'no');
  perform public.reveal_question(v_q);
  perform public.cast_vote(v_q2, t1, 'yes');

  -- 1 沒登入（anon）不能呼叫後台函式
  execute 'set local role anon';
  v_ok := false;
  begin
    perform * from public.admin_list_rooms();
  exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 1: anon 不該能呼叫 admin_list_rooms'; end if; n := n + 1;

  -- 2 登入但不是管理員，所有後台函式都回 42501
  perform set_config('request.jwt.claims', json_build_object('sub', v_user)::text, true);
  execute 'set local role authenticated';
  v_ok := false;
  begin perform * from public.admin_list_rooms(); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then execute 'reset role'; raise exception 'FAIL 2: 非管理員呼叫 admin_list_rooms 應該被擋'; end if;
  v_ok := false;
  begin perform public.admin_stats(); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then execute 'reset role'; raise exception 'FAIL 2: 非管理員呼叫 admin_stats 應該被擋'; end if;
  v_ok := false;
  begin perform public.admin_close_room(v_room); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then execute 'reset role'; raise exception 'FAIL 2: 非管理員呼叫 admin_close_room 應該被擋'; end if;
  v_ok := false;
  begin perform public.admin_delete_room(v_room); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then execute 'reset role'; raise exception 'FAIL 2: 非管理員呼叫 admin_delete_room 應該被擋'; end if;
  execute 'reset role'; n := n + 1;

  -- 3 非管理員不能改題目模板和台詞
  execute 'set local role authenticated';
  v_ok := false;
  begin
    insert into public.question_templates (key, text) values ('zz_hack', '偷加');
  exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 3: 非管理員新增模板應該被擋'; end if;
  execute 'set local role authenticated';
  v_ok := false;
  begin
    perform 1 from public.closing_phrases limit 1;
    -- 有權限但 RLS 擋掉，應該看到 0 筆
    select count(*) into v_cnt from public.closing_phrases;
    v_ok := (v_cnt = 0);
  exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 3: 非管理員讀得到台詞'; end if; n := n + 1;

  -- 4 管理員：房間清單，沒有任何票數欄位
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin)::text, true);
  execute 'set local role authenticated';
  select count(*) into v_cnt from public.admin_list_rooms() where code in ('WXYZCC', 'WXYZDD');
  execute 'reset role';
  if v_cnt <> 2 then raise exception 'FAIL 4: 管理員應該看到 2 間測試房間，實際 %', v_cnt; end if;
  select array_to_string(p.proargnames, ',') into v_cols
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'admin_list_rooms';
  if v_cols is null or v_cols ~* 'vote|yes|no_|tally|turnout' then
    raise exception 'FAIL 4: 房間清單的欄位有問題 %', v_cols;
  end if; n := n + 1;

  -- 5 房間清單的題目數、已揭曉數
  execute 'set local role authenticated';
  select question_count into v_cnt from public.admin_list_rooms() where code = 'WXYZCC';
  execute 'reset role';
  if v_cnt <> 2 then raise exception 'FAIL 5: 題目數應該是 2，實際 %', v_cnt; end if;
  execute 'set local role authenticated';
  select revealed_count into v_cnt from public.admin_list_rooms() where code = 'WXYZCC';
  execute 'reset role';
  if v_cnt <> 1 then raise exception 'FAIL 5: 已揭曉數應該是 1，實際 %', v_cnt; end if; n := n + 1;

  perform public.create_trip_room('WXYZTT', '旅行', repeat('c', 64), array['甲', '乙']);

  -- 6 數據：只算已揭曉的題目，成立率 100%
  execute 'set local role authenticated';
  v_stats := public.admin_stats();
  execute 'reset role';
  select e into v_item from jsonb_array_elements(v_stats -> 'questions') e where e ->> 'text' = '測試題';
  if v_item is null then raise exception 'FAIL 6: 找不到測試題的統計 %', v_stats; end if;
  if (v_item ->> 'uses')::int <> 2 or (v_item ->> 'revealed')::int <> 1 or (v_item ->> 'pass_rate')::numeric <> 1 then
    raise exception 'FAIL 6: 統計不對 %', v_item;
  end if; n := n + 1;

  -- 7 數據裡沒有票數
  if v_item::text ~* 'yes|no_count|votes|tally' then raise exception 'FAIL 7: 統計含票數 %', v_item; end if;
  if (v_stats ->> 'signal_rooms')::int < 1 or (v_stats ->> 'bill_rooms')::int < 1
    or (v_stats ->> 'trip_rooms')::int < 1 then raise exception 'FAIL 7: 房間數不對 %', v_stats; end if; n := n + 1;

  -- 8 管理員讀不到投票表
  execute 'set local role authenticated';
  v_ok := false;
  begin perform 1 from public.votes limit 1; exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 8: 管理員不該能讀 votes'; end if; n := n + 1;

  -- 9 管理員可以新增模板和台詞
  execute 'set local role authenticated';
  insert into public.question_templates (key, text) values ('zz_admin', '管理員新增');
  insert into public.closing_phrases (template_id, outcome, text) values (null, 'passed', '管理員台詞');
  execute 'reset role'; n := n + 1;

  -- 10 管理員只看得到自己那一筆管理員名單
  execute 'set local role authenticated';
  select count(*) into v_cnt from public.admin_users;
  execute 'reset role';
  if v_cnt <> 1 then raise exception 'FAIL 10: 管理員名單應該只看到自己，實際 %', v_cnt; end if; n := n + 1;

  -- 11 關閉房間之後不能投票
  execute 'set local role authenticated';
  perform public.admin_close_room(v_room);
  execute 'reset role';
  if (select status from public.rooms where id = v_room) <> 'closed' then raise exception 'FAIL 11: 房間應該關閉'; end if;
  if public.cast_vote(v_q2, t2, 'yes') <> 'room_closed' then raise exception 'FAIL 11: 關閉後不能投票'; end if; n := n + 1;

  -- 12 刪除房間，題目和投票一起刪掉
  execute 'set local role authenticated';
  perform public.admin_delete_room(v_room);
  execute 'reset role';
  select count(*) into v_cnt from public.questions where room_id = v_room;
  if v_cnt <> 0 then raise exception 'FAIL 12: 題目應該跟著刪除'; end if;
  select count(*) into v_cnt from public.rooms where id = v_room2;
  if v_cnt <> 1 then raise exception 'FAIL 12: 不該刪到別的房間'; end if; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
