-- Persist the try-on portrait, so a photo added once survives a restart.
--
-- Until now the portrait existed only as `tryOnPortraitBytes` on the in-memory
-- profile. It was uploaded to YouCam on the first try-on and exchanged for a
-- `file_id`, which IS persisted — so the gap only showed between adding a
-- photo and running the first try-on, and after every backend restart. In that
-- window `/vto` answers 409 "no stored try-on portrait", and the user is asked
-- to redo something they already did.
--
-- That window stops being an edge case now that photos are added separately
-- from measurements, and later than them.
--
-- The bytes go to the same bucket as try-on results, under the same
-- user-scoped path prefix its RLS policy already matches on.

alter table public.body_profiles
  add column portrait_path text,
  add column portrait_content_type text;

comment on column public.body_profiles.portrait_path is
  'Object path in the try-on bucket holding the upper-body portrait used as the '
  'try-on subject. Null until the user adds a photo. The full-body scan photo is '
  'never stored anywhere — it produces landmarks and is discarded in the browser.';

comment on column public.body_profiles.portrait_content_type is
  'MIME type of portrait_path, needed when re-uploading to YouCam after the '
  '30-day file_id lapses.';

-- A path without its content type cannot be re-uploaded correctly, and a
-- content type without a path describes nothing. They are set together.
alter table public.body_profiles
  add constraint body_profiles_portrait_complete
  check ((portrait_path is null) = (portrait_content_type is null));
