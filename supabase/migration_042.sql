-- migration_042: 대화에서 파일 보내기 (구글 드라이브 경유)
-- · 파일은 보낸 사람의 구글 드라이브에 올라가고, 대화 상대에게만 보기 권한을 공유한다
-- · Weekendar 에는 파일 이름·크기·드라이브 주소 같은 작은 정보만 메시지에 남긴다 (파일 자체는 저장 안 함)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 메시지에 붙은 파일 정보 {id, name, size, mime, link, shared}
alter table public.messages add column if not exists file jsonb;
alter table public.messages drop constraint if exists messages_file_small;
alter table public.messages add constraint messages_file_small
  check (file is null or (jsonb_typeof(file) = 'object' and char_length(file::text) <= 2000));

-- 2) 메시지를 지우면 파일 정보도 지운다
create or replace function public.delete_message(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.messages set body = '', ref = null, file = null, mentions = '{}', mention_all = false, deleted_at = now()
  where id = p_id and author_id = auth.uid();
  if not found then raise exception '내 메시지만 삭제할 수 있습니다'; end if;
  delete from public.message_reactions where message_id = p_id;
end $$;
grant execute on function public.delete_message(uuid) to authenticated;

-- 3) 구글 드라이브 연결 열쇠 (본인도 직접 읽을 수 없음, 서버 함수만 사용)
create table if not exists public.drive_links (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  refresh_token text not null,
  status text not null default 'ok' check (status in ('ok', 'error')),
  connected_at timestamptz not null default now()
);
alter table public.drive_links enable row level security;

create or replace function public.save_drive_link(p_refresh text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요합니다'; end if;
  if coalesce(p_refresh, '') = '' then raise exception '구글 드라이브 연결 정보가 없습니다'; end if;
  insert into public.drive_links (user_id, refresh_token) values (auth.uid(), p_refresh)
  on conflict (user_id) do update set refresh_token = excluded.refresh_token, status = 'ok', connected_at = now();
end $$;

create or replace function public.delete_drive_link() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.drive_links where user_id = auth.uid();
end $$;

-- 화면 표시용: 연결 여부와 상태만 (열쇠는 돌려주지 않음)
create or replace function public.drive_link_status() returns table (connected boolean, status text)
language sql security definer set search_path = public as $$
  select true, d.status from public.drive_links d where d.user_id = auth.uid();
$$;

grant execute on function public.save_drive_link(text) to authenticated;
grant execute on function public.delete_drive_link() to authenticated;
grant execute on function public.drive_link_status() to authenticated;
