-- migration_053: 승인된 휴가·출장 취소는 팀장(승인자) 승인을 받는다
-- 팀원이 취소를 누르면 "취소 요청" 상태가 되고(휴가는 그대로 유지), 승인되면 일정이 지워지고 연차가 돌아온다.
-- 관리자 본인 · 자동 승인 대상 · 승인할 사람이 없으면 예전처럼 바로 취소.

alter table public.absence_requests add column if not exists cancel_requested_at timestamptz;

-- 취소 (신청한 본인)
create or replace function public.cancel_absence(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.absence_requests; v_name text; v_admin boolean; v_auto text; v_noun text;
begin
  select * into r from public.absence_requests where id = p_id for update;
  if r.id is null or r.user_id <> auth.uid() then raise exception '신청을 찾을 수 없어요'; end if;
  if r.status not in ('pending', 'approved') then raise exception '이미 처리된 신청이에요'; end if;
  if r.status = 'approved' and coalesce(r.end_date, r.date) < (now() at time zone 'Asia/Seoul')::date then raise exception '지난 기간은 취소할 수 없어요'; end if;
  if r.status = 'approved' and r.cancel_requested_at is not null then raise exception '이미 취소를 요청했어요'; end if;
  select name into v_name from public.profiles where id = r.user_id;
  v_noun := case when r.kind = 'trip' then '출장' else '휴가' end;

  if r.status = 'approved' then
    -- 승인받아야 하는 경우: 취소 요청만 남기고 승인자에게 알린다
    select is_admin into v_admin from public.members where user_id = r.user_id and team_id = r.team_id;
    select auto_approve into v_auto from public.teams where id = r.team_id;
    if not (coalesce(v_admin, false)
            or v_auto = 'all' or (v_auto = 'trip' and r.kind = 'trip') or (v_auto = 'leave' and r.kind <> 'trip')
            or not exists (select 1 from private.absence_approvers(r.team_id, r.user_id))) then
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

-- 승인·반려 (팀장·관리자): 새 신청 또는 취소 요청
create or replace function public.decide_absence(p_id uuid, p_ok boolean, p_reason text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.absence_requests; v_noun text; v_txt text;
begin
  select * into r from public.absence_requests where id = p_id for update;
  if r.id is null or not (r.status = 'pending' or (r.status = 'approved' and r.cancel_requested_at is not null)) then
    raise exception '이미 처리된 신청이에요';
  end if;
  if auth.uid() not in (select private.absence_approvers(r.team_id, r.user_id)) then raise exception '승인 권한이 없어요'; end if;
  v_noun := case when r.kind = 'trip' then '출장' else '휴가' end;
  v_txt := private.absence_label(r.kind, r.days, r.place) || ' (' || private.absence_when(r.date, r.end_date) || ')';

  if r.status = 'approved' then
    -- 취소 요청 처리
    if p_ok then
      -- 먼저 "취소"로 바꿔 두면 일정 삭제 트리거가 따로 알리지 않는다
      update public.absence_requests set status = 'canceled', cancel_requested_at = null, decided_by = auth.uid(), decided_at = now() where id = p_id;
      if r.event_id is not null then delete from public.events where id = r.event_id; end if;
      insert into public.notices (user_id, kind, text, absence_id) values (r.user_id, 'absence', v_noun || ' 취소가 승인됐어요: ' || v_txt, p_id);
    else
      update public.absence_requests set cancel_requested_at = null where id = p_id;
      insert into public.notices (user_id, kind, text, absence_id)
      values (r.user_id, 'absence', v_noun || ' 취소 요청이 반려됐어요: ' || v_txt || case when coalesce(trim(p_reason), '') <> '' then ' 사유: ' || trim(p_reason) else '' end, p_id);
    end if;
  elsif p_ok then
    perform private.absence_apply(p_id, auth.uid(), false);
    insert into public.notices (user_id, kind, text, absence_id) values (r.user_id, 'absence', v_noun || ' 신청이 승인됐어요: ' || v_txt, p_id);
  else
    update public.absence_requests set status = 'rejected', reject_reason = coalesce(trim(p_reason), ''), decided_by = auth.uid(), decided_at = now() where id = p_id;
    insert into public.notices (user_id, kind, text, absence_id)
    values (r.user_id, 'absence', v_noun || ' 신청이 반려됐어요: ' || v_txt || case when coalesce(trim(p_reason), '') <> '' then ' 사유: ' || trim(p_reason) else '' end, p_id);
  end if;
  -- 다른 승인자에게 간 알림은 읽음으로
  update public.notices set read = true where absence_id = p_id and user_id <> r.user_id;
end $$;
revoke all on function public.decide_absence(uuid, boolean, text) from public;
grant execute on function public.decide_absence(uuid, boolean, text) to authenticated;
