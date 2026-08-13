-- Slip — fix the try-on URL constraint, which guarded the wrong domain.
--
-- ## The bug
--
-- Migration 0002 added:
--
--   check (try_on_image_url is null or try_on_image_url not like '%makeupar.com%')
--
-- `makeupar.com` is YouCam's **API** host. Its **results** are served from
-- presigned S3 URLs on a completely different domain:
--
--   https://yce-us.s3-accelerate.amazonaws.com/ttl30/.../x.jpg?X-Amz-Signature=...
--
-- So the constraint never once matched a real expiring URL. It was written
-- before any live result had been observed and was not revised afterwards.
--
-- The type (`Extract<TryOnResult, {kind:'persisted'}>`) and the runtime check
-- in `routes/cart.ts` both held, so nothing leaked through the API. But the
-- database backstop — the layer that exists precisely to catch whatever
-- bypasses the API — was a no-op.
--
-- ## The fix
--
-- Whitelist instead of blacklist. Enumerating vendor domains is a losing game:
-- it needs updating whenever a vendor changes CDN, and the failure mode is
-- silent. Requiring the URL to be one of ours inverts that — anything
-- unrecognised is rejected loudly, whether or not we anticipated it.
--
-- Every Supabase Storage public URL contains `/storage/v1/object/`, so this is
-- environment-agnostic and does not hardcode a project ref.
--
-- The `X-Amz-` clause is a second belt: presigned URLs carry that parameter
-- regardless of host, so it catches expiring links even if one somehow lands
-- on a path that looks like ours.
--
-- If a CDN is ever put in front of storage, this constraint must be widened
-- deliberately in a migration — a rejected write is a loud failure, which is
-- the right way round for a rule whose violation otherwise shows up weeks
-- later as broken images.

alter table public.cart_items
  drop constraint if exists cart_items_try_on_image_url_not_vendor;

alter table public.cart_items
  add constraint cart_items_try_on_image_url_is_ours
  check (
    try_on_image_url is null
    or (
      try_on_image_url like '%/storage/v1/object/%'
      and try_on_image_url not like '%X-Amz-%'
    )
  );

comment on constraint cart_items_try_on_image_url_is_ours on public.cart_items is
  'Only re-hosted URLs in our own storage may be stored. Vendor result URLs expire (YouCam: 2 hours), which would rot every saved item into a broken image.';
