-- migration_062: PostgREST ON CONFLICT 업서트용 전체 유니크 인덱스로 교체 (NULL은 Postgres에서 중복 허용)
drop index if exists public.events_ext_uid_idx;
create unique index if not exists events_ext_uid_idx
  on public.events(external_calendar_id, external_uid);
