-- 建房額度函式測試。
-- 整段跑完會用例外收尾，所有測試資料都會還原。
-- 結尾看到「PASS」開頭的訊息代表全過，其他訊息是失敗的原因。
-- 在 Supabase 的 SQL Editor 貼上整段就能跑。

do $$
declare
  n int := 0;
  v_ok boolean;
  v_used int;
  r text;
  h1 text := repeat('1', 64);
  h2 text := repeat('2', 64);
  h3 text := repeat('3', 64);
begin
  -- 1 剛好用到上限可以，再多一筆就擋，而且不會多扣
  if not public.take_room_quota(h1, 4000) then raise exception 'FAIL 1a: 還有額度應該可以'; end if;
  if public.take_room_quota(h1, 1001) then raise exception 'FAIL 1b: 超過上限應該被擋'; end if;
  if not public.take_room_quota(h1, 1000) then raise exception 'FAIL 1c: 剛好到上限應該可以'; end if;
  if public.take_room_quota(h1, 1) then raise exception 'FAIL 1d: 用完應該被擋'; end if;
  select used into v_used from public.room_quotas where client_hash = h1;
  if v_used <> 5000 then raise exception 'FAIL 1e: 被擋的不該扣額度，實際 %', v_used; end if; n := n + 1;

  -- 2 別的網路不受影響
  if not public.take_room_quota(h2, 1) then raise exception 'FAIL 2: 別的網路應該可以'; end if; n := n + 1;

  -- 3 上一個小時的紀錄會刪掉
  update public.room_quotas set window_start = window_start - interval '1 hour' where client_hash = h1;
  perform public.take_room_quota(h2, 1);
  if exists (select 1 from public.room_quotas where client_hash = h1) then
    raise exception 'FAIL 3: 過期的紀錄應該刪掉';
  end if; n := n + 1;

  -- 4 時間只記到整點
  if exists (select 1 from public.room_quotas where window_start <> date_trunc('hour', window_start)) then
    raise exception 'FAIL 4: 時間應該只記到整點';
  end if; n := n + 1;

  -- 5 筆數和雜湊格式不對會被擋
  foreach v_used in array array[0, 5001] loop
    v_ok := false;
    begin
      perform public.take_room_quota(h3, v_used);
    exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FAIL 5a: 筆數 % 應該被擋', v_used; end if;
  end loop;
  v_ok := false;
  begin
    perform public.take_room_quota('203.0.113.7', 1);
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FAIL 5b: 不是雜湊應該被擋'; end if; n := n + 1;

  -- 6 手機和登入的人不能呼叫，伺服器可以，而且沒有人能直接讀表
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', r);
    v_ok := false;
    begin
      perform 1 from public.room_quotas;
    exception when insufficient_privilege then v_ok := true; end;
    if v_ok and r <> 'service_role' then
      v_ok := false;
      begin
        perform public.take_room_quota(h3, 1);
      exception when insufficient_privilege then v_ok := true; end;
    elsif v_ok then
      v_ok := public.take_room_quota(h3, 1);
    end if;
    execute 'reset role';
    if not v_ok then raise exception 'FAIL 6: % 的權限不對', r; end if;
  end loop; n := n + 1;

  raise exception 'PASS: % 項檢查全部通過（資料已還原）', n;
end;
$$;
