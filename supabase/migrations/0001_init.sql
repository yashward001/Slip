-- Slip — initial schema.
--
-- Three tables: who the user is, what their body is, and what they saved.
-- RLS is enabled on all three and every policy is scoped to auth.uid(), so a
-- leaked anon key exposes nothing. The backend's service-role key bypasses
-- these policies entirely — that is why authorization is enforced in the
-- route handlers as well, not only here.

-- ---------------------------------------------------------------------------
-- profiles — one row per auth user.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  -- The height anchor, cached here for convenience. body_profiles holds the
  -- value each scan was actually computed against.
  height_cm numeric(5, 1) check (height_cm > 50 and height_cm < 260),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.profiles.height_cm is
  'User-entered height. The only real-world measurement Slip has; scales all pose-derived values.';

-- ---------------------------------------------------------------------------
-- body_profiles — one row per body scan.
--
-- Append-only by intent: keeping past scans lets measurements be re-derived
-- when the fit math improves, without asking the user to re-photograph.
-- ---------------------------------------------------------------------------
create table if not exists public.body_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  height_cm numeric(5, 1) not null check (height_cm > 50 and height_cm < 260),
  -- 33 MediaPipe Pose landmarks: [{x, y, z, visibility}, ...]
  pose_landmarks jsonb not null,
  -- Output of deriveMeasurements(), all centimetres. Nullable because a scan
  -- can be stored before the fit engine has run over it.
  measurements jsonb,
  created_at timestamptz not null default now()
);

create index if not exists body_profiles_user_id_created_at_idx
  on public.body_profiles (user_id, created_at desc);

comment on table public.body_profiles is
  'Pose landmarks only — the source photo is never uploaded.';

-- ---------------------------------------------------------------------------
-- cart_items — the universal cart, shared across retailers and clients.
--
-- `product` is a full snapshot rather than a foreign key: the source listing
-- may be pulled or repriced, and the cart must still render what the user saw.
-- ---------------------------------------------------------------------------
create table if not exists public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Denormalised for filtering without unpacking the jsonb.
  retailer text not null,
  product_url text not null,
  -- Snapshot matching the shared `Product` type.
  product jsonb not null,
  selected_size text not null,
  -- Snapshot matching the shared `FitEstimate` type. Null when the user had no
  -- body profile at the time they saved.
  fit_estimate jsonb,
  -- Supabase Storage URL of the VTO result.
  try_on_image_url text,
  added_at timestamptz not null default now(),

  -- Saving the same product twice in the same size is a no-op, not a duplicate.
  unique (user_id, product_url, selected_size)
);

create index if not exists cart_items_user_id_added_at_idx
  on public.cart_items (user_id, added_at desc);

-- ---------------------------------------------------------------------------
-- Row level security.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.body_profiles enable row level security;
alter table public.cart_items enable row level security;

-- profiles: a user may only ever see and edit their own row.
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- body_profiles: no update policy — scans are append-only by design.
create policy "body_profiles_select_own" on public.body_profiles
  for select using (auth.uid() = user_id);

create policy "body_profiles_insert_own" on public.body_profiles
  for insert with check (auth.uid() = user_id);

create policy "body_profiles_delete_own" on public.body_profiles
  for delete using (auth.uid() = user_id);

-- cart_items: full CRUD, own rows only.
create policy "cart_items_select_own" on public.cart_items
  for select using (auth.uid() = user_id);

create policy "cart_items_insert_own" on public.cart_items
  for insert with check (auth.uid() = user_id);

create policy "cart_items_update_own" on public.cart_items
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "cart_items_delete_own" on public.cart_items
  for delete using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Create a profile row automatically on signup, so the FKs above always resolve.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
