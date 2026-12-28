export type ObjectiveOption = { id: string; label: string; text: string }

export type ObjectiveQuestion = {
  id: string
  stem: string
  options: ObjectiveOption[]
  /** Stable option id; shuffling never changes the answer key. */
  correctOptionId?: string
  marks?: number
}

export type TheoryPart = {
  id: string
  label?: string
  prompt: string
  marks: number
  expectedAnswer?: string
  rubric?: Array<{ criterion: string; marks: number }>
  photoUploadRecommended?: boolean
  photoUploadReason?: string
  allowPhotoUpload?: boolean
  parts?: TheoryPart[]
}

export type ExamPayload = {
  examId: string
  paper1: ObjectiveQuestion[]
  paper2: TheoryPart[]
}

export function hasAnswer(question: ObjectiveQuestion | TheoryPart, answers: Record<string, string>): boolean {
  return !!answers[question.id]?.trim() ||
    ("parts" in question && !!question.parts?.some((part) => hasAnswer(part, answers)))
}

export function answeredCount(questions: Omit<ExamPayload, "examId">, answers: Record<string, string>) {
  return [...questions.paper1, ...questions.paper2].filter((question) => hasAnswer(question, answers)).length
}

