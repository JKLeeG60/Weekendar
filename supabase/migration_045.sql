-- migration_045: 메모 핀 고정 (목록에서 오른쪽으로 밀어 고정 → 목록 맨 위 "고정됨")
-- · 일일 메모(memos)와 내가 만든 메모(memo_pages)에 "고정한 시각" 칸을 더한다 (비어 있으면 고정 안 함)
-- · 본인만 읽고 쓰는 기존 규칙(memos_own, memo_pages_own)을 그대로 따른다
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.memos add column if not exists pinned_at timestamptz;
alter table public.memo_pages add column if not exists pinned_at timestamptz;
