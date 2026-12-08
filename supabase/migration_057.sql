-- migration_057: 하루 종일·여러 날 일정에서도 참석자 추가 허용
-- · set_attendees: 여러 날(종일) 일정의 참석자 제한 해제
-- · decide_request: 여러 날(종일) 팀장 일정 요청 승인 시에도 참석자 함께 반영
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 참석자 정하기: 하루 종일·여러 날 일정에도 참석자 허용
create or replace function public.set_attendees(p_event uuid, p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare e public.events; v_name text;
begin
  select * into e from public.events where id = p_event;
  if e.id is null or (e.owner_id <> auth.uid() and not private.can_manage_virtual(e.owner_id)) then
    raise exception '내 일정이나 관리하는 가상 팀원 일정만 참석자를 정할 수 있어요';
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

-- 2) 팀장 일정 요청 승인 시 하루 종일·여러 날 일정에도 참석자 반영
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
      if jsonb_typeof(pl->'attendees') = 'array' then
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
