-- migration_043: 회의실 (1차)
-- · 관리자가 팀의 회의실을 만들고, 일정의 장소에서 회의실을 고르면 그게 곧 예약
-- · 같은 회의실에 시간이 겹치는 예약은 서버에서 막는다 (반복 일정 포함, 앞으로 180일까지 확인)
-- · 팀원은 회의실 예약을 모두 볼 수 있다. 나만 보는 일정이면 제목 없이 "누가·언제"만
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 회의실
create table if not exists public.meeting_rooms (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  capacity smallint check (capacity is null or capacity between 1 and 999),
  color text not null default '#007aff' check (color ~ '^#[0-9a-fA-F]{6}$'),
  equipment text not null default '' check (char_length(equipment) <= 60),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists meeting_rooms_team on public.meeting_rooms(team_id);

alter table public.meeting_rooms enable row level security;
drop policy if exists meeting_rooms_read on public.meeting_rooms;
create policy meeting_rooms_read on public.meeting_rooms for select to authenticated
  using (exists (select 1 from public.members m where m.user_id = auth.uid() and m.team_id = meeting_rooms.team_id and m.role <> 'pending'));
drop policy if exists meeting_rooms_admin on public.meeting_rooms;
create policy meeting_rooms_admin on public.meeting_rooms for all to authenticated
  using (public.is_my_team_admin(team_id)) with check (public.is_my_team_admin(team_id));

-- 2) 일정에 회의실 (회의실을 지우면 예약만 풀리고 일정은 남음)
alter table public.events add column if not exists room_id uuid references public.meeting_rooms(id) on delete set null;
create index if not exists events_room_idx on public.events(room_id) where room_id is not null;

-- 3) 반복 규칙대로 그날 일정이 있는지 (앱의 events.ts 와 같은 규칙. 공휴일 쉬는 것은 앱에서만)
create schema if not exists private;
create or replace function private.event_on(e public.events, d date) returns boolean
language sql immutable as $$
  select d >= e.date
    and (e.until is null or d <= e.until)
    and case e.repeat_rule
      when 'none' then d = e.date
      when 'daily' then true
      when 'weekly' then extract(dow from d) = extract(dow from e.date)
      when 'monthly' then extract(day from d) = extract(day from e.date)
      else false end
$$;

-- 4) 겹치는 예약 막기
create or replace function private.check_room_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date; o record; last date;
begin
  if new.room_id is null then return new; end if;
  if new.end_date is not null and new.end_date > new.date then
    raise exception '여러 날 일정에는 회의실을 잡을 수 없어요';
  end if;
  -- 내가 볼 수 있는 팀의 회의실인지
  if not exists (select 1 from public.meeting_rooms r join public.members m on m.team_id = r.team_id
                 where r.id = new.room_id and m.user_id = new.owner_id and m.role <> 'pending') then
    raise exception '이 팀의 회의실이 아니에요';
  end if;
  last := case when new.repeat_rule = 'none' then new.date else least(coalesce(new.until, new.date + 180), new.date + 180) end;
  for d in select g::date from generate_series(new.date, last, interval '1 day') g loop
    continue when not private.event_on(new, d);
    select e.start_time, e.end_time, p.name into o
    from public.events e join public.profiles p on p.id = e.owner_id
    where e.room_id = new.room_id and e.id <> new.id
      and e.start_time < new.end_time and new.start_time < e.end_time
      and private.event_on(e, d)
    limit 1;
    if found then
      raise exception '회의실이 이미 예약돼 있어요: % % – % (%)', to_char(d, 'FMMM. FMDD.'), o.start_time, o.end_time, o.name;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists events_room_booking on public.events;
create trigger events_room_booking before insert or update of room_id, date, start_time, end_time, repeat_rule, until, end_date on public.events
  for each row execute function private.check_room_booking();

-- 5) 회의실 예약 보기: 지금 보는 팀의 모든 예약. 나만 보는 남의 일정은 제목을 주지 않는다
create or replace function public.room_bookings(p_from date, p_to date)
returns table(id uuid, room_id uuid, owner_id uuid, title text, date date, start_time text, end_time text, repeat_rule text, until date)
language sql stable security definer set search_path = public as $$
  select e.id, e.room_id, e.owner_id,
         case when e.shared or e.owner_id = auth.uid() then e.title else null end,
         e.date, e.start_time, e.end_time, e.repeat_rule, e.until
  from public.events e join public.meeting_rooms r on r.id = e.room_id
  where public.is_active_member() and r.team_id = public.my_team_id()
    and e.date <= p_to and (e.repeat_rule <> 'none' or e.date >= p_from) and (e.until is null or e.until >= p_from)
$$;
revoke all on function public.room_bookings(date, date) from public;
grant execute on function public.room_bookings(date, date) to authenticated;
