-- migration_047: 팀장 일정 요청에 참석자 · 승인하면 참석자에게 초대 · 회의 내용이 바뀌면 참석자에게 알림
-- · 요청(payload)에 attendees(사람 id 목록)가 있으면, 팀장이 승인할 때 만들어지는 팀장 일정에 참석자로 넣고 초대 알림
-- · 요청 결과 알림 문구: 동의/거절 → 승인/반려 (휴가 승인과 같은 말)
-- · 회의의 제목·장소가 바뀌면 참석자(불참 제외)에게 알림 (시간이 바뀐 경우는 기존대로 다시 응답 받기)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 요청 승인·반려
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
      -- 요청에 참석자가 있으면: 팀장과 같은 팀의 활동 중인 사람만(팀장 본인 빼고) 참석자로 넣고 초대 알림
      if jsonb_typeof(pl->'attendees') = 'array' and coalesce(e.end_date, e.date) = e.date then
        select name into v_leader from public.profiles where id = r.leader_id;
        with added as (
          insert into public.event_attendees (event_id, user_id)
          select v_event, u.id
          from (select distinct (x)::uuid as id from jsonb_array_elements_text(pl->'attendees') as x
                where x ~ '^[0-9a-f-]{36}$') u
          where u.id <> r.leader_id
            and exists (select 1 from public.members a join public.members b on a.team_id = b.team_id
                        where a.user_id = r.leader_id and b.user_id = u.id and a.role <> 'pending' and b.role <> 'pending')
          on conflict (event_id, user_id) do nothing
          returning user_id
        )
        insert into public.notices (user_id, kind, text, event_id)
        select user_id, 'invite',
          coalesce(v_leader, '') || '님이 회의에 초대했어요: ' || e.title || ' (' || private.ev_when(e.date, e.end_date, e.start_time, e.end_time) || ')',
          v_event
        from added;
      end if;
    elsif r.type = 'edit' and r.event_id is not null then
      update public.events set
        title = coalesce(pl->>'title', title),
        date = case when repeat_rule = 'none' then coalesce((pl->>'date')::date, date) else date end,
        -- 여러 날 ↔ 하루 변경도 반영 (요청에 endDate 항목이 있을 때만)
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

-- 2) 회의가 바뀌면 참석자에게 알림
--    시간·날짜가 바뀌면: 기존대로 응답을 대기로 돌리고 다시 묻는다
--    제목·장소만 바뀌면: 응답은 그대로, 바뀐 점만 알린다 (불참한 사람 제외)
create or replace function private.on_meeting_moved() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_old text; v_new text; v_what text;
begin
  if not exists (select 1 from public.event_attendees where event_id = new.id) then return new; end if;
  select name into v_name from public.profiles where id = new.owner_id;

  if row(new.date, new.end_date, new.start_time, new.end_time) is distinct from row(old.date, old.end_date, old.start_time, old.end_time) then
    v_old := private.ev_when(old.date, old.end_date, old.start_time, old.end_time);
    v_new := private.ev_when(new.date, new.end_date, new.start_time, new.end_time);
    update public.event_attendees set status = 'pending', responded_at = null where event_id = new.id;
    update public.notices set read = true where event_id = new.id and kind = 'invite' and not read;
    insert into public.notices (user_id, kind, text, event_id)
    select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의 시간을 바꿨어요: ' || new.title || ' (' || v_old || ' → ' || v_new || ')', new.id
    from public.event_attendees a where a.event_id = new.id;
    return new;
  end if;

  if new.title is distinct from old.title or coalesce(new.place, '') is distinct from coalesce(old.place, '') then
    v_what := concat_ws(' · ',
      case when new.title is distinct from old.title then '제목: ' || old.title || ' → ' || new.title end,
      case when coalesce(new.place, '') is distinct from coalesce(old.place, '')
        then '장소: ' || coalesce(nullif(old.place, ''), '없음') || ' → ' || coalesce(nullif(new.place, ''), '없음') end);
    insert into public.notices (user_id, kind, text, event_id)
    select a.user_id, 'invite', coalesce(v_name, '') || '님이 회의 내용을 바꿨어요: ' || new.title || ' (' || v_what || ')', new.id
    from public.event_attendees a where a.event_id = new.id and a.status <> 'declined';
  end if;
  return new;
end $$;
drop trigger if exists events_meeting_moved on public.events;
create trigger events_meeting_moved after update on public.events
  for each row execute function private.on_meeting_moved();
