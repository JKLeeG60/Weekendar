-- migration_051: 가상 팀원
-- 앱을 쓰지 않는 사람(로그인 불가)을 관리자가 팀원으로 추가하고,
-- 관리자·팀장이 그 사람의 일정(휴가·외근 포함)을 대신 넣고 고칠 수 있게 한다.

-- 1) 가상 팀원 표시
alter table public.profiles add column if not exists virtual boolean not null default false;

-- 2) 내가 이 사람의 일정을 대신 관리할 수 있는지 (가상 팀원 + 같은 팀의 관리자·팀장)
create or replace function private.can_manage_virtual(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    join public.members vm on vm.user_id = p.id
    join public.members me on me.team_id = vm.team_id and me.user_id = auth.uid()
    where p.id = u and p.virtual and (me.is_admin or me.role = 'leader')
  )
$$;
grant execute on function private.can_manage_virtual(uuid) to authenticated;

-- 3) 일정 쓰기: 본인 + 내가 관리하는 가상 팀원
drop policy if exists events_insert on public.events;
create policy events_insert on public.events for insert to authenticated
  with check (owner_id = auth.uid() or private.can_manage_virtual(owner_id));
drop policy if exists events_update on public.events;
create policy events_update on public.events for update to authenticated
  using (owner_id = auth.uid() or private.can_manage_virtual(owner_id))
  with check (owner_id = auth.uid() or private.can_manage_virtual(owner_id));
drop policy if exists events_delete on public.events;
create policy events_delete on public.events for delete to authenticated
  using (owner_id = auth.uid() or private.can_manage_virtual(owner_id));

-- 4) 가상 팀원의 일정은 항상 팀에 공유 (그래야 관리자·팀장이 보고 고칠 수 있다)
create or replace function private.virtual_event_shared() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.profiles where id = new.owner_id and virtual) then
    new.shared := true;
  end if;
  return new;
end $$;
drop trigger if exists events_virtual_shared on public.events;
create trigger events_virtual_shared before insert or update of shared, owner_id on public.events
  for each row execute function private.virtual_event_shared();

-- 5) 가상 팀원 추가 (관리자만). 로그인할 수 없는 계정을 만들어 지금 팀의 팀원으로 넣는다
create or replace function public.add_virtual_member(p_name text, p_title text) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare
  t uuid := public.my_team_id();
  v uuid := gen_random_uuid();
  n text := left(btrim(coalesce(p_name, '')), 40);
begin
  if t is null or not public.is_my_team_admin(t) then raise exception '관리자만 가상 팀원을 추가할 수 있어요'; end if;
  if n = '' then raise exception '이름을 입력해 주세요'; end if;
  insert into auth.users (instance_id, id, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
          '{"provider":"virtual"}'::jsonb, jsonb_build_object('name', n), now(), now());
  -- 프로필은 가입 트리거가 만든다. 이름을 확실히 넣고 가상 표시
  insert into public.profiles (id, name, virtual, current_team_id) values (v, n, true, t)
  on conflict (id) do update set name = excluded.name, virtual = true, current_team_id = t;
  insert into public.members (user_id, team_id, role, is_admin, title, sort)
  values (v, t, 'member', false, left(btrim(coalesce(p_title, '')), 20),
          coalesce((select max(sort) + 1 from public.members where team_id = t), 0));
  return v;
end $$;
revoke all on function public.add_virtual_member(text, text) from public;
grant execute on function public.add_virtual_member(text, text) to authenticated;

-- 6) 가상 팀원을 팀에서 빼면 (다른 팀에도 없을 때) 계정까지 지운다 → 일정도 함께 지워짐
create or replace function private.cleanup_virtual() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if exists (select 1 from public.profiles where id = old.user_id and virtual)
     and not exists (select 1 from public.members where user_id = old.user_id) then
    delete from auth.users where id = old.user_id;
  end if;
  return old;
end $$;
drop trigger if exists members_cleanup_virtual on public.members;
create trigger members_cleanup_virtual after delete on public.members
  for each row execute function private.cleanup_virtual();
