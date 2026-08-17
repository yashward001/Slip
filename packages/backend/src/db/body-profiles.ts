import type { BodyProfile } from '@slip/shared';
import type { PersonFileRef } from '../services/youcam.js';
import { hasSupabaseCredentials } from '../env.js';
import { getSupabase, withRetry } from './supabase.js';
import { isConfigured as hasStorage, loadPortrait, persistPortrait } from '../services/storage.js';

/**
 * Body profile persistence.
 *
 * Falls back to an in-memory store when Supabase is unconfigured, so the whole
 * scan → fit → try-on path is demoable before any database exists. The
 * fallback is scoped to profiles specifically; the cart deliberately has no
 * such fallback, because a cart that silently forgets is worse than one that
 * refuses to save.
 */

/** A profile plus the portrait bytes we hold for YouCam upload. */
export interface StoredBodyProfile extends BodyProfile {
  /** Set when this row came from a migrated anonymous scan. */
  clientProfileId?: string | null;
  /**
   * The upper-body portrait, retained only until it has been uploaded to
   * YouCam and exchanged for a `file_id`. Not the full-body scan photo —
   * that one produces landmarks and is discarded immediately.
   */
  tryOnPortraitBytes?: ArrayBuffer;
  tryOnPortraitContentType?: string;
  /** Object path in the try-on bucket, once the portrait has been persisted. */
  portraitPath?: string | null;
}

/**
 * Owner id for a scan taken before sign-in.
 *
 * Not a UUID, and deliberately so — it must never reach Postgres, where
 * `user_id` is a uuid with a foreign key to `profiles`. An anonymous scan
 * lives in this process's memory and the extension's `chrome.storage.local`,
 * and is replayed into the database only once there is a real account to own
 * it. See `migrateLocalProfile`.
 */
export const ANONYMOUS_USER_ID = 'anonymous';

export function isAnonymous(userId: string): boolean {
  return userId === ANONYMOUS_USER_ID;
}

const memory = new Map<string, StoredBodyProfile>();

export async function saveBodyProfile(
  profile: StoredBodyProfile,
  clientProfileId?: string,
): Promise<StoredBodyProfile> {
  if (clientProfileId) profile.clientProfileId = clientProfileId;
  memory.set(profile.id, profile);

  // A signed-out scan stays in memory. Writing it would fail the uuid cast on
  // user_id anyway, but the reason it must not be written is the design one:
  // there is no account to own it yet.
  if (hasSupabaseCredentials && !isAnonymous(profile.userId)) {
    /**
     * Persist the photo before the row that points at it.
     *
     * The bytes previously lived only in this process. They were exchanged for
     * a YouCam file id on the first try-on, so the loss only showed in the gap
     * between adding a photo and using it — and after every restart, where the
     * user is asked for a photo they already gave.
     */
    if (profile.tryOnPortraitBytes && !profile.portraitPath && hasStorage()) {
      const stored = await persistPortrait(
        profile.tryOnPortraitBytes,
        profile.tryOnPortraitContentType ?? 'image/jpeg',
        profile.userId,
        profile.id,
      );
      profile.portraitPath = stored.path;
      profile.hasPortrait = true;
    }

    const { error } = await withRetry(
      () =>
        getSupabase()
          .from('body_profiles')
          .upsert({
            id: profile.id,
            user_id: profile.userId,
            height_cm: profile.heightCm,
            pose_landmarks: profile.poseLandmarks,
            pose_world_landmarks: profile.poseWorldLandmarks,
            source: profile.source,
            portrait_path: profile.portraitPath ?? null,
            portrait_content_type: profile.portraitPath
              ? (profile.tryOnPortraitContentType ?? 'image/jpeg')
              : null,
            measurements: profile.measurements,
            youcam_file_id: profile.youcamFileId,
            youcam_file_expires_at: profile.youcamFileExpiresAt,
            // The idempotency key for anonymous-profile migration. Omitting it left
            // the column null, which quietly disabled the unique index that stops a
            // replayed scan from being inserted twice.
            client_profile_id: profile.clientProfileId ?? null,
          }),
      'save body profile',
    );

    if (error) throw new Error(`Failed to save body profile: ${error.message}`);
  }

  return profile;
}

export async function getBodyProfile(id: string): Promise<StoredBodyProfile | null> {
  // Memory first: it is the only place the portrait bytes live.
  const cached = memory.get(id);
  if (cached) return cached;

  if (!hasSupabaseCredentials) return null;

  const { data, error } = await getSupabase()
    .from('body_profiles')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) throw new Error(`Failed to load body profile: ${error.message}`);
  if (!data) return null;

  return {
    id: data.id,
    userId: data.user_id,
    heightCm: Number(data.height_cm),
    poseLandmarks: data.pose_landmarks,
    poseWorldLandmarks: data.pose_world_landmarks,
    // Rows written before 0005 predate the column and are all scans.
    source: data.source ?? 'scan',
    portraitPath: data.portrait_path ?? null,
    hasPortrait: Boolean(data.portrait_path),
    ...(data.portrait_content_type ? { tryOnPortraitContentType: data.portrait_content_type } : {}),
    measurements: data.measurements,
    youcamFileId: data.youcam_file_id,
    youcamFileExpiresAt: data.youcam_file_expires_at,
    clientProfileId: data.client_profile_id ?? null,
    createdAt: data.created_at,
  };
}

/** Record a fresh YouCam file reference after an upload. */
export async function saveYouCamFileRef(profileId: string, ref: PersonFileRef): Promise<void> {
  const cached = memory.get(profileId);
  if (cached) {
    cached.youcamFileId = ref.fileId;
    cached.youcamFileExpiresAt = ref.expiresAt;
  }

  // Same rule as saveBodyProfile: an anonymous profile has no database row to
  // update, and its file reference lives alongside it in memory.
  if (hasSupabaseCredentials && cached && !isAnonymous(cached.userId)) {
    const { error } = await getSupabase()
      .from('body_profiles')
      .update({ youcam_file_id: ref.fileId, youcam_file_expires_at: ref.expiresAt })
      .eq('id', profileId);

    if (error) throw new Error(`Failed to save YouCam file ref: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Anonymous → signed-in migration
// ---------------------------------------------------------------------------

export interface MigrateInput {
  userId: string;
  /** The local profile's id. The idempotency key. */
  clientProfileId: string;
  heightCm: number;
  poseLandmarks: BodyProfile['poseLandmarks'];
  poseWorldLandmarks: BodyProfile['poseWorldLandmarks'];
  measurements: BodyProfile['measurements'];
  /**
   * Carried through the migration rather than assumed.
   *
   * A signed-out manual profile replayed into an account is still manual, and
   * defaulting to 'scan' here would re-attach the estimated-circumference
   * caveat to measurements that were taped.
   */
  source: BodyProfile['source'];
  tryOnPortraitBytes?: ArrayBuffer;
  tryOnPortraitContentType?: string;
}

/**
 * Decide what a migration should do, given what is already stored.
 *
 * Pure, and separated from the I/O on purpose: this is the logic that can
 * silently lose a user's only body scan, and it is worth being able to test
 * without a database. The three cases are:
 *
 *   - nothing stored              → insert
 *   - this exact scan stored      → no-op, return the existing row
 *   - a *different* scan stored   → still a no-op
 *
 * The last case is the subtle one. Arriving with a local scan when the account
 * already has one means the user scanned on another machine, or scanned again
 * before signing in. Overwriting would discard a scan they may have taken more
 * carefully; the account's own scan wins, and the local copy is simply dropped.
 */
export type MigrationPlan =
  | { action: 'insert' }
  | { action: 'already_migrated'; existingId: string }
  | { action: 'account_already_has_profile'; existingId: string };

export function planMigration(
  existing: Array<{ id: string; clientProfileId: string | null }>,
  clientProfileId: string,
): MigrationPlan {
  const sameScan = existing.find((row) => row.clientProfileId === clientProfileId);
  if (sameScan) return { action: 'already_migrated', existingId: sameScan.id };

  const anyProfile = existing[0];
  if (anyProfile) {
    return { action: 'account_already_has_profile', existingId: anyProfile.id };
  }

  return { action: 'insert' };
}

/**
 * Replay a signed-out profile into the account.
 *
 * @returns `created: false` when the scan was already there, so the caller can
 *   answer 200 rather than 201 without having to re-query.
 */
export async function migrateLocalProfile(
  input: MigrateInput,
): Promise<{ profile: BodyProfile; created: boolean }> {
  const existing = await listProfilesForUser(input.userId);
  const plan = planMigration(existing, input.clientProfileId);

  if (plan.action !== 'insert') {
    const profile = await getBodyProfile(plan.existingId);
    if (profile) {
      // Carry the portrait bytes over even on a no-op: the stored row may
      // predate having one, and without it the first try-on cannot upload.
      if (input.tryOnPortraitBytes && !profile.tryOnPortraitBytes) {
        profile.tryOnPortraitBytes = input.tryOnPortraitBytes;
        profile.tryOnPortraitContentType = input.tryOnPortraitContentType;
        memory.set(profile.id, profile);
      }
      return { profile, created: false };
    }
  }

  const profile = await saveBodyProfile(
    {
      id: crypto.randomUUID(),
      userId: input.userId,
      heightCm: input.heightCm,
      poseLandmarks: input.poseLandmarks,
      poseWorldLandmarks: input.poseWorldLandmarks,
      measurements: input.measurements,
      source: input.source,
      hasPortrait: Boolean(input.tryOnPortraitBytes),
      youcamFileId: null,
      youcamFileExpiresAt: null,
      createdAt: new Date().toISOString(),
      ...(input.tryOnPortraitBytes
        ? {
            tryOnPortraitBytes: input.tryOnPortraitBytes,
            tryOnPortraitContentType: input.tryOnPortraitContentType,
          }
        : {}),
    },
    input.clientProfileId,
  );

  return { profile, created: true };
}

/** Every profile belonging to a user, newest first. */
async function listProfilesForUser(
  userId: string,
): Promise<Array<{ id: string; clientProfileId: string | null }>> {
  if (!hasSupabaseCredentials || isAnonymous(userId)) {
    return [...memory.values()]
      .filter((profile) => profile.userId === userId)
      .map((profile) => ({ id: profile.id, clientProfileId: profile.clientProfileId ?? null }));
  }

  const { data, error } = await getSupabase()
    .from('body_profiles')
    .select('id, client_profile_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(`Failed to list body profiles: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    clientProfileId: (row.client_profile_id as string | null) ?? null,
  }));
}

/**
 * Verify the schema matches what this build writes.
 *
 * Migration 0005 added `body_profiles.source`. Every insert now sets it, so a
 * database still on 0004 does not degrade — it fails outright, and it fails on
 * the *scan* path that was working a moment ago, mid-flow, as a 500 with a
 * Postgres error string.
 *
 * That is exactly the shape of failure this project keeps getting bitten by:
 * knowable at startup, discovered at the worst moment instead. So check it at
 * startup and say which migration to run.
 */
export async function assertSchemaCurrent(): Promise<void> {
  if (!hasSupabaseCredentials) return;

  const { error } = await getSupabase()
    .from('body_profiles')
    .select('source, portrait_path, portrait_content_type')
    .limit(1);
  if (!error) return;

  const missing = /column .*\.?(\w+).* does not exist/i.exec(error.message)?.[1];
  const migration =
    missing === 'source'
      ? '0005_manual_measurements.sql'
      : missing?.startsWith('portrait')
        ? '0006_portrait_storage.sql'
        : null;

  if (migration) {
    console.error(
      `\x1b[31m[schema] FATAL: body_profiles.${missing} is missing.\x1b[0m\n` +
        `\nApply supabase/migrations/${migration} — paste it into the Supabase SQL\n` +
        'editor, or run `supabase db push`.\n' +
        '\nWithout it body profile writes fail, including the camera scan.\n',
    );
    process.exit(1);
  }

  console.warn(`\x1b[33m[schema] Could not verify body_profiles: ${error.message}\x1b[0m`);
}

/**
 * Attach or replace the try-on portrait on an existing profile.
 *
 * Separate from profile creation because photos are now added later than
 * measurements: onboarding asks for numbers, which need no permission, and the
 * photo comes whenever the user is ready to try something on.
 *
 * Clears the YouCam file reference. That id points at the *previous* photo,
 * and YouCam would happily keep rendering garments onto it — a silent wrong
 * result, which is worse than an obvious failure.
 */
export async function attachPortrait(
  profileId: string,
  bytes: ArrayBuffer,
  contentType: string,
): Promise<StoredBodyProfile | null> {
  const profile = await getBodyProfile(profileId);
  if (!profile) return null;

  profile.tryOnPortraitBytes = bytes;
  profile.tryOnPortraitContentType = contentType;
  profile.youcamFileId = null;
  profile.youcamFileExpiresAt = null;
  profile.hasPortrait = true;

  if (hasSupabaseCredentials && !isAnonymous(profile.userId) && hasStorage()) {
    const stored = await persistPortrait(bytes, contentType, profile.userId, profile.id);
    profile.portraitPath = stored.path;

    const { error } = await getSupabase()
      .from('body_profiles')
      .update({
        portrait_path: stored.path,
        portrait_content_type: contentType,
        youcam_file_id: null,
        youcam_file_expires_at: null,
      })
      .eq('id', profileId);

    if (error) throw new Error(`Failed to attach portrait: ${error.message}`);
  }

  memory.set(profile.id, profile);
  return profile;
}

/**
 * The portrait bytes, from memory or from storage.
 *
 * A profile read back after a restart has no bytes in memory, only the path
 * written when the photo was added. Without this the try-on answers 409 and
 * asks for a photo the user already supplied.
 */
export async function portraitBytes(profile: StoredBodyProfile): Promise<ArrayBuffer | null> {
  if (profile.tryOnPortraitBytes) return profile.tryOnPortraitBytes;
  if (!profile.portraitPath) return null;

  const bytes = await loadPortrait(profile.portraitPath);
  // Cache for the next try-on in this process.
  if (bytes) profile.tryOnPortraitBytes = bytes;
  return bytes;
}

/**
 * The account's current body profile.
 *
 * This is what makes a profile belong to the *user* rather than to the browser
 * it was created in. Until now the only pointer to a profile was a
 * `bodyProfileId` in the extension's `chrome.storage.local`, so signing in on a
 * second machine found nothing and asked a returning user to measure
 * themselves again.
 *
 * Most recent wins. The table is append-only by design — past scans are kept so
 * measurements can be re-derived — so "the profile" is the newest row.
 */
export async function getLatestProfileForUser(userId: string): Promise<StoredBodyProfile | null> {
  if (!hasSupabaseCredentials || isAnonymous(userId)) return null;

  const { data, error } = await getSupabase()
    .from('body_profiles')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Failed to load body profile: ${error.message}`);
  if (!data) return null;

  const profile: StoredBodyProfile = {
    id: data.id,
    userId: data.user_id,
    heightCm: Number(data.height_cm),
    poseLandmarks: data.pose_landmarks,
    poseWorldLandmarks: data.pose_world_landmarks,
    source: data.source ?? 'scan',
    portraitPath: data.portrait_path ?? null,
    hasPortrait: Boolean(data.portrait_path),
    ...(data.portrait_content_type ? { tryOnPortraitContentType: data.portrait_content_type } : {}),
    measurements: data.measurements,
    youcamFileId: data.youcam_file_id,
    youcamFileExpiresAt: data.youcam_file_expires_at,
    clientProfileId: data.client_profile_id ?? null,
    createdAt: data.created_at,
  };

  // Warm the cache so a later try-on in this process skips the round trip.
  memory.set(profile.id, profile);
  return profile;
}
