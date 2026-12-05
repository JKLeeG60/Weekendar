-- migration_054: 이미 지난 휴가·출장도 취소(요청)할 수 있게
-- 예: 휴가를 냈지만 실제로는 출근한 경우 → 취소 요청 → 팀장이 승인하면 연차가 돌아온다.
-- 지난 휴가는 관리자 본인·자동 승인 대상이어도 승인자 승인을 받는다.

-- 취소 (신청한 본인). 지난 휴가도 취소할 수 있다 (승인자 승인 필요)
create or replace function public.cancel_absence(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.absence_requests; v_name text; v_admin boolean; v_auto text; v_noun text; v_past boolean;
begin
  select * into r from public.absence_requests where id = p_id for update;
  if r.id is null or r.user_id <> auth.uid() then raise exception '신청을 찾을 수 없어요'; end if;
  if r.status not in ('pending', 'approved') then raise exception '이미 처리된 신청이에요'; end if;
  if r.status = 'approved' and r.cancel_requested_at is not null then raise exception '이미 취소를 요청했어요'; end if;
  select name into v_name from public.profiles where id = r.user_id;
  v_noun := case when r.kind = 'trip' then '출장' else '휴가' end;

  if r.status = 'approved' then
    -- 승인받아야 하는 경우: 취소 요청만 남기고 승인자에게 알린다
    select is_admin into v_admin from public.members where user_id = r.user_id and team_id = r.team_id;
    select auto_approve into v_auto from public.teams where id = r.team_id;
    -- 이미 지난 휴가는 관리자·자동 승인이어도 승인자 승인을 받는다 (승인할 사람이 없으면 바로)
    v_past := coalesce(r.end_date, r.date) < (now() at time zone 'Asia/Seoul')::date;
    if exists (select 1 from private.absence_approvers(r.team_id, r.user_id))
       and (v_past or not (coalesce(v_admin, false)
            or v_auto = 'all' or (v_auto = 'trip' and r.kind = 'trip') or (v_auto = 'leave' and r.kind <> 'trip'))) then
      update public.absence_requests set cancel_requested_at = now() where id = p_id;
      insert into public.notices (user_id, kind, text, absence_id)
      select a, 'absence', coalesce(v_name, '') || '님이 ' || v_noun || ' 취소를 요청했어요: '
        || private.absence_label(r.kind, r.days, r.place) || ' (' || private.absence_when(r.date, r.end_date) || ')', p_id
      from private.absence_approvers(r.team_id, r.user_id) a;
      return;
    end if;
    if r.event_id is not null then
      delete from public.events where id = r.event_id; -- 트리거가 "취소"로 바꾸고 알린다
      return;
    end if;
  end if;
  update public.absence_requests set status = 'canceled' where id = p_id;
  update public.notices set read = true where absence_id = p_id;
  insert into public.notices (user_id, kind, text, absence_id)
  select a, 'absence', coalesce(v_name, '') || '님이 ' || v_noun || ' 신청을 취소했어요: '
    || private.absence_label(r.kind, r.days, r.place) || ' (' || private.absence_when(r.date, r.end_date) || ')', p_id
  from private.absence_approvers(r.team_id, r.user_id) a;
end $$;
revoke all on function public.cancel_absence(uuid) from public;
grant execute on function public.cancel_absence(uuid) to authenticated;
