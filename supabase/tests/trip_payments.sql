-- 旅行房間付款紀錄與成員收款帳號測試。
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
  v_bill uuid;
  v_pay uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_stranger uuid;
  v_rev int;
  r text;
  h text := repeat('a', 64);
begin
  v_room := (public.create_trip_room('TPYAAA', '花蓮', h, array['阿義', '小華', '小美']) ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '阿義';
  select id into v_b from public.members where room_id = v_room and name = '小華';
  select id into v_c from public.members where room_id = v_room and name = '小美';

  v_other := (public.create_trip_room('TPYBBB', '別間', h, array['外人', '路人']) ->> 'id')::uuid;
  select id into v_stranger from public.members where room_id = v_other and name = '外人';

  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('TPYCCC', '分帳房', 'bill', 2, h) returning id into v_bill;

  -- 1 初始讀取：payments 是空陣列，收款帳號是 null
  v_res := public.get_trip(v_room);
  if v_res -> 'payments' <> '[]'::jsonb
    or v_res #> '{members,0,payment_bank_code}' <> 'null'::jsonb
    or v_res #> '{members,0,payment_account}' <> 'null'::jsonb
  then raise exception 'FAIL 1: 初始讀取不對 %', v_res; end if; n := n + 1;

  -- 2 付錢的人自己新增付款成功；非付款人、非房主會被擋
  v_res := public.save_trip_payment(v_room, null, null, false, v_b, v_b, v_a, 500);
  v_pay := (v_res ->> 'id')::uuid;
  if v_res ->> 'status' <> 'ok' or v_pay is null then
    raise exception 'FAIL 2a: 付款人新增應該成功 %', v_res;
  end if;
  v_res := public.save_trip_payment(v_room, null, null, false, v_c, v_b, v_a, 500);
  if v_res ->> 'status' <> 'forbidden' then
    raise exception 'FAIL 2b: 第三人代記應該被擋 %', v_res;
  end if;
  -- 房主可以代記，editor 可以是 null
  v_res := public.save_trip_payment(v_room, null, null, true, null, v_c, v_a, 300);
  if v_res ->> 'status' <> 'ok' then
    raise exception 'FAIL 2c: 房主代記應該成功 %', v_res;
  end if;
  n := n + 1;

  -- 3 讀取順序與欄位完整
  v_res := public.get_trip(v_room);
  if jsonb_array_length(v_res -> 'payments') <> 2
    or v_res #>> '{payments,0,from_member_id}' <> v_b::text
    or v_res #>> '{payments,0,to_member_id}' <> v_a::text
    or (v_res #>> '{payments,0,amount}')::int <> 500
    or v_res #>> '{payments,0,editor_member_id}' <> v_b::text
    or (v_res #>> '{payments,0,revision}')::int <> 1
    or v_res #> '{payments,1,editor_member_id}' <> 'null'::jsonb
  then raise exception 'FAIL 3: 付款紀錄讀取不對 %', v_res; end if; n := n + 1;

  -- 4 修改付款：付錢的人、收錢的人都能改，且改完仍須包含自己；第三人不能改
  if public.save_trip_payment(v_room, v_pay, 1, false, v_c, v_b, v_a, 600) ->> 'status' <> 'forbidden'
    or public.save_trip_payment(v_room, v_pay, 1, false, v_b, v_c, v_a, 600) ->> 'status' <> 'forbidden'
    or public.save_trip_payment(v_room, v_pay, 1, false, v_a, v_b, v_c, 600) ->> 'status' <> 'forbidden'
  then raise exception 'FAIL 4a: 無權限修改應該被擋'; end if;

  -- 收錢的人可以改金額
  v_res := public.save_trip_payment(v_room, v_pay, 1, false, v_a, v_b, v_a, 550);
  if v_res ->> 'status' <> 'ok'
    or (select amount from public.trip_payments where id = v_pay) <> 550
  then raise exception 'FAIL 4a2: 收款人修改應該成功 %', v_res; end if;

  -- 付錢的人可以改金額與收款人
  v_res := public.save_trip_payment(v_room, v_pay, 2, false, v_b, v_b, v_c, 650);
  if v_res ->> 'status' <> 'ok' then
    raise exception 'FAIL 4b: 付款人修改應該成功 %', v_res;
  end if;
  -- 版本不對回 stale（樂觀鎖）
  if public.save_trip_payment(v_room, v_pay, 2, false, v_b, v_b, v_c, 700) ->> 'status' <> 'stale'
    or public.save_trip_payment(v_room, v_pay, null, true, v_a, v_b, v_c, 700) ->> 'status' <> 'stale'
  then raise exception 'FAIL 4c: 舊版本應該回 stale'; end if;
  -- 對象被換掉的人拿舊版本來存或刪，回 stale，畫面才會換成最新的內容
  if public.save_trip_payment(v_room, v_pay, 2, false, v_a, v_b, v_a, 700) ->> 'status' <> 'stale'
    or public.delete_trip_payment(v_room, v_pay, 2, false, v_a) ->> 'status' <> 'stale'
  then raise exception 'FAIL 4c2: 收款人換掉後，舊收款人應該回 stale'; end if;
  -- 房主可以用最新版本改任何欄位
  v_res := public.save_trip_payment(v_room, v_pay, 3, true, v_a, v_c, v_a, 800);
  if v_res ->> 'status' <> 'ok'
    or (select revision from public.trip_payments where id = v_pay) <> 4
    or (select from_member_id from public.trip_payments where id = v_pay) <> v_c
  then raise exception 'FAIL 4d: 房主修改不對'; end if;
  -- 原本付款人已改成小美，小華就不能再改這筆
  if public.save_trip_payment(v_room, v_pay, 4, false, v_b, v_b, v_a, 100) ->> 'status' <> 'forbidden' then
    raise exception 'FAIL 4e: 付款人換掉後舊付款人應該被擋';
  end if;
  n := n + 1;

  -- 5 不合規定的付款參數會被擋
  foreach r in array array['same', 'zero', 'neg', 'huge', 'stranger', 'noactor'] loop
    v_ok := false;
    begin
      if r = 'same' then
        perform public.save_trip_payment(v_room, null, null, true, v_a, v_a, v_a, 100);
      elsif r = 'zero' then
        perform public.save_trip_payment(v_room, null, null, true, v_a, v_a, v_b, 0);
      elsif r = 'neg' then
        perform public.save_trip_payment(v_room, null, null, true, v_a, v_a, v_b, -1);
      elsif r = 'huge' then
        perform public.save_trip_payment(v_room, null, null, true, v_a, v_a, v_b, 10000001);
      elsif r = 'stranger' then
        perform public.save_trip_payment(v_room, null, null, true, v_a, v_stranger, v_b, 100);
      elsif r = 'noactor' then
        perform public.save_trip_payment(v_room, null, null, false, null, v_a, v_b, 100);
      end if;
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 5: % 應該被擋', r; end if;
  end loop;
  -- 直接改表也擋自己付自己與金額 0
  v_ok := false;
  begin
    insert into public.trip_payments (room_id, from_member_id, to_member_id, amount)
    values (v_room, v_a, v_a, 100);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5b: 資料表沒擋自己付自己'; end if;
  n := n + 1;

  -- 6 刪除付款：第三人被擋，舊版本回 stale，收款人、付款人、房主都能刪
  if public.delete_trip_payment(v_room, v_pay, 4, false, v_b) ->> 'status' <> 'forbidden'
    or public.delete_trip_payment(v_room, v_pay, 3, false, v_a) ->> 'status' <> 'stale'
    or public.delete_trip_payment(v_other, v_pay, 4, true, v_stranger) ->> 'status' <> 'payment_not_found'
  then raise exception 'FAIL 6a: 刪除權限或版本檢查不對'; end if;
  -- 收款人刪除成功
  v_res := public.delete_trip_payment(v_room, v_pay, 4, false, v_a);
  if v_res ->> 'status' <> 'ok'
    or public.delete_trip_payment(v_room, v_pay, 4, true, v_a) ->> 'status' <> 'payment_not_found'
  then raise exception 'FAIL 6b: 收款人刪除失敗'; end if;
  -- 付款人刪除成功
  v_pay := (public.save_trip_payment(v_room, null, null, false, v_b, v_b, v_a, 200) ->> 'id')::uuid;
  if public.delete_trip_payment(v_room, v_pay, 1, false, v_b) ->> 'status' <> 'ok' then
    raise exception 'FAIL 6c: 付款人刪除失敗';
  end if;
  -- 房主刪除成功
  v_pay := (public.save_trip_payment(v_room, null, null, false, v_b, v_b, v_a, 200) ->> 'id')::uuid;
  if public.delete_trip_payment(v_room, v_pay, 1, true, null) ->> 'status' <> 'ok' then
    raise exception 'FAIL 6d: 房主刪除失敗';
  end if;
  n := n + 1;

  -- 7 成員收款帳號：本人可填可清，房主可代填，別人被擋，格式錯誤被擋
  if public.set_trip_member_account(v_room, v_a, false, v_b, '812', '1234567890', null, null) ->> 'status' <> 'forbidden' then
    raise exception 'FAIL 7a: 別人不該改得到收款帳號';
  end if;
  if public.set_trip_member_account(v_room, v_a, false, v_a, '812', '1234567890', null, null) ->> 'status' <> 'ok' then
    raise exception 'FAIL 7b: 本人應該能填收款帳號';
  end if;
  if public.set_trip_member_account(v_room, v_b, true, null, '013', '987654321012', null, null) ->> 'status' <> 'ok' then
    raise exception 'FAIL 7c: 房主應該能代填收款帳號';
  end if;
  v_res := public.get_trip(v_room);
  if not exists (
    select 1 from jsonb_array_elements(v_res -> 'members') m
    where m ->> 'id' = v_a::text and m ->> 'payment_bank_code' = '812' and m ->> 'payment_account' = '1234567890'
  ) or not exists (
    select 1 from jsonb_array_elements(v_res -> 'members') m
    where m ->> 'id' = v_b::text and m ->> 'payment_bank_code' = '013' and m ->> 'payment_account' = '987654321012'
  ) then raise exception 'FAIL 7d: 讀取收款帳號不對 %', v_res; end if;
  -- 打開之後別人改過，後存的不寫入，也清不掉
  if public.set_trip_member_account(v_room, v_a, false, v_a, '822', '5555', null, null) ->> 'status' <> 'stale'
    or public.set_trip_member_account(v_room, v_a, true, null, null, null, '812', '0000000000') ->> 'status' <> 'stale'
    or (select payment_account from public.members where id = v_a) <> '1234567890'
  then raise exception 'FAIL 7d2: 舊內容應該回 stale'; end if;
  -- 清除
  v_res := public.set_trip_member_account(v_room, v_a, false, v_a, null, null, '812', '1234567890');
  if v_res ->> 'status' <> 'ok'
    or (select payment_account from public.members where id = v_a) is not null
  then raise exception 'FAIL 7e: 清除帳號失敗'; end if;
  -- 只填一半或格式不對被擋
  foreach r in array array['half', 'code_short', 'code_long', 'acct_alpha', 'acct_short', 'acct_long'] loop
    v_ok := false;
    begin
      if r = 'half' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '812', null, null, null);
      elsif r = 'code_short' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '81', '12345678', null, null);
      elsif r = 'code_long' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '8123', '12345678', null, null);
      elsif r = 'acct_alpha' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '812', '12ab', null, null);
      elsif r = 'acct_short' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '812', '123', null, null);
      elsif r = 'acct_long' then
        perform public.set_trip_member_account(v_room, v_a, true, null, '812', repeat('1', 21), null, null);
      end if;
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 7f: % 應該被擋', r; end if;
  end loop;
  -- 別間房成員回 not_found
  if public.set_trip_member_account(v_room, v_stranger, true, null, '812', '12345678', null, null) ->> 'status' <> 'not_found' then
    raise exception 'FAIL 7g: 別間房成員應該回 not_found';
  end if;
  n := n + 1;

  -- 8 筆數上限 200
  for i in 1 .. 200 loop
    v_res := public.save_trip_payment(v_other, null, null, true, null, v_stranger,
      (select id from public.members where room_id = v_other and id <> v_stranger limit 1), i);
    if v_res ->> 'status' <> 'ok' then
      raise exception 'FAIL 8a: 第 % 筆應該成功 %', i, v_res;
    end if;
  end loop;
  if public.save_trip_payment(v_other, null, null, true, null, v_stranger,
    (select id from public.members where room_id = v_other and id <> v_stranger limit 1), 1) ->> 'status' <> 'too_many_payments'
  then raise exception 'FAIL 8b: 第 201 筆應該被擋'; end if;
  n := n + 1;

  -- 9 非旅行房間和已關閉房間會被擋
  if public.save_trip_payment(v_bill, null, null, true, null, v_a, v_b, 100) ->> 'status' <> 'not_found'
    or public.delete_trip_payment(v_bill, gen_random_uuid(), 1, true, null) ->> 'status' <> 'not_found'
    or public.set_trip_member_account(v_bill, v_a, true, null, '812', '12345678', null, null) ->> 'status' <> 'not_found'
  then raise exception 'FAIL 9a: 分帳房應該回 not_found'; end if;
  v_pay := (public.save_trip_payment(v_room, null, null, true, null, v_a, v_b, 100) ->> 'id')::uuid;
  select revision into v_rev from public.trip_payments where id = v_pay;
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if public.save_trip_payment(v_room, null, null, true, null, v_a, v_b, 100) ->> 'status' <> 'room_closed'
    or public.save_trip_payment(v_room, v_pay, v_rev, true, null, v_a, v_b, 200) ->> 'status' <> 'room_closed'
    or public.delete_trip_payment(v_room, v_pay, v_rev, true, null) ->> 'status' <> 'room_closed'
    or public.set_trip_member_account(v_room, v_a, true, null, '812', '12345678', null, null) ->> 'status' <> 'room_closed'
  then raise exception 'FAIL 9b: 關閉後應該被擋'; end if;
  delete from public.rooms where id = v_room;
  if exists (select 1 from public.trip_payments where room_id = v_room) then
    raise exception 'FAIL 9c: 刪房後付款紀錄沒有跟著刪';
  end if;
  n := n + 1;

  -- 10 權限：anon 和 authenticated 不能碰資料表和函式，service_role 能呼叫函式
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    v_ok := false;
    begin
      perform 1 from public.trip_payments limit 1;
    exception when insufficient_privilege then v_ok := true; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 10a: % 讀得到 trip_payments', r; end if;

    execute format('set local role %I', r);
    v_ok := false;
    begin
      insert into public.trip_payments default values;
    exception when insufficient_privilege then v_ok := true; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 10b: % 寫得進 trip_payments', r; end if;
  end loop;

  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', r);
    v_ok := false;
    begin
      perform public.save_trip_payment(v_other, null, null, true, null, v_stranger, v_stranger, 1);
    exception
      when insufficient_privilege then v_ok := r <> 'service_role';
      when check_violation then v_ok := r = 'service_role';
    end;
    begin
      perform public.delete_trip_payment(v_other, gen_random_uuid(), 1, true, null);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.set_trip_member_account(v_other, v_stranger, true, null, '812', '12345678', null, null);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 10c: % 的函式權限不對', r; end if;
  end loop;
  n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
