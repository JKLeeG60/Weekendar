-- migration_059: 아이폰 Scriptable 위젯 피드에 이번 주(월~일) 주간 일정(week) 추가
-- · Parameter: today(오늘 일정) / week(주간 일정) / todo(오늘 할 일) / 비움(통합)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

create or replace function public.widget_feed(p_token text, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid;
  nm text;
  d date := coalesce(p_date, (now() at time zone 'Asia/Seoul')::date);
  mon date := d - ((extract(isodow from d)::int) - 1);
  evs jsonb;
  tds jsonb;
  wk jsonb;
begin
  select user_id into uid from public.calendar_tokens where token = p_token;
  if uid is null then return null; end if;

  select name into nm from public.profiles where id = uid;

  -- 1) 오늘 일정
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
      e.created_at as ord
    from public.events e
    where (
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

  -- 2) 이번 주 일정 (월~일 7일)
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
            (e.end_date is not null) as "allDay",
            e.category,
            e.created_at as ord
          from public.events e
          where (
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

  -- 3) 오늘·지난 미완료 할 일
  select coalesce(jsonb_agg(row_to_json(y) order by y.grp asc, y.stars desc, y.pos asc, y.ord asc), '[]'::jsonb)
    into tds
  from (
    select
      t.title,
      to_char(coalesce(t.due_date, t.date), 'YYYY-MM-DD') as "dueDate",
      (coalesce(t.due_date, t.date) < d) as overdue,
      t.stars,
      case when coalesce(t.due_date, t.date) = d then 0 else 1 end as grp,
      coalesce(t.position, 0) as pos,
      t.created_at as ord
    from public.todos t
    where t.owner_id = uid
      and not t.done
      and t.parent_id is null
      and coalesce(t.due_date, t.date) <= d
    order by
      case when coalesce(t.due_date, t.date) = d then 0 else 1 end asc,
      t.stars desc,
      coalesce(t.position, 0) asc,
      t.created_at asc
    limit 12
  ) y;

  return jsonb_build_object(
    'userName', coalesce(nm, ''),
    'date', to_char(d, 'YYYY-MM-DD'),
    'events', evs,
    'week', wk,
    'todos', tds
  );
end $$;

grant execute on function public.widget_feed(text, date) to anon, authenticated;
