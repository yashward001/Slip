-- Slip — RLS enforcement check.
--
-- Run this against a real database. It authenticates as two users in turn and
-- asserts each cannot see the other's rows.
--
--   psql "$DATABASE_URL" -f supabase/verify_rls.sql
--
-- Why this exists as a script rather than only as policy definitions: a policy
-- that is written but never applied looks completely correct in the dashboard,
-- because the service role bypasses RLS. The leak only appears in production,
-- under a real user's anon-key session. The only way to know is to assume a
-- user's identity and try to read across the boundary.
--
-- `set local role authenticated` + `set local request.jwt.claims` is how
-- Supabase's own PostgREST establishes `auth.uid()`, so this exercises the
-- exact code path a signed-in client takes.

begin;

-- Two throwaway users.
do $$
declare
  user_a uuid := '00000000-0000-4000-8000-00000000000a';
  user_b uuid := '00000000-0000-4000-8000-00000000000b';
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (user_a, 'rls-a@example.test', '{"full_name":"RLS A"}'::jsonb),
         (user_b, 'rls-b@example.test', '{"full_name":"RLS B"}'::jsonb)
  on conflict (id) do nothing;

  -- handle_new_user() normally creates these; insert directly in case the
  -- trigger is absent on this database.
  insert into public.profiles (id, display_name)
  values (user_a, 'RLS A'), (user_b, 'RLS B')
  on conflict (id) do nothing;

  insert into public.cart_items (user_id, retailer, product_url, product, selected_size)
  values
    (user_a, 'zara', 'https://www.zara.com/a', '{"title":"A item"}'::jsonb, 'M'),
    (user_b, 'hm',   'https://www2.hm.com/b',  '{"title":"B item"}'::jsonb, 'L')
  on conflict do nothing;
end
$$;

-- --- As user A -------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000a","role":"authenticated"}';

do $$
declare
  visible int;
  foreign_rows int;
begin
  select count(*) into visible from public.cart_items;
  select count(*) into foreign_rows
    from public.cart_items
    where user_id = '00000000-0000-4000-8000-00000000000b';

  assert visible = 1,
    format('User A should see exactly their own 1 cart item, saw %s', visible);
  assert foreign_rows = 0,
    format('LEAK: user A can see %s of user B''s cart rows', foreign_rows);

  raise notice 'OK  user A sees % row(s), none of user B''s', visible;
end
$$;

-- Writing to someone else's account must fail the WITH CHECK clause.
do $$
begin
  begin
    insert into public.cart_items (user_id, retailer, product_url, product, selected_size)
    values ('00000000-0000-4000-8000-00000000000b', 'zara', 'https://x', '{}'::jsonb, 'S');
    raise exception 'LEAK: user A inserted a row owned by user B';
  exception
    when insufficient_privilege then
      raise notice 'OK  user A cannot insert rows owned by user B';
  end;
end
$$;

-- Updating another user's row must affect zero rows, not error silently.
do $$
declare
  touched int;
begin
  update public.cart_items
     set selected_size = 'XXL'
   where user_id = '00000000-0000-4000-8000-00000000000b';
  get diagnostics touched = row_count;

  assert touched = 0, format('LEAK: user A updated %s of user B''s rows', touched);
  raise notice 'OK  user A cannot update user B''s rows';
end
$$;

reset role;

-- --- As user B, symmetric --------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-00000000000b","role":"authenticated"}';

do $$
declare
  visible int;
begin
  select count(*) into visible from public.cart_items;
  assert visible = 1, format('User B should see exactly 1 row, saw %s', visible);
  raise notice 'OK  user B sees % row(s), none of user A''s', visible;
end
$$;

-- body_profiles must be isolated the same way. This one matters more than the
-- cart: it holds pose landmarks.
do $$
declare
  visible int;
begin
  select count(*) into visible from public.body_profiles;
  assert visible = 0, format('LEAK: user B can see %s body profiles', visible);
  raise notice 'OK  user B sees no body profiles belonging to anyone else';
end
$$;

reset role;

-- Leaves no trace.
rollback;
