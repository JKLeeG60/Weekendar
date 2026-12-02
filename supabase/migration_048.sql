-- migration_048: 내 프로필 (사무실 전화 · 휴대전화 · 사무실 위치 · 프로필 사진)
-- · profiles 에 칸 4개 추가 (이름은 원래 있던 칸을 그대로 씁니다)
--   연락처는 profiles_select 정책 덕분에 본인과 같은 팀원에게만 보입니다.
-- · 프로필 사진은 avatars 저장소에 올립니다 (본인 폴더에만 올리기·바꾸기·지우기 가능, 사진은 1MB 이하 JPEG).
-- Supabase SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.profiles add column if not exists office_phone text not null default '';
alter table public.profiles add column if not exists mobile_phone text not null default '';
alter table public.profiles add column if not exists office_location text not null default '';
alter table public.profiles add column if not exists photo_url text;

-- 너무 긴 글자를 막는다
alter table public.profiles drop constraint if exists profiles_contact_len;
alter table public.profiles add constraint profiles_contact_len
  check (char_length(office_phone) <= 30 and char_length(mobile_phone) <= 30 and char_length(office_location) <= 60);

-- 프로필 사진 저장소 (주소를 아는 사람만 볼 수 있는 공개 저장소, 올리기는 본인 폴더만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
