-- 後台數據摘要多回旅行房間數，不然房間總數會比房間管理的清單少。
-- 其他內容和 20261220115248 的一樣。

create or replace function public.admin_stats()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not (select public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'bill_rooms', (select count(*) from public.rooms where type = 'bill'),
    'signal_rooms', (select count(*) from public.rooms where type = 'signal'),
    'trip_rooms', (select count(*) from public.rooms where type = 'trip'),
    'questions', coalesce(jsonb_agg(per.item order by per.uses desc), '[]'::jsonb)
  ) into v_result
  from (
    select
      count(*) as uses,
      jsonb_build_object(
        'template_id', q.template_id,
        'text', coalesce(t.text, '自訂題目'),
        'uses', count(*),
        'revealed', count(*) filter (where q.status = 'revealed'),
        'pass_rate', case when count(*) filter (where q.status = 'revealed') > 0
          then round(count(*) filter (where q.outcome = 'passed')::numeric
                     / count(*) filter (where q.status = 'revealed'), 4) end,
        'avg_seconds_to_reveal', round(avg(extract(epoch from (q.revealed_at - r.created_at)))
                                       filter (where q.status = 'revealed'))
      ) as item
    from public.questions q
    join public.rooms r on r.id = q.room_id
    left join public.question_templates t on t.id = q.template_id
    group by q.template_id, t.text
  ) per;

  return v_result;
end;
$$;
