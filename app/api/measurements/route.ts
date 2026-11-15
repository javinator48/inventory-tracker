import type { NextRequest } from "next/server";
import { validationError } from "@/lib/api";
import { measurementsSchema } from "@/lib/measurements";
import { getMeasurements, setMeasurements } from "@/lib/settings";

/** `{ measurements }`: the saved body measurements (lengths in cm, weight in kg), or null. */
export async function GET() {
  return Response.json({ measurements: await getMeasurements() });
}

/** Replaces the saved measurements; returns them as stored. */
export async function PUT(req: NextRequest) {
  const parsed = measurementsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  await setMeasurements(parsed.data);
  return Response.json({ measurements: await getMeasurements() });
}

export async function DELETE() {
  await setMeasurements(null);
  return new Response(null, { status: 204 });
}
