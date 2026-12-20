-- 投票與揭曉。只有伺服器（service role）能呼叫。
-- 回傳狀態字串，讓 API 對應成 HTTP 狀態碼：
--   ok、not_found（404）、room_closed 與 revealed 與 full（409）

-- 回覆「要」或「不要」。同一台裝置再按是改答案，不多算一票
create function public.cast_vote(p_question_id uuid, p_token_hash text, p_answer text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_q public.questions;
  v_room public.rooms;
  v_count int;
begin
  if p_answer is null or p_answer not in ('yes', 'no') then
    raise exception 'answer must be yes or no' using errcode = '23514';
  end if;

  -- 鎖住這一題，同時投票的人排隊
  select * into v_q from public.questions where id = p_question_id for update;
  if not found then return 'not_found'; end if;

  select * into v_room from public.rooms where id = v_q.room_id;
  if v_room.status = 'closed' then return 'room_closed'; end if;
  if v_q.status = 'revealed' then return 'revealed'; end if;

  if exists (
    select 1 from public.votes
    where question_id = p_question_id and vote_token_hash = p_token_hash
  ) then
    update public.votes set answer = p_answer where question_id = p_question_id and vote_token_hash = p_token_hash;
    return 'ok';
  end if;

  select count(*) into v_count from public.votes where question_id = p_question_id;
  if v_count >= v_room.expected_total then return 'full'; end if;

  insert into public.votes (question_id, vote_token_hash, answer)
  values (p_question_id, p_token_hash, p_answer);
  return 'ok';
end;
$$;

-- 取消自己那一票。沒投過也算成功，重送結果一樣
create function public.withdraw_vote(p_question_id uuid, p_token_hash text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_q public.questions;
  v_room public.rooms;
begin
  select * into v_q from public.questions where id = p_question_id for update;
  if not found then return 'not_found'; end if;

  select * into v_room from public.rooms where id = v_q.room_id;
  if v_room.status = 'closed' then return 'room_closed'; end if;
  if v_q.status = 'revealed' then return 'revealed'; end if;

  delete from public.votes where question_id = p_question_id and vote_token_hash = p_token_hash;
  return 'ok';
end;
$$;

-- 自己投了什麼。回傳 yes、no 或空值
create function public.my_vote(p_question_id uuid, p_token_hash text)
returns text
language sql stable security definer set search_path = ''
as $$
  select answer from public.votes
  where question_id = p_question_id and vote_token_hash = p_token_hash;
$$;

-- 已投幾人。只有人數，沒有答案
create function public.question_turnout(p_question_id uuid)
returns int
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.votes where question_id = p_question_id;
$$;

-- 揭曉。至少 3 票。只寫入結果和台詞，不存也不回傳要與不要的人數
create function public.reveal_question(p_question_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_q public.questions;
  v_room public.rooms;
  v_total int;
  v_yes int;
  v_outcome text;
  v_phrase text;
begin
  select * into v_q from public.questions where id = p_question_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;

  -- 重複揭曉：結果和台詞都不變
  if v_q.status = 'revealed' then
    return jsonb_build_object('result', 'ok', 'outcome', v_q.outcome, 'closing_text', v_q.closing_text);
  end if;

  select * into v_room from public.rooms where id = v_q.room_id;
  if v_room.status = 'closed' then return jsonb_build_object('result', 'room_closed'); end if;

  select count(*), count(*) filter (where answer = 'yes') into v_total, v_yes
  from public.votes where question_id = p_question_id;
  if v_total < 3 then return jsonb_build_object('result', 'not_enough'); end if;

  v_outcome := case when v_yes >= v_q.required_votes then 'passed' else 'failed' end;

  -- 先抽這個題目專屬的台詞，沒有再抽通用的
  select text into v_phrase from public.closing_phrases
  where is_active and outcome = v_outcome and template_id = v_q.template_id
  order by random() limit 1;
  if v_phrase is null then
    select text into v_phrase from public.closing_phrases
    where is_active and outcome = v_outcome and template_id is null
    order by random() limit 1;
  end if;

  update public.questions set status = 'revealed', outcome = v_outcome, closing_text = v_phrase, revealed_at = now() where id = p_question_id;

  return jsonb_build_object('result', 'ok', 'outcome', v_outcome, 'closing_text', v_phrase);
end;
$$;

revoke execute on function public.cast_vote(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.withdraw_vote(uuid, text) from public, anon, authenticated;
revoke execute on function public.my_vote(uuid, text) from public, anon, authenticated;
revoke execute on function public.question_turnout(uuid) from public, anon, authenticated;
revoke execute on function public.reveal_question(uuid) from public, anon, authenticated;
grant execute on function public.cast_vote(uuid, text, text) to service_role;
grant execute on function public.withdraw_vote(uuid, text) to service_role;
grant execute on function public.my_vote(uuid, text) to service_role;
grant execute on function public.question_turnout(uuid) to service_role;
grant execute on function public.reveal_question(uuid) to service_role;
