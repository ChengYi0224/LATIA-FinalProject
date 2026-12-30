-- 旅行房間函式測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_res jsonb;
  v_room uuid;
  v_other uuid;
  v_big uuid;
  v_item uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_stranger uuid;
  v_cnt int;
  v_names text[];
  v_weights jsonb;
  r text;
  h text := repeat('a', 64);
begin
  -- 把沒列到的人補成 0，只給下面的測試用
  create function pg_temp.fill(p_room uuid, p_weights jsonb) returns jsonb language sql as
    'select coalesce(jsonb_object_agg(id::text, 0), ''{}'') || p_weights from public.members where room_id = p_room';
  -- 用現在的版本儲存和刪除，編輯的人就是付款的人
  create function pg_temp.save(p_room uuid, p_item uuid, p_name text, p_price int, p_payer uuid, p_mode text, p_weights jsonb)
    returns jsonb language sql as
    'select public.save_trip_item(p_room, p_item, (select revision from public.items where id = p_item), p_payer, p_name, p_price, p_payer, p_mode, p_weights)';
  create function pg_temp.del(p_room uuid, p_item uuid) returns jsonb language sql as
    'select public.delete_trip_item(p_room, p_item, (select revision from public.items where id = p_item))';

  -- 1 建房：只有名單，沒有付款人和花費
  v_res := public.create_trip_room('TRPAAA', ' 花蓮 ', h, array['阿義', ' 小華 ', '小美']);
  v_room := (v_res ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '阿義';
  select id into v_b from public.members where room_id = v_room and name = '小華';
  select id into v_c from public.members where room_id = v_room and name = '小美';
  if v_b is null or not exists (
    select 1 from public.rooms where id = v_room and name = '花蓮' and type = 'trip'
      and expected_total = 3 and payer_member_id is null
  ) then raise exception 'FAIL 1: 建房資料不對'; end if; n := n + 1;

  -- 名單的順序和輸入時一樣，除不盡時才知道誰多付 1 元
  select array_agg('人' || i order by i) into v_names from generate_series(1, 50) i;
  v_room := (public.create_trip_room('TRPSRT', '順序', h, v_names) ->> 'id')::uuid;
  if (select array_agg(m ->> 'name' order by ord) from jsonb_array_elements(public.get_trip(v_room) -> 'members')
      with ordinality as t(m, ord)) <> v_names then raise exception 'FAIL 1b: 名單順序不對'; end if; n := n + 1;
  v_room := (v_res ->> 'id')::uuid;

  -- 2 名單不合規定會被擋
  foreach v_names slice 1 in array array[array['同名', '同名 '], array['一人', '']] loop
    v_ok := false;
    begin
      perform public.create_trip_room('TRPBBB', '測試', h, v_names);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 2: % 應該被擋', v_names; end if;
  end loop;
  v_ok := false;
  begin
    perform public.create_trip_room('TRPBBB', '測試', h, array['一人']);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 2: 一個人應該被擋'; end if; n := n + 1;

  -- 3 新增花費，不用分的人份數是 0
  v_res := pg_temp.save(v_room, null, '火車票', 1500, v_b, 'equal',
    pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1, v_b::text, 1)));
  v_item := (v_res ->> 'id')::uuid;
  select count(*) into v_cnt from public.item_shares where item_id = v_item;
  if v_res ->> 'status' <> 'ok' or v_cnt <> 3
    or (select weight from public.item_shares where item_id = v_item and member_id = v_c) <> 0
    or (select payer_member_id from public.items where id = v_item) <> v_b
  then raise exception 'FAIL 3: 新增的花費不對'; end if; n := n + 1;

  -- 讀取：名單、先付的人和份數一次拿到
  v_res := public.get_trip(v_room);
  if jsonb_array_length(v_res -> 'members') <> 3
    or v_res #>> '{items,0,name}' <> '火車票'
    or v_res #>> '{items,0,payer_member_id}' <> v_b::text
    or v_res #> '{items,0,weights}' <> pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1, v_b::text, 1))
    or public.get_trip(gen_random_uuid()) is not null
  then raise exception 'FAIL 3b: 讀出來的不對'; end if; n := n + 1;

  -- 4 按比例改平分，再改回來
  perform pg_temp.save(v_room, v_item, '計程車', 300, v_a, 'ratio', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 4, v_c::text, 1)));
  v_res := pg_temp.save(v_room, v_item, '計程車', 300, v_c, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_c::text, 1)));
  if v_res ->> 'status' <> 'ok'
    or (select sum(weight) from public.item_shares where item_id = v_item) <> 1
    or not exists (select 1 from public.items where id = v_item and name = '計程車' and price = 300 and payer_member_id = v_c)
  then raise exception 'FAIL 4: 修改的花費不對'; end if; n := n + 1;

  -- 4b 記下最後編輯的人。版本不同就不寫入，也不刪除
  select revision into v_cnt from public.items where id = v_item;
  v_weights := pg_temp.fill(v_room, jsonb_build_object(v_c::text, 1));
  v_res := public.save_trip_item(v_room, v_item, v_cnt, v_b, '計程車', 300, v_c, 'equal', v_weights);
  if v_cnt <> 3 or v_res ->> 'status' <> 'ok'
    or public.get_trip(v_room) #>> '{items,0,editor_member_id}' <> v_b::text
    or public.get_trip(v_room) #>> '{items,0,revision}' <> '4'
    or public.save_trip_item(v_room, v_item, v_cnt, v_a, '後存的', 1, v_a, 'equal', v_weights) ->> 'status' <> 'stale'
    or public.save_trip_item(v_room, v_item, null, v_a, '後存的', 1, v_a, 'equal', v_weights) ->> 'status' <> 'stale'
    or public.delete_trip_item(v_room, v_item, v_cnt) ->> 'status' <> 'stale'
    or not exists (select 1 from public.items where id = v_item and name = '計程車' and editor_member_id = v_b)
    or (select count(*) from public.item_shares where item_id = v_item) <> 3
  then raise exception 'FAIL 4b: 先存的被蓋掉了'; end if; n := n + 1;

  -- 5 份數或付錢的人不對會被擋，原本的花費不變
  v_other := (public.create_trip_room('TRPCCC', '別間', h, array['外人', '路人']) ->> 'id')::uuid;
  select id into v_stranger from public.members where room_id = v_other and name = '外人';
  foreach v_weights in array array[
    '{}'::jsonb, '[]'::jsonb,
    jsonb_build_object(v_a::text, 0),
    jsonb_build_object(v_a::text, -1),
    jsonb_build_object(v_a::text, 1.5),
    jsonb_build_object(v_a::text, 100),
    jsonb_build_object(v_a::text, '1'),
    jsonb_build_object(v_a::text, 2),
    jsonb_build_object(v_stranger::text, 1)
  ] loop
    v_ok := false;
    begin
      perform pg_temp.save(v_room, v_item, '壞的', 1, v_a, 'equal',
        case when jsonb_typeof(v_weights) = 'object' then pg_temp.fill(v_room, v_weights) else v_weights end);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 5a: 份數 % 應該被擋', v_weights; end if;
  end loop;
  v_ok := false;
  begin
    perform pg_temp.save(v_room, v_item, '壞的', 1, v_a, 'equal', jsonb_build_object(v_a::text, 1));
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5d: 少列人應該被擋'; end if;
  v_ok := false;
  begin
    perform pg_temp.save(v_room, null, '壞的', 1, v_stranger, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1)));
  exception when foreign_key_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5b: 別間房的人不能付錢'; end if;
  v_ok := false;
  begin
    perform public.save_trip_item(v_room, null, null, v_stranger, '壞的', 1, v_a, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1)));
  exception when foreign_key_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5e: 別間房的人不能編輯'; end if;
  if (select name from public.items where id = v_item) <> '計程車' then raise exception 'FAIL 5c: 原本的花費被改了'; end if;
  n := n + 1;

  -- 6 不能從別間房改或刪
  if pg_temp.save(v_other, v_item, '偷改', 1, v_stranger, 'equal', pg_temp.fill(v_other, jsonb_build_object(v_stranger::text, 1))) ->> 'status' <> 'item_not_found'
    or pg_temp.del(v_other, v_item) ->> 'status' <> 'item_not_found'
    or (select count(*) from public.item_shares where item_id = v_item) <> 3
  then raise exception 'FAIL 6: 別間房動到了花費'; end if; n := n + 1;

  -- 7 最多 100 筆，人數乘筆數最多 1000
  for i in 1 .. 100 loop
    perform pg_temp.save(v_other, null, '花費', i, v_stranger, 'equal', pg_temp.fill(v_other, jsonb_build_object(v_stranger::text, 1)));
  end loop;
  if pg_temp.save(v_other, null, '多的', 1, v_stranger, 'equal', pg_temp.fill(v_other, jsonb_build_object(v_stranger::text, 1))) ->> 'status' <> 'too_many_items'
  then raise exception 'FAIL 7a: 第 101 筆應該被擋'; end if;
  select array_agg('人' || i) into v_names from generate_series(1, 200) i;
  v_big := (public.create_trip_room('TRPDDD', '大團', h, v_names) ->> 'id')::uuid;
  select id into v_stranger from public.members where room_id = v_big limit 1;
  for i in 1 .. 6 loop
    v_res := pg_temp.save(v_big, null, '花費', 1, v_stranger, 'equal', pg_temp.fill(v_big, jsonb_build_object(v_stranger::text, 1)));
    if v_res ->> 'status' <> (case when i <= 5 then 'ok' else 'too_many_items' end) then
      raise exception 'FAIL 7b: 200 人第 % 筆不對', i;
    end if;
  end loop; n := n + 1;

  -- 8 刪除花費會一併刪掉份數
  v_res := pg_temp.del(v_room, v_item);
  if v_res ->> 'status' <> 'ok'
    or exists (select 1 from public.item_shares where item_id = v_item)
    or pg_temp.del(v_room, v_item) ->> 'status' <> 'item_not_found'
  then raise exception 'FAIL 8: 刪除不對'; end if; n := n + 1;

  -- 9 關閉後不能新增和刪除，整間房刪得掉
  v_item := (pg_temp.save(v_room, null, '晚餐', 90, v_a, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1))) ->> 'id')::uuid;
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if pg_temp.save(v_room, null, '晚餐', 90, v_a, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1))) ->> 'status' <> 'room_closed'
    or pg_temp.del(v_room, v_item) ->> 'status' <> 'room_closed'
  then raise exception 'FAIL 9a: 關閉後應該被擋'; end if;
  delete from public.rooms where id = v_room;
  if exists (select 1 from public.items where id = v_item) then raise exception 'FAIL 9b: 花費沒有跟著刪'; end if;
  n := n + 1;

  -- 10 只有伺服器能呼叫
  v_weights := pg_temp.fill(v_big, jsonb_build_object(v_stranger::text, 1));
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', r);
    v_ok := r = 'service_role';
    begin
      perform public.delete_trip_item(v_other, v_item, 1);
    exception when insufficient_privilege then v_ok := not v_ok; end;
    begin
      perform public.save_trip_item(v_big, v_item, 1, v_stranger, 'x', 1, v_stranger, 'equal', v_weights);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.get_trip(v_other);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.create_trip_room('TRPEEE', 'x', h, array['a', 'b']);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 10: % 的權限不對', r; end if;
  end loop; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
