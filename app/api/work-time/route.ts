import type { NextRequest } from "next/server";
import { validationError } from "@/lib/api";
import { getWorkTime, setWorkTime } from "@/lib/settings";
import { workTimeSchema } from "@/lib/work-time";

/** `{ workTime }`: the saved income settings for showing prices as time worked, or null. */
export async function GET() {
  return Response.json({ workTime: await getWorkTime() });
}

/** Replaces the saved settings; returns them as stored. */
export async function PUT(req: NextRequest) {
  const parsed = workTimeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  await setWorkTime(parsed.data);
  return Response.json({ workTime: await getWorkTime() });
}

export async function DELETE() {
  await setWorkTime(null);
  return new Response(null, { status: 204 });
}
