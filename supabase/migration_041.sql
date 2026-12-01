-- migration_041: 내가 만든 메모 (노션처럼 하위 메모로 넣을 수 있는 메모, 나만 보임)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

create table if not exists public.memo_pages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  -- 상위 메모 (비어 있으면 맨 위). 상위를 지우면 하위도 함께 지워진다
  parent_id uuid references public.memo_pages(id) on delete cascade,
  position double precision not null default 0,
  title text not null default '' check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memo_pages_not_self check (parent_id is null or parent_id <> id)
);
create index if not exists memo_pages_owner on public.memo_pages(owner_id);
create index if not exists memo_pages_parent on public.memo_pages(parent_id);

-- 상위 메모가 내 것인지 확인 (규칙 안에서 같은 표를 다시 읽으면 무한 반복 오류가 나서 함수로 뺀다)
create or replace function public.memo_page_is_mine(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.memo_pages where id = pid and owner_id = auth.uid())
$$;

-- 본인만 읽고 쓰기. 상위 메모도 내 것이어야 한다
alter table public.memo_pages enable row level security;
drop policy if exists memo_pages_own on public.memo_pages;
create policy memo_pages_own on public.memo_pages for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and (parent_id is null or public.memo_page_is_mine(parent_id)));
