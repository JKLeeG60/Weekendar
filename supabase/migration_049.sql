-- migration_049: 말풍선 옆 "안 읽은 사람 수" (카카오톡처럼 노란 숫자)
-- · 같은 팀 사람끼리 "대화를 어디까지 읽었는지(마지막 읽은 시각)"를 볼 수 있게 합니다.
--   - 팀 대화: chat_reads 를 같은 팀의 승인된 구성원이 조회 가능 (쓰기는 여전히 본인만)
--   - 1:1 대화: dm_reads 중 "나를 상대로 한" 기록(peer_id = 나)을 조회 가능
--   - 그룹 대화방: chat_room_members 는 이미 방 사람끼리 조회 가능 (변경 없음)
-- · 읽는 즉시 상대 화면의 숫자가 줄도록 두 표를 실시간 전달 대상에 넣습니다.
-- 화면에는 숫자만 나오고, 읽은 시각은 말풍선 메뉴의 "읽은 사람"(보낸 사람 전용)에서만 보입니다.
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

drop policy if exists chat_reads_team_select on public.chat_reads;
create policy chat_reads_team_select on public.chat_reads for select to authenticated
  using (team_id = public.my_team_id() and public.is_active_member());

drop policy if exists dm_reads_peer_select on public.dm_reads;
create policy dm_reads_peer_select on public.dm_reads for select to authenticated
  using (peer_id = auth.uid());

do $$ begin
  alter publication supabase_realtime add table public.chat_reads;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.dm_reads;
exception when duplicate_object then null; end $$;
