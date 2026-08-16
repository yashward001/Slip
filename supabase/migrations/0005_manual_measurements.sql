-- Allow a body profile that was typed in rather than scanned.
--
-- Camera access cannot be granted inside a Chrome side panel: the permission
-- prompt has nowhere to render, so getUserMedia never settles. That left the
-- panel with no way to onboard at all. Typing four tape-measure numbers needs
-- no permission and works anywhere.
--
-- It is also better data. The scan estimates chest, waist and hip by modelling
-- a body cross-section as an ellipse from landmark widths — a real tape around
-- a real chest beats that, which is why `relies_on_estimated_circumference`
-- exists as a caveat on scanned profiles and does not apply to these.

alter table public.body_profiles
  alter column pose_landmarks drop not null,
  alter column pose_world_landmarks drop not null;

alter table public.body_profiles
  add column source text not null default 'scan'
    check (source in ('scan', 'manual'));

comment on column public.body_profiles.source is
  'How the measurements were obtained. ''scan'' derives them from pose landmarks; '
  '''manual'' means the user entered them and the landmark columns are null.';

-- A scanned profile must still carry the landmarks it claims to be derived
-- from. Without this, dropping the NOT NULLs above would silently permit a
-- scan row with no pose, which nothing downstream could re-derive from.
alter table public.body_profiles
  add constraint body_profiles_scan_has_landmarks
  check (
    source <> 'scan'
    or (pose_landmarks is not null and pose_world_landmarks is not null)
  );
