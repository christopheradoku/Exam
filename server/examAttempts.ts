import { randomUUID } from "node:crypto"
import type { ExamAttempt, PortalExam, SubmissionReason } from "../src/lib/portalTypes"
import type { TheoryPart } from "../src/lib/examTypes"
import { shuffleExamPayload } from "../src/lib/shuffleExamPayload"
import type { StudentProfile } from "../src/lib/studentTypes"

export type ActiveAttempt = NonNullable<PortalExam["candidateStartTimes"]>[string]
export type Answers = Record<string, string>

export function ownsAttempt(student: StudentProfile, attempt: ExamAttempt) {
  if (attempt.studentId) return student.id === attempt.studentId
  return attempt.candidateNumber === student.studentNumber ||
    (!!student.waecCandidateNumber && attempt.candidateNumber === student.waecCandidateNumber)
}

export function uploadDuration(exam: PortalExam) {
  return exam.questions.paper2.some((question) => question.allowPhotoUpload)
    ? Math.min(30, Math.max(0, exam.photoUploadWindowMinutes || 0)) * 60_000
    : 0
}

export function writingDeadline(exam: PortalExam, start: ActiveAttempt) {
  return Math.min(Date.parse(start.deadlineAt), Date.parse(exam.endTime))
}

export function uploadDeadline(exam: PortalExam, key: string, start: ActiveAttempt) {
  const end = writingDeadline(exam, start) + uploadDuration(exam)
  const window = exam.photoUploadWindows?.[key]
  return window ? Math.min(end, Date.parse(window.closesAt)) : end
}

export function hasActiveAttempts(exam: PortalExam) {
  const now = Date.now()
  return Object.entries(exam.candidateStartTimes ?? {}).some(([key, start]) =>
    now < uploadDeadline(exam, key, start))
}

export function answerRelease(exam: PortalExam) {
  return Date.parse(exam.endTime) + uploadDuration(exam)
}

// Explicitly pick public fields, including on nested questions and AI-parsed options.
function publicPart(part: TheoryPart): TheoryPart {
  return {
    id: part.id, label: part.label, prompt: part.prompt, marks: part.marks,
    allowPhotoUpload: part.allowPhotoUpload, parts: part.parts?.map(publicPart),
  }
}

export function studentExam(exam: PortalExam, start?: ActiveAttempt, uploadOnly = false) {
  const questions = start?.shuffleSeed
    ? shuffleExamPayload({ ...exam.questions, examId: exam.id }, start.shuffleSeed)
    : exam.questions
  return {
    id: exam.id, title: exam.title, subject: exam.subject,
    startTime: exam.startTime, endTime: exam.endTime, durationMinutes: exam.durationMinutes,
    gradeBands: exam.gradeBands, maxAttempts: exam.maxAttempts ?? 1,
    photoUploadWindowMinutes: uploadDuration(exam) / 60_000,
    answersAvailableAt: new Date(answerRelease(exam)).toISOString(),
    questions: {
      paper1: !start || uploadOnly ? [] : questions.paper1.map(({ id, stem, marks, options }) => ({
        id, stem, marks, options: options.map(({ id, label, text }) => ({ id, label, text })),
      })),
      paper2: !start ? [] : questions.paper2.flatMap((part, index) =>
        uploadOnly && !part.allowPhotoUpload ? [] : [{ ...publicPart(part), label: part.label || String(index + 1) }]),
    },
  }
}

export function validateAnswers(exam: PortalExam, value: unknown): Answers | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const fields = new Map<string, Set<string> | null>()
  for (const q of exam.questions.paper1)
    fields.set(q.id, new Set(q.options.map((option) => option.id)))
  function collect(part: TheoryPart) {
    if (part.parts?.length) part.parts.forEach(collect)
    else fields.set(part.id, null)
  }
  exam.questions.paper2.forEach(collect)
  const answers: Answers = Object.create(null)
  let length = 0
  for (const [id, answer] of Object.entries(value)) {
    const options = fields.get(id)
    if (options === undefined || typeof answer !== "string" || (options && !options.has(answer))) return null
    length += answer.length
    if (length > 200_000 || answer.length > 30_000) return null
    answers[id] = answer
  }
  return answers
}

export function finishAttempt(
  exam: PortalExam, key: string, start: ActiveAttempt, endedBy: SubmissionReason, submittedAt: number,
) {
  const answers = start.draft ?? {}
  const attempt: ExamAttempt = {
    id: start.attemptId ?? randomUUID(), studentId: key,
    candidateName: start.candidateName || "Candidate", candidateNumber: start.candidateNumber || key,
    submittedAt: new Date(submittedAt).toISOString(), startedAt: start.startedAt,
    status: "submitted", endedBy, answers, photoAnswers: start.photos,
    sessionChanges: start.sessionChanges, clipboardBlocks: start.clipboardBlocks,
    cameraInterrupted: start.cameraInterrupted, shuffleSeed: start.shuffleSeed,
    warnings: 0, reshuffleCount: start.shuffleSeed ? 1 : 0,
    objectiveMax: exam.questions.paper1.reduce((sum, q) => sum + (q.marks || 1), 0),
    objectiveScore: exam.questions.paper1.reduce((sum, q) =>
      sum + (q.correctOptionId && answers[q.id] === q.correctOptionId ? q.marks || 1 : 0), 0),
  }
  exam.attempts.push(attempt)
  delete exam.candidateStartTimes?.[key]
  delete exam.photoUploadWindows?.[key]
  return attempt
}

// A browser may close without delivering any final request. Settle saved work
// on the next portal read, even if that device never reconnects.
export function settleExpired(exam: PortalExam, now: number, apply: boolean) {
  let changed = false
  for (const [key, start] of Object.entries(exam.candidateStartTimes ?? {})) {
    if (!start.attemptId) continue // Older start records had no server draft.
    const end = uploadDeadline(exam, key, start)
    if (now < end) continue
    if (!apply) return true
    finishAttempt(exam, key, start, uploadDuration(exam) ? "upload" : "timeout", end)
    changed = true
  }
  return changed
}

// Keep attempt credentials and in-progress writing out of teacher polling responses.
export function teacherExam(exam: PortalExam): PortalExam {
  const starts = Object.entries(exam.candidateStartTimes ?? {}).map(([id, start]) => {
    const { sessionId, clientId, attemptId, draft, photos, shuffleSeed, ...progress } = start
    return [id, progress] as const
  })
  // Fetch actual answer images on demand, one question at a time. Embedding
  // every image in the dashboard poll can exceed the hosting response limit.
  const attempts = exam.attempts.map(({ photoAnswers, answers, shuffleSeed, ...summary }) => ({
    ...summary,
    answers: {},
    photoQuestionIds: Object.keys(photoAnswers ?? {}),
  }))
  return { ...exam, attempts, candidateStartTimes: Object.fromEntries(starts) }
}
