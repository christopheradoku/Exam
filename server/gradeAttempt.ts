import { updateExams } from "./examStore"
import { gradeTheoryAnswers } from "./groq"
import type { ExamAttempt, PortalExam } from "../src/lib/portalTypes"

export async function gradeAttempt(exam: PortalExam, attempt: ExamAttempt) {
  if (attempt.theoryScore !== undefined || !exam.questions.paper2.length) return attempt
  const grades = await gradeTheoryAnswers(exam.questions.paper2, attempt.answers, attempt.photoAnswers)
  // Only update this attempt. A slow grading request must never undo another student's work.
  return updateExams((exams) => {
    const latest = exams.find((item) => item.id === exam.id)
    const saved = latest?.attempts.find((item) => item.id === attempt.id)
    if (!latest || !saved) throw new Error("Submission no longer exists.")
    if (saved.theoryScore !== undefined) return saved
    if (JSON.stringify(latest.questions.paper2) !== JSON.stringify(exam.questions.paper2))
      throw new Error("The paper changed during marking. Review before retrying.")
    saved.theoryScore = grades.reduce((sum, grade) => sum + grade.awardedMarks, 0)
    saved.theoryMax = grades.reduce((sum, grade) => sum + grade.maxMarks, 0)
    saved.theoryReport = grades
    saved.status = "graded"
    return saved
  })
}
