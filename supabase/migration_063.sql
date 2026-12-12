-- migration_063: 외부 캘린더 색상(color)·표시 여부(visible) 설정 및 위젯 숨김 필터링
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.external_calendars
  add column if not exists color text not null default '#30d158';

alter table public.external_calendars
  add column if not exists visible boolean not null default true;

-- 위젯 피드에서 숨김(visible = false) 처리된 외부 캘린더 일정은 제외
create or replace function public.widget_feed(p_token text, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid;
  nm text;
  d date := coalesce(p_date, (now() at time zone 'Asia/Seoul')::date);
  dow int := extract(isodow from d)::int;
  is_next boolean := dow >= 6;
  mon date := case when is_next then d + (8 - dow) else d - (dow - 1) end;
  evs jsonb;
  tds jsonb;
  wk jsonb;
begin
  select user_id into uid from public.calendar_tokens where token = p_token;
  if uid is null then return null; end if;

  select name into nm from public.profiles where id = uid;

  select coalesce(jsonb_agg(row_to_json(x) order by x."allDay" desc, x.start asc, x.ord asc), '[]'::jsonb)
    into evs
  from (
    select
      e.title,
      e.start_time as start,
      e.end_time as "end",
      (e.end_date is not null) as "allDay",
      e.category,
      e.place,
      ec.color as "extColor",
      e.created_at as ord
    from public.events e
    left join public.external_calendars ec on ec.id = e.external_calendar_id
    where (ec.id is null or ec.visible = true)
    and (
      e.owner_id = uid
      or exists (
        select 1 from public.event_attendees a
        where a.event_id = e.id and a.user_id = uid and a.status <> 'declined'
      )
    )
    and (
      (e.end_date is not null and e.date <= d and d <= e.end_date)
      or (e.end_date is null and e.repeat_rule = 'none' and e.date = d)
      or (
        e.end_date is null
        and e.repeat_rule <> 'none'
        and e.date <= d
        and (e.until is null or d <= e.until)
        and (
          e.repeat_rule = 'daily'
          or (e.repeat_rule = 'weekly' and extract(dow from e.date) = extract(dow from d))
          or (e.repeat_rule = 'monthly' and extract(day from e.date) = extract(day from d))
        )
      )
    )
  ) x;

  select coalesce(jsonb_agg(day_obj order by day_obj->>'date' asc), '[]'::jsonb)
    into wk
  from (
    select jsonb_build_object(
      'date', to_char(wd, 'YYYY-MM-DD'),
      'events', coalesce((
        select jsonb_agg(row_to_json(we) order by we."allDay" desc, we.start asc, we.ord asc)
        from (
          select
            e.title,
            e.start_time as start,
            e.end_time as "end",
            (e.end_date is not null) as "allDay",
            e.category,
            e.place,
            ec.color as "extColor",
            e.created_at as ord
          from public.events e
          left join public.external_calendars ec on ec.id = e.external_calendar_id
          where (ec.id is null or ec.visible = true)
          and (
            e.owner_id = uid
            or exists (
              select 1 from public.event_attendees a
              where a.event_id = e.id and a.user_id = uid and a.status <> 'declined'
            )
          )
          and (
            (e.end_date is not null and e.date <= wd and wd <= e.end_date)
            or (e.end_date is null and e.repeat_rule = 'none' and e.date = wd)
            or (
              e.end_date is null
              and e.repeat_rule <> 'none'
              and e.date <= wd
              and (e.until is null or wd <= e.until)
              and (
                e.repeat_rule = 'daily'
                or (e.repeat_rule = 'weekly' and extract(dow from e.date) = extract(dow from wd))
                or (e.repeat_rule = 'monthly' and extract(day from e.date) = extract(day from wd))
              )
            )
          )
        ) we
      ), '[]'::jsonb)
    ) as day_obj
    from generate_series(mon, mon + 6, interval '1 day') as g(wd)
  ) w;

  select coalesce(jsonb_agg(row_to_json(y) order by y.grp asc, y.stars desc, y.pos asc, y.ord asc), '[]'::jsonb)
    into tds
  from (
    select
      t.id,
      t.title,
      t.done,
      to_char(coalesce(t.due_date, t.date), 'YYYY-MM-DD') as "dueDate",
      (not t.done and coalesce(t.due_date, t.date) < d) as overdue,
      t.stars,
      case
        when not t.done and coalesce(t.due_date, t.date) = d then 0
        when not t.done and coalesce(t.due_date, t.date) < d then 1
        else 2
      end as grp,
      coalesce(t.position, 0) as pos,
      t.created_at as ord
    from public.todos t
    where t.owner_id = uid
      and t.parent_id is null
      and (
        (not t.done and coalesce(t.due_date, t.date) <= d)
        or (t.done and coalesce(t.due_date, t.date) = d)
      )
    order by
      case
        when not t.done and coalesce(t.due_date, t.date) = d then 0
        when not t.done and coalesce(t.due_date, t.date) < d then 1
        else 2
      end asc,
      t.stars desc,
      coalesce(t.position, 0) asc,
      t.created_at asc
    limit 16
  ) y;

  return jsonb_build_object(
    'userName', coalesce(nm, ''),
    'date', to_char(d, 'YYYY-MM-DD'),
    'isNextWeek', is_next,
    'events', evs,
    'week', wk,
    'todos', tds
  );
end $$;
