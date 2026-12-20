-- 資料表限制與權限測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_cnt int;
  v_ok boolean;
  v_room uuid;
  v_room2 uuid;
  v_m1 uuid;
  v_m2 uuid;
  v_m_other uuid;
  v_item uuid;
  v_item_ratio uuid;
  v_cols text;
begin
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('TESTAA', '測試房', 'bill', 5, repeat('a', 64)) returning id into v_room;
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('TESTBB', '另一間', 'bill', 5, repeat('b', 64)) returning id into v_room2;

  insert into public.members (room_id, name) values (v_room, '小明') returning id into v_m1;
  insert into public.members (room_id, name) values (v_room, '小華') returning id into v_m2;
  insert into public.members (room_id, name) values (v_room2, '路人') returning id into v_m_other;
  insert into public.items (room_id, name, price, split_mode) values (v_room, '火鍋', 1200, 'equal') returning id into v_item;
  insert into public.items (room_id, name, price, split_mode) values (v_room, '飲料', 180, 'ratio') returning id into v_item_ratio;

  -- 1 房間代碼不合法
  v_ok := false;
  begin
    insert into public.rooms (code, name, type, expected_total, owner_key_hash)
    values ('TESTI0', '壞代碼', 'signal', 5, repeat('a', 64));
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 1: 含 I 或 0 的房間代碼應該被擋'; end if; n := n + 1;

  -- 2 預計人數太少
  v_ok := false;
  begin
    insert into public.rooms (code, name, type, expected_total, owner_key_hash)
    values ('TESTCC', '兩人', 'signal', 2, repeat('a', 64));
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 2: 預計人數 2 應該被擋'; end if; n := n + 1;

  -- 3 銀行代碼和帳號只填一個
  v_ok := false;
  begin
    update public.rooms set payment_bank_code = '812' where id = v_room;
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 3: 只填銀行代碼應該被擋'; end if; n := n + 1;

  -- 4 銀行代碼和帳號都填且合法
  update public.rooms set payment_bank_code = '812', payment_account = '1234567890' where id = v_room;
  n := n + 1;

  -- 5 帳號不是 4 到 20 位數字
  v_ok := false;
  begin
    update public.rooms set payment_account = '12ab' where id = v_room;
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5: 帳號含字母應該被擋'; end if; n := n + 1;

  -- 6 匿名投票的房間不能有服務費
  v_ok := false;
  begin
    insert into public.rooms (code, name, type, expected_total, owner_key_hash, service_fee_pct)
    values ('TESTDD', '投票房', 'signal', 5, repeat('a', 64), 10);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 6: 匿名投票房間的服務費應該被擋'; end if; n := n + 1;

  -- 7 服務費超過 100
  v_ok := false;
  begin
    update public.rooms set service_fee_pct = 101 where id = v_room;
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 服務費 101 應該被擋'; end if; n := n + 1;

  -- 8 狀態與關閉時間要一致
  v_ok := false;
  begin
    update public.rooms set status = 'closed' where id = v_room;
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 8: 關閉但沒有關閉時間應該被擋'; end if; n := n + 1;

  -- 9 名單同房不能重複
  v_ok := false;
  begin
    insert into public.members (room_id, name) values (v_room, '小明');
  exception when unique_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 9: 同房重複名字應該被擋'; end if; n := n + 1;

  -- 10 名單名字超過 12 字
  v_ok := false;
  begin
    insert into public.members (room_id, name) values (v_room, '一二三四五六七八九十一二三');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 10: 13 個字的名字應該被擋'; end if; n := n + 1;

  -- 11 價格是負數
  v_ok := false;
  begin
    insert into public.items (room_id, name, price) values (v_room, '壞品項', -1);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 11: 負價格應該被擋'; end if; n := n + 1;

  -- 12 價格超過 100000
  v_ok := false;
  begin
    insert into public.items (room_id, name, price) values (v_room, '貴品項', 100001);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 12: 價格 100001 應該被擋'; end if; n := n + 1;

  -- 13 平分時份數不能是 2
  v_ok := false;
  begin
    insert into public.item_shares (item_id, member_id, weight) values (v_item, v_m1, 2);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 13: 平分份數 2 應該被擋'; end if; n := n + 1;

  -- 14 按比例時份數可以是 4，上限 99
  insert into public.item_shares (item_id, member_id, weight) values (v_item_ratio, v_m1, 4);
  v_ok := false;
  begin
    insert into public.item_shares (item_id, member_id, weight) values (v_item_ratio, v_m2, 100);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 14: 份數 100 應該被擋'; end if; n := n + 1;

  -- 15 份數的成員要和品項在同一個房間
  v_ok := false;
  begin
    insert into public.item_shares (item_id, member_id, weight) values (v_item, v_m_other, 1);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 15: 別的房間的成員應該被擋'; end if; n := n + 1;

  -- 16 付款人要是同一個房間的成員
  v_ok := false;
  begin
    update public.rooms set payer_member_id = v_m_other where id = v_room;
  exception when foreign_key_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 16: 別的房間的付款人應該被擋'; end if; n := n + 1;
  update public.rooms set payer_member_id = v_m1 where id = v_room;

  -- 17 成立門檻不能超過預計人數
  v_ok := false;
  begin
    insert into public.questions (room_id, text, required_votes) values (v_room, '該散了嗎', 6);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 17: 門檻 6 超過預計 5 人應該被擋'; end if; n := n + 1;

  -- 18 投票表只有三個欄位，沒有時間，沒有名單
  select string_agg(column_name, ',' order by column_name) into v_cols
  from information_schema.columns where table_schema = 'public' and table_name = 'votes';
  if v_cols is distinct from 'answer,question_id,vote_token_hash' then
    raise exception 'FAIL 18: votes 欄位是 %', v_cols;
  end if; n := n + 1;

  -- 19 題目表沒有存要與不要人數的欄位
  select string_agg(column_name, ',') into v_cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'questions'
    and (column_name ~* 'count|yes|no_|tally|total');
  if v_cols is not null then raise exception 'FAIL 19: questions 有疑似人數的欄位 %', v_cols; end if; n := n + 1;

  -- 20 手機（anon）碰不到任何房間資料
  declare
    t text;
  begin
    foreach t in array array['rooms', 'members', 'items', 'item_shares', 'questions', 'votes', 'closing_phrases', 'admin_users'] loop
      execute 'set local role anon';
      v_ok := false;
      begin
        execute format('select 1 from public.%I limit 1', t);
      exception when insufficient_privilege then v_ok := true; end;
      execute 'reset role';
      if not v_ok then raise exception 'FAIL 20: anon 讀得到 %', t; end if;
      execute 'set local role anon';
      v_ok := false;
      begin
        execute format('insert into public.%I default values', t);
      exception when insufficient_privilege then v_ok := true; end;
      execute 'reset role';
      if not v_ok then raise exception 'FAIL 20: anon 寫得進 %', t; end if;
    end loop;
  end; n := n + 1;

  -- 21 登入但不是管理員的人，一樣碰不到
  declare
    t text;
  begin
    foreach t in array array['rooms', 'members', 'items', 'item_shares', 'questions', 'votes'] loop
      execute 'set local role authenticated';
      v_ok := false;
      begin
        execute format('select 1 from public.%I limit 1', t);
      exception when insufficient_privilege then v_ok := true; end;
      execute 'reset role';
      if not v_ok then raise exception 'FAIL 21: authenticated 讀得到 %', t; end if;
    end loop;
  end; n := n + 1;

  -- 22 伺服器（service role）可以讀房間，但讀不到投票表
  execute 'set local role service_role';
  perform 1 from public.rooms limit 1;
  v_ok := false;
  begin
    perform 1 from public.votes limit 1;
  exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 22: service_role 不該能直接讀 votes'; end if; n := n + 1;

  -- 23 題目模板：anon 只看得到啟用中的
  update public.question_templates set is_active = false where key = 'after';
  execute 'set local role anon';
  select count(*) into v_cnt from public.question_templates where key = 'after';
  execute 'reset role';
  if v_cnt <> 0 then raise exception 'FAIL 23: anon 看得到停用的模板'; end if; n := n + 1;

  -- 24 台詞：anon 讀不到
  execute 'set local role anon';
  v_ok := false;
  begin
    perform 1 from public.closing_phrases limit 1;
  exception when insufficient_privilege then v_ok := true; end;
  execute 'reset role';
  if not v_ok then raise exception 'FAIL 24: anon 讀得到台詞'; end if; n := n + 1;

  -- 25 分帳房間 2 人可以建，匿名投票不行，1 人都不行
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('TESTEE', '兩人分帳', 'bill', 2, repeat('a', 64));
  n := n + 1;
  v_ok := false;
  begin
    insert into public.rooms (code, name, type, expected_total, owner_key_hash)
    values ('TESTFF', '一人分帳', 'bill', 1, repeat('a', 64));
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 25: 分帳 1 人應該被擋'; end if; n := n + 1;

  -- 26 預計人數不到 3 人的房間不能有題目
  v_ok := false;
  begin
    insert into public.questions (room_id, text, required_votes)
    select id, '該散了嗎', 1 from public.rooms where code = 'TESTEE';
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 26: 2 人房間的題目應該被擋'; end if; n := n + 1;

  -- 27 題目文字最長 40 字
  v_ok := false;
  begin
    insert into public.questions (room_id, text, required_votes)
    values (v_room, repeat('字', 41), 2);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 27: 41 字的題目應該被擋'; end if;
  insert into public.questions (room_id, text, required_votes) values (v_room, repeat('字', 40), 2);
  n := n + 1;

  -- 28 題目模板文字最長 40 字
  v_ok := false;
  begin
    insert into public.question_templates (key, text) values ('zz_long', repeat('字', 41));
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 28: 41 字的模板應該被擋'; end if; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
