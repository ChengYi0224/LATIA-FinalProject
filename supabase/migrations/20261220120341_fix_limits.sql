-- 分帳房間 2 人就能建，匿名投票至少 3 人。題目文字最長 40 字。

alter table public.rooms drop constraint rooms_expected_total_check;
alter table public.rooms add constraint rooms_expected_total_check
  check (expected_total <= 200 and expected_total >= case when type = 'signal' then 3 else 2 end);

alter table public.questions drop constraint questions_text_check;
alter table public.questions add constraint questions_text_check
  check (text = btrim(text) and char_length(text) between 1 and 40);

alter table public.question_templates drop constraint question_templates_text_check;
alter table public.question_templates add constraint question_templates_text_check
  check (text = btrim(text) and char_length(text) between 1 and 40);

-- 揭曉至少要 3 票，所以預計人數不到 3 人的房間不能有題目
create or replace function public.check_question_threshold() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_expected int;
begin
  select expected_total into v_expected from public.rooms where id = new.room_id;
  if v_expected < 3 then
    raise exception 'questions need at least 3 expected people' using errcode = '23514';
  end if;
  if new.required_votes > v_expected then
    raise exception 'required_votes exceeds expected_total' using errcode = '23514';
  end if;
  return new;
end;
$$;
