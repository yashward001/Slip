import type { BodyProfile } from '@slip/shared';
import type { PersonFileRef } from '../services/youcam.js';
import { hasSupabaseCredentials } from '../env.js';
import { getSupabase } from './supabase.js';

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
  /**
   * The upper-body portrait, retained only until it has been uploaded to
   * YouCam and exchanged for a `file_id`. Not the full-body scan photo —
   * that one produces landmarks and is discarded immediately.
   */
  tryOnPortraitBytes?: ArrayBuffer;
  tryOnPortraitContentType?: string;
}

const memory = new Map<string, StoredBodyProfile>();

export async function saveBodyProfile(profile: StoredBodyProfile): Promise<StoredBodyProfile> {
  memory.set(profile.id, profile);

  if (hasSupabaseCredentials) {
    const { error } = await getSupabase().from('body_profiles').upsert({
      id: profile.id,
      user_id: profile.userId,
      height_cm: profile.heightCm,
      pose_landmarks: profile.poseLandmarks,
      pose_world_landmarks: profile.poseWorldLandmarks,
      measurements: profile.measurements,
      youcam_file_id: profile.youcamFileId,
      youcam_file_expires_at: profile.youcamFileExpiresAt,
    });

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
    measurements: data.measurements,
    youcamFileId: data.youcam_file_id,
    youcamFileExpiresAt: data.youcam_file_expires_at,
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

  if (hasSupabaseCredentials) {
    const { error } = await getSupabase()
      .from('body_profiles')
      .update({ youcam_file_id: ref.fileId, youcam_file_expires_at: ref.expiresAt })
      .eq('id', profileId);

    if (error) throw new Error(`Failed to save YouCam file ref: ${error.message}`);
  }
}
