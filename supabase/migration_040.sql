-- migration_040: 할 일 별점 (0~3). 별이 많을수록 목록 위로
-- · 예전 "중요 표시"(priority)는 별 1개로 옮긴다. priority 열은 예전 앱을 위해 그대로 둔다 (별 > 0 이면 true)
alter table public.todos add column if not exists stars smallint not null default 0;
alter table public.todos drop constraint if exists todos_stars_range;
alter table public.todos add constraint todos_stars_range check (stars between 0 and 3);
update public.todos set stars = 1 where priority and stars = 0;
