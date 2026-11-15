import type { NextRequest } from "next/server";
import { failure, validationError } from "@/lib/api";
import { disconnectEbay, ebayConfigured, ebayConnection, ebaySettingsSchema, getEbaySettings, listPolicies, saveEbaySettings } from "@/lib/ebay";

/** eBay connection status, saved setup and (when connected) the seller's business policies to choose from. */
export async function GET() {
  const configured = ebayConfigured();
  const connection = configured ? await ebayConnection() : null;
  const settings = await getEbaySettings();
  let policies = null;
  let policyError = null;
  if (connection) {
    try {
      policies = await listPolicies();
    } catch (err) {
      policyError = err instanceof Error ? err.message : "Couldn't load your eBay policies";
    }
  }
  return Response.json({ configured, connection, settings, policies, policyError });
}

/** Saves the ship-from ZIP code and the policies listings use. */
export async function PUT(req: NextRequest) {
  const parsed = ebaySettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    await saveEbaySettings(parsed.data);
    return Response.json({ settings: parsed.data });
  } catch (err) {
    return failure(err, "eBay setup");
  }
}

/** Disconnects the eBay account (live listings stay up on eBay). */
export async function DELETE() {
  await disconnectEbay();
  return new Response(null, { status: 204 });
}
