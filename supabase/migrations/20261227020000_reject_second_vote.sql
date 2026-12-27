-- 同一個投票代號投過就不能再改，在鎖住題目之後才檢查。
-- 以前只有網站先查 my_vote，同時送出好幾票時都查到「還沒投」，後到的會蓋掉先到的。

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
    return 'already_voted';
  end if;

  select count(*) into v_count from public.votes where question_id = p_question_id;
  if v_count >= v_room.expected_total then return 'full'; end if;

  insert into public.votes (question_id, vote_token_hash, answer) values (p_question_id, p_token_hash, p_answer);
  return 'ok';
end;
$$;
