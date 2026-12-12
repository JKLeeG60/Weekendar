-- migration_061: 외부 캘린더(애플 가족 iCloud 등 ICS 링크) → Weekendar '나만 보기' 자동 가져오기
-- · external_calendars: 사용자가 등록한 외부 ICS/webcal 구독 목록 (본인만 조회·수정·삭제 가능)
-- · events.external_calendar_id / external_uid: 외부에서 가져온 일정 식별 (중복 방지 + 구독 삭제 시 연동 일정 자동 정리)
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

create table if not exists public.external_calendars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null default '가족 캘린더',
  url text not null,
  category text not null default 'personal'
    check (category in ('meeting','work','personal','leave','halfday','outside','trip','training')),
  last_synced_at timestamptz,
  last_error text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists external_calendars_user_idx on public.external_calendars(user_id);

alter table public.external_calendars enable row level security;

drop policy if exists "external_calendars_own" on public.external_calendars;
create policy "external_calendars_own" on public.external_calendars
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.events
  add column if not exists external_calendar_id uuid references public.external_calendars(id) on delete cascade;

alter table public.events
  add column if not exists external_uid text;

create unique index if not exists events_ext_uid_idx
  on public.events(external_calendar_id, external_uid)
  where external_calendar_id is not null and external_uid is not null;
