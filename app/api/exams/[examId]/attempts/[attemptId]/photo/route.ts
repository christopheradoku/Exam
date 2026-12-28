import { NextRequest, NextResponse } from "next/server"
import { isTeacherRequest } from "../../../../../../../server/auth"
import { getExam } from "../../../../../../../server/examStore"

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ examId: string; attemptId: string }> },
) {
  if (!isTeacherRequest(request))
    return NextResponse.json({ error: "Sign in required." }, { status: 401 })
  const { examId, attemptId } = await context.params
  const questionId = request.nextUrl.searchParams.get("question") || ""
  const exam = await getExam(examId)
  const attempt = exam?.attempts.find((item) => item.id === attemptId)
  const image = attempt?.photoAnswers?.[questionId]
  const prefix = "data:image/jpeg;base64,"
  if (typeof image !== "string" || !image.startsWith(prefix))
    return NextResponse.json({ error: "No photo for this question." }, { status: 404 })
  return new NextResponse(Buffer.from(image.slice(prefix.length), "base64"), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  })
}
