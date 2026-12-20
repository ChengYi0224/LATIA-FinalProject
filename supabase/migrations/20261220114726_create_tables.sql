-- 資料表與限制。權限在下一支 migration。
-- 錯誤一律用 23514（check_violation），讓 API 對應成 400。

create table public.question_templates (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z0-9_]{1,30}$'),
  text text not null check (text = btrim(text) and char_length(text) between 1 and 60),
  default_threshold_pct int not null default 50 check (default_threshold_pct between 1 and 100),
  is_active boolean not null default true,
  sort_order int not null default 0
);

create table public.closing_phrases (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references public.question_templates (id) on delete cascade,
  outcome text not null check (outcome in ('passed', 'failed')),
  text text not null check (text = btrim(text) and char_length(text) between 1 and 60),
  is_active boolean not null default true
);
create index closing_phrases_template_idx on public.closing_phrases (template_id, outcome);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  type text not null check (type in ('bill', 'signal')),
  expected_total int not null check (expected_total between 3 and 200),
  service_fee_pct numeric(5, 2) not null default 0 check (service_fee_pct between 0 and 100),
  payment_bank_code text check (payment_bank_code ~ '^[0-9]{3}$'),
  payment_account text check (payment_account ~ '^[0-9]{4,20}$'),
  payer_member_id uuid,
  owner_key_hash text not null check (owner_key_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  -- 銀行代碼和帳號要一起填或一起空白
  constraint rooms_payment_pair check ((payment_bank_code is null) = (payment_account is null)),
  constraint rooms_closed_at check ((status = 'open') = (closed_at is null)),
  -- 匿名投票的房間沒有帳單欄位
  constraint rooms_signal_no_bill check (
    type = 'bill'
    or (service_fee_pct = 0 and payment_bank_code is null and payer_member_id is null)
  )
);

create table public.members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 12),
  paid_at timestamptz,
  unique (room_id, name),
  unique (id, room_id)
);

-- 付款人必須是同一個房間的名單成員
alter table public.rooms
  add constraint rooms_payer_fk
  foreign key (payer_member_id, id)
  references public.members (id, room_id)
  on delete set null (payer_member_id);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  price int not null check (price between 0 and 100000),
  split_mode text not null default 'equal' check (split_mode in ('equal', 'ratio')),
  sort_order int not null default 0,
  unique (id, room_id)
);
create index items_room_idx on public.items (room_id);

create table public.item_shares (
  item_id uuid not null references public.items (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  weight int not null check (weight between 0 and 99),
  primary key (item_id, member_id)
);
create index item_shares_member_idx on public.item_shares (member_id);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  template_id uuid references public.question_templates (id) on delete set null,
  text text not null check (text = btrim(text) and char_length(text) between 1 and 60),
  required_votes int not null check (required_votes >= 1),
  status text not null default 'voting' check (status in ('voting', 'revealed')),
  outcome text check (outcome in ('passed', 'failed')),
  closing_text text,
  revealed_at timestamptz,
  sort_order int not null default 0,
  -- 揭曉前沒有結果。這張表從頭到尾不存要和不要的人數
  constraint questions_reveal_state check (
    (status = 'voting' and outcome is null and closing_text is null and revealed_at is null)
    or (status = 'revealed' and outcome is not null and revealed_at is not null)
  )
);
create index questions_room_idx on public.questions (room_id, sort_order);

-- 沒有時間欄位，沒有指向名單的欄位
create table public.votes (
  question_id uuid not null references public.questions (id) on delete cascade,
  vote_token_hash text not null check (vote_token_hash ~ '^[0-9a-f]{64}$'),
  answer text not null check (answer in ('yes', 'no')),
  primary key (question_id, vote_token_hash)
);

create table public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- 份數的品項與成員要在同一個房間。平分時份數只能是 0 或 1
create function public.check_item_share() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_item_room uuid;
  v_mode text;
  v_member_room uuid;
begin
  select room_id, split_mode into v_item_room, v_mode from public.items where id = new.item_id;
  select room_id into v_member_room from public.members where id = new.member_id;
  if v_item_room is distinct from v_member_room then
    raise exception 'item and member belong to different rooms' using errcode = '23514';
  end if;
  if v_mode = 'equal' and new.weight > 1 then
    raise exception 'equal split only allows weight 0 or 1' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger item_shares_check
  before insert or update on public.item_shares
  for each row execute function public.check_item_share();

-- 成立門檻不能超過預計人數
create function public.check_question_threshold() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_expected int;
begin
  select expected_total into v_expected from public.rooms where id = new.room_id;
  if new.required_votes > v_expected then
    raise exception 'required_votes exceeds expected_total' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger questions_threshold_check
  before insert or update of required_votes, room_id on public.questions
  for each row execute function public.check_question_threshold();
