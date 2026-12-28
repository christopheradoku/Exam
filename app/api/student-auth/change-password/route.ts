import { NextRequest, NextResponse } from "next/server"
import { getStudentSession, hashStudentPassword } from "../../../../server/studentAuth"
import { updateStudentStore } from "../../../../server/studentStore"

export async function POST(request: NextRequest) {
  const session = await getStudentSession(request)
  if (!session) return NextResponse.json({ error: "Sign in to change your password." }, { status: 401 })
  const { student, sessionId } = session
  const body = (await request.json().catch(() => null)) as { password?: string } | null
  const password = typeof body?.password === "string" ? body.password : ""
  if (password.length < 8 || password.length > 128)
    return NextResponse.json({ error: "Choose a password between 8 and 128 characters." }, { status: 400 })
  await updateStudentStore((store) => {
    const record = store.students.find((item) => item.id === student.id)
    if (!record || record.status !== "active" || !store.sessions.some((item) => item.id === sessionId))
      throw new Error("Student account is unavailable.")
    store.sessions = store.sessions.filter((item) => item.studentId !== student.id || item.id === sessionId)
    record.passwordHash = hashStudentPassword(password)
    record.mustChangePassword = false
    record.updatedAt = new Date().toISOString()
  })
  return NextResponse.json({ ok: true })
}
