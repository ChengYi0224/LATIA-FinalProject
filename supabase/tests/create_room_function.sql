-- 建房函式測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_tpl_active uuid;
  v_tpl_inactive uuid;
  v_res jsonb;
  v_room_id uuid;
  v_cnt int;
  v_payer uuid;
  v_req int;
  v_hash text := repeat('a', 64);
begin
  insert into public.question_templates (key, text, default_threshold_pct, is_active)
  values ('zz_cr_active', '建房測試題', 60, true)
  returning id into v_tpl_active;

  insert into public.question_templates (key, text, default_threshold_pct, is_active)
  values ('zz_cr_off', '停用測試題', 50, false)
  returning id into v_tpl_inactive;

  -- 1 建匿名投票房（模板題 + 自訂題，百分比進位）
  v_res := public.create_room(
    'CRTAAA', '匿名測試', 'signal', 6, v_hash,
    0, null, null,
    '[]'::jsonb, null, '[]'::jsonb,
    jsonb_build_array(
      jsonb_build_object('template_id', v_tpl_active),
      jsonb_build_object('text', '自訂問題', 'threshold_pct', 60)
    )
  );
  v_room_id := (v_res ->> 'id')::uuid;
  if v_res ->> 'code' <> 'CRTAAA' then raise exception 'FAIL 1: 代碼不符'; end if;
  select count(*) into v_cnt from public.questions where room_id = v_room_id;
  if v_cnt <> 2 then raise exception 'FAIL 1: 題目數應該是 2，實際 %', v_cnt; end if;
  select required_votes into v_req from public.questions where room_id = v_room_id and sort_order = 0;
  if v_req <> 4 then raise exception 'FAIL 1: 6 人 60%% 進位應該是 4，實際 %', v_req; end if;
  n := n + 1;

  -- 2 建分帳房（含名單、付款人回填、品項、份數、服務費、付款資訊、附帶題目）
  v_res := public.create_room(
    'CRTBBB', '聚餐分帳', 'bill', 3, v_hash,
    10, '812', '1234567890',
    jsonb_build_array(
      jsonb_build_object('name', '小明'),
      jsonb_build_object('name', '小華'),
      jsonb_build_object('name', '小美')
    ),
    1,
    jsonb_build_array(
      jsonb_build_object('name', '飲料', 'price', 180, 'split_mode', 'ratio', 'weights', jsonb_build_array(4, 1, 1))
    ),
    jsonb_build_array(
      jsonb_build_object('text', '該散了嗎', 'required_votes', 2)
    )
  );
  v_room_id := (v_res ->> 'id')::uuid;
  select payer_member_id into v_payer from public.rooms where id = v_room_id;
  if (select name from public.members where id = v_payer) <> '小華' then
    raise exception 'FAIL 2: 付款人回填不對';
  end if;
  select count(*) into v_cnt from public.item_shares s
  join public.items i on i.id = s.item_id where i.room_id = v_room_id;
  if v_cnt <> 3 then raise exception 'FAIL 2: 份數筆數應該是 3，實際 %', v_cnt; end if;
  n := n + 1;

  -- 3 建 2 人分帳房無題目可以
  v_res := public.create_room(
    'CRTCCC', '兩人分帳', 'bill', 2, v_hash,
    0, null, null,
    jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
    0,
    '[]'::jsonb,
    '[]'::jsonb
  );
  if v_res ->> 'code' <> 'CRTCCC' then raise exception 'FAIL 3: 兩人分帳應該成功'; end if;
  n := n + 1;

  -- 4 房間代碼重複丟 23505
  v_ok := false;
  begin
    perform public.create_room(
      'CRTAAA', '撞碼', 'signal', 5, v_hash,
      0, null, null, '[]'::jsonb, null, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('text', '測試', 'required_votes', 2))
    );
  exception when unique_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 4: 撞碼應該丟 23505'; end if; n := n + 1;

  -- 5 停用或不存在的模板回 23514，且不會留下半個房間
  v_ok := false;
  begin
    perform public.create_room(
      'CRTDDD', '停用模板', 'signal', 5, v_hash,
      0, null, null, '[]'::jsonb, null, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('template_id', v_tpl_inactive))
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5: 停用模板應該被擋'; end if;
  if exists (select 1 from public.rooms where code = 'CRTDDD') then
    raise exception 'FAIL 5: 失敗後不該留下房間';
  end if; n := n + 1;

  -- 6 匿名投票房不能有名單或品項
  v_ok := false;
  begin
    perform public.create_room(
      'CRTEEE', '偷渡名單', 'signal', 5, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', '小明')),
      null, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('text', '測試', 'required_votes', 2))
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 6: 匿名投票房有名單應該被擋'; end if; n := n + 1;

  -- 7 分帳預計人數不等於名單人數
  v_ok := false;
  begin
    perform public.create_room(
      'CRTFFF', '人數不符', 'bill', 4, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0, '[]'::jsonb, '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 預計人數不等於名單人數應該被擋'; end if; n := n + 1;

  -- 8 同房重複名字丟 23514（不與撞碼 23505 混淆）且交易回滾
  v_ok := false;
  begin
    perform public.create_room(
      'CRTGGG', '重複名字', 'bill', 2, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', '小明'), jsonb_build_object('name', ' 小明 ')),
      0, '[]'::jsonb, '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 8: 重複名字應該丟 23514'; end if;
  if exists (select 1 from public.rooms where code = 'CRTGGG') then
    raise exception 'FAIL 8: 失敗後不該留下房間';
  end if; n := n + 1;

  -- 9 品項所有份數都是 0 被擋，且不留下半個房間
  v_ok := false;
  begin
    perform public.create_room(
      'CRTHHH', '全零份數', 'bill', 2, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0,
      jsonb_build_array(jsonb_build_object('name', '菜', 'price', 100, 'split_mode', 'equal', 'weights', jsonb_build_array(0, 0))),
      '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 9: 全零份數應該被擋'; end if;
  if exists (select 1 from public.rooms where code = 'CRTHHH') then
    raise exception 'FAIL 9: 失敗後不該留下房間';
  end if; n := n + 1;

  -- 10 2 人分帳房不能有題目
  v_ok := false;
  begin
    perform public.create_room(
      'CRTJJJ', '兩人有題', 'bill', 2, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('text', '該散了嗎', 'required_votes', 1))
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 10: 兩人房有題目應該被擋'; end if; n := n + 1;

  -- 11 自訂題目超過 40 字被擋
  v_ok := false;
  begin
    perform public.create_room(
      'CRTKKK', '題目太長', 'signal', 5, v_hash,
      0, null, null, '[]'::jsonb, null, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('text', repeat('字', 41), 'required_votes', 2))
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 11: 41 字題目應該被擋'; end if; n := n + 1;

  -- 12 anon 和 authenticated 都不能呼叫 create_room
  declare
    r text;
  begin
    foreach r in array array['anon', 'authenticated'] loop
      execute format('set local role %I', r);
      v_ok := false;
      begin
        perform public.create_room('CRTMMM', '越權', 'signal', 5, v_hash);
      exception when insufficient_privilege then v_ok := true; end;
      execute 'reset role';
      if not v_ok then raise exception 'FAIL 12: % 不該能呼叫 create_room', r; end if;
    end loop;
  end; n := n + 1;

  -- 13 service_role 可以呼叫 create_room
  execute 'set local role service_role';
  v_res := public.create_room(
    'CRTNNN', '伺服器建房', 'signal', 4, v_hash,
    0, null, null, '[]'::jsonb, null, '[]'::jsonb,
    jsonb_build_array(jsonb_build_object('text', '測試題', 'required_votes', 2))
  );
  execute 'reset role';
  if v_res ->> 'code' <> 'CRTNNN' then raise exception 'FAIL 13: service_role 建房應該成功'; end if; n := n + 1;

  -- 14 服務費超過範圍或超過兩位小數丟 23514（不是 22003 或靜默進位）
  v_ok := false;
  begin
    perform public.create_room(
      'CRTPPP', '服務費溢位', 'bill', 2, v_hash,
      1000, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0, '[]'::jsonb, '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 14: 服務費 1000 應該丟 23514'; end if;
  v_ok := false;
  begin
    perform public.create_room(
      'CRTQQQ', '服務費三位小數', 'bill', 2, v_hash,
      10.125, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0, '[]'::jsonb, '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 14: 服務費三位小數應該丟 23514'; end if; n := n + 1;

  -- 15 超大整數價格丟 23514（不是 22003）
  v_ok := false;
  begin
    perform public.create_room(
      'CRTRRR', '大價格', 'bill', 2, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0,
      jsonb_build_array(jsonb_build_object('name', '菜', 'price', 3000000000, 'split_mode', 'equal', 'weights', jsonb_build_array(1, 1))),
      '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 15: 超大價格應該丟 23514'; end if; n := n + 1;

  -- 16 題目同時帶 template_id 與 text 丟 23514
  v_ok := false;
  begin
    perform public.create_room(
      'CRTSSS', '題目衝突', 'signal', 5, v_hash,
      0, null, null, '[]'::jsonb, null, '[]'::jsonb,
      jsonb_build_array(jsonb_build_object('template_id', v_tpl_active, 'text', '自訂文字'))
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 16: template_id 與 text 互斥應該丟 23514'; end if; n := n + 1;

  -- 17 題目超過 20 題上限丟 23514
  v_ok := false;
  begin
    perform public.create_room(
      'CRTTTT', '太多題', 'signal', 5, v_hash,
      0, null, null, '[]'::jsonb, null, '[]'::jsonb,
      (select jsonb_agg(jsonb_build_object('text', '題' || g, 'required_votes', 2)) from generate_series(1, 21) as g)
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 17: 超過 20 題應該丟 23514'; end if; n := n + 1;

  -- 18 品項超過 100 筆上限丟 23514
  v_ok := false;
  begin
    perform public.create_room(
      'CRTUUU', '太多品項', 'bill', 2, v_hash,
      0, null, null,
      jsonb_build_array(jsonb_build_object('name', 'A'), jsonb_build_object('name', 'B')),
      0,
      (select jsonb_agg(jsonb_build_object('name', '品' || g, 'price', 10, 'split_mode', 'equal', 'weights', jsonb_build_array(1, 1))) from generate_series(1, 101) as g),
      '[]'::jsonb
    );
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 18: 超過 100 筆品項應該丟 23514'; end if; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
