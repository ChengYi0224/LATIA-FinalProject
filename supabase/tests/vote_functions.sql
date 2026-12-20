-- 投票與揭曉測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_room uuid;
  v_closed_room uuid;
  v_tpl uuid;
  v_q uuid;
  v_q_short uuid;
  v_q_edge uuid;
  v_q_tpl uuid;
  v_q_closed uuid;
  v_res jsonb;
  v_res2 jsonb;
  v_text text;
  v_cnt int;
  t1 text := encode(sha256('t1'::bytea), 'hex');
  t2 text := encode(sha256('t2'::bytea), 'hex');
  t3 text := encode(sha256('t3'::bytea), 'hex');
  t4 text := encode(sha256('t4'::bytea), 'hex');
  t5 text := encode(sha256('t5'::bytea), 'hex');
  t6 text := encode(sha256('t6'::bytea), 'hex');
begin
  insert into public.rooms (code, name, type, expected_total, owner_key_hash)
  values ('WXYZAA', '投票房', 'signal', 5, repeat('a', 64)) returning id into v_room;
  insert into public.rooms (code, name, type, expected_total, owner_key_hash, status, closed_at)
  values ('WXYZBB', '已關閉', 'signal', 5, repeat('a', 64), 'closed', now()) returning id into v_closed_room;
  insert into public.question_templates (key, text) values ('zz_test', '測試題') returning id into v_tpl;

  insert into public.questions (room_id, text, required_votes) values (v_room, '該散了嗎', 2) returning id into v_q;
  insert into public.questions (room_id, text, required_votes) values (v_room, '只有兩票', 2) returning id into v_q_short;
  insert into public.questions (room_id, text, required_votes) values (v_room, '邊界', 3) returning id into v_q_edge;
  insert into public.questions (room_id, template_id, text, required_votes) values (v_room, v_tpl, '有台詞', 1) returning id into v_q_tpl;
  insert into public.questions (room_id, text, required_votes) values (v_closed_room, '關閉的房間', 2) returning id into v_q_closed;

  -- 1 投票
  if public.cast_vote(v_q, t1, 'yes') <> 'ok' then raise exception 'FAIL 1: 第一票應該成功'; end if;
  if public.question_turnout(v_q) <> 1 then raise exception 'FAIL 1: 已投應該是 1'; end if; n := n + 1;

  -- 2 同一台裝置再投是改答案，不多算
  if public.cast_vote(v_q, t1, 'no') <> 'ok' then raise exception 'FAIL 2: 改答案應該成功'; end if;
  if public.question_turnout(v_q) <> 1 then raise exception 'FAIL 2: 改答案不該多算一票'; end if;
  if public.my_vote(v_q, t1) <> 'no' then raise exception 'FAIL 2: 自己的答案應該是 no'; end if; n := n + 1;

  -- 3 取消，重送結果一樣
  if public.withdraw_vote(v_q, t1) <> 'ok' then raise exception 'FAIL 3: 取消應該成功'; end if;
  if public.withdraw_vote(v_q, t1) <> 'ok' then raise exception 'FAIL 3: 重複取消應該一樣成功'; end if;
  if public.question_turnout(v_q) <> 0 then raise exception 'FAIL 3: 取消後已投應該是 0'; end if;
  if public.my_vote(v_q, t1) is not null then raise exception 'FAIL 3: 取消後不該有答案'; end if; n := n + 1;

  -- 4 人數上限：預計 5 人，第 6 個人投不進去，但已投的人還能改答案
  perform public.cast_vote(v_q, t1, 'yes');
  perform public.cast_vote(v_q, t2, 'yes');
  perform public.cast_vote(v_q, t3, 'no');
  perform public.cast_vote(v_q, t4, 'no');
  perform public.cast_vote(v_q, t5, 'no');
  if public.cast_vote(v_q, t6, 'yes') <> 'full' then raise exception 'FAIL 4: 第 6 票應該被擋'; end if;
  if public.cast_vote(v_q, t1, 'no') <> 'ok' then raise exception 'FAIL 4: 滿了以後已投的人還能改答案'; end if;
  perform public.cast_vote(v_q, t1, 'yes');
  if public.question_turnout(v_q) <> 5 then raise exception 'FAIL 4: 已投應該是 5'; end if; n := n + 1;

  -- 5 不存在的題目
  if public.cast_vote(gen_random_uuid(), t1, 'yes') <> 'not_found' then raise exception 'FAIL 5: 應該是 not_found'; end if;
  if (public.reveal_question(gen_random_uuid()) ->> 'result') <> 'not_found' then raise exception 'FAIL 5: 揭曉應該是 not_found'; end if; n := n + 1;

  -- 6 答案只能是 yes 或 no
  v_ok := false;
  begin
    perform public.cast_vote(v_q, t6, 'maybe');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 6: 答案 maybe 應該被擋'; end if; n := n + 1;

  -- 7 投票代號格式不對
  -- 題目已滿 5 票時，格式錯誤的代號仍然要先被擋
  v_ok := false;
  begin
    perform public.cast_vote(v_q, 'not-a-hash', 'yes');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 格式不對的代號應該被擋'; end if;
  v_ok := false;
  begin
    perform public.cast_vote(v_q, null, 'yes');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 空的代號應該被擋'; end if;
  v_ok := false;
  begin
    perform public.withdraw_vote(v_q, null);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 取消時空的代號應該被擋'; end if;
  v_ok := false;
  begin
    perform public.cast_vote(v_q, t6, null);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 7: 空的答案應該被擋'; end if; n := n + 1;

  -- 8 少於 3 票不能揭曉
  perform public.cast_vote(v_q_short, t1, 'yes');
  perform public.cast_vote(v_q_short, t2, 'yes');
  if (public.reveal_question(v_q_short) ->> 'result') <> 'not_enough' then raise exception 'FAIL 8: 2 票不能揭曉'; end if;
  if (select status from public.questions where id = v_q_short) <> 'voting' then raise exception 'FAIL 8: 沒揭曉成功題目還是投票中'; end if; n := n + 1;

  -- 9 門檻 2，2 要 3 不要：成立，等於門檻算成立（v_q 是 t1 t2 yes，其他 no）
  v_res := public.reveal_question(v_q);
  if v_res ->> 'result' <> 'ok' or v_res ->> 'outcome' <> 'passed' then
    raise exception 'FAIL 9: 2 個要、門檻 2 應該成立，實際 %', v_res;
  end if; n := n + 1;

  -- 10 門檻 3，2 要 1 不要：不成立
  perform public.cast_vote(v_q_edge, t1, 'yes');
  perform public.cast_vote(v_q_edge, t2, 'yes');
  perform public.cast_vote(v_q_edge, t3, 'no');
  v_res := public.reveal_question(v_q_edge);
  if v_res ->> 'outcome' <> 'failed' then raise exception 'FAIL 10: 2 個要、門檻 3 應該不成立'; end if;
  -- 自訂題目沒有專屬台詞，要抽到預設的通用台詞
  if v_res ->> 'closing_text' is distinct from '手機算好了：不成立' then
    raise exception 'FAIL 10: 自訂題目應該抽到通用台詞，實際 %', v_res;
  end if; n := n + 1;

  -- 11 揭曉的回傳只有結果和台詞，沒有人數
  if (select string_agg(k, ',' order by k) from jsonb_object_keys(v_res) as k) is distinct from 'closing_text,outcome,result' then
    raise exception 'FAIL 11: 揭曉回傳的欄位不對 %', v_res;
  end if; n := n + 1;

  -- 12 揭曉後不能再投、再取消
  if public.cast_vote(v_q, t6, 'yes') <> 'revealed' then raise exception 'FAIL 12: 揭曉後投票應該是 revealed'; end if;
  if public.withdraw_vote(v_q, t1) <> 'revealed' then raise exception 'FAIL 12: 揭曉後取消應該是 revealed'; end if;
  if public.my_vote(v_q, t1) <> 'yes' then raise exception 'FAIL 12: 揭曉後還看得到自己的答案'; end if; n := n + 1;

  -- 13 重複揭曉結果和台詞不變
  v_res := public.reveal_question(v_q_edge);
  v_res2 := public.reveal_question(v_q_edge);
  if v_res is distinct from v_res2 then raise exception 'FAIL 13: 重複揭曉結果不同'; end if; n := n + 1;

  -- 14 題目表揭曉後也沒有人數
  select count(*) into v_cnt from public.questions where id = v_q and outcome = 'passed' and status = 'revealed';
  if v_cnt <> 1 then raise exception 'FAIL 14: 題目應該存了結果'; end if; n := n + 1;

  -- 15 只抽啟用中的台詞，先抽題目專屬的
  update public.closing_phrases set is_active = false where template_id is null;
  insert into public.closing_phrases (template_id, outcome, text, is_active) values
    (v_tpl, 'passed', '專屬啟用', true),
    (v_tpl, 'passed', '專屬停用', false),
    (null, 'passed', '通用', true),
    (null, 'failed', '通用不成立', true);
  perform public.cast_vote(v_q_tpl, t1, 'yes');
  perform public.cast_vote(v_q_tpl, t2, 'yes');
  perform public.cast_vote(v_q_tpl, t3, 'yes');
  v_res := public.reveal_question(v_q_tpl);
  if v_res ->> 'closing_text' <> '專屬啟用' then raise exception 'FAIL 15: 台詞應該是專屬啟用，實際 %', v_res; end if; n := n + 1;

  -- 16 題目專屬台詞用完，沒有同結果的才抽通用
  insert into public.questions (room_id, template_id, text, required_votes) values (v_room, v_tpl, '沒有專屬不成立', 3) returning id into v_q;
  perform public.cast_vote(v_q, t1, 'no');
  perform public.cast_vote(v_q, t2, 'no');
  perform public.cast_vote(v_q, t3, 'no');
  v_res := public.reveal_question(v_q);
  if v_res ->> 'outcome' <> 'failed' or v_res ->> 'closing_text' <> '通用不成立' then
    raise exception 'FAIL 16: 應該抽通用的不成立台詞，實際 %', v_res;
  end if; n := n + 1;

  -- 17 關閉的房間不能投票也不能揭曉
  if public.cast_vote(v_q_closed, t1, 'yes') <> 'room_closed' then raise exception 'FAIL 17: 關閉的房間不能投票'; end if;
  if (public.reveal_question(v_q_closed) ->> 'result') <> 'room_closed' then raise exception 'FAIL 17: 關閉的房間不能揭曉'; end if; n := n + 1;

  -- 18 手機、登入者都不能呼叫投票函式
  declare
    r text;
  begin
    foreach r in array array['anon', 'authenticated'] loop
      execute format('set local role %I', r);
      v_ok := false;
      begin
        perform public.cast_vote(v_q_edge, t1, 'yes');
      exception when insufficient_privilege then v_ok := true; end;
      if v_ok then
        v_ok := false;
        begin
          perform public.reveal_question(v_q_edge);
        exception when insufficient_privilege then v_ok := true; end;
      end if;
      if v_ok then
        v_ok := false;
        begin
          perform public.question_turnout(v_q_edge);
        exception when insufficient_privilege then v_ok := true; end;
      end if;
      if v_ok then
        v_ok := false;
        begin
          perform public.my_vote(v_q_edge, t1);
        exception when insufficient_privilege then v_ok := true; end;
      end if;
      execute 'reset role';
      if not v_ok then raise exception 'FAIL 18: % 不該能呼叫投票函式', r; end if;
    end loop;
  end; n := n + 1;

  -- 19 伺服器（service role）可以呼叫
  execute 'set local role service_role';
  v_text := public.cast_vote(v_q_closed, t1, 'yes');
  perform public.question_turnout(v_q_edge);
  execute 'reset role';
  if v_text <> 'room_closed' then raise exception 'FAIL 19: service_role 呼叫應該正常'; end if; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
