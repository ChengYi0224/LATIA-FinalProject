-- 投票代號格式不對（含空值）一律先擋下，丟出 23514。
-- 以前要等到寫入才被擋，題目人數已滿或已揭曉時會先回 full 或 revealed。

create or replace function public.cast_vote(p_question_id uuid, p_token_hash text, p_answer text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_q public.questions;
  v_room public.rooms;
  v_count int;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid vote token' using errcode = '23514';
  end if;
  if p_answer is null or p_answer not in ('yes', 'no') then
    raise exception 'answer must be yes or no' using errcode = '23514';
  end if;

  select * into v_q from public.questions where id = p_question_id for update;
  if not found then return 'not_found'; end if;

  select * into v_room from public.rooms where id = v_q.room_id;
  if v_room.status = 'closed' then return 'room_closed'; end if;
  if v_q.status = 'revealed' then return 'revealed'; end if;

  if exists (
    select 1 from public.votes where question_id = p_question_id and vote_token_hash = p_token_hash
  ) then
    update public.votes set answer = p_answer where question_id = p_question_id and vote_token_hash = p_token_hash;
    return 'ok';
  end if;

  select count(*) into v_count from public.votes where question_id = p_question_id;
  if v_count >= v_room.expected_total then return 'full'; end if;

  insert into public.votes (question_id, vote_token_hash, answer) values (p_question_id, p_token_hash, p_answer);
  return 'ok';
end;
$$;

create or replace function public.withdraw_vote(p_question_id uuid, p_token_hash text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_q public.questions;
  v_room public.rooms;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid vote token' using errcode = '23514';
  end if;

  select * into v_q from public.questions where id = p_question_id for update;
  if not found then return 'not_found'; end if;

  select * into v_room from public.rooms where id = v_q.room_id;
  if v_room.status = 'closed' then return 'room_closed'; end if;
  if v_q.status = 'revealed' then return 'revealed'; end if;

  delete from public.votes where question_id = p_question_id and vote_token_hash = p_token_hash;
  return 'ok';
end;
$$;
