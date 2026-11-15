import type { NextRequest } from "next/server";
import { completeAuthorization } from "@/lib/ebay";

/**
 * eBay sends the user back here (the RuName's "accept" URL) after they agree, or decline.
 * The redirect is relative: behind Tailscale the server sees itself as localhost, so an
 * absolute URL built from the request would send the phone to the wrong host.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const back = new URLSearchParams();
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) {
    back.set("ebay", "declined");
  } else {
    try {
      const itemId = await completeAuthorization(code, state);
      back.set("ebay", "connected");
      if (itemId) back.set("item", String(itemId));
    } catch (err) {
      console.error("eBay connect failed", err);
      back.set("ebay", "error");
    }
  }
  return new Response(null, { status: 302, headers: { Location: `/?${back}` } });
}
