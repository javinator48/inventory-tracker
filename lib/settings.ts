import "server-only";
import { eq } from "drizzle-orm";
import { settings } from "@/db/schema";
import { getDb } from "@/lib/db";
import { hasAnyMeasurement, type Measurements, measurementsSchema } from "@/lib/measurements";
import { deleteImage, readImage } from "@/lib/storage";
import { type WorkTime, workTimeSchema } from "@/lib/work-time";

export async function getSetting(key: string) {
  const db = await getDb();
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string | null) {
  const db = await getDb();
  if (value == null) await db.delete(settings).where(eq(settings.key, key));
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

const ME_PHOTO = "me_photo";

/** Storage key of the user's saved photo for try-ons, if any. */
export const getMePhoto = () => getSetting(ME_PHOTO);

/** Replaces the saved photo (deleting the old file), or clears it with null. */
export async function setMePhoto(key: string | null) {
  const previous = await getMePhoto();
  await setSetting(ME_PHOTO, key);
  if (previous && previous !== key) await deleteImage(previous);
}

/** True if the key names a stored image; guards keys passed in by clients or the model. */
export async function imageExists(key: string) {
  try {
    await readImage(key);
    return true;
  } catch {
    return false;
  }
}

const MEASUREMENTS = "body_measurements";

/** The user's saved body measurements, or null if they haven't entered any. */
export async function getMeasurements(): Promise<Measurements | null> {
  const raw = await getSetting(MEASUREMENTS);
  if (!raw) return null;
  try {
    return measurementsSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Saves (or with null, forgets) the user's measurements. */
export async function setMeasurements(m: Measurements | null) {
  await setSetting(MEASUREMENTS, m && hasAnyMeasurement(m) ? JSON.stringify(m) : null);
}

const WORK_TIME = "work_time";

/** The user's income settings for showing prices as time worked, or null if not set. */
export async function getWorkTime(): Promise<WorkTime | null> {
  const raw = await getSetting(WORK_TIME);
  if (!raw) return null;
  try {
    return workTimeSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Saves (or with null, forgets) the time-worked settings. */
export async function setWorkTime(w: WorkTime | null) {
  await setSetting(WORK_TIME, w ? JSON.stringify(w) : null);
}
