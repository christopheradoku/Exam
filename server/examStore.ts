import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { after } from "next/server"
import path from "node:path"
import type { PortalExam } from "../src/lib/portalTypes"
import { readPortalDocument, updatePortalDocument } from "./portalDocumentStore"
import { settleExpired } from "./examAttempts"

const dataDir = path.join(process.cwd(), "data")
const dataFile = path.join(dataDir, "exams.json")
// Next may load the same store in different route bundles in local development.
const localQueue = globalThis as typeof globalThis & { examWrites?: Promise<void> }

async function readLocalExams(): Promise<PortalExam[]> {
  try {
    return JSON.parse(await readFile(dataFile, "utf8")) as PortalExam[]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}

async function writeLocalExams(exams: PortalExam[]) {
  await mkdir(dataDir, { recursive: true })
  const temporary = `${dataFile}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(exams, null, 2), "utf8")
  await rename(temporary, dataFile)
}

async function updateLocalExams<T>(update: (exams: PortalExam[]) => T | Promise<T>) {
  const operation = (localQueue.examWrites ?? Promise.resolve()).then(async () => {
    const exams = await readLocalExams()
    const result = await update(exams)
    await writeLocalExams(exams)
    return result
  })
  localQueue.examWrites = operation.then(() => undefined, () => undefined)
  return operation
}

export async function listExams(): Promise<PortalExam[]> {
  const exams = await readPortalDocument<PortalExam[]>("exams", [], readLocalExams)
  const now = Date.now()
  if (!exams.some((exam) => settleExpired(exam, now, false))) return exams
  const { current, pending } = await updateExams((current) => {
    // Only the writer that actually settles these attempts schedules grading.
    const pending = current.flatMap((exam) => {
      const count = exam.attempts.length
      settleExpired(exam, now, true)
      return exam.questions.paper2.length
        ? exam.attempts.slice(count).map((attempt) => ({ exam, attempt })) : []
    })
    return { current, pending }
  })
  if (pending.length) after(async () => {
    const { gradeAttempt } = await import("./gradeAttempt")
    for (const { exam, attempt } of pending) {
      // If the provider is unavailable the saved attempt stays in the teacher's queue.
      await gradeAttempt(exam, attempt).catch(() => undefined)
    }
  })
  return current
}

export async function getExam(id: string): Promise<PortalExam | undefined> {
  return (await listExams()).find((exam) => exam.id === id)
}

// The callback may run again on a Neon revision conflict. Keep network calls
// (such as theory grading) outside it and always mutate the current document.
export function updateExams<T>(update: (exams: PortalExam[]) => T) {
  return updatePortalDocument<PortalExam[], T>(
    "exams", [], update, () => updateLocalExams(update),
  )
}
