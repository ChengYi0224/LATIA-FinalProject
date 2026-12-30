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

  -- 1 建房：只有名單，沒有付款人和花費，結算預設互相抵銷
  v_res := public.create_trip_room('TRPAAA', ' 花蓮 ', h, array['阿義', ' 小華 ', '小美']);
  v_room := (v_res ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '阿義';
  select id into v_b from public.members where room_id = v_room and name = '小華';
  select id into v_c from public.members where room_id = v_room and name = '小美';
  if v_b is null or not exists (
    select 1 from public.rooms where id = v_room and name = '花蓮' and type = 'trip'
      and expected_total = 3 and payer_member_id is null and settlement_method = 'net'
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

  -- 讀取：名單、先付的人、份數和結算方式一次拿到
  v_res := public.get_trip(v_room);
  if jsonb_array_length(v_res -> 'members') <> 3
    or v_res ->> 'settlement_method' <> 'net'
    or v_res #>> '{items,0,name}' <> '火車票'
    or v_res #>> '{items,0,payer_member_id}' <> v_b::text
    or v_res #> '{items,0,weights}' <> pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1, v_b::text, 1))
    or public.get_trip(gen_random_uuid()) is not null
  then raise exception 'FAIL 3b: 讀出來的不對'; end if; n := n + 1;

  -- 3c 切換結算方式
  v_res := public.set_trip_settlement_method(v_room, 'direct', false);
  if v_res ->> 'status' <> 'ok'
    or v_res ->> 'settlement_method' <> 'direct'
    or public.get_trip(v_room) ->> 'settlement_method' <> 'direct'
  then raise exception 'FAIL 3c: 切換成 direct 失敗'; end if;
  v_res := public.set_trip_settlement_method(v_room, 'net', false);
  if v_res ->> 'status' <> 'ok'
    or v_res ->> 'settlement_method' <> 'net'
    or public.get_trip(v_room) ->> 'settlement_method' <> 'net'
  then raise exception 'FAIL 3c: 切回 net 失敗'; end if;
  v_ok := false;
  begin
    perform public.set_trip_settlement_method(v_room, 'invalid', false);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 3c: 不合法的結算方式應該被擋'; end if;
  v_ok := false;
  begin
    perform public.set_trip_settlement_method(v_room, null, false);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 3c: 空的結算方式應該被擋'; end if;
  v_ok := false;
  begin
    perform public.set_trip_settlement_method(v_room, 'direct', null);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 3c: 空的 confirmed 應該被擋'; end if;
  -- 已有付款紀錄時，未確認不能切換成不同方式
  insert into public.trip_payments (room_id, from_member_id, to_member_id, amount) values (v_room, v_a, v_b, 100);
  if public.set_trip_settlement_method(v_room, 'direct', false) ->> 'status' <> 'payments_exist'
    or (select settlement_method from public.rooms where id = v_room) <> 'net'
  then raise exception 'FAIL 3c: 有付款紀錄時未確認應該擋下'; end if;
  if public.set_trip_settlement_method(v_room, 'net', false) ->> 'status' <> 'ok' then
    raise exception 'FAIL 3c: 維持相同方式不用重新確認';
  end if;
  v_res := public.set_trip_settlement_method(v_room, 'direct', true);
  if v_res ->> 'status' <> 'ok'
    or (select settlement_method from public.rooms where id = v_room) <> 'direct'
  then raise exception 'FAIL 3c: 有付款紀錄但已確認應該能切換'; end if;
  if public.set_trip_settlement_method(v_room, 'net', false) ->> 'status' <> 'payments_exist' then
    raise exception 'FAIL 3c: 切回 net 也應該要確認';
  end if;
  v_res := public.set_trip_settlement_method(v_room, 'net', true);
  if v_res ->> 'status' <> 'ok'
    or (select settlement_method from public.rooms where id = v_room) <> 'net'
  then raise exception 'FAIL 3c: 已確認切回 net 失敗'; end if;
  delete from public.trip_payments where room_id = v_room;
  -- 非旅行房間不能改結算方式
  declare v_bill uuid;
  begin
    insert into public.rooms (code, name, type, expected_total, owner_key_hash)
    values ('BRSTFM', '分帳', 'bill', 2, h) returning id into v_bill;
    if public.set_trip_settlement_method(v_bill, 'direct', false) ->> 'status' <> 'not_found' then
      raise exception 'FAIL 3c: 非旅行房間應該回 not_found';
    end if;
    v_ok := false;
    begin
      update public.rooms set settlement_method = 'direct' where id = v_bill;
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 3c: 非旅行房間不能設成 direct'; end if;
  end;
  n := n + 1;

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

  -- 外幣花費：新增、讀取、改回台幣清空原幣和匯率、不合規定的擋下
  declare
    v_fx uuid;
    v_fx_a uuid;
    v_case record;
  begin
    v_fx := (public.create_trip_room('TRPFXX', '日本', h, array['阿義', '小華']) ->> 'id')::uuid;
    select id into v_fx_a from public.members where room_id = v_fx and name = '阿義';
    v_weights := pg_temp.fill(v_fx, jsonb_build_object(v_fx_a::text, 1));
    v_res := public.save_trip_item(
      v_fx, null, null, v_fx_a, '拉麵', 323, v_fx_a, 'equal', v_weights,
      'JPY', 1500, 0.215
    );
    v_item := (v_res ->> 'id')::uuid;
    if v_res ->> 'status' <> 'ok'
      or not exists (
        select 1 from public.items
        where id = v_item and currency = 'JPY' and original_amount = 1500 and exchange_rate = 0.215 and price = 323
      )
      or not exists (
        select 1 from jsonb_array_elements(public.get_trip(v_fx) -> 'items') as elem
        where elem ->> 'id' = v_item::text
          and elem ->> 'currency' = 'JPY'
          and (elem ->> 'original_amount')::numeric = 1500
          and (elem ->> 'exchange_rate')::numeric = 0.215
      )
    then raise exception 'FAIL 外幣a: 外幣新增或讀取不對 (%)', v_res; end if;

    -- 改成台幣後原幣金額和匯率必須清成 null
    select revision into v_cnt from public.items where id = v_item;
    v_res := public.save_trip_item(
      v_fx, v_item, v_cnt, v_fx_a, '拉麵', 323, v_fx_a, 'equal', v_weights,
      'TWD', null, null
    );
    if v_res ->> 'status' <> 'ok'
      or not exists (
        select 1 from public.items
        where id = v_item and currency = 'TWD' and original_amount is null and exchange_rate is null
      )
      or not exists (
        select 1 from jsonb_array_elements(public.get_trip(v_fx) -> 'items') as elem
        where elem ->> 'id' = v_item::text
          and elem ->> 'currency' = 'TWD'
          and jsonb_typeof(elem -> 'original_amount') = 'null'
          and jsonb_typeof(elem -> 'exchange_rate') = 'null'
      )
    then raise exception 'FAIL 外幣b: 改回台幣沒有清空原幣欄位'; end if;

    -- 舊的 9 參數版本已經移除，只剩 12 參數版本
    if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'save_trip_item') <> 1 then
      raise exception 'FAIL 外幣c: save_trip_item overload 數量不對';
    end if;

    -- 不合規定的外幣組合都要回 check_violation
    for v_case in
      select * from (values
        ('jpy'::text, 1000::numeric, 0.215::numeric),
        ('JP', 1000, 0.215),
        ('GBP', 100, 41.2),
        ('SGD', 100, 24.5),
        ('123', 1000, 0.215),
        ('TWD', 1000, 1),
        ('TWD', 1000, null),
        ('TWD', null, 1),
        ('JPY', null, 0.215),
        ('JPY', 1000, null),
        ('JPY', -1, 0.215),
        ('JPY', 100000001, 0.215),
        ('JPY', 'NaN'::numeric, 0.215),
        ('JPY', 1000, 0),
        ('JPY', 1000, -0.215),
        ('JPY', 1000, 1001),
        ('JPY', 1000, 'NaN'::numeric)
      ) as t(cur, amt, rate)
    loop
      v_ok := false;
      begin
        perform public.save_trip_item(
          v_fx, null, null, v_fx_a, '壞外幣', 1, v_fx_a, 'equal', v_weights,
          v_case.cur, v_case.amt, v_case.rate
        );
      exception when check_violation then v_ok := true; end;
      if not v_ok then raise exception 'FAIL 外幣d: % % % 應該被擋', v_case.cur, v_case.amt, v_case.rate; end if;
    end loop;

    -- 直接寫資料表也一樣擋下
    v_ok := false;
    begin
      insert into public.items (room_id, name, price, currency, original_amount, exchange_rate)
      values (v_fx, '漏匯率', 100, 'USD', 3, null);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 外幣e: 直接寫入漏匯率應該被擋'; end if;
  end;
  n := n + 1;

  -- 9 關閉後不能新增、刪除或切換結算方式，整間房刪得掉
  v_item := (pg_temp.save(v_room, null, '晚餐', 90, v_a, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1))) ->> 'id')::uuid;
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if pg_temp.save(v_room, null, '晚餐', 90, v_a, 'equal', pg_temp.fill(v_room, jsonb_build_object(v_a::text, 1))) ->> 'status' <> 'room_closed'
    or pg_temp.del(v_room, v_item) ->> 'status' <> 'room_closed'
    or public.set_trip_settlement_method(v_room, 'direct', true) ->> 'status' <> 'room_closed'
    or (select settlement_method from public.rooms where id = v_room) <> 'net'
  then raise exception 'FAIL 9a: 關閉後應該被擋'; end if;
  delete from public.rooms where id = v_room;
  if exists (select 1 from public.items where id = v_item) then raise exception 'FAIL 9b: 花費沒有跟著刪'; end if;
  n := n + 1;

  -- 10 途中加人：排在最後、同步 expected_total、舊花費補份數 0、get_trip 含 is_active
  v_res := public.create_trip_room('TRPMEM', '改名單', h, array['甲', '乙']);
  v_room := (v_res ->> 'id')::uuid;
  select id into v_a from public.members where room_id = v_room and name = '甲';
  select id into v_b from public.members where room_id = v_room and name = '乙';
  v_item := (pg_temp.save(v_room, null, '車資', 200, v_a, 'equal',
    jsonb_build_object(v_a::text, 1, v_b::text, 1)) ->> 'id')::uuid;

  v_res := public.add_trip_member(v_room, ' 丙 ');
  v_c := (v_res ->> 'id')::uuid;
  if v_res ->> 'status' <> 'ok'
    or (select expected_total from public.rooms where id = v_room) <> 3
    or (select weight from public.item_shares where item_id = v_item and member_id = v_c) <> 0
    or (select array_agg(m ->> 'name' order by ord)
        from jsonb_array_elements(public.get_trip(v_room) -> 'members') with ordinality as t(m, ord))
        <> array['甲', '乙', '丙']
    or (select bool_and((m ->> 'is_active')::boolean)
        from jsonb_array_elements(public.get_trip(v_room) -> 'members') as t(m)) is not true
  then raise exception 'FAIL 10: 途中加人結果不對'; end if; n := n + 1;

  -- 10b 加人撞名、空白或太長會被擋，不會動到 expected_total
  if public.add_trip_member(v_room, ' 丙 ') ->> 'status' <> 'duplicate_name'
    or (select expected_total from public.rooms where id = v_room) <> 3
  then raise exception 'FAIL 10b: 加人重複名字應該回 duplicate_name'; end if;
  foreach r in array array['', '   ', repeat('字', 13), null] loop
    v_ok := false;
    begin
      perform public.add_trip_member(v_room, r);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 10b: 不合法名字 % 應該被擋', r; end if;
  end loop; n := n + 1;

  -- 10c 改名、停用與重新啟用；停用後仍可被選來記花費
  v_res := public.update_trip_member(v_room, v_b, ' 乙改 ', null);
  if v_res ->> 'status' <> 'ok' or v_res ->> 'name' <> '乙改' or (v_res ->> 'is_active')::boolean is not true
    or public.update_trip_member(v_room, v_b, '乙改', null) ->> 'status' <> 'ok'
    or public.update_trip_member(v_room, v_b, ' 甲 ', null) ->> 'status' <> 'duplicate_name'
    or public.update_trip_member(v_other, v_b, '偷改', null) ->> 'status' <> 'member_not_found'
  then raise exception 'FAIL 10c: 改名結果不對'; end if;
  -- 同時改名和停用：撞名時不能只改到停用狀態，成功時兩欄都要更新
  if public.update_trip_member(v_room, v_b, ' 甲 ', false) ->> 'status' <> 'duplicate_name'
    or (select is_active from public.members where id = v_b) is not true
  then raise exception 'FAIL 10c: 撞名時不該改到 is_active'; end if;
  v_res := public.update_trip_member(v_room, v_b, '乙新', false);
  if v_res ->> 'status' <> 'ok' or v_res ->> 'name' <> '乙新' or (v_res ->> 'is_active')::boolean is not false
  then raise exception 'FAIL 10c: 同時改名和停用結果不對'; end if;
  perform public.update_trip_member(v_room, v_b, '乙改', true);
  foreach r in array array['', '   ', repeat('字', 13)] loop
    v_ok := false;
    begin
      perform public.update_trip_member(v_room, v_b, r, null);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 10c: 改名不合法名字 % 應該被擋', r; end if;
  end loop;
  -- 全部停用後仍可讀寫和重新啟用
  perform public.update_trip_member(v_room, v_a, null, false);
  perform public.update_trip_member(v_room, v_b, null, false);
  v_res := public.update_trip_member(v_room, v_c, null, false);
  if v_res ->> 'status' <> 'ok' or v_res ->> 'name' <> '丙' or (v_res ->> 'is_active')::boolean is not false
    or (public.get_trip(v_room) #>> '{members,2,is_active}')::boolean is not false
  then raise exception 'FAIL 10c: 停用結果不對'; end if;
  v_res := pg_temp.save(v_room, null, '民宿', 900, v_c, 'equal',
    jsonb_build_object(v_a::text, 1, v_b::text, 1, v_c::text, 1));
  if v_res ->> 'status' <> 'ok' then raise exception 'FAIL 10c: 停用的人應該還是能記花費'; end if;
  perform public.update_trip_member(v_room, v_a, null, true);
  perform public.update_trip_member(v_room, v_b, null, true);
  v_res := public.update_trip_member(v_room, v_c, null, true);
  if (v_res ->> 'is_active')::boolean is not true then raise exception 'FAIL 10c: 重新啟用失敗'; end if;
  v_ok := false;
  begin
    perform public.update_trip_member(v_room, v_c, null, null);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 10c: 沒帶任何欄位應該被擋'; end if;
  -- 非旅行房間或不存在的房間回 not_found
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('TRPNAN', '分帳房', 'bill', 2, h) returning id into v_other;
  if public.add_trip_member(v_other, '新甲') ->> 'status' <> 'not_found'
    or public.update_trip_member(v_other, v_a, '改', null) ->> 'status' <> 'not_found'
    or public.add_trip_member(gen_random_uuid(), '新甲') ->> 'status' <> 'not_found'
    or public.update_trip_member(gen_random_uuid(), v_a, '改', null) ->> 'status' <> 'not_found'
  then raise exception 'FAIL 10c: 非旅行或不存在房間應回 not_found'; end if;
  n := n + 1;

  -- 10d 花費視窗開著時有人加進名單：新增與編輯漏送新成員補 0；編輯漏送原本有分的仍擋下；版本不符先回 stale
  v_res := public.add_trip_member(v_room, '丁');
  select id into v_stranger from public.members where room_id = v_room and name = '丁';
  -- 新增只送甲、乙，丁和丙自動補 0
  v_res := public.save_trip_item(
    v_room, null, null, v_a, '晚餐', 400, v_a, 'equal',
    jsonb_build_object(v_a::text, 1, v_b::text, 1)
  );
  if v_res ->> 'status' <> 'ok'
    or (select weight from public.item_shares where item_id = (v_res ->> 'id')::uuid and member_id = v_stranger) <> 0
    or (select weight from public.item_shares where item_id = (v_res ->> 'id')::uuid and member_id = v_c) <> 0
  then raise exception 'FAIL 10d: 新增漏送新成員應補 0'; end if;
  -- 編輯 v_item（原本只有甲、乙有分，丙、丁都是 0），只送甲、乙應成功且補 0
  v_res := public.save_trip_item(
    v_room, v_item, 1, v_a, '車資改', 250, v_a, 'equal',
    jsonb_build_object(v_a::text, 1, v_b::text, 1)
  );
  if v_res ->> 'status' <> 'ok'
    or (select weight from public.item_shares where item_id = v_item and member_id = v_stranger) <> 0
    or (select weight from public.item_shares where item_id = v_item and member_id = v_c) <> 0
    or (select count(*) from public.item_shares where item_id = v_item) <> 4
  then raise exception 'FAIL 10d: 編輯漏送新成員應補 0'; end if;
  -- 編輯漏送原本有分的乙，應拋 23514
  v_ok := false;
  begin
    perform public.save_trip_item(
      v_room, v_item, 2, v_a, '車資壞', 250, v_a, 'equal',
      jsonb_build_object(v_a::text, 1)
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 10d: 編輯漏送原本有分的人應該被擋'; end if;
  -- 版本不符時，就算少列原本有分的人也要先回 stale
  if public.save_trip_item(
    v_room, v_item, 1, v_a, '舊版本', 1, v_a, 'equal',
    jsonb_build_object(v_a::text, 1)
  ) ->> 'status' <> 'stale'
  then raise exception 'FAIL 10d: 版本不符應先回 stale'; end if;
  n := n + 1;

  -- 10e 0 筆花費時加第 201 人回 too_many_members；19×50 加第 20 人剛好 1000 成功；超過 1000 回 too_many_members
  select array_agg('零' || i) into v_names from generate_series(1, 200) i;
  v_other := (public.create_trip_room('TRPZRA', '無花費', h, v_names) ->> 'id')::uuid;
  if public.add_trip_member(v_other, '第201人') ->> 'status' <> 'too_many_members'
    or (select expected_total from public.rooms where id = v_other) <> 200
  then raise exception 'FAIL 10e: 無花費超過 200 人應該回 too_many_members'; end if;
  select array_agg('滿' || i) into v_names from generate_series(1, 19) i;
  v_res := public.create_trip_room('TRPMXA', '上限', h, v_names);
  v_other := (v_res ->> 'id')::uuid;
  select id into v_stranger from public.members where room_id = v_other limit 1;
  for i in 1 .. 50 loop
    perform pg_temp.save(v_other, null, '花費' || i, 10, v_stranger, 'equal', pg_temp.fill(v_other, jsonb_build_object(v_stranger::text, 1)));
  end loop;
  -- 19 人 × 50 筆 = 950；加第 20 人變 1000 筆應成功，加第 21 人變 1050 筆應被擋
  v_res := public.add_trip_member(v_other, '第20人');
  if v_res ->> 'status' <> 'ok'
    or (select expected_total from public.rooms where id = v_other) <> 20
  then raise exception 'FAIL 10e: 剛好 1000 份數應該成功'; end if;
  if public.add_trip_member(v_other, '第21人') ->> 'status' <> 'too_many_members'
    or (select expected_total from public.rooms where id = v_other) <> 20
  then raise exception 'FAIL 10e: 超過 1000 份數應該回 too_many_members'; end if;
  n := n + 1;

  -- 10f 關閉後不能加人或改名停用
  update public.rooms set status = 'closed', closed_at = now() where id = v_room;
  if public.add_trip_member(v_room, '戊') ->> 'status' <> 'room_closed'
    or public.update_trip_member(v_room, v_a, '新名', null) ->> 'status' <> 'room_closed'
    or public.update_trip_member(v_room, v_a, null, false) ->> 'status' <> 'room_closed'
  then raise exception 'FAIL 10f: 關閉後不該能改名單'; end if;
  n := n + 1;

  -- 11 只有伺服器能呼叫
  select id into v_stranger from public.members where room_id = v_big limit 1;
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
      perform public.set_trip_settlement_method(v_other, 'direct', false);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.create_trip_room('TRPEEE', 'x', h, array['a', 'b']);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.add_trip_member(v_other, '試加');
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    begin
      perform public.update_trip_member(v_other, v_stranger, '試改', null);
      v_ok := v_ok and r = 'service_role';
    exception when insufficient_privilege then v_ok := v_ok and r <> 'service_role'; end;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 11: % 的權限不對', r; end if;
  end loop; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
