import { NextResponse, type NextRequest } from "next/server"

export function proxy(request: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return NextResponse.next()

  // Use browser-supplied origin metadata. For older clients compare the Origin
  // with the public host. Route handlers still require their own authentication.
  const site = request.headers.get("sec-fetch-site")
  const origin = request.headers.get("origin")
  const host = request.headers.get("host")
  if (site ? site !== "same-origin" : origin && origin !== `https://${host}` && origin !== `http://${host}`) {
    return NextResponse.json({ error: "Open the exam portal directly and try again." }, { status: 403 })
  }
  const size = Number(request.headers.get("content-length"))
  const limit = request.nextUrl.pathname.includes("/auth/") || request.nextUrl.pathname.includes("/student-auth/")
    ? 16_384 : request.nextUrl.pathname.startsWith("/api/student/") ? 1_600_000 : 4_000_000
  if (size > limit) return NextResponse.json({ error: "Request too large." }, { status: 413 })
  return NextResponse.next()
}

export const config = { matcher: "/api/:path*" }
