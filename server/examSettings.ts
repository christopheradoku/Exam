import type { PortalExam } from "../src/lib/portalTypes"

export function settingsError(exam: PortalExam) {
  if (!Number.isFinite(Date.parse(exam.startTime)) || !Number.isFinite(Date.parse(exam.endTime)) ||
      Date.parse(exam.endTime) <= Date.parse(exam.startTime))
    return "Choose a closing time after the opening time."
  if (!Number.isInteger(exam.durationMinutes) || exam.durationMinutes < 1 || exam.durationMinutes > 480)
    return "Duration must be between 1 and 480 minutes."
  if (!Number.isInteger(exam.maxAttempts) || exam.maxAttempts < 1 || exam.maxAttempts > 5)
    return "Choose between 1 and 5 attempts."
  if (exam.shuffleObjectives !== undefined && typeof exam.shuffleObjectives !== "boolean")
    return "Choose whether to shuffle Paper 1."
  const { paper1, paper2 } = exam.questions
  if (!Array.isArray(paper1) || !Array.isArray(paper2) || !paper1.length && !paper2.length)
    return "Include at least one question."
  const minutes = exam.photoUploadWindowMinutes ?? 0
  if (!Number.isInteger(minutes) || minutes > 30 || minutes < (paper2.some((q) => q?.allowPhotoUpload) ? 1 : 0))
    return "Choose an upload window of 1 to 30 minutes for handwritten work."
  const ids = new Set<string>()
  function unique(id: string) {
    if (typeof id !== "string" || !id.trim() || id in Object.prototype || ids.has(id)) return false
    ids.add(id)
    return true
  }
  function validPart(part: (typeof paper2)[number]): boolean {
    return !!part && unique(part.id) && typeof part.prompt === "string" &&
      Number.isFinite(part.marks) && part.marks >= 0 &&
      (part.allowPhotoUpload === undefined || typeof part.allowPhotoUpload === "boolean") &&
      (!part.parts || Array.isArray(part.parts) && part.parts.every(validPart))
  }
  if (paper1.some((q) => !q || !unique(q.id) || typeof q.stem !== "string" || !q.stem.trim() ||
    (q.marks !== undefined && (!Number.isFinite(q.marks) || q.marks <= 0)) ||
    !Array.isArray(q.options) || q.options.length < 2 ||
    q.options.some((o) => typeof o?.id !== "string" || !o.id || typeof o.text !== "string" || !o.text.trim()) ||
    !q.options.some((option) => option?.id && option.id === q.correctOptionId) ||
    new Set(q.options.map((option) => option?.id)).size !== q.options.length) || !paper2.every(validPart))
    return "Check question numbers, marks, choice text and answer keys before publishing. Each question and choice needs a unique ID within its group."
  return null
}
