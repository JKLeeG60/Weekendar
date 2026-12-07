-- migration_055: 가상 팀원·팀장은 참석자로 추가 시 동의 없이 바로 '참석' 확정
-- · 가상 팀원(가상 팀장 포함)과 같은 팀의 팀장을 일정 참석자로 넣으면 'pending' 대신 'accepted' 로 바로 저장
-- · 가상 팀원은 로그인하지 않으므로 초대·변경·취소 알림을 보내지 않음
-- · 회의 시간이 바뀌어도 가상 팀원·팀장(불참 제외)은 'accepted' 상태를 그대로 유지
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 동의 없이 바로 참석 확정할 대상인지 (가상 팀원 또는 주최자와 같은 팀의 팀장)
create or replace function private.auto_attend(p_owner uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p_user and virtual)
      or exists (
        select 1 from public.members a
        join public.members b on a.team_id = b.team_id
        where a.user_id = p_owner and b.user_id = p_user
          and a.role <> 'pending' and b.role = 'leader'
      )
$$;

-- 2) 참석자 정하기: 가상 팀원·팀장은 바로 'accepted', 가상 팀원에게는 알림 생략
create or replace function public.set_attendees(p_event uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare e public.events; v_name text;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or e.owner_id <> auth.uid() then raise exception '내 일정만 참석자를 정할 수 있어요'; end if;
  if coalesce(e.end_date, e.date) > e.date and coalesce(array_length(p_users, 1), 0) > 0 then
    raise exception '여러 날 일정에는 참석자를 넣을 수 없어요';
  end if;
  -- 빠진 사람은 지운다
  delete from public.event_attendees a where a.event_id = p_event and not (a.user_id = any(coalesce(p_users, '{}')));
  select name into v_name from public.profiles where id = auth.uid();
  -- 같은 팀의 활동 중인 사람만, 나는 빼고
  with added as (
    insert into public.event_attendees (event_id, user_id, status, responded_at)
    select p_event, u,
      case when private.auto_attend(e.owner_id, u) then 'accepted' else 'pending' end,
      case when private.auto_attend(e.owner_id, u) then now() else null end
    from unnest(coalesce(p_users, '{}')) as u
    where u <> auth.uid() and public.is_active_in_same_team(u)
    on conflict (event_id, user_id) do nothing
    returning user_id
  )
  insert into public.notices (user_id, kind, text, event_id)
  select added.user_id, 'invite',
    coalesce(v_name, '') || '님이 회의에 초대했어요: ' || e.title || ' (' || private.ev_when(e.date, e.end_date, e.start_time, e.end_time) || ')',
    p_event
  from added
  join public.profiles p on p.id = added.user_id and not p.virtual;
end $$;
revoke all on function public.set_attendees(uuid, uuid[]) from public;
grant execute on function public.set_attendees(uuid, uuid[]) to authenticated;

-- 3) 팀장 일정 요청 승인 시에도 참석자 자동 확정 규칙 적용
create or replace function public.decide_request(p_id uuid, p_accept boolean, p_reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.requests; pl jsonb; verb text; v_event uuid; v_leader text; e public.events;
begin
  select * into r from public.requests where id = p_id for update;
  if r.id is null then raise exception '요청을 찾을 수 없습니다'; end if;
  if r.leader_id <> auth.uid() then raise exception '팀장만 처리할 수 있습니다'; end if;
  if r.status <> 'pending' then raise exception '이미 처리된 요청입니다'; end if;
  pl := r.payload;
  verb := case r.type when 'add' then '추가' when 'edit' then '수정' else '삭제' end;

  if p_accept then
    if r.type = 'add' then
      insert into public.events (owner_id, title, date, end_date, start_time, end_time, place, category, repeat_rule, shared)
      values (r.leader_id, pl->>'title', (pl->>'date')::date, nullif(pl->>'endDate', '')::date, pl->>'start', pl->>'end',
              coalesce(pl->>'place',''), coalesce(nullif(pl->>'category', ''), 'meeting'), 'none', true)
      returning * into e;
      v_event := e.id;
      if jsonb_typeof(pl->'attendees') = 'array' and coalesce(e.end_date, e.date) = e.date then
        select name into v_leader from public.profiles where id = r.leader_id;
        with added as (
          insert into public.event_attendees (event_id, user_id, status, responded_at)
          select v_event, u.id,
            case when private.auto_attend(r.leader_id, u.id) then 'accepted' else 'pending' end,
            case when private.auto_attend(r.leader_id, u.id) then now() else null end
          from (select distinct (x)::uuid as id from jsonb_array_elements_text(pl->'attendees') as x
                where x ~ '^[0-9a-f-]{36}$') u
          where u.id <> r.leader_id
            and exists (select 1 from public.members a join public.members b on a.team_id = b.team_id
                        where a.user_id = r.leader_id and b.user_id = u.id and a.role <> 'pending' and b.role <> 'pending')
          on conflict (event_id, user_id) do nothing
          returning user_id
        )
        insert into public.notices (user_id, kind, text, event_id)
        select added.user_id, 'invite',
          coalesce(v_leader, '') || '님이 회의에 초대했어요: ' || e.title || ' (' || private.ev_when(e.date, e.end_date, e.start_time, e.end_time) || ')',
          v_event
        from added
        join public.profiles p on p.id = added.user_id and not p.virtual;
      end if;
    elsif r.type = 'edit' and r.event_id is not null then
      update public.events set
        title = coalesce(pl->>'title', title),
        date = case when repeat_rule = 'none' then coalesce((pl->>'date')::date, date) else date end,
        end_date = case when repeat_rule = 'none' and pl ? 'endDate' then nullif(pl->>'endDate', '')::date else end_date end,
        start_time = coalesce(pl->>'start', start_time),
        end_time = coalesce(pl->>'end', end_time),
        place = coalesce(pl->>'place', place),
        category = coalesce(nullif(pl->>'category', ''), category)
      where id = r.event_id and owner_id = r.leader_id;
    elsif r.type = 'delete' and r.event_id is not null then
      delete from public.events where id = r.event_id and owner_id = r.leader_id;
    end if;
  end if;

  update public.requests set status = case when p_accept then 'accepted' else 'rejected' end,
    reason = coalesce(p_reason, ''), decided_at = now() where id = p_id;

  update public.notices set read = true where request_id = p_id and user_id = r.leader_id;

  insert into public.notices (user_id, kind, text, request_id)
  values (r.requester_id, 'result',
    case when p_accept
      then '팀장이 일정 ' || verb || ' 요청을 승인했어요. (' || coalesce(pl->>'title','') || ')'
      else '팀장이 일정 ' || verb || ' 요청을 반려했어요. (' || coalesce(pl->>'title','') || ')'
           || case when coalesce(p_reason,'') <> '' then ' 사유: ' || p_reason else '' end
    end,
    p_id);
end $$;
revoke all on function public.decide_request(uuid, boolean, text) from public;
grant execute on function public.decide_request(uuid, boolean, text) to authenticated;

-- 4) 회의가 바뀌면: 가상 팀원·팀장은 'accepted' 유지, 알림은 가상 팀원 제외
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
      status = case when private.auto_attend(new.owner_id, a.user_id) then 'accepted' else 'pending' end,
      responded_at = case when private.auto_attend(new.owner_id, a.user_id) then now() else null end
    where a.event_id = new.id;
    update public.notices set read = true where event_id = new.id and kind = 'invite' and not read;
    insert into public.notices (user_id, kind, text, event_id)
    select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의 시간을 바꿨어요: ' || new.title || ' (' || v_old || ' → ' || v_new || ')', new.id
    from public.event_attendees a
    join public.profiles p on p.id = a.user_id and not p.virtual
    where a.event_id = new.id;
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
    where a.event_id = new.id and a.status <> 'declined';
  end if;
  return new;
end $$;
drop trigger if exists events_meeting_moved on public.events;
create trigger events_meeting_moved after update on public.events
  for each row execute function private.on_meeting_moved();

-- 5) 회의를 지우면: 가상 팀원은 제외하고 취소 알림
create or replace function private.on_meeting_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select name into v_name from public.profiles where id = old.owner_id;
  insert into public.notices (user_id, kind, text)
  select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의를 취소했어요: ' || old.title || ' (' || private.ev_when(old.date, old.end_date, old.start_time, old.end_time) || ')'
  from public.event_attendees a
  join public.profiles p on p.id = a.user_id and not p.virtual
  where a.event_id = old.id and a.status <> 'declined';
  return old;
end $$;
drop trigger if exists events_meeting_deleted on public.events;
create trigger events_meeting_deleted before delete on public.events
  for each row execute function private.on_meeting_deleted();
