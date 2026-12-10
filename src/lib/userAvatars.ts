// Private uploaded avatars for the website — the exact contract the Android
// app implements (lib/user-avatars.ts + migration 20261210000001):
//
//   • Presets stay in the PUBLIC "Anixen Avatars" bucket via profiles.avatar_url.
//   • Uploads go to the PRIVATE "User Avatars" bucket under the owner's uid
//     (storage RLS pins every operation to `<uid>/`), and the owner's row in
//     `user_avatars` is the only pointer.
//   • Rendering uses short-lived signed URLs, so another account can neither
//     load nor hot-link someone else's upload.
//
// The image is center-cropped square and compressed to a 512px JPEG client-
// side (canvas), matching the app's 512px/0.82 pipeline so both clients land
// far below the bucket's 2 MB ceiling.

import { supabase } from './supabase';

export const USER_AVATAR_BUCKET = 'User Avatars';
export const USER_AVATAR_TABLE = 'user_avatars';
/** Hard ceiling accepted by the private bucket; the client compresses lower. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
/** 512px is plenty for the 52px navbar tile and keeps free-tier storage tiny. */
export const AVATAR_TARGET_PX = 512;
/** Signed URLs are bearer tokens — keep them short-lived and cached locally. */
export const AVATAR_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

const ACCEPTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function avatarUploadIsWithinLimit(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes > 0 && bytes <= AVATAR_MAX_BYTES;
}

/** Deterministic, user-scoped storage path (unique per upload instant). */
export function privateAvatarPath(userId: string, now = Date.now()): string {
  const safeUser = String(userId ?? '').trim();
  if (!safeUser) {
    throw new Error('A signed-in account is required to upload an avatar.');
  }
  return `${safeUser}/avatar-${Math.max(0, Math.floor(now))}.jpg`;
}

/**
 * Center-crops the picked image to a square, downscales to 512px and
 * re-encodes as JPEG. Falls back to the untouched file when the canvas path
 * is unavailable (very old Safari) — the 2 MB check still applies.
 */
export async function prepareAvatarBlob(file: File): Promise<Blob> {
  if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Pick a JPG, PNG or WebP image.');
  }
  if (!avatarUploadIsWithinLimit(file.size)) {
    throw new Error('That image is too large. Pick one under 2 MB.');
  }

  let source: ImageBitmap | HTMLImageElement;
  try {
    source = await createImageBitmap(file);
  } catch {
    // createImageBitmap is missing/failed (old Safari) — decode via <img>.
    const url = URL.createObjectURL(file);
    try {
      source = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('That image could not be read.'));
        img.src = url;
      });
    } finally {
      // Revoked after decode; the bitmap keeps its own copy of the bytes.
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }

  const width = 'width' in source ? source.width : 0;
  const height = 'height' in source ? source.height : 0;
  if (!width || !height) throw new Error('That image could not be read.');

  const side = Math.min(width, height);
  const sx = (width - side) / 2;
  const sy = (height - side) / 2;
  const size = Math.min(side, AVATAR_TARGET_PX);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('That image could not be processed.');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  if ('close' in source && typeof source.close === 'function') source.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.82),
  );
  if (!blob || !avatarUploadIsWithinLimit(blob.size)) {
    throw new Error('That image could not be processed. Pick another photo.');
  }
  return blob;
}

/**
 * Uploads a new private avatar and points `user_avatars` at it. The previous
 * object (if any) is removed only after the new pointer is committed, so a
 * failed upload can never leave the account avatar-less.
 */
export async function uploadUserAvatar(
  userId: string,
  file: File,
): Promise<void> {
  const blob = await prepareAvatarBlob(file);
  const path = privateAvatarPath(userId);

  const { data: previous } = await supabase
    .from(USER_AVATAR_TABLE)
    .select('storage_path')
    .eq('user_id', userId)
    .maybeSingle();

  const { error: uploadError } = await supabase.storage
    .from(USER_AVATAR_BUCKET)
    .upload(path, blob, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: false,
    });
  if (uploadError) {
    const message = /duplicate/i.test(uploadError.message)
      ? 'That avatar is still uploading — try again in a moment.'
      : uploadError.message || 'The avatar could not be uploaded.';
    throw new Error(message);
  }

  const { error: pointerError } = await supabase
    .from(USER_AVATAR_TABLE)
    .upsert(
      {
        user_id: userId,
        storage_path: path,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
  if (pointerError) {
    // No dangling object if the pointer could not be committed.
    await supabase.storage.from(USER_AVATAR_BUCKET).remove([path]).catch(() => {});
    throw new Error(pointerError.message || 'The avatar could not be saved.');
  }

  const oldPath = String(previous?.storage_path ?? '');
  if (oldPath && oldPath !== path) {
    await supabase.storage
      .from(USER_AVATAR_BUCKET)
      .remove([oldPath])
      .catch(() => {});
  }
}

/** Owner-only signed URL for the current upload, or null when none exists. */
export async function resolveUserAvatarUrl(userId: string): Promise<
  string | null
> {
  try {
    const { data, error } = await supabase
      .from(USER_AVATAR_TABLE)
      .select('storage_path')
      .eq('user_id', userId)
      .maybeSingle();
    if (error || !data?.storage_path) return null;
    const signed = await supabase.storage
      .from(USER_AVATAR_BUCKET)
      .createSignedUrl(String(data.storage_path), AVATAR_SIGNED_URL_TTL_SECONDS);
    return signed.data?.signedUrl ?? null;
  } catch {
    // A missing table/bucket (older project) must not break profile loading.
    return null;
  }
}

/** Deletes the uploaded avatar and its object; presets remain untouched. */
export async function clearUserAvatar(userId: string): Promise<void> {
  const { data } = await supabase
    .from(USER_AVATAR_TABLE)
    .select('storage_path')
    .eq('user_id', userId)
    .maybeSingle();
  const path = String(data?.storage_path ?? '');
  const { error } = await supabase
    .from(USER_AVATAR_TABLE)
    .delete()
    .eq('user_id', userId);
  if (error) throw new Error(error.message || 'The avatar could not be removed.');
  if (path) {
    await supabase.storage
      .from(USER_AVATAR_BUCKET)
      .remove([path])
      .catch(() => {});
  }
}
