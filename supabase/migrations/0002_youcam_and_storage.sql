-- Slip — YouCam file references, world landmarks, and try-on result storage.
--
-- Three changes, each forced by a documented vendor constraint:
--
--   1. Uploaded person images get a `file_id` valid for 30 days. Persisting it
--      turns every try-on after the first into a single POST with no upload.
--   2. Measurements are derived from *world* landmarks (metric, aspect-correct),
--      not the normalised ones — see deriveMeasurements. Both are stored.
--   3. Try-on result URLs expire 2 hours after the task completes, so results
--      must be re-hosted in our own storage before anything references them.

-- ---------------------------------------------------------------------------
-- body_profiles — YouCam file reference + world landmarks
-- ---------------------------------------------------------------------------
alter table public.body_profiles
  add column if not exists pose_world_landmarks jsonb,
  add column if not exists youcam_file_id text,
  add column if not exists youcam_file_expires_at timestamptz;

comment on column public.body_profiles.pose_world_landmarks is
  'MediaPipe world landmarks (metres, hip-centred). Aspect-correct, so this — not pose_landmarks — is what measurements are derived from.';

comment on column public.body_profiles.youcam_file_id is
  'YouCam file id for the uploaded try-on portrait. Valid 30 days; re-upload once expired.';

-- Finding profiles whose YouCam upload is about to lapse, so it can be refreshed
-- before a user hits a failed try-on.
create index if not exists body_profiles_youcam_expiry_idx
  on public.body_profiles (youcam_file_expires_at)
  where youcam_file_id is not null;

-- ---------------------------------------------------------------------------
-- cart_items — make the durability rule explicit at the database level.
--
-- The application already refuses to write a YouCam URL here: TryOnResult's
-- 'persisted' variant is the only shape AddCartItemRequest accepts. This
-- constraint is the backstop for anything that bypasses the API — a migration,
-- a psql session, a future service.
-- ---------------------------------------------------------------------------
alter table public.cart_items
  drop constraint if exists cart_items_try_on_image_url_not_vendor;

alter table public.cart_items
  add constraint cart_items_try_on_image_url_not_vendor
  check (
    try_on_image_url is null
    or try_on_image_url not like '%makeupar.com%'
  );

comment on constraint cart_items_try_on_image_url_not_vendor on public.cart_items is
  'YouCam result URLs expire after 2 hours. Only re-hosted URLs may be stored here.';

-- ---------------------------------------------------------------------------
-- Storage bucket for re-hosted try-on results.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('try-on-results', 'try-on-results', true)
on conflict (id) do nothing;

-- Objects are keyed `{user_id}/{uuid}.jpg`, so the first path segment is the
-- owner and every policy below matches on it.
create policy "try_on_results_insert_own"
  on storage.objects for insert
  with check (
    bucket_id = 'try-on-results'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "try_on_results_select_own"
  on storage.objects for select
  using (
    bucket_id = 'try-on-results'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "try_on_results_delete_own"
  on storage.objects for delete
  using (
    bucket_id = 'try-on-results'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
