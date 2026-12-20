-- 權限：所有表都開 RLS。
-- 手機（anon）完全不碰資料表，只有伺服器（service role）透過 API 代為讀寫。

alter table public.question_templates enable row level security;
alter table public.closing_phrases enable row level security;
alter table public.rooms enable row level security;
alter table public.members enable row level security;
alter table public.items enable row level security;
alter table public.item_shares enable row level security;
alter table public.questions enable row level security;
alter table public.votes enable row level security;
alter table public.admin_users enable row level security;

-- Supabase 預設會把新表開給 anon 和 authenticated，先全部收回，再一項一項給
revoke all on all tables in schema public from anon, authenticated;

-- 投票表：連伺服器都不能直接讀，只能透過投票函式（雙盲）
revoke all on public.votes from service_role;

-- 是不是管理員。沒登入或不在名單內都是 false
create function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.admin_users where user_id = (select auth.uid())
  );
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- 觸發用的函式不開放給任何人呼叫
revoke execute on function public.check_item_share() from public, anon, authenticated;
revoke execute on function public.check_question_threshold() from public, anon, authenticated;

-- 題目模板：所有人只能讀啟用中的，管理員讀寫全部
grant select on public.question_templates to anon, authenticated;
grant insert, update, delete on public.question_templates to authenticated;
create policy question_templates_read_active
  on public.question_templates for select to anon, authenticated
  using (is_active);
create policy question_templates_admin_all
  on public.question_templates for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- 台詞：只有管理員
grant select, insert, update, delete on public.closing_phrases to authenticated;
create policy closing_phrases_admin_all
  on public.closing_phrases for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- 管理員名單：登入的人只能讀自己那一筆
grant select on public.admin_users to authenticated;
create policy admin_users_read_self
  on public.admin_users for select to authenticated
  using (user_id = (select auth.uid()));

-- rooms、members、items、item_shares、questions、votes 沒有任何 policy，也沒有給 anon 和 authenticated 權限
