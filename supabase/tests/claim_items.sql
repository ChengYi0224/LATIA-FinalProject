-- 認領品項測試：建房函式的 claimable，和認領函式 claim_items。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_hash text := repeat('a', 64);
  v_names jsonb := '[{"name":"甲"},{"name":"乙"},{"name":"丙"}]';
  v_room uuid;
  v_other_room uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_fixed uuid;
  v_beer uuid;
  v_cola uuid;
  v_other_item uuid;
  v_bad jsonb;
  v_text text;
  v_fp text;
  v_paid timestamptz;
  r text;
begin
  -- 1 建房：讓大家認領的品項可以都是 0 份，也可以先幫人填，沒寫 claimable 的照舊
  v_room := (public.create_room(
    'CHMAAA', '認領測試', 'bill', 3, v_hash, 0, null, null, v_names, 0,
    '[{"name":"鍋底","price":300,"split_mode":"equal","weights":[1,1,1]},
      {"name":"啤酒","price":100,"split_mode":"ratio","weights":[0,0,0],"claimable":true},
      {"name":"可樂","price":40,"split_mode":"ratio","weights":[0,0,0],"claimable":true},
      {"name":"茶","price":60,"split_mode":"ratio","weights":[0,2,0],"claimable":true,"quantity":6}]'
  ) ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '甲';
  select id into v_b from public.members where room_id = v_room and name = '乙';
  select id into v_c from public.members where room_id = v_room and name = '丙';
  select id into v_fixed from public.items where room_id = v_room and name = '鍋底' and not claimable;
  select id into v_beer from public.items where room_id = v_room and name = '啤酒' and claimable;
  select id into v_cola from public.items where room_id = v_room and name = '可樂' and claimable;
  if v_fixed is null or v_beer is null or v_cola is null then
    raise exception 'FAIL 1a: claimable 存錯';
  end if;
  if (select count(*) from public.item_shares where item_id = v_beer and weight = 0) <> 3 then
    raise exception 'FAIL 1b: 讓大家認領的品項應該有 3 筆 0 份';
  end if;
  if (select s.weight from public.item_shares s join public.items i on i.id = s.item_id
    where i.room_id = v_room and i.name = '茶' and s.member_id = v_b) <> 2 then
    raise exception 'FAIL 1c: 先幫乙填的 2 個沒存到';
  end if;
  delete from public.items where room_id = v_room and name = '茶'; n := n + 1;

  -- 2 建房：平分、個數不對、claimable 不是布林值、不能認領又沒分給人，都被擋
  foreach v_bad in array array[
    '{"name":"x","price":1,"split_mode":"equal","weights":[0,0,0],"claimable":true}',
    '{"name":"x","price":1,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":0}',
    '{"name":"x","price":1,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":100}',
    '{"name":"x","price":1,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":1.5}',
    '{"name":"x","price":1,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":"6"}',
    '{"name":"x","price":1,"split_mode":"equal","weights":[0,0,0],"claimable":"true"}',
    '{"name":"x","price":1,"split_mode":"equal","weights":[0,0,0]}'
  ]::jsonb[] loop
    v_ok := false;
    begin
      perform public.create_room(
        'CHMBBB', '壞品項', 'bill', 3, v_hash, 0, null, null, v_names, 0, jsonb_build_array(v_bad)
      );
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 2: 應該被擋 %', v_bad; end if;
  end loop; n := n + 1;

  -- 3 認領、多人認領、取消，沒列出來的品項不變
  if public.claim_items(v_room, v_b, array[v_beer, v_cola], array[1, 1]) <> 'ok' then raise exception 'FAIL 3a'; end if;
  if public.claim_items(v_room, v_c, array[v_beer], array[1]) <> 'ok' then raise exception 'FAIL 3b'; end if;
  if (select sum(weight) from public.item_shares where item_id = v_beer) <> 2 then
    raise exception 'FAIL 3c: 啤酒應該有兩個人';
  end if;
  if public.claim_items(v_room, v_b, array[v_beer], array[0]) <> 'ok' then raise exception 'FAIL 3d'; end if;
  if (select weight from public.item_shares where item_id = v_beer and member_id = v_b) <> 0
    or (select weight from public.item_shares where item_id = v_cola and member_id = v_b) <> 1
    or (select weight from public.item_shares where item_id = v_beer and member_id = v_c) <> 1 then
    raise exception 'FAIL 3e: 只能動自己列出來的份';
  end if;
  if public.claim_items(v_room, v_b, '{}', '{}') <> 'ok'
    or (select weight from public.item_shares where item_id = v_cola and member_id = v_b) <> 1
    or public.claim_items(v_room, v_b, array[v_cola], array[0]) <> 'ok' then
    raise exception 'FAIL 3f: 沒列出來的不能變';
  end if;
  if exists (
    select 1 from public.item_shares s join public.items i on i.id = s.item_id
    where s.member_id = v_b and i.claimable and s.weight > 0
  ) then raise exception 'FAIL 3g: 應該全部取消'; end if;
  if (select sum(weight) from public.item_shares where item_id = v_fixed) <> 3 then
    raise exception 'FAIL 3h: 沒開放的品項不能變';
  end if; n := n + 1;

  -- 4 沒開放的品項、別間房的品項、空值都被擋，而且什麼都不寫
  v_other_room := (public.create_room(
    'CHMCCC', '別間房', 'bill', 3, v_hash, 0, null, null, v_names, 0,
    '[{"name":"茶","price":50,"split_mode":"ratio","weights":[0,0,0],"claimable":true}]'
  ) ->> 'id')::uuid;
  select id into v_other_item from public.items where room_id = v_other_room;
  foreach v_text in array array[v_fixed::text, v_other_item::text, null] loop
    v_ok := false;
    begin
      perform public.claim_items(v_room, v_b, array[v_beer, v_text::uuid], array[1, 1]);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 4a: % 應該被擋', v_text; end if;
  end loop;
  v_ok := false;
  begin
    perform public.claim_items(v_room, v_b, null, null);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 4b: 空值應該被擋'; end if;
  foreach v_text in array array['{}', '{-1}', '{100}', '{NULL}', '{1,1}'] loop
    v_ok := false;
    begin
      perform public.claim_items(v_room, v_b, array[v_beer], v_text::int[]);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 4d: 個數 % 應該被擋', v_text; end if;
  end loop;
  v_ok := false;
  begin
    perform public.claim_items(v_room, v_b, array[v_beer, v_beer], array[1, 2]);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 4e: 同一個品項寫兩次應該被擋'; end if;
  if (select weight from public.item_shares where item_id = v_beer and member_id = v_b) <> 0 then
    raise exception 'FAIL 4c: 被擋時不該寫入';
  end if; n := n + 1;

  -- 5 房間不存在、成員不在這間房
  if public.claim_items(gen_random_uuid(), v_b, '{}', '{}') <> 'not_found' then raise exception 'FAIL 5a'; end if;
  if public.claim_items(v_other_room, v_b, '{}', '{}') <> 'not_found' then raise exception 'FAIL 5b'; end if;
  n := n + 1;

  -- 6 已收到丙的款項：丙不能改，別人不能動丙認領的啤酒，其他品項照常
  update public.members set paid_at = now() where id = v_c;
  if public.claim_items(v_room, v_c, array[v_beer], array[0]) <> 'claim_locked' then raise exception 'FAIL 6a'; end if;
  if public.claim_items(v_room, v_c, array[v_beer], array[1]) <> 'ok' then raise exception 'FAIL 6b: 沒有改變應該可以'; end if;
  if public.claim_items(v_room, v_b, array[v_beer], array[1]) <> 'claim_locked' then raise exception 'FAIL 6c'; end if;
  if public.claim_items(v_room, v_b, array[v_cola], array[1]) <> 'ok' then raise exception 'FAIL 6d'; end if;
  n := n + 1;

  -- 7 付款人自己認領的品項不會鎖住別人
  update public.members set paid_at = now() where id = v_a;
  if public.claim_items(v_room, v_a, array[v_cola], array[1]) <> 'ok' then raise exception 'FAIL 7a'; end if;
  if public.claim_items(v_room, v_b, array[v_cola], array[0]) <> 'ok' then raise exception 'FAIL 7b'; end if;
  n := n + 1;

  -- 8 各自幾個。有人付款後，別人只能動還沒有人認領的，付過的金額才不會變
  v_other_room := (public.create_room(
    'CHMDDD', '一手啤酒', 'bill', 3, v_hash, 0, null, null, v_names, 0,
    '[{"name":"啤酒","price":240,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":6}]'
  ) ->> 'id')::uuid;
  select id into v_other_item from public.items where room_id = v_other_room and quantity = 6;
  select id into v_a from public.members where room_id = v_other_room and name = '甲';
  select id into v_b from public.members where room_id = v_other_room and name = '乙';
  select id into v_c from public.members where room_id = v_other_room and name = '丙';
  if public.claim_items(v_other_room, v_b, array[v_other_item], array[2]) <> 'ok' then raise exception 'FAIL 8a'; end if;
  update public.members set paid_at = now() where id = v_b;
  if public.claim_items(v_other_room, v_c, array[v_other_item], array[5]) <> 'claim_locked' then raise exception 'FAIL 8b'; end if;
  if public.claim_items(v_other_room, v_c, array[v_other_item], array[4]) <> 'ok' then raise exception 'FAIL 8c'; end if;
  if public.claim_items(v_other_room, v_a, array[v_other_item], array[1]) <> 'claim_locked' then raise exception 'FAIL 8d'; end if;
  if public.claim_items(v_other_room, v_c, array[v_other_item], array[1]) <> 'ok' then raise exception 'FAIL 8e'; end if;
  if public.claim_items(v_other_room, v_b, array[v_other_item], array[1]) <> 'claim_locked' then raise exception 'FAIL 8f'; end if;
  if (select array_agg(s.weight order by m.name) from public.item_shares s join public.members m on m.id = s.member_id
      where s.item_id = v_other_item) <> (select array_agg(w order by nm) from (values ('甲',0),('乙',2),('丙',1)) as t(nm, w)) then
    raise exception 'FAIL 8g: 個數存錯';
  end if;
  select id into v_b from public.members where room_id = v_room and name = '乙';
  n := n + 1;

  -- 9 房間關閉後不能認領
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if public.claim_items(v_room, v_b, array[v_cola], array[1]) <> 'room_closed' then raise exception 'FAIL 9'; end if;
  n := n + 1;

  -- 10 手機和登入的人不能呼叫，伺服器可以
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.claim_items(uuid, uuid, uuid[], int[])', 'execute') then
      raise exception 'FAIL 10a: % 不能呼叫', r;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.claim_items(uuid, uuid, uuid[], int[])', 'execute') then
    raise exception 'FAIL 10b: 伺服器應該可以呼叫';
  end if; n := n + 1;

  -- 11 勾「已收到」：帳單變了不勾，別人剛付款不影響，已經勾過的時間不變，付款人不能勾
  v_other_room := (public.create_room(
    'CHMEEE', '收款', 'bill', 3, v_hash, 0, null, null, v_names, 0,
    '[{"name":"啤酒","price":240,"split_mode":"ratio","weights":[0,0,0],"claimable":true,"quantity":6}]'
  ) ->> 'id')::uuid;
  select id into v_other_item from public.items where room_id = v_other_room;
  select id into v_a from public.members where room_id = v_other_room and name = '甲';
  select id into v_b from public.members where room_id = v_other_room and name = '乙';
  select id into v_c from public.members where room_id = v_other_room and name = '丙';
  v_fp := public.bill_fingerprint(v_other_room);
  perform public.claim_items(v_other_room, v_b, array[v_other_item], array[2]);
  if public.mark_member_paid(v_other_room, v_b, v_fp) ->> 'status' <> 'stale'
    or (select paid_at from public.members where id = v_b) is not null then
    raise exception 'FAIL 11a: 帳單變了不能勾';
  end if;
  v_fp := public.bill_fingerprint(v_other_room);
  if public.mark_member_paid(v_other_room, v_c, v_fp) ->> 'status' <> 'ok'
    or public.mark_member_paid(v_other_room, v_b, v_fp) ->> 'status' <> 'ok' then
    raise exception 'FAIL 11b: 別人付款不影響';
  end if;
  v_paid := now() - interval '1 day';
  update public.members set paid_at = v_paid where id = v_b;
  if (public.mark_member_paid(v_other_room, v_b, v_fp) ->> 'paid_at')::timestamptz <> v_paid then
    raise exception 'FAIL 11c: 勾過的時間不能變';
  end if;
  v_ok := false;
  begin
    perform public.mark_member_paid(v_other_room, v_a, v_fp);
  exception when check_violation then v_ok := true;
  end;
  if not v_ok then raise exception 'FAIL 11d: 付款人不能勾'; end if;
  if public.mark_member_paid(v_room, v_b, public.bill_fingerprint(v_room)) ->> 'status' <> 'not_found' then
    raise exception 'FAIL 11e: 別間房的人';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.mark_member_paid(uuid, uuid, text)', 'execute')
      or has_function_privilege(r, 'public.bill_fingerprint(uuid)', 'execute') then
      raise exception 'FAIL 11f: % 不能呼叫', r;
    end if;
  end loop;
  n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
