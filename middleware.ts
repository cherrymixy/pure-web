import { NextResponse, type NextRequest } from "next/server";

// STEP 25: /dev is hidden in the exhibition. Open it once with ?dev=1 (sets a session cookie); otherwise 404.
const COOKIE = "pure-dev";

// /admin: open once with ?key=ADMIN_KEY (sets an httpOnly cookie); without the key it is a 404.
const ADMIN_COOKIE = "pure-admin";

function admin(req: NextRequest) {
  const key = process.env.ADMIN_KEY;
  if (key && req.nextUrl.searchParams.get("key") === key) {
    const url = req.nextUrl.clone();
    url.searchParams.delete("key");
    const res = NextResponse.redirect(url);
    res.cookies.set(ADMIN_COOKIE, key, { path: "/admin", httpOnly: true, secure: true, sameSite: "strict", maxAge: 60 * 60 * 24 * 30 });
    return res;
  }
  if (key && req.cookies.get(ADMIN_COOKIE)?.value === key) return NextResponse.next();
  return NextResponse.rewrite(new URL("/_dev-hidden", req.url));
}

export function middleware(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/admin")) return admin(req);
  // The public deploy has no auth: dev APIs (DB dump, reset, raw LLM) stay local-only.
  if (req.nextUrl.pathname.startsWith("/api/dev")) {
    return process.env.VERCEL ? NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 }) : NextResponse.next();
  }
  if (req.nextUrl.searchParams.get("dev") === "1") {
    const res = NextResponse.next();
    res.cookies.set(COOKIE, "1", { path: "/", sameSite: "lax" });
    return res;
  }
  if (req.cookies.get(COOKIE)?.value === "1") return NextResponse.next();
  return NextResponse.rewrite(new URL("/_dev-hidden", req.url));
}

export const config = { matcher: ["/admin", "/admin/:path*", "/dev", "/dev/:path*", "/api/dev/:path*"] };
