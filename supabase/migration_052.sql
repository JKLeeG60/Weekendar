-- migration_052: 공지 '내 화면에서 지우기'를 계정에 저장
-- (전에는 그 기기에만 저장돼서 다시 로그인하거나 다른 기기에서 보면 공지가 다시 보였다)
alter table public.profiles add column if not exists hidden_pins jsonb not null default '{}'::jsonb;
