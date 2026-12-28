import { randomUUID } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { getStudentSession } from "../../../../../server/studentAuth"
import { getExam, updateExams } from "../../../../../server/examStore"
import { gradeAttempt } from "../../../../../server/gradeAttempt"
import {
  answerRelease, finishAttempt, ownsAttempt, studentExam,
  uploadDeadline, uploadDuration, validateAnswers, writingDeadline,
  type ActiveAttempt,
} from "../../../../../server/examAttempts"
import type { ExamAttempt, PortalExam, SubmissionReason } from "../../../../../src/lib/portalTypes"
import { answeredCount } from "../../../../../src/lib/examTypes"

type Body = {
  action: "enter" | "start" | "heartbeat" | "submit" | "open-photo-upload" | "photo" | "answer-key"
  attemptId?: string
  clientId?: string
  answers?: unknown
  revision?: number
  questionId?: string
  photo?: string | null
  clipboardBlocks?: number
  cameraInterrupted?: boolean
  reason?: SubmissionReason
}

function failure(error: string, status = 400) {
  return NextResponse.json({ error }, { status })
}

function gateResponse(exam: PortalExam, used: number, now: number) {
  if (now < Date.parse(exam.startTime))
    return NextResponse.json({ ...studentExam(exam), gate: "early", serverTime: now }, { status: 403 })
  if (now >= Date.parse(exam.endTime) || used >= (exam.maxAttempts ?? 1))
    return NextResponse.json({
      gate: "closed", error: used >= (exam.maxAttempts ?? 1)
        ? "You have used all attempts for this exam." : "This exam has closed.",
    }, { status: 403 })
}

function recordSignals(start: ActiveAttempt, body: Body) {
  if (typeof body.clipboardBlocks === "number" && Number.isInteger(body.clipboardBlocks))
    start.clipboardBlocks = Math.max(start.clipboardBlocks ?? 0, Math.min(999, body.clipboardBlocks))
  if (body.cameraInterrupted === true) start.cameraInterrupted = true
}

function validPhoto(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1_500_000 ||
      !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value)) return false
  const image = Buffer.from(value.slice("data:image/jpeg;base64,".length), "base64")
  return image.length >= 100 && image.readUInt16BE(image.length - 2) === 0xffd9
}

export async function POST(request: NextRequest, context: { params: Promise<{ examId: string }> }) {
  const { examId } = await context.params
  const body = await request.json().catch(() => null) as Body | null
  // Count time at receipt of the complete payload, before database round trips.
  const received = Date.now()
  const session = await getStudentSession(request)
  if (!session) return failure("Sign in to your student account first.", 401)
  const { student, sessionId } = session
  if (student.mustChangePassword) return failure("Change your temporary password before starting.", 403)
  const key = student.id
  if (!body || !["enter", "start", "heartbeat", "submit", "open-photo-upload", "photo", "answer-key"].includes(body.action))
    return failure("Invalid exam request.")
  const assigned = (exam: PortalExam) => student.assignedExamIds.includes(exam.id) ||
    exam.assignedClassIds?.includes(student.classId)
  const completed = (exam: PortalExam) => exam.attempts.filter((a) =>
    ownsAttempt(student, a) && (a.status === "graded" || a.status === "submitted"))

  if (body.action === "enter" || body.action === "answer-key") {
    const exam = await getExam(examId)
    if (!exam || !assigned(exam)) return failure("This exam is unavailable for your account.", 403)
    const attempts = completed(exam)
    if (body.action === "answer-key") {
      const release = answerRelease(exam)
      if (received < release) return NextResponse.json({ available: false, closesAt: new Date(release).toISOString() })
      if (!attempts.length) return failure("Submit the examination before viewing the answers.", 403)
      const latest = attempts[attempts.length - 1]
      const presented = studentExam(exam, { startedAt: "", deadlineAt: "", shuffleSeed: latest.shuffleSeed })
      const keys = new Map(exam.questions.paper1.map((q) => [q.id, q.correctOptionId]))
      return NextResponse.json({
        available: true,
        paper1: presented.questions.paper1.map((q) => ({ ...q, correctOptionId: keys.get(q.id) })),
        paper2: exam.questions.paper2.map(({ id, prompt, expectedAnswer, rubric }) => ({ id, prompt, expectedAnswer, rubric })),
      })
    }
    const start = exam.candidateStartTimes?.[key]
    const uploading = start && received >= writingDeadline(exam, start) && received < uploadDeadline(exam, key, start)
    if (!uploading) {
      const blocked = gateResponse(exam, attempts.length, received)
      if (blocked) return blocked
    }
    return NextResponse.json({ exam: studentExam(exam), serverTime: Date.now() })
  }

  if (typeof body.clientId !== "string" || !/^[a-f0-9-]{36}$/i.test(body.clientId))
    return failure("Reopen this examination in the student portal.")
  const clientId = body.clientId

  type Receipt = { exam: PortalExam; attempt: ExamAttempt; isNew: boolean }
  const result = await updateExams<NextResponse | Receipt>((exams) => {
    const exam = exams.find((item) => item.id === examId)
    if (!exam || !assigned(exam)) return failure("This exam is unavailable for your account.", 403)
    const starts = exam.candidateStartTimes ??= {}
    const now = Date.now()
    if (body.action === "start") {
      // Closing an expired attempt and starting another must be separate actions.
      if (starts[key]?.attemptId && now >= uploadDeadline(exam, key, starts[key]))
        return failure("Your attempt has ended. Check its result in History before retrying.", 409)
      const attempts = completed(exam)
      let start: ActiveAttempt | undefined = starts[key]
      if (start && attempts.some((item) => Date.parse(item.submittedAt) >= Date.parse(start!.startedAt))) {
        delete starts[key]
        delete exam.photoUploadWindows?.[key]
        start = undefined
      }
      const uploading = start && now >= writingDeadline(exam, start) && now < uploadDeadline(exam, key, start)
      if (!uploading) {
        const blocked = gateResponse(exam, attempts.length, now)
        if (blocked) return blocked
      }
      if (start && now >= uploadDeadline(exam, key, start))
        return failure("The writing time for this attempt has ended.", 409)
      if (start?.clientId && (start.clientId !== clientId || start.sessionId !== sessionId)) {
        // A disconnected browser can be replaced after its lease lapses. The
        // server keeps the original draft, shuffle and deadline on that switch.
        if (now - Date.parse(start.lastSeenAt || start.startedAt) < 45_000)
          return failure("This attempt is open in another tab or device. If disconnected, wait 45 seconds and try again.", 409)
        start.sessionChanges = (start.sessionChanges ?? 0) + 1
      }
      if (!start) {
        const deadline = Math.min(now + exam.durationMinutes * 60_000, Date.parse(exam.endTime))
        if (!Number.isFinite(deadline) || deadline <= now) return failure("This examination has closed.", 403)
        start = {
          startedAt: new Date(now).toISOString(), deadlineAt: new Date(deadline).toISOString(),
          shuffleSeed: exam.shuffleObjectives ? randomUUID() : undefined,
          answeredCount: 0, revision: 0, draft: {},
        }
        delete exam.photoUploadWindows?.[key]
      }
      start.attemptId ??= randomUUID()
      start.sessionId = sessionId
      start.clientId = clientId
      start.candidateName = student.fullName
      start.candidateNumber = student.waecCandidateNumber || student.studentNumber
      start.lastSeenAt = new Date(now).toISOString()
      start.totalQuestionCount = exam.questions.paper1.length + exam.questions.paper2.length
      starts[key] = start
      if (uploading) {
        exam.photoUploadWindows ??= {}
        exam.photoUploadWindows[key] ??= {
          openedAt: start.deadlineAt, closesAt: new Date(uploadDeadline(exam, key, start)).toISOString(),
        }
      }
      return NextResponse.json({
        exam: studentExam(exam, start, !!uploading), attemptId: start.attemptId,
        deadlineAt: start.deadlineAt, serverTime: now, answers: start.draft ?? {},
        revision: start.revision ?? 0, clipboardBlocks: start.clipboardBlocks ?? 0,
        uploadUntil: exam.photoUploadWindows?.[key]?.closesAt, photos: start.photos ?? {},
      })
    }

    const start = starts[key]
    if (!body.attemptId || !start || start.attemptId !== body.attemptId) {
      // A lost HTTP response or duplicate submit must not consume another attempt.
      const previous = completed(exam).find((attempt) => attempt.id === body.attemptId)
      if (previous && ["submit", "open-photo-upload", "heartbeat"].includes(body.action)) return { exam, attempt: previous, isNew: false }
      return failure("This attempt has ended. Check History for the saved result.", 409)
    }
    if (start.sessionId !== sessionId || start.clientId !== clientId)
      return failure("Another session is handling this attempt. Return to the student portal.", 409)

    const deadline = writingDeadline(exam, start)
    const uploadEnd = uploadDeadline(exam, key, start)
    const window = exam.photoUploadWindows?.[key]
    const hasUploads = uploadDuration(exam) > 0
    const finish = (reason: SubmissionReason, at: number): Receipt => ({
      exam, attempt: finishAttempt(exam, key, start, reason, at), isNew: true,
    })
    if (received >= uploadEnd) {
      if (body.action === "photo") return failure("Upload time has ended. Only previously saved photos were included.", 409)
      recordSignals(start, body)
      return finish(hasUploads ? "upload" : "timeout", uploadEnd)
    }

    if (body.action === "photo") {
      if (!window || received < deadline) return failure("The upload window is not open.", 403)
      const id = body.questionId
      if (!id || !exam.questions.paper2.some((part) => part.id === id && part.allowPhotoUpload))
        return failure("This question does not accept photos.")
      if (body.photo === null) delete start.photos?.[id]
      else {
        if (!validPhoto(body.photo)) return failure("Please take a clear, smaller photo and try again.")
        start.photos ??= {}
        start.photos[id] = body.photo
      }
      start.lastSeenAt = new Date(received).toISOString()
      return NextResponse.json({ ok: true })
    }

    if (body.action === "open-photo-upload") {
      if (!hasUploads) return failure("This exam has no written photo questions.")
      if (received < deadline) return failure("Your upload window opens when writing time ends.", 409)
      exam.photoUploadWindows ??= {}
      exam.photoUploadWindows[key] ??= {
        openedAt: start.deadlineAt, closesAt: new Date(uploadEnd).toISOString(),
      }
      start.lastSeenAt = new Date(received).toISOString()
      recordSignals(start, body)
      return NextResponse.json({ ...exam.photoUploadWindows[key], serverTime: Date.now() })
    }

    if (body.action === "heartbeat" && Boolean(window) !== (body.reason === "upload"))
      return failure("This stage has already ended.", 409)
    if (!window && hasUploads && body.action === "submit" &&
        !["hidden", "fullscreen", "leave"].includes(body.reason || ""))
      return failure("Upload handwritten work when your writing timer ends.", 409)
    if (!window && received < deadline && body.answers !== undefined) {
      const draft = validateAnswers(exam, body.answers)
      if (!draft) return failure("Some answers are invalid or too long. Check your entries.")
      if (!Number.isSafeInteger(body.revision) || body.revision! < 0)
        return failure("Invalid draft version.")
      if (body.revision! > (start.revision ?? -1)) {
        start.draft = draft
        start.revision = body.revision
        start.answeredCount = answeredCount(exam.questions, draft)
      }
    }
    recordSignals(start, body)
    start.lastSeenAt = new Date(Math.max(received, Date.parse(start.lastSeenAt || start.startedAt))).toISOString()
    if (body.action === "heartbeat")
      return NextResponse.json({ ok: true, revision: start.revision, serverTime: Date.now(), writingEnded: !window && received >= deadline })

    const reason = body.reason === "hidden" || body.reason === "fullscreen" || body.reason === "leave"
      ? body.reason : "manual"
    return finish(reason, received)
  })

  if (result instanceof NextResponse) return result
  const { exam, isNew } = result
  let { attempt } = result
  if (isNew && exam.questions.paper2.length) {
    try {
      attempt = await gradeAttempt(exam, attempt)
    } catch {
      // Work is committed before calling the grader. A teacher can retry marking.
    }
  }
  const attemptsUsed = completed(exam).length
  const maxAttempts = exam.maxAttempts ?? 1
  const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed)
  const { id, status, objectiveScore, objectiveMax, theoryScore, theoryMax, endedBy } = attempt
  return NextResponse.json({
    attempt: { id, status, objectiveScore, objectiveMax, theoryScore, theoryMax, endedBy },
    attemptsUsed, maxAttempts, attemptsRemaining,
    canRetry: attemptsRemaining > 0 && Date.now() < Date.parse(exam.endTime) && !exam.candidateStartTimes?.[key],
    paper2Pending: !!exam.questions.paper2.length && theoryScore === undefined,
  })
}
