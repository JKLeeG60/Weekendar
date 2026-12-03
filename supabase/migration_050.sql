-- migration_050: 배정한 업무를 팀장이 "확인"해서 목록에서 치우기 · 하루짜리 종일 일정을 캘린더 구독에서도 종일로
-- · todos.assigner_ack: 배정한 사람이 완료를 확인했는지 (true 면 "내가 배정한 업무"에서 숨김)
-- · 담당자가 완료를 다시 풀면 확인 표시도 저절로 풀린다 (다시 팀장 목록에 나타남)
-- · 배정한 사람은 확인 표시만 바꿀 수 있다 (담당자의 체크·순서는 그대로 못 바꾼다)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.todos add column if not exists assigner_ack boolean not null default false;

create or replace function private.guard_assigned_todo() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    if old.assigned_by is not null and old.assigned_by <> auth.uid() and old.owner_id = auth.uid() then
      raise exception '배정받은 업무는 지울 수 없어요';
    end if;
    return old;
  end if;
  if old.assigned_by is distinct from new.assigned_by and not (old.assigned_by = auth.uid() and new.assigned_by is null) then
    raise exception '배정한 사람은 바꿀 수 없어요';
  end if;
  if old.assigned_by is not null and old.assigned_by <> auth.uid()
     and row(new.title, new.due_date, new.due_time, new.note) is distinct from row(old.title, old.due_date, old.due_time, old.note) then
    raise exception '배정받은 업무 내용은 배정한 사람만 바꿀 수 있어요';
  end if;
  -- 배정한 사람은 내용·확인 표시만 바꾸고, 담당자의 체크·순서는 건드리지 않는다
  if old.assigned_by = auth.uid() and old.owner_id <> auth.uid()
     and row(new.owner_id, new.done, new.parent_id) is distinct from row(old.owner_id, old.done, old.parent_id) then
    raise exception '담당자의 진행 상황은 바꿀 수 없어요';
  end if;
  -- 확인 표시는 배정한 사람만 켤 수 있다
  if new.assigner_ack and not old.assigner_ack and old.assigned_by is distinct from auth.uid() then
    new.assigner_ack := false;
  end if;
  -- 완료를 풀면 확인 표시도 풀린다
  if old.done and not new.done then
    new.assigner_ack := false;
  end if;
  return new;
end $$;

-- ───────── 하루짜리 종일 일정 (종료 날짜 = 시작 날짜) ─────────
-- 앱에서 "하루 종일"을 켜고 같은 날을 고르면 end_date = date 로 저장한다 (원래 DB 규칙 end_date >= date 로 허용됨).
-- 캘린더 구독(ics)에서도 그런 일정을 종일로 내보낸다.
create or replace function public.ics_feed(p_token text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid; nm text; e record; rr text;
  nl text := E'\r\n';
  o text;
begin
  select user_id into uid from public.calendar_tokens where token = p_token;
  if uid is null then return null; end if;
  select name into nm from public.profiles where id = uid;
  o := 'BEGIN:VCALENDAR' || nl || 'VERSION:2.0' || nl || 'PRODID:-//Weekendar//KO' || nl ||
       'CALSCALE:GREGORIAN' || nl || 'METHOD:PUBLISH' || nl ||
       'X-WR-CALNAME:' || public.ics_esc('Weekendar · ' || coalesce(nm, '')) || nl ||
       'X-WR-TIMEZONE:Asia/Seoul' || nl ||
       'BEGIN:VTIMEZONE' || nl || 'TZID:Asia/Seoul' || nl || 'BEGIN:STANDARD' || nl ||
       'DTSTART:19700101T000000' || nl || 'TZOFFSETFROM:+0900' || nl || 'TZOFFSETTO:+0900' || nl ||
       'TZNAME:KST' || nl || 'END:STANDARD' || nl || 'END:VTIMEZONE' || nl;
  for e in select * from public.events where owner_id = uid order by date, start_time loop
    rr := case when e.end_date is not null and e.end_date >= e.date then null else case e.repeat_rule when 'daily' then 'DAILY' when 'weekly' then 'WEEKLY' when 'monthly' then 'MONTHLY' end end;
    o := o || 'BEGIN:VEVENT' || nl ||
      'UID:' || e.id || '@weekendar' || nl ||
      'DTSTAMP:' || to_char(now() at time zone 'utc', 'YYYYMMDD"T"HH24MISS"Z"') || nl ||
      case when e.end_date is not null and e.end_date >= e.date then
        -- 종일 일정 (하루·여러 날): 끝 날짜는 다음 날(미포함)로 적는 것이 캘린더 규칙
        'DTSTART;VALUE=DATE:' || to_char(e.date, 'YYYYMMDD') || nl ||
        'DTEND;VALUE=DATE:' || to_char(e.end_date + 1, 'YYYYMMDD') || nl
      else
        'DTSTART;TZID=Asia/Seoul:' || to_char(e.date, 'YYYYMMDD') || 'T' || replace(e.start_time, ':', '') || '00' || nl ||
        'DTEND;TZID=Asia/Seoul:' || to_char(e.date, 'YYYYMMDD') || 'T' || replace(e.end_time, ':', '') || '00' || nl
      end ||
      'SUMMARY:' || public.ics_esc(e.title) || nl ||
      case when coalesce(e.place, '') <> '' then 'LOCATION:' || public.ics_esc(e.place) || nl else '' end ||
      case when rr is not null then 'RRULE:FREQ=' || rr ||
        case when e.until is not null then ';UNTIL=' || to_char(e.until, 'YYYYMMDD') || 'T145959Z' else '' end || nl else '' end ||
      case when e.remind_min is not null then 'BEGIN:VALARM' || nl || 'ACTION:DISPLAY' || nl ||
        'DESCRIPTION:' || public.ics_esc(e.title) || nl || 'TRIGGER:-PT' || e.remind_min || 'M' || nl || 'END:VALARM' || nl else '' end ||
      'END:VEVENT' || nl;
  end loop;
  return o || 'END:VCALENDAR' || nl;
end $$;

