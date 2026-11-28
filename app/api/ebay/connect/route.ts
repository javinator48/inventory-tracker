import type { NextRequest } from "next/server";
import { failure, parseId } from "@/lib/api";
import { authorizeUrl } from "@/lib/ebay";

/** Sends the browser to eBay to let this app list on the user's account; `?item=` is reopened afterwards. */
export async function GET(req: NextRequest) {
  try {
    return Response.redirect(await authorizeUrl(parseId(req.nextUrl.searchParams.get("item") ?? "")), 302);
  } catch (err) {
    return failure(err, "eBay connect");
  }
}
