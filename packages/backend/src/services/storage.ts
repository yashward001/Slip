import type { TryOnResult } from '@slip/shared';
import { env, hasStorageCredentials } from '../env.js';
import { getSupabase } from '../db/supabase.js';
import { YOUCAM_LIMITS, downloadResult } from './youcam.js';

/**
 * Re-hosting try-on results.
 *
 * YouCam's result URLs expire two hours after the task completes. That is fine
 * for a preview the user looks at once, and fatal for anything we keep: a cart
 * item holding a YouCam URL writes successfully, looks correct in the demo,
 * and renders as a broken image by the time anyone reopens it. Silent data
 * corruption with a two-hour fuse.
 *
 * So this module is where durability is established, and `TryOnResult`'s two
 * variants encode the outcome:
 *
 *   - storage configured   → download, re-host, return `kind: 'persisted'`
 *   - storage unconfigured → return `kind: 'ephemeral'` with the raw URL and
 *                            its expiry, and let the caller decide
 *
 * The type is what enforces the rule downstream: `AddCartItemRequest` accepts
 * only `'persisted'`, so the cart cannot be handed an expiring URL even by
 * mistake. The preview path accepts either and keeps working without Supabase.
 */

/** True when Supabase Storage is configured well enough to persist results. */
export function isConfigured(): boolean {
  return hasStorageCredentials;
}

/**
 * Move a YouCam result into our own storage.
 *
 * Downloads immediately rather than deferring — every second between task
 * completion and download is spent against a two-hour clock.
 *
 * @returns A `'persisted'` result, or an `'ephemeral'` one when storage is not
 *   configured. Never throws for the unconfigured case: previews must survive
 *   a half-configured environment, and the cart is protected by the type.
 */
export async function persistTryOnResult(
  youcamResultUrl: string,
  userId: string,
): Promise<TryOnResult> {
  if (!isConfigured()) {
    return {
      kind: 'ephemeral',
      url: youcamResultUrl,
      expiresAt: new Date(Date.now() + YOUCAM_LIMITS.RESULT_URL_TTL_MS).toISOString(),
      reason: 'storage_not_configured',
    };
  }

  const { bytes, contentType } = await downloadResult(youcamResultUrl);

  const extension = contentType.includes('png') ? 'png' : 'jpg';
  // Path is user-scoped so the bucket's RLS policy can match on the prefix.
  const objectPath = `${userId}/${crypto.randomUUID()}.${extension}`;

  const { error } = await getSupabase()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .upload(objectPath, bytes, { contentType, upsert: false });

  if (error) {
    throw new Error(`Failed to store try-on result: ${error.message}`);
  }

  const { data } = getSupabase().storage.from(env.SUPABASE_STORAGE_BUCKET).getPublicUrl(objectPath);

  return { kind: 'persisted', url: data.publicUrl };
}

/**
 * Store the user's try-on portrait.
 *
 * Kept in our own bucket rather than only as a YouCam `file_id`, because that
 * id lapses after 30 days and cannot be renewed without the original bytes.
 * Holding the photo means a lapsed file is a re-upload we can do silently,
 * instead of asking the user for a photo they already gave us.
 *
 * Overwrites deliberately: one active portrait per profile, so replacing it is
 * the whole operation and leaving orphans behind would be the bug.
 */
export async function persistPortrait(
  bytes: ArrayBuffer,
  contentType: string,
  userId: string,
  profileId: string,
): Promise<{ path: string; contentType: string }> {
  if (!isConfigured()) {
    throw new Error('Supabase Storage is not configured, so a portrait cannot be saved.');
  }

  const extension = contentType.includes('png') ? 'png' : 'jpg';
  // Same user-scoped prefix the bucket's RLS policy already matches on.
  const objectPath = `${userId}/portrait-${profileId}.${extension}`;

  const { error } = await getSupabase()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .upload(objectPath, bytes, { contentType, upsert: true });

  if (error) throw new Error(`Failed to store portrait: ${error.message}`);

  return { path: objectPath, contentType };
}

/** Read a stored portrait back, for re-upload after a YouCam file id lapses. */
export async function loadPortrait(path: string): Promise<ArrayBuffer | null> {
  if (!isConfigured()) return null;

  const { data, error } = await getSupabase()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .download(path);

  if (error || !data) return null;
  return data.arrayBuffer();
}

/** Public URL for a stored object, so the panel can show the photo back. */
export function publicUrl(objectPath: string): string | null {
  if (!isConfigured()) return null;
  const { data } = getSupabase().storage.from(env.SUPABASE_STORAGE_BUCKET).getPublicUrl(objectPath);
  return data.publicUrl;
}
