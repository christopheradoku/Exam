import { NextRequest, NextResponse } from "next/server"
import { isTeacherRequest } from "../../../../../../../server/auth"
import { updateExams } from "../../../../../../../server/examStore"

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ examId: string; attemptId: string }> },
) {
  if (!isTeacherRequest(request))
    return NextResponse.json({ error: "Sign in required." }, { status: 401 })
  const { examId, attemptId } = await context.params
  const reviewed = await updateExams((exams) => {
    const exam = exams.find((item) => item.id === examId)
    const attempt = exam?.attempts.find((item) => item.id === attemptId)
    if (!attempt || attempt.theoryScore === undefined) return false
    attempt.teacherReviewed = true
    return true
  })
  return reviewed ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "An AI graded submission was not found." }, { status: 404 })
}
