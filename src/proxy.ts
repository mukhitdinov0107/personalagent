import { NextResponse, type NextRequest } from "next/server";
import { guard } from "@/lib/guard";

/*
 * Next's proxy (formerly middleware) runs before every route: lib/guard refuses other hosts,
 * cross-site writes to the API and, in LAN mode, anyone without the passcode. Route handlers
 * aren't covered by Next's own Server Action origin check, so this is their CSRF defense.
 */
export async function proxy(request: NextRequest) {
  return (await guard(request)) ?? NextResponse.next();
}

export const config = {
  // Everything but the build's static files, which hold no data and are the same for everyone.
  matcher: ["/((?!_next/static|_next/image).*)"],
};

