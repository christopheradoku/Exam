import { NextRequest, NextResponse } from "next/server"
import { isTeacherRequest } from "../../../../server/auth"
import { getExam, updateExams } from "../../../../server/examStore"
import { answerRelease, hasActiveAttempts, teacherExam } from "../../../../server/examAttempts"
import { settingsError } from "../../../../server/examSettings"
import { isDeepStrictEqual } from "node:util"
import { getStudentStore } from "../../../../server/studentStore"
import type { PortalExam } from "../../../../src/lib/portalTypes"

export async function GET(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  if (!isTeacherRequest(request)) return NextResponse.json({ error: "Sign in required." }, { status: 401 })
  const { examId } = await context.params
  const exam = await getExam(examId)
  if (!exam) return NextResponse.json({ error: "Exam not found." }, { status: 404 })
  return NextResponse.json({ exam: teacherExam(exam) })
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  if (!isTeacherRequest(request)) return NextResponse.json({ error: "Sign in required." }, { status: 401 })
  const { examId } = await context.params
  return updateExams((exams) => {
    const index = exams.findIndex((exam) => exam.id === examId)
    if (index < 0) return NextResponse.json({ error: "Exam not found." }, { status: 404 })
    if (hasActiveAttempts(exams[index]))
      return NextResponse.json({ error: "Wait for active attempts and uploads to finish before deleting this exam." }, { status: 409 })
    exams.splice(index, 1)
    return NextResponse.json({ ok: true })
  })
}

export async function PUT(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  if (!isTeacherRequest(request)) return NextResponse.json({ error: "Sign in required." }, { status: 401 })
  const { examId } = await context.params
  const existing = await getExam(examId)
  if (!existing) return NextResponse.json({ error: "Exam not found." }, { status: 404 })
  let changes: Partial<PortalExam>
  try {
    changes = await request.json() as Partial<PortalExam>
  } catch {
    return NextResponse.json({ error: "Invalid exam data." }, { status: 400 })
  }
  if (!changes.title?.trim() || !changes.subject?.trim() || !changes.startTime || !changes.endTime || !changes.questions) {
    return NextResponse.json({ error: "Complete the required exam details." }, { status: 400 })
  }
  const classIds = Array.isArray(changes.assignedClassIds)
    ? [...new Set(changes.assignedClassIds.filter((id) => typeof id === "string"))]
    : existing.assignedClassIds || []
  const { classes } = await getStudentStore()
  if (classIds.some((id) => !classes.some((studentClass) => studentClass.id === id)))
    return NextResponse.json({ error: "One of the selected classes no longer exists. Refresh the page and try again." }, { status: 400 })
  return updateExams((exams) => {
    const index = exams.findIndex((item) => item.id === examId)
    if (index < 0) return NextResponse.json({ error: "Exam not found." }, { status: 404 })
    const current = exams[index]
    const updated: PortalExam = {
      ...current, ...changes, assignedClassIds: classIds,
      id: current.id, accessCode: current.accessCode, createdAt: current.createdAt,
      attempts: current.attempts, candidateStartTimes: current.candidateStartTimes,
      photoUploadWindows: current.photoUploadWindows,
    }
    const error = settingsError(updated)
    if (error) return NextResponse.json({ error }, { status: 400 })
    if (current.attempts.length && Date.now() >= answerRelease(current) && Date.parse(updated.endTime) > Date.now())
      return NextResponse.json({ error: "The answer key has been released. Create a new exam instead of reopening this paper." }, { status: 409 })
    if (hasActiveAttempts(current) &&
        (!isDeepStrictEqual(updated.questions, current.questions) ||
          !!updated.shuffleObjectives !== !!current.shuffleObjectives ||
          updated.photoUploadWindowMinutes !== current.photoUploadWindowMinutes ||
          updated.maxAttempts !== current.maxAttempts || updated.durationMinutes !== current.durationMinutes ||
          updated.startTime !== current.startTime || updated.endTime !== current.endTime)) {
      return NextResponse.json({ error: "Students are writing. Wait for active attempts to finish before changing the paper, shuffle setting, timer or attempt limits." }, { status: 409 })
    }
    exams[index] = updated
    return NextResponse.json({ exam: teacherExam(updated) })
  })
}
