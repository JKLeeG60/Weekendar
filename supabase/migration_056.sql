-- migration_056: 가상 팀원 일정에서도 참석자(나·다른 가상 팀원·팀원) 추가 허용
-- · set_attendees: 내가 관리하는 가상 팀원 일정도 참석자 저장 허용, 주최자(e.owner_id)만 제외하고 나(auth.uid())도 참석 가능
-- · 내가 직접 나를 참석자로 넣을 때는 바로 '참석' 확정하고 나 자신에게 초대 알림은 보내지 않음
-- · 가상 팀원 일정에서 불참 응답 시 로그인 불가한 가상 팀원에게 불참 알림을 보내지 않음
-- · 가상 팀원 일정을 수정·삭제한 본인(auth.uid())에게는 변경·취소 알림 생략
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 참석자 정하기: 내 일정 + 내가 관리하는 가상 팀원 일정
create or replace function public.set_attendees(p_event uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare e public.events; v_name text;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or (e.owner_id <> auth.uid() and not private.can_manage_virtual(e.owner_id)) then
    raise exception '내 일정이나 관리하는 가상 팀원 일정만 참석자를 정할 수 있어요';
  end if;
  if coalesce(e.end_date, e.date) > e.date and coalesce(array_length(p_users, 1), 0) > 0 then
    raise exception '여러 날 일정에는 참석자를 넣을 수 없어요';
  end if;
  -- 빠진 사람은 지운다
  delete from public.event_attendees a where a.event_id = p_event and not (a.user_id = any(coalesce(p_users, '{}')));
  -- 알림 문구에는 일정 주인(가상 팀원 포함)의 이름을 쓴다
  select name into v_name from public.profiles where id = e.owner_id;
  -- 같은 팀의 활동 중인 사람만, 주최자는 빼고 (나 자신도 포함 가능)
  with added as (
    insert into public.event_attendees (event_id, user_id, status, responded_at)
    select p_event, u,
      case when u = auth.uid() or private.auto_attend(e.owner_id, u) then 'accepted' else 'pending' end,
      case when u = auth.uid() or private.auto_attend(e.owner_id, u) then now() else null end
    from unnest(coalesce(p_users, '{}')) as u
    where u <> e.owner_id and (u = auth.uid() or public.is_active_in_same_team(u))
    on conflict (event_id, user_id) do nothing
    returning user_id
  )
  insert into public.notices (user_id, kind, text, event_id)
  select added.user_id, 'invite',
    coalesce(v_name, '') || '님이 회의에 초대했어요: ' || e.title || ' (' || private.ev_when(e.date, e.end_date, e.start_time, e.end_time) || ')',
    p_event
  from added
  join public.profiles p on p.id = added.user_id and not p.virtual
  where added.user_id <> auth.uid();
end $$;
revoke all on function public.set_attendees(uuid, uuid[]) from public;
grant execute on function public.set_attendees(uuid, uuid[]) to authenticated;

-- 2) 참석 / 불참 응답: 주최자가 가상 팀원이면 불참 알림 생략
create or replace function public.respond_invite(p_event uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare e public.events; v_old text; v_name text;
begin
  if p_status not in ('accepted', 'declined') then raise exception '참석 또는 불참만 고를 수 있어요'; end if;
  select status into v_old from public.event_attendees where event_id = p_event and user_id = auth.uid();
  if v_old is null then raise exception '초대받은 회의가 아니에요'; end if;
  update public.event_attendees set status = p_status, responded_at = now()
    where event_id = p_event and user_id = auth.uid();
  -- 이 회의의 초대 알림은 읽음으로
  update public.notices set read = true where user_id = auth.uid() and event_id = p_event and kind = 'invite' and not read;
  if p_status = 'declined' and v_old <> 'declined' then
    select * into e from public.events where id = p_event;
    if not exists (select 1 from public.profiles where id = e.owner_id and virtual) then
      select name into v_name from public.profiles where id = auth.uid();
      insert into public.notices (user_id, kind, text, event_id)
      values (e.owner_id, 'decline',
        coalesce(v_name, '') || '님이 회의에 불참해요: ' || e.title || ' (' || private.ev_when(e.date, e.end_date, e.start_time, e.end_time) || ')',
        p_event);
    end if;
  end if;
end $$;
revoke all on function public.respond_invite(uuid, text) from public;
grant execute on function public.respond_invite(uuid, text) to authenticated;

-- 3) 회의가 바뀌면: 수정한 본인·가상 팀원·팀장은 'accepted' 유지, 알림은 가상 팀원·수정한 본인 제외
create or replace function private.on_meeting_moved() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_old text; v_new text; v_what text;
begin
  if not exists (select 1 from public.event_attendees where event_id = new.id) then return new; end if;
  select name into v_name from public.profiles where id = new.owner_id;

  if row(new.date, new.end_date, new.start_time, new.end_time) is distinct from row(old.date, old.end_date, old.start_time, old.end_time) then
    v_old := private.ev_when(old.date, old.end_date, old.start_time, old.end_time);
    v_new := private.ev_when(new.date, new.end_date, new.start_time, new.end_time);
    update public.event_attendees a set
      status = case when a.user_id is not distinct from auth.uid() or private.auto_attend(new.owner_id, a.user_id) then 'accepted' else 'pending' end,
      responded_at = case when a.user_id is not distinct from auth.uid() or private.auto_attend(new.owner_id, a.user_id) then now() else null end
    where a.event_id = new.id;
    update public.notices set read = true where event_id = new.id and kind = 'invite' and not read;
    insert into public.notices (user_id, kind, text, event_id)
    select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의 시간을 바꿨어요: ' || new.title || ' (' || v_old || ' → ' || v_new || ')', new.id
    from public.event_attendees a
    join public.profiles p on p.id = a.user_id and not p.virtual
    where a.event_id = new.id and a.user_id is distinct from auth.uid();
    return new;
  end if;

  if new.title is distinct from old.title or coalesce(new.place, '') is distinct from coalesce(old.place, '') then
    v_what := concat_ws(' · ',
      case when new.title is distinct from old.title then '제목: ' || old.title || ' → ' || new.title end,
      case when coalesce(new.place, '') is distinct from coalesce(old.place, '')
        then '장소: ' || coalesce(nullif(old.place, ''), '없음') || ' → ' || coalesce(nullif(new.place, ''), '없음') end);
    insert into public.notices (user_id, kind, text, event_id)
    select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의 내용을 바꿨어요: ' || new.title || ' (' || v_what || ')', new.id
    from public.event_attendees a
    join public.profiles p on p.id = a.user_id and not p.virtual
    where a.event_id = new.id and a.status <> 'declined' and a.user_id is distinct from auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists events_meeting_moved on public.events;
create trigger events_meeting_moved after update on public.events
  for each row execute function private.on_meeting_moved();

-- 4) 회의를 지우면: 가상 팀원·삭제한 본인은 제외하고 취소 알림
create or replace function private.on_meeting_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select name into v_name from public.profiles where id = old.owner_id;
  insert into public.notices (user_id, kind, text)
  select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의를 취소했어요: ' || old.title || ' (' || private.ev_when(old.date, old.end_date, old.start_time, old.end_time) || ')'
  from public.event_attendees a
  join public.profiles p on p.id = a.user_id and not p.virtual
  where a.event_id = old.id and a.status <> 'declined' and a.user_id is distinct from auth.uid();
  return old;
end $$;
drop trigger if exists events_meeting_deleted on public.events;
create trigger events_meeting_deleted before delete on public.events
  for each row execute function private.on_meeting_deleted();
