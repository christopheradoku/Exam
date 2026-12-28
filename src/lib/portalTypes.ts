import type { ObjectiveQuestion, TheoryPart } from "./examTypes"

export type GradeBand = {
  label: string
  minimum: number
  maximum: number
}

export const defaultGradeBands: GradeBand[] = [
  { label: "A", minimum: 80, maximum: 100 },
  { label: "B", minimum: 70, maximum: 79 },
  { label: "C", minimum: 60, maximum: 69 },
  { label: "D", minimum: 50, maximum: 59 },
  { label: "E", minimum: 40, maximum: 49 },
  { label: "F", minimum: 0, maximum: 39 },
]

export const submissionReasons = {
  manual: "Submitted by student",
  timeout: "Time expired",
  hidden: "Exam tab hidden",
  fullscreen: "Exited fullscreen",
  leave: "Page left or refreshed",
  upload: "Photo window ended",
} as const
export type SubmissionReason = keyof typeof submissionReasons

export type ExamAttempt = {
  id: string
  studentId?: string
  candidateName: string
  candidateNumber: string
  submittedAt: string
  objectiveScore: number
  objectiveMax: number
  theoryScore?: number
  theoryMax?: number
  theoryReport?: Array<{ questionId: string; awardedMarks: number; maxMarks: number; workedOutSolution: string; feedback: string }>
  photoAnswers?: Record<string, string>
  photoQuestionIds?: string[]
  teacherReviewed?: boolean
  status: "submitted" | "locked" | "graded"
  warnings: number
  reshuffleCount: number
  shuffleSeed?: string
  answers: Record<string, string>
  endedBy?: SubmissionReason
  sessionChanges?: number
  clipboardBlocks?: number
  cameraInterrupted?: boolean
  startedAt?: string
}

export type PortalExam = {
  id: string
  title: string
  subject: string
  accessCode: string
  startTime: string
  endTime: string
  durationMinutes: number
  lookAwayWarningSecs: number
  lockoutThresholdSecs: number
  maxWarnings: number
  maxRetries: number
  maxAttempts: number
  shuffleObjectives?: boolean
  gradeBands: GradeBand[]
  /** Classes whose current and future students may take this exam. */
  assignedClassIds?: string[]
  photoUploadWindowMinutes?: number
  photoUploadWindows?: Record<string, { openedAt: string; closesAt: string }>
  candidateStartTimes?: Record<string, {
    attemptId?: string
    sessionId?: string
    clientId?: string
    shuffleSeed?: string
    draft?: Record<string, string>
    photos?: Record<string, string>
    revision?: number
    sessionChanges?: number
    clipboardBlocks?: number
    cameraInterrupted?: boolean
    startedAt: string
    deadlineAt: string
    candidateName?: string
    candidateNumber?: string
    answeredCount?: number
    totalQuestionCount?: number
    lastSeenAt?: string
  }>
  questions: { paper1: ObjectiveQuestion[]; paper2: TheoryPart[] }
  attempts: ExamAttempt[]
  createdAt: string
}
