-- 後台函式。登入的管理員才能呼叫，函式裡再檢查一次。
-- 任何一個都不回傳未揭曉題目的票數。

create function public.admin_list_rooms()
returns table (
  id uuid, code text, name text, type text, status text, expected_total int,
  member_count bigint, question_count bigint, revealed_count bigint,
  created_at timestamptz, closed_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select r.id, r.code, r.name, r.type, r.status, r.expected_total,
    (select count(*) from public.members m where m.room_id = r.id),
    (select count(*) from public.questions q where q.room_id = r.id),
    (select count(*) from public.questions q where q.room_id = r.id and q.status = 'revealed'),
    r.created_at, r.closed_at
  from public.rooms r
  order by r.created_at desc;
end;
$$;

create function public.admin_close_room(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.rooms set status = 'closed', closed_at = now() where id = p_room_id and status = 'open';
end;
$$;

create function public.admin_delete_room(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.rooms where id = p_room_id;
end;
$$;

-- 各題目使用次數、成立率、平均從建房到揭曉的秒數，只算已揭曉的題目
create function public.admin_stats()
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

revoke execute on function public.admin_list_rooms() from public, anon;
revoke execute on function public.admin_close_room(uuid) from public, anon;
revoke execute on function public.admin_delete_room(uuid) from public, anon;
revoke execute on function public.admin_stats() from public, anon;
grant execute on function public.admin_list_rooms() to authenticated;
grant execute on function public.admin_close_room(uuid) to authenticated;
grant execute on function public.admin_delete_room(uuid) to authenticated;
grant execute on function public.admin_stats() to authenticated;
