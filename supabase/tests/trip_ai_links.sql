-- 旅行 AI 專用連結函式測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_res text;
  v_obj jsonb;
  v_trip uuid;
  v_other uuid;
  v_bill uuid;
  v_a uuid;
  v_b uuid;
  v_other_m uuid;
  v_bill_m uuid;
  v_owner_hash text := repeat('0', 64);
  v_h1 text := repeat('a', 64);
  v_h2 text := repeat('b', 64);
  v_h3 text := repeat('c', 64);
  r text;
  t text;
begin
  v_trip := (public.create_trip_room('AJAAAA', '花蓮', v_owner_hash, array['阿義', '小華']) ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_trip and name = '阿義';
  select id into v_b from public.members where room_id = v_trip and name = '小華';

  v_other := (public.create_trip_room('AJBBBB', '台南', v_owner_hash, array['小美', '阿明']) ->> 'id')::uuid;
  select id into v_other_m from public.members where room_id = v_other and name = '小美';

  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('AJCCCC', '分帳', 'bill', 2, v_owner_hash) returning id into v_bill;
  insert into public.members (room_id, name) values (v_bill, '路人') returning id into v_bill_m;

  -- 1 產生連結後可只靠雜湊查回房間與成員，公開 get_trip 不帶 ai_link_active 或雜湊
  v_res := public.set_trip_ai_link(v_trip, v_a, v_h1);
  v_obj := public.resolve_trip_ai_link(v_h1);
  if v_res <> 'ok'
    or v_obj ->> 'room_id' <> v_trip::text
    or v_obj ->> 'room_name' <> '花蓮'
    or v_obj ->> 'room_status' <> 'open'
    or v_obj ->> 'member_id' <> v_a::text
    or v_obj ? 'room_code'
    or v_obj ? 'member_name'
    or v_obj ? 'owner_key_hash'
    or public.get_trip(v_trip)::text like '%ai_link%'
    or public.get_trip(v_trip)::text like '%' || v_h1 || '%'
    or public.get_trip_ai_link_status(v_trip, v_a) is not true
    or public.get_trip_ai_link_status(v_trip, v_b) is not false
  then raise exception 'FAIL 1: 產生或解析連結不對'; end if; n := n + 1;

  -- 2 房主清單只回布林狀態，不含雜湊，並照 sort_order 排序
  update public.members set sort_order = 10 where id = v_a;
  update public.members set sort_order = 1 where id = v_b;
  v_obj := public.list_trip_ai_links(v_trip);
  if jsonb_array_length(v_obj) <> 2
    or v_obj::text like '%' || v_h1 || '%'
    or v_obj -> 0 ->> 'id' <> v_b::text
    or v_obj -> 1 ->> 'id' <> v_a::text
    or (select bool_and(
      case when m ->> 'id' = v_a::text then (m ->> 'ai_link_active')::boolean
           else not (m ->> 'ai_link_active')::boolean end
    ) from jsonb_array_elements(v_obj) as m) is not true
    or public.list_trip_ai_links(v_bill) is not null
  then raise exception 'FAIL 2: 房主清單不對'; end if; n := n + 1;

  -- 3 重新產生後，舊連結立刻失效，每人仍只有一條
  v_res := public.set_trip_ai_link(v_trip, v_a, v_h2);
  if v_res <> 'ok'
    or public.resolve_trip_ai_link(v_h1) is not null
    or public.resolve_trip_ai_link(v_h2) ->> 'member_id' <> v_a::text
    or (select count(*) from public.trip_ai_links where member_id = v_a) <> 1
  then raise exception 'FAIL 3: 重新產生沒有覆蓋舊連結'; end if; n := n + 1;

  -- 4 別間房、分帳房或不存在的成員都會擋下
  if public.set_trip_ai_link(v_trip, v_other_m, v_h3) <> 'not_found'
    or public.revoke_trip_ai_link(v_trip, v_other_m) <> 'not_found'
    or public.get_trip_ai_link_status(v_trip, v_other_m) is not null
    or public.set_trip_ai_link(v_bill, v_bill_m, v_h3) <> 'not_found'
    or public.revoke_trip_ai_link(v_bill, v_bill_m) <> 'not_found'
    or public.get_trip_ai_link_status(v_bill, v_bill_m) is not null
    or public.set_trip_ai_link(gen_random_uuid(), v_a, v_h3) <> 'not_found'
    or public.revoke_trip_ai_link(gen_random_uuid(), v_a) <> 'not_found'
  then raise exception 'FAIL 4: 房間或成員邊界沒有擋住'; end if; n := n + 1;

  -- 5 雜湊格式不對會回 23514
  foreach t in array array[null, '', 'abc', upper(v_h1)] loop
    v_ok := false;
    begin
      perform public.set_trip_ai_link(v_trip, v_a, t);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 5a: set 應該擋掉雜湊 %', t; end if;

    v_ok := false;
    begin
      perform public.resolve_trip_ai_link(t);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 5b: resolve 應該擋掉雜湊 %', t; end if;
  end loop; n := n + 1;

  -- 6 停用連結後無法解析，重複停用仍回 ok，不影響其他人，停用後也能重新產生
  perform public.set_trip_ai_link(v_trip, v_b, v_h3);
  v_res := public.revoke_trip_ai_link(v_trip, v_a);
  if v_res <> 'ok'
    or public.resolve_trip_ai_link(v_h2) is not null
    or public.resolve_trip_ai_link(v_h3) ->> 'member_id' <> v_b::text
    or public.get_trip_ai_link_status(v_trip, v_a) is not false
    or public.revoke_trip_ai_link(v_trip, v_a) <> 'ok'
  then raise exception 'FAIL 6a: 停用連結不對'; end if;
  v_res := public.set_trip_ai_link(v_trip, v_a, v_h1);
  if v_res <> 'ok' or public.resolve_trip_ai_link(v_h1) ->> 'member_id' <> v_a::text then
    raise exception 'FAIL 6b: 停用後應該可以重新產生';
  end if; n := n + 1;

  -- 7 房間關閉後不能產生連結，但仍能停用外流的連結
  update public.rooms set status = 'closed', closed_at = now() where id = v_trip;
  v_res := public.set_trip_ai_link(v_trip, v_a, v_h2);
  if v_res <> 'room_closed' then
    raise exception 'FAIL 7a: 房間關閉後不該產生連結';
  end if;
  v_res := public.revoke_trip_ai_link(v_trip, v_b);
  if v_res <> 'ok' or public.resolve_trip_ai_link(v_h3) is not null then
    raise exception 'FAIL 7b: 房間關閉後停用不對';
  end if; n := n + 1;

  -- 8 刪房會一併刪掉連結
  perform public.set_trip_ai_link(v_other, v_other_m, v_h2);
  delete from public.rooms where id = v_other;
  if exists (select 1 from public.trip_ai_links where token_hash = v_h2) then
    raise exception 'FAIL 8: 刪房後連結沒有跟著刪';
  end if; n := n + 1;

  -- 9 權限：anon、authenticated、service_role 都不能直接碰資料表，只有 service_role 能呼叫函式
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', r);
    v_ok := false;
    begin
      perform 1 from public.trip_ai_links limit 1;
    exception when insufficient_privilege then v_ok := true; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 9a: % 不該直接讀 trip_ai_links', r; end if;

    execute format('set local role %I', r);
    v_ok := r = 'service_role';
    begin
      perform public.set_trip_ai_link(v_trip, v_a, v_h1);
    exception when insufficient_privilege then v_ok := not v_ok; end;
    begin
      perform public.revoke_trip_ai_link(v_trip, v_a);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.resolve_trip_ai_link(v_h1);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.get_trip_ai_link_status(v_trip, v_a);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.list_trip_ai_links(v_trip);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 9b: % 的函式權限不對', r; end if;
  end loop; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
