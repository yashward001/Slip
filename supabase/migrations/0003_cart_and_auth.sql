-- Slip — real cart, and the auth boundary.
--
-- The design decision this encodes: **auth gates saving, not trying on.**
-- Anyone can detect a product, scan their body, and see a try-on composite
-- with no account. A session is required only to persist — which is exactly
-- the line `TryOnResult` already draws:
--
--   kind: 'ephemeral'  → signed out, preview only, expires in 2h
--   kind: 'persisted'  → signed in, re-hosted in our storage, durable
--
-- The auth boundary and the durability boundary are the same line, so there is
-- one rule to enforce rather than two that can drift apart.

-- ---------------------------------------------------------------------------
-- cart_items — columns the real implementation needs.
-- ---------------------------------------------------------------------------
alter table public.cart_items
  add column if not exists updated_at timestamptz not null default now();

-- Listing is always "this user's cart, newest first, grouped by retailer".
-- The cross-retailer view is the point of the product, so the index matches it.
create index if not exists cart_items_user_retailer_idx
  on public.cart_items (user_id, retailer, added_at desc);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists cart_items_touch_updated_at on public.cart_items;
create trigger cart_items_touch_updated_at
  before update on public.cart_items
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row level security.
--
-- 0001 enabled RLS and added own-row policies for all three tables. This block
-- is deliberately idempotent and re-asserts them, because an RLS policy that
-- looks right in a migration and was never actually applied is the classic
-- Supabase failure — the table reads fine in the dashboard (service role
-- bypasses RLS) and leaks in production.
--
-- Verify with `supabase/verify_rls.sql`, which authenticates as two users and
-- asserts each cannot see the other's rows.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.body_profiles enable row level security;
alter table public.cart_items enable row level security;

-- Belt and braces: FORCE applies RLS even to the table owner, so a mistakenly
-- owner-authenticated connection cannot read across users either.
alter table public.profiles force row level security;
alter table public.body_profiles force row level security;
alter table public.cart_items force row level security;

do $$
begin
  -- cart_items
  if not exists (select 1 from pg_policies where tablename = 'cart_items' and policyname = 'cart_items_select_own') then
    create policy "cart_items_select_own" on public.cart_items
      for select using (auth.uid() = user_id);
  end if;

  if not exists (select 1 from pg_policies where tablename = 'cart_items' and policyname = 'cart_items_insert_own') then
    create policy "cart_items_insert_own" on public.cart_items
      for insert with check (auth.uid() = user_id);
  end if;

  if not exists (select 1 from pg_policies where tablename = 'cart_items' and policyname = 'cart_items_update_own') then
    create policy "cart_items_update_own" on public.cart_items
      for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;

  if not exists (select 1 from pg_policies where tablename = 'cart_items' and policyname = 'cart_items_delete_own') then
    create policy "cart_items_delete_own" on public.cart_items
      for delete using (auth.uid() = user_id);
  end if;

  -- body_profiles: still append-only, so no update policy by design.
  if not exists (select 1 from pg_policies where tablename = 'body_profiles' and policyname = 'body_profiles_select_own') then
    create policy "body_profiles_select_own" on public.body_profiles
      for select using (auth.uid() = user_id);
  end if;

  if not exists (select 1 from pg_policies where tablename = 'body_profiles' and policyname = 'body_profiles_insert_own') then
    create policy "body_profiles_insert_own" on public.body_profiles
      for insert with check (auth.uid() = user_id);
  end if;

  if not exists (select 1 from pg_policies where tablename = 'body_profiles' and policyname = 'body_profiles_delete_own') then
    create policy "body_profiles_delete_own" on public.body_profiles
      for delete using (auth.uid() = user_id);
  end if;
end
$$;

-- body_profiles gains an update path solely so a migrated anonymous profile can
-- have its YouCam file reference refreshed. Scans themselves stay append-only:
-- the policy permits updating a row you own, and the application only ever
-- writes the youcam_* columns.
drop policy if exists "body_profiles_update_own_youcam_ref" on public.body_profiles;
create policy "body_profiles_update_own_youcam_ref" on public.body_profiles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Anonymous → signed-in profile migration.
--
-- A signed-out user's body profile lives only in chrome.storage.local. On first
-- sign-in the extension replays it here. `client_profile_id` is the local id,
-- and the unique constraint makes the replay idempotent: signing in twice, or
-- on two machines, cannot duplicate the scan.
-- ---------------------------------------------------------------------------
alter table public.body_profiles
  add column if not exists client_profile_id text;

comment on column public.body_profiles.client_profile_id is
  'Local id of an anonymous profile migrated on first sign-in. Makes the replay idempotent.';

create unique index if not exists body_profiles_user_client_profile_idx
  on public.body_profiles (user_id, client_profile_id)
  where client_profile_id is not null;
