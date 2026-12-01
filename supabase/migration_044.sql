-- migration_044: 메모 보내기 (.md 파일로 대화에 보내고, 받은 사람이 "내 메모에 추가")
-- · 보낸 메모 내용은 memo_shares 에 한 번 담아 두고, 대화 메시지에는 파일 정보(file: {id, name, size, mime, memo})만 넣는다
-- · 그 메시지를 볼 수 있는 사람만 내용을 읽을 수 있다 (팀 대화 = 팀원, 1:1·그룹 = 그 대화 사람)
-- · 메시지를 지우거나 보관 기간이 지나 지워지면 내용도 함께 지운다
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 보낸 메모 내용
create table if not exists public.memo_shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  md text not null check (char_length(md) <= 200000),
  created_at timestamptz not null default now()
);
alter table public.memo_shares enable row level security;
grant select, insert, delete on public.memo_shares to authenticated;

-- 넣기: 내 것만
drop policy if exists memo_shares_insert on public.memo_shares;
create policy memo_shares_insert on public.memo_shares for insert to authenticated
  with check (owner_id = auth.uid());

-- 읽기: 내가 보낸 것, 또는 내가 볼 수 있는 메시지에 붙은 것 (messages 의 읽기 규칙을 그대로 따른다)
drop policy if exists memo_shares_select on public.memo_shares;
create policy memo_shares_select on public.memo_shares for select to authenticated
  using (
    owner_id = auth.uid()
    or exists (select 1 from public.messages m
               where m.file ? 'memo' and m.file->>'id' = memo_shares.id::text and m.deleted_at is null)
  );

-- 지우기: 내 것만
drop policy if exists memo_shares_delete on public.memo_shares;
create policy memo_shares_delete on public.memo_shares for delete to authenticated
  using (owner_id = auth.uid());

-- 2) 메시지에 메모를 붙일 때: 내가 만든 메모 내용만 붙일 수 있다
create schema if not exists private;
create or replace function private.check_memo_file() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.file is not null and new.file ? 'memo' then
    if not exists (select 1 from public.memo_shares s where s.id::text = new.file->>'id' and s.owner_id = new.author_id) then
      raise exception '보낼 메모를 찾을 수 없어요';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists messages_memo_file on public.messages;
create trigger messages_memo_file before insert on public.messages
  for each row execute function private.check_memo_file();

-- 3) 메시지가 지워지면 (삭제 버튼 = file 을 비움 / 보관 기간 = 줄 삭제) 메모 내용도 지운다
create or replace function private.drop_memo_share() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.file is not null and old.file ? 'memo'
     and (tg_op = 'DELETE' or new.file is null or new.file->>'id' is distinct from old.file->>'id') then
    delete from public.memo_shares s
    where s.id::text = old.file->>'id'
      and not exists (select 1 from public.messages m where m.id <> old.id and m.file ? 'memo' and m.file->>'id' = old.file->>'id');
  end if;
  return null;
end $$;
drop trigger if exists messages_memo_drop on public.messages;
create trigger messages_memo_drop after update of file or delete on public.messages
  for each row execute function private.drop_memo_share();

-- 4) 보내지 못하고 남은 내용 정리: 하루가 지났는데 어느 메시지에도 붙지 않은 것
create or replace function public.cleanup_memo_shares() returns void
language sql security definer set search_path = public as $$
  delete from public.memo_shares s
  where s.owner_id = auth.uid() and s.created_at < now() - interval '1 day'
    and not exists (select 1 from public.messages m where m.file ? 'memo' and m.file->>'id' = s.id::text);
$$;
revoke all on function public.cleanup_memo_shares() from public;
grant execute on function public.cleanup_memo_shares() to authenticated;
