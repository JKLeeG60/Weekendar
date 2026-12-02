-- migration_046: 보안 규칙(RLS) 가볍게 — 볼 수 있는 범위는 그대로, 계산만 빠르게
-- · 규칙 안의 "내 아이디(auth.uid())", "지금 팀(my_team_id())", "활동 중인 팀원인가(is_active_member())"를
--   (select …)로 감싸서 줄마다가 아니라 질문 한 번에 한 번만 계산한다 (Supabase 공식 권장 방식)
-- · 일정 읽기 규칙: 줄마다 "같은 팀인가 / 초대받았나"를 따로 묻던 것을,
--   "같은 팀 사람 명단 / 내가 초대받은 일정 목록"을 한 번 만들어 비교하는 방식으로 (결과는 같음)
-- · 참석자 읽기 규칙도 같은 방식으로
-- · 메모 보내기 확인용 색인
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 규칙 안의 auth.uid() · my_team_id() · is_active_member() 를 (select …)로 감싼다
--    지금 DB 에 실제로 걸려 있는 규칙을 읽어서 그 글자만 바꾸므로 규칙 내용은 그대로다
do $$
declare
  r record;
  q text;
  c text;
  -- 이미 감싼 것("SELECT auth.uid()")은 건너뛴다
  pat constant text := '(?<!SELECT )((?:auth\.uid|(?:public\.)?my_team_id|(?:public\.)?is_active_member)\(\))';
begin
  for r in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    q := case when r.qual is null then null else regexp_replace(r.qual, pat, '(SELECT \1)', 'g') end;
    c := case when r.with_check is null then null else regexp_replace(r.with_check, pat, '(SELECT \1)', 'g') end;
    if q is distinct from r.qual or c is distinct from r.with_check then
      execute format('alter policy %I on public.%I', r.policyname, r.tablename)
        || case when q is not null then format(' using (%s)', q) else '' end
        || case when c is not null then format(' with check (%s)', c) else '' end;
    end if;
  end loop;
end $$;

-- 2) 같은 팀(대기 중 제외) 사람 명단 · 내가 초대받은 일정 목록 (한 번 만들어 비교용)
create or replace function public.my_teammate_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct b.user_id from public.members a join public.members b on a.team_id = b.team_id
  where a.user_id = auth.uid() and a.role <> 'pending' and b.role <> 'pending'
$$;
create or replace function public.my_invited_event_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select event_id from public.event_attendees where user_id = auth.uid()
$$;
revoke all on function public.my_teammate_ids() from public;
revoke all on function public.my_invited_event_ids() from public;
grant execute on function public.my_teammate_ids() to authenticated;
grant execute on function public.my_invited_event_ids() to authenticated;

-- 3) 일정 읽기: 내 일정 · 같은 팀 사람의 공유 일정 · 내가 초대받은 일정 (예전과 같은 범위)
drop policy if exists events_select on public.events;
create policy events_select on public.events for select to authenticated
  using (
    owner_id = (select auth.uid())
    or (shared and owner_id in (select public.my_teammate_ids()))
    or id in (select public.my_invited_event_ids())
  );

-- 4) 참석자 읽기: 내 응답 · 내가 만든 회의의 참석자 · 같은 팀 사람의 응답 (예전과 같은 범위)
drop policy if exists event_attendees_select on public.event_attendees;
create policy event_attendees_select on public.event_attendees for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_event_owner(event_id)
    or user_id in (select public.my_teammate_ids())
  );

-- 5) 메모 보내기: 메시지에 붙은 메모 찾기용 색인
create index if not exists messages_memo_file_idx on public.messages ((file->>'id')) where file ? 'memo';
