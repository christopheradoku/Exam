import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { NextResponse, type NextRequest } from "next/server"
import { reserveLogin } from "./portalDocumentStore"

const COOKIE = "wassce_teacher_session"
const SESSION_SECONDS = 60 * 60 * 8

function sign(value: string, secret: string) {
  return createHmac("sha256", secret).update(value).digest("hex")
}

export async function loginLimit(request: NextRequest, account: string) {
  // Do not accept a user-provided forwarding header on an unproxied local server.
  const network = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") || "" : ""
  const key = createHash("sha256").update(JSON.stringify([account, network])).digest("hex")
  if (await reserveLogin(key)) return null
  return NextResponse.json({ error: "Too many sign-in attempts. Wait one minute, then try again." },
    { status: 429, headers: { "Retry-After": "60" } })
}

export function matchesPassword(input: unknown, expected: string) {
  if (typeof input !== "string") return false
  return timingSafeEqual(createHash("sha256").update(input).digest(), createHash("sha256").update(expected).digest())
}

export function teacherPassword() {
  return process.env.TEACHER_STATIC_PASSWORD
}

export function sessionCookieName() {
  return COOKIE
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: SESSION_SECONDS,
  }
}

export function createTeacherSession(secret: string) {
  const expires = `${Date.now() + SESSION_SECONDS * 1000}`
  return `${expires}.${sign(expires, secret)}`
}

export function isTeacherRequest(request: NextRequest) {
  const secret = teacherPassword()
  const value = request.cookies.get(COOKIE)?.value
  if (!secret || !value || !/^\d{13}\.[0-9a-f]{64}$/.test(value)) return false
  const [expires, signature] = value.split(".")
  if (!expires || !signature || Number(expires) < Date.now()) return false
  const expected = sign(expires, secret)
  if (signature.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
}

export { SESSION_SECONDS }
