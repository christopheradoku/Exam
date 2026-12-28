"use client"
// Timer starts once when the candidate enters; changing paper doesn't reset it.
import { useEffect, useMemo, useRef, useState } from "react"
import type { FormEvent } from "react"
import { useLocalFaceProctor } from "./hooks/useLocalFaceProctor"
import { UiIcon } from "./UiIcon"
import { answeredCount, hasAnswer, type ObjectiveQuestion, type TheoryPart } from "./lib/examTypes"
import { defaultGradeBands, submissionReasons, type SubmissionReason, type GradeBand } from "./lib/portalTypes"
import type { StudentProfile } from "./lib/studentTypes"

type StudentExamData = {
  id: string
  title: string
  subject: string
  startTime: string
  endTime: string
  answersAvailableAt?: string
  durationMinutes: number
  maxAttempts: number
  gradeBands: GradeBand[]
  photoUploadWindowMinutes?: number
  questions: { paper1: ObjectiveQuestion[]; paper2: TheoryPart[] }
}

function percentageGrade(score: number, maximum: number, bands: GradeBand[]) {
  if (!maximum || !bands.length) return null
  const percentage = (score / maximum) * 100
  return bands.find(
    (band) => percentage >= band.minimum && percentage <= band.maximum,
  )?.label || null
}

function gradeToneFor(grade: string | null, percentage: number) {
  const gradeLetter = grade?.trim().toUpperCase().match(/^([A-F])(?:\d|$)/)?.[1]
  if (gradeLetter === "A" || gradeLetter === "B") return "high"
  if (gradeLetter === "C" || gradeLetter === "D") return "middle"
  if (gradeLetter === "E" || gradeLetter === "F") return "low"
  return percentage >= 70 ? "high" : percentage >= 50 ? "middle" : "low"
}

function gradeRecommendation(grade: string | null, tone: string) {
  if (grade?.trim().toUpperCase().startsWith("A"))
    return "Excellent work. Keep practising to maintain this standard."
  if (tone === "high")
    return "Strong result. Review missed questions to reach the top grade band."
  if (tone === "middle")
    return "Good progress. Review missed topics and practise them before your next test."
  return "This result needs improvement. Revisit the core topics and ask your teacher for support."
}
type Attempt = {
  id: string
  objectiveScore: number
  objectiveMax: number
  theoryScore?: number
  theoryMax?: number
  status?: "submitted" | "locked" | "graded"
}
type AttemptSummary = {
  attemptsUsed: number
  maxAttempts: number
  attemptsRemaining: number
  canRetry: boolean
}
type AnswerKey = {
  paper1: ObjectiveQuestion[]
  paper2: TheoryPart[]
}
type Screen = "gate" | "preflight" | "paper1" | "paper2" | "upload" | "submitted"

async function compressHandwrittenPhoto(file: File) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Could not prepare the photo. Try another image.")
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  let quality = 0.76
  let image = canvas.toDataURL("image/jpeg", quality)
  while (image.length > 1_450_000 && quality > 0.42) {
    quality -= 0.08
    image = canvas.toDataURL("image/jpeg", quality)
  }
  if (image.length > 1_500_000)
    throw new Error("This photo is too large. Retake it closer to the page in good light.")
  return image
}

async function verifyStudentAccess(
  examId: string,
  action: "enter" | "start" = "enter",
  clientId?: string,
) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(`/api/student/exams/${examId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, clientId }),
      signal: controller.signal,
    })
    return { response, body: await response.json() }
  } catch (cause) {
    if (controller.signal.aborted)
      throw new Error("Verification timed out. Check your connection to the exam server and try again.")
    throw cause
  } finally {
    window.clearTimeout(timeout)
  }
}

async function enterExamFullscreen() {
  if (document.fullscreenElement) return
  if (!document.documentElement.requestFullscreen)
    throw new Error(
      "Fullscreen is required for this examination. Open it in a browser that supports fullscreen mode and try again.",
    )
  try {
    await document.documentElement.requestFullscreen()
  } catch {
    throw new Error(
      "Fullscreen is required. Allow fullscreen mode in your browser, then press Start exam again.",
    )
  }
  if (!document.fullscreenElement)
    throw new Error("Fullscreen could not be enabled. Press Start exam to try again.")
}

function exitExamFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
}

function formatClock(seconds: number) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(
    2,
    "0",
  )}:${String(remainder).padStart(2, "0")}`
}
function formatWaitClock(seconds: number) {
  return formatClock(seconds)
}

function createExamPreview(
  examId: string,
  preview: Partial<StudentExamData>,
): StudentExamData {
  return {
    id: examId,
    title: preview.title || "Scheduled examination",
    subject: preview.subject || "",
    startTime: preview.startTime || "",
    endTime: preview.endTime || "",
    durationMinutes: preview.durationMinutes || 0,
    maxAttempts: preview.maxAttempts ?? 1,
    gradeBands: preview.gradeBands ?? defaultGradeBands,
    photoUploadWindowMinutes: preview.photoUploadWindowMinutes,
    questions: { paper1: [], paper2: [] },
  }
}

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">W</span>
      <span className="brand-type">
        <strong>Virtual Exam</strong>
        <small>Secure examination portal</small>
      </span>
    </div>
  )
}

function ExamText({ text }: { text: string }) {
  const tokens = text.split(/(\^\{[^}]+\}|\^[+-]?\d+|_\{[^}]+\}|_[+-]?\d+|\)\d+|[A-Z][a-z]?\d+)/g)
  return (
    <>
      {tokens.map((token, index) => {
        if (token.startsWith("^"))
          return <sup key={index}>{token.startsWith("^{") ? token.slice(2, -1) : token.slice(1)}</sup>
        if (token.startsWith("_"))
          return <sub key={index}>{token.startsWith("_{") ? token.slice(2, -1) : token.slice(1)}</sub>
        const groupIndex = token.match(/^\)(\d+)$/)
        if (groupIndex)
          return <span key={index}>)<sub>{groupIndex[1]}</sub></span>
        const formula = token.match(/^([A-Z][a-z]?)(\d+)$/)
        return formula ? (
          <span key={index}>{formula[1]}<sub>{formula[2]}</sub></span>
        ) : (
          <span key={index}>{token}</span>
        )
      })}
    </>
  )
}

function TheoryResponse({
  question,
  answers,
  setAnswer,
}: {
  question: TheoryPart
  answers: Record<string, string>
  setAnswer: (id: string, value: string) => void
}) {
  function renderPart(part: TheoryPart, depth = 0): React.ReactNode {
    return (
      <div
        className={`theory-subpart depth-${Math.min(depth, 3)}`}
        key={part.id}
      >
        <div className="theory-subpart-title">
          <strong>{part.label || "Sub-question"}</strong>
          <span>{part.marks} marks</span>
        </div>
        <p><ExamText text={part.prompt} /></p>
        {part.parts?.length ? (
          part.parts.map((child) => renderPart(child, depth + 1))
        ) : (
          <textarea
            className="student-answer" maxLength={30000} spellCheck={false} autoComplete="off"
            value={answers[part.id] || ""}
            onChange={(event) => setAnswer(part.id, event.target.value)}
            placeholder="Write your answer clearly, including working where needed."
          />
        )}
      </div>
    )
  }
  return (
    <article id={`question-${question.id}`} className="student-question">
      <span className="question-count">
        QUESTION {question.label || question.id} <i>{question.marks} marks</i>
      </span>
      <h2><ExamText text={question.prompt} /></h2>
      {question.allowPhotoUpload && (
        <p className="handwriting-hint">
          <UiIcon name="camera" /> You may write this answer on paper while camera supervision is active, then photograph it during the final upload window.
        </p>
      )}
      {question.parts?.length ? (
        question.parts.map((part) => renderPart(part))
      ) : (
        <textarea
          className="student-answer" maxLength={30000} spellCheck={false} autoComplete="off"
          value={answers[question.id] || ""}
          onChange={(event) => setAnswer(question.id, event.target.value)}
          placeholder="Write your answer clearly. You may include working and explanations."
        />
      )}
    </article>
  )
}

export default function StudentExam({ examId }: { examId: string }) {
  const [candidateName, setCandidateName] = useState("")
  const [candidateNumber, setCandidateNumber] = useState("")
  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null)
  const [identityReady, setIdentityReady] = useState(false)
  const [identityError, setIdentityError] = useState("")
  const [exam, setExam] = useState<StudentExamData | null>(null)
  const [screen, setScreen] = useState<Screen>("gate")
  const [gate, setGate] = useState<"early" | "closed" | "">("")
  const [now, setNow] = useState(Date.now())
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [photoAnswers, setPhotoAnswers] = useState<Record<string, string>>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [autoSubmitReason, setAutoSubmitReason] = useState("")
  const [remaining, setRemaining] = useState(0)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [attemptSummary, setAttemptSummary] = useState<AttemptSummary | null>(null)
  const [paper2Pending, setPaper2Pending] = useState(false)
  const [answerKeyData, setAnswerKeyData] = useState<AnswerKey | null>(null)
  const [answerKeyLoading, setAnswerKeyLoading] = useState(false)
  const [answerKeyError, setAnswerKeyError] = useState("")
  const [uploadSeconds, setUploadSeconds] = useState(0)
  const [photoBusyQuestion, setPhotoBusyQuestion] = useState("")
  const [proctorOn, setProctorOn] = useState(false)
  const [isMobilePhone, setIsMobilePhone] = useState(false)
  const [saveState, setSaveState] = useState<"Saving…" | "Saved" | "Reconnecting…">("Saved")
  const [sessionError, setSessionError] = useState("")
  const [closing, setClosing] = useState<SubmissionReason | null>(null)
  const credentials = useRef({ clientId: "", attemptId: "" })
  const latestAnswers = useRef<Record<string, string>>({})
  const revision = useRef(0)
  const cameraInterrupted = useRef(false)
  const clipboardBlocks = useRef(0)
  const finalizing = useRef(false)
  const finishRef = useRef<(reason: SubmissionReason) => void>(() => undefined)
  const saveRef = useRef<() => void>(() => undefined)
  const serverOffset = useRef(0)
  const writingEnds = useRef(0)
  const uploadEnds = useRef(0)
  const deadlineAt = useRef(0)
  const photoUploadDeadlineAt = useRef(0)

  useEffect(() => {
    let mounted = true
    fetch("/api/student-auth/session", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json()
        if (!mounted) return
        const student = body.student as StudentProfile | null
        if (!response.ok || !body.authenticated || !student) {
          const next = encodeURIComponent(`/exam/${examId}`)
          window.location.replace(`/student?next=${next}`)
          return
        }
        if (student.mustChangePassword) {
          window.location.replace("/student")
          return
        }
        setStudentProfile(student)
        setCandidateName(student.fullName)
        setCandidateNumber(student.waecCandidateNumber || student.studentNumber)
        setIdentityReady(true)
      })
      .catch(() => {
        if (!mounted) return
        setIdentityError("Could not verify your student session. Return to the student portal and sign in again.")
        setIdentityReady(true)
      })
    return () => { mounted = false }
  }, [examId])

  const isExamScreen = screen === "paper1" || screen === "paper2"
  const proctor = useLocalFaceProctor({
    enabled: screen === "preflight" || (proctorOn && isExamScreen),
    monitoring: proctorOn && isExamScreen,
  })

  useEffect(() => {
    if (!proctorOn || !isExamScreen) return
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") finishRef.current("hidden")
    }
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) finishRef.current("fullscreen")
    }
    const onPageHide = () => finishRef.current("leave")
    const prevent = (event: Event) => event.preventDefault()
    const blockTransfer = (event: Event) => {
      event.preventDefault()
      if (!(event instanceof KeyboardEvent && event.repeat)) clipboardBlocks.current++
    }
    const onInput = (event: Event) => {
      if (event instanceof InputEvent && /^insertFrom(Paste|Drop)/.test(event.inputType))
        blockTransfer(event)
    }
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      const modifier = event.ctrlKey || event.metaKey
      if (modifier && ["a", "p", "s"].includes(key)) prevent(event)
      if ((modifier && ["c", "x", "v"].includes(key)) ||
          ((event.shiftKey || event.ctrlKey) && key === "insert") ||
          (event.shiftKey && key === "delete")) blockTransfer(event)
    }

    const forbidden = ["selectstart", "contextmenu", "dragstart"]
    const transfers = ["copy", "cut", "paste", "drop"]
    document.addEventListener("visibilitychange", onVisibilityChange)
    document.addEventListener("fullscreenchange", onFullscreenChange)
    forbidden.forEach((type) => document.addEventListener(type, prevent, true))
    transfers.forEach((type) => document.addEventListener(type, blockTransfer, true))
    document.addEventListener("beforeinput", onInput, true)
    document.addEventListener("keydown", onKey, true)
    window.addEventListener("pagehide", onPageHide)
    window.addEventListener("beforeunload", onPageHide)
    onVisibilityChange()
    onFullscreenChange()
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      document.removeEventListener("fullscreenchange", onFullscreenChange)
      forbidden.forEach((type) => document.removeEventListener(type, prevent, true))
      transfers.forEach((type) => document.removeEventListener(type, blockTransfer, true))
      document.removeEventListener("beforeinput", onInput, true)
      document.removeEventListener("keydown", onKey, true)
      window.removeEventListener("pagehide", onPageHide)
      window.removeEventListener("beforeunload", onPageHide)
    }
  }, [isExamScreen, proctorOn])

  useEffect(() => {
    if (proctorOn && proctor.error) cameraInterrupted.current = true
  }, [proctorOn, proctor.error])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() + serverOffset.current), 1000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const phoneQuery = window.matchMedia("(max-width: 720px)")
    const isPhoneDevice = /Mobi|Android.*Mobile|iPhone|iPod|Windows Phone/i.test(
      navigator.userAgent,
    )
    const update = () => setIsMobilePhone(phoneQuery.matches || isPhoneDevice)
    update()
    phoneQuery.addEventListener("change", update)
    return () => phoneQuery.removeEventListener("change", update)
  }, [])
  const uploading = screen === "upload"
  const active = (isExamScreen || uploading) && !closing && !sessionError
  useEffect(() => {
    if (!active) return
    let disposed = false
    let saving = false
    let queued = false
    async function save() {
      if (disposed || finalizing.current) return
      if (saving) {
        queued = true
        return
      }
      saving = true
      const snapshot = latestAnswers.current
      const version = ++revision.current
      try {
        const response = await fetch(`/api/student/exams/${examId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(12_000),
          body: JSON.stringify({
            action: "heartbeat", ...credentials.current,
            ...(uploading ? { reason: "upload" } : { answers: snapshot, revision: version }),
            cameraInterrupted: cameraInterrupted.current, clipboardBlocks: clipboardBlocks.current,
          }),
        })
        const data = await response.json()
        if (disposed || finalizing.current) return
        if (data.attempt || (!uploading && data.writingEnded)) {
          finishRef.current(uploading ? "upload" : "timeout")
          return
        }
        if ([401, 403, 409].includes(response.status)) {
          setSessionError(data.error || "Return to the student portal to check this attempt.")
          setProctorOn(false)
          exitExamFullscreen()
          return
        }
        if (!response.ok) {
          if (response.status === 400) setError(data.error)
          throw new Error("Save failed")
        }
        const target = uploading ? photoUploadDeadlineAt : deadlineAt
        const end = uploading ? uploadEnds.current : writingEnds.current
        if (data.serverTime) target.current = Math.min(target.current, performance.now() + end - data.serverTime)
        if (snapshot === latestAnswers.current) setSaveState("Saved")
      } catch {
        if (!disposed && !finalizing.current) setSaveState("Reconnecting…")
      } finally {
        saving = false
        if (queued && !disposed) {
          queued = false
          void save()
        }
      }
    }
    saveRef.current = save
    const heartbeat = window.setInterval(save, 10_000)
    // A long period of continuous typing can postpone the debounced save.
    // Flush once more just before the server closes writing.
    const flush = uploading ? undefined : window.setTimeout(save, Math.max(0, deadlineAt.current - performance.now() - 1500))
    window.addEventListener("online", save)
    return () => {
      disposed = true
      saveRef.current = () => undefined
      window.clearInterval(heartbeat)
      window.clearTimeout(flush)
      window.removeEventListener("online", save)
    }
  }, [examId, active, uploading])

  useEffect(() => {
    if (!active || uploading || saveState === "Saved") return
    const delay = saveState === "Reconnecting…" ? 3000 :
      deadlineAt.current - performance.now() < 4000 ? 0 : 500
    const timer = window.setTimeout(() => saveRef.current(), delay)
    return () => window.clearTimeout(timer)
  }, [answers, active, uploading, saveState])

  useEffect(() => {
    if (!active) return
    const tick = () => {
      const end = uploading ? photoUploadDeadlineAt.current : deadlineAt.current
      const seconds = Math.max(0, Math.ceil((end - performance.now()) / 1000))
      if (uploading) setUploadSeconds(seconds)
      else setRemaining(seconds)
      if (!seconds) finishRef.current(uploading ? "upload" : "timeout")
    }
    tick()
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [active, uploading])

  const countdown = useMemo(
    () =>
      exam?.startTime
        ? Math.max(0, Math.ceil((Date.parse(exam.startTime) - now) / 1000))
        : 0,
    [exam?.startTime, now],
  )

  async function enter(event?: FormEvent) {
    event?.preventDefault()
    proctor.enableAlertAudio()
    setBusy(true)
    setError("")
    try {
      const { response, body } = await verifyStudentAccess(examId)
      if (body.serverTime) {
        serverOffset.current = body.serverTime - Date.now()
        setNow(body.serverTime)
      }
      if (body.gate === "early") {
        setGate("early")
        if (body.startTime)
          setExam((current) => current || createExamPreview(examId, body))
        setScreen("preflight")
        setError("")
        return
      }
      if (body.gate === "closed") {
        setGate("closed")
        setError(body.error || "This examination has closed.")
        return
      }
      if (!response.ok)
        throw new Error(body.error || "Unable to enter this exam.")
      setExam(body.exam)
      setGate("")
      proctor.reset()
      setProctorOn(false)
      setScreen("preflight")
    } catch (cause) {
      setGate("")
      setError(cause instanceof Error ? cause.message : "Unable to enter this exam.")
    } finally {
      setBusy(false)
    }
  }

  async function beginExam() {
    proctor.enableAlertAudio()
    if (!proctor.ready || busy) return
    setBusy(true)
    setError("")
    try {
      await enterExamFullscreen()
      credentials.current.clientId ||= crypto.randomUUID()
      const { response, body } = await verifyStudentAccess(examId, "start", credentials.current.clientId)
      if (body.serverTime) {
        serverOffset.current = body.serverTime - Date.now()
        setNow(body.serverTime)
      }
      if (body.gate === "early") {
        exitExamFullscreen()
        setGate("early")
        setExam(createExamPreview(examId, body))
        return
      }
      if (body.gate === "closed") {
        exitExamFullscreen()
        setGate("closed")
        setScreen("gate")
        setError(body.error || "This examination has closed.")
        return
      }
      if (!response.ok) throw new Error(body.error || "Unable to start this exam.")
      setExam(body.exam)
      setGate("")
      credentials.current.attemptId = body.attemptId
      revision.current = body.revision || 0
      clipboardBlocks.current = body.clipboardBlocks || 0
      latestAnswers.current = body.answers || {}
      setAnswers(latestAnswers.current)
      setPhotoAnswers(body.photos || {})
      if (body.uploadUntil) {
        openUpload(body.uploadUntil, body.serverTime)
        return
      }
      proctor.reset()
      setProctorOn(true)
      writingEnds.current = Date.parse(body.deadlineAt)
      const duration = writingEnds.current - body.serverTime
      deadlineAt.current = performance.now() + duration
      setRemaining(Math.max(0, Math.ceil(duration / 1000)))
      setScreen(body.exam.questions.paper1.length ? "paper1" : "paper2")
    } catch (cause) {
      exitExamFullscreen()
      setError(
        cause instanceof Error ? cause.message : "Unable to start this exam.",
      )
    } finally {
      setBusy(false)
    }
  }

  function openUpload(until: string, serverTime: number) {
    uploadEnds.current = Date.parse(until)
    photoUploadDeadlineAt.current = performance.now() + uploadEnds.current - serverTime
    setUploadSeconds(Math.max(0, Math.ceil((uploadEnds.current - serverTime) / 1000)))
    setProctorOn(false)
    setScreen("upload")
    setClosing(null)
    setSaveState("Saved")
    window.scrollTo(0, 0)
    exitExamFullscreen()
  }

  const needsPhotos = Boolean(exam?.photoUploadWindowMinutes && exam.questions.paper2.some((q) => q.allowPhotoUpload))

  async function submit(reason: SubmissionReason) {
    if (!exam || finalizing.current || sessionError || screen === "submitted") return
    finalizing.current = true
    const openPhotos = reason === "timeout" && needsPhotos && !uploading
    const exiting = ["leave", "hidden", "fullscreen"].includes(reason)
    setClosing(reason)
    setBusy(true)
    setError("")
    setProctorOn(false)
    try {
      const payload = {
        ...credentials.current, action: openPhotos ? "open-photo-upload" : "submit", reason,
        revision: ++revision.current, clipboardBlocks: clipboardBlocks.current,
        cameraInterrupted: cameraInterrupted.current,
        answers: uploading || openPhotos ? undefined : latestAnswers.current,
      }
      // Browsers limit the size of keepalive requests. Long essays already have
      // server drafts, so still send the exit notification when the body is large.
      if (exiting && new Blob([JSON.stringify(payload)]).size > 60_000) payload.answers = undefined
      const response = await fetch(`/api/student/exams/${examId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: exiting,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60_000),
      })
      const body = await response.json()
      if (!response.ok) {
        if ([401, 403, 409].includes(response.status) && !openPhotos) {
          setSessionError(body.error || "Return to the student portal to check this attempt.")
          exitExamFullscreen()
          return
        }
        throw new Error(body.error || "Could not confirm your submission.")
      }
      if (openPhotos && body.closesAt) {
        openUpload(body.closesAt, body.serverTime)
        return
      }
      if (!body.attempt) throw new Error("Submission could not be confirmed. Please retry.")
      setAttempt(body.attempt)
      const endedBy: SubmissionReason = body.attempt.endedBy || reason
      setAutoSubmitReason(endedBy === "manual" ? "" : submissionReasons[endedBy])
      setAttemptSummary({
        attemptsUsed: body.attemptsUsed,
        maxAttempts: body.maxAttempts,
        attemptsRemaining: body.attemptsRemaining,
        canRetry: body.canRetry,
      })
      setPaper2Pending(body.paper2Pending)
      setScreen("submitted")
      exitExamFullscreen()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check your connection and try again.")
    } finally {
      setBusy(false)
      finalizing.current = false
    }
  }

  finishRef.current = (reason) => {
    if (!closing && !sessionError) void submit(reason)
  }

  async function savePhoto(questionId: string, file: File | null) {
    if (finalizing.current || photoBusyQuestion) return
    setPhotoBusyQuestion(questionId)
    setError("")
    try {
      const photo = file ? await compressHandwrittenPhoto(file) : null
      const response = await fetch(`/api/student/exams/${examId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...credentials.current, action: "photo", questionId, photo }),
        signal: AbortSignal.timeout(30_000),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || "Photo could not be saved. Please retry.")
      setPhotoAnswers((current) => {
        const next = { ...current }
        if (photo) next[questionId] = photo
        else delete next[questionId]
        return next
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the photo.")
    } finally {
      setPhotoBusyQuestion("")
    }
  }

  function setAnswer(id: string, value: string) {
    if (finalizing.current || performance.now() >= deadlineAt.current) return
    const next = { ...latestAnswers.current, [id]: value }
    if (Object.values(next).reduce((n, text) => n + text.length, 0) > 200_000) {
      setError("The total answer length is limited to 200,000 characters.")
      return
    }
    latestAnswers.current = next
    setSaveState("Saving…")
    setAnswers(next)
  }

  const totalQuestionCount =
    (exam?.questions.paper1.length || 0) + (exam?.questions.paper2.length || 0)
  const answeredQuestionCount = exam ? answeredCount(exam.questions, answers) : 0
  const answerProgress =
    totalQuestionCount > 0
      ? Math.round((answeredQuestionCount / totalQuestionCount) * 100)
      : 0

  const totalScore =
    (attempt?.objectiveScore || 0) +
    (attempt?.theoryMax !== undefined ? attempt.theoryScore || 0 : 0)
  const totalMaximum =
    (attempt?.objectiveMax || 0) +
    (attempt?.theoryMax !== undefined ? attempt.theoryMax : 0)
  const overallPercentage = totalMaximum ? (totalScore / totalMaximum) * 100 : 0
  const overallGrade = attempt
    ? percentageGrade(totalScore, totalMaximum, exam?.gradeBands || [])
    : null
  const overallGradeTone = overallGrade
    ? gradeToneFor(overallGrade, overallPercentage)
    : "pending"
  const theoryMarkingPending = Boolean(
    attempt &&
      attempt.theoryMax === undefined &&
      exam?.questions.paper2.length,
  )
  const releaseTime = exam?.answersAvailableAt || exam?.endTime
  const examClosed = Boolean(releaseTime && now >= Date.parse(releaseTime))

  async function viewAnswerKey() {
    setAnswerKeyLoading(true)
    setAnswerKeyError("")
    try {
      const response = await fetch(`/api/student/exams/${examId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "answer-key" }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error || "Could not load the answers.")
      if (!body.available) {
        setAnswerKeyError(
          `Answers will be available after the exam closes at ${new Date(body.closesAt).toLocaleString()}.`,
        )
        return
      }
      setAnswerKeyData(body as AnswerKey)
    } catch (cause) {
      setAnswerKeyError(cause instanceof Error ? cause.message : "Could not load the answers.")
    } finally {
      setAnswerKeyLoading(false)
    }
  }

  if (!identityReady)
    return <main className="student-page"><div className="student-gate"><Brand /><span className="eyebrow">STUDENT ACCOUNT</span><h1>Checking your sign-in</h1><p>Verifying your student session before opening the exam.</p></div></main>

  if (identityError)
    return <main className="student-page"><div className="student-gate"><Brand /><span className="eyebrow">STUDENT ACCOUNT</span><h1>Sign-in required</h1><p>{identityError}</p><a className="primary-button" href={`/student?next=${encodeURIComponent(`/exam/${examId}`)}`}>Return to student sign-in</a></div></main>

  if (sessionError || (closing && screen !== "submitted")) {
    const photos = closing === "timeout" && needsPhotos
    return (
      <main className="student-page">
        <section className="student-gate" role="status">
          <span className="student-gate-icon">
            <UiIcon name={sessionError || error ? "attention" : photos ? "camera" : "send"} size={24} />
          </span>
          <h1>{sessionError ? "Check your attempt" : busy
            ? photos ? "Opening photo upload" : "Submitting your exam"
            : "Waiting for confirmation"}</h1>
          <p>{sessionError || error || "Keep this page open while the server confirms your saved work."}</p>
          {sessionError ? <a className="primary-button" href="/student?view=history">Go to history</a>
            : !busy && closing && <button className="primary-button" onClick={() => void submit(closing)}>
              <UiIcon name="retry" /> Try again
            </button>}
        </section>
      </main>
    )
  }

  if (screen === "submitted")
    return (
      <main className="student-page">
        <section className="student-result">
          <span className="result-check"><UiIcon name="check" size={32} /></span>
          <span className="eyebrow">SUBMISSION RECEIVED</span>
          <h1>Exam submitted</h1>
          <p>
            {autoSubmitReason
              ? `Your exam was submitted automatically (${autoSubmitReason.toLowerCase()}). Your teacher will review the result.`
              : "Your responses have been saved. AI marking is provisional and your teacher will review the result."}
          </p>
          {attemptSummary && (
            <div className="pending-banner">
              Attempt {attemptSummary.attemptsUsed} of {attemptSummary.maxAttempts} submitted.
              {attemptSummary.canRetry && exam && now < Date.parse(exam.endTime)
                ? ` You have ${attemptSummary.attemptsRemaining} ${attemptSummary.attemptsRemaining === 1 ? "attempt" : "attempts"} remaining before the exam closes.`
                : attemptSummary.attemptsRemaining > 0
                  ? ` ${attemptSummary.attemptsRemaining} ${attemptSummary.attemptsRemaining === 1 ? "attempt" : "attempts"} remain, but the exam is closed.`
                  : " No attempts remain."}
            </div>
          )}
          <div className="result-score">
            <div>
              <small>PAPER 1 · OBJECTIVE</small>
              <strong>
                {attempt?.objectiveScore ?? 0}
                <i> / {attempt?.objectiveMax ?? 0}</i>
              </strong>
            </div>
            {attempt?.theoryMax !== undefined && (
              <div>
                <small>PAPER 2 · THEORY</small>
                <strong>
                  {attempt.theoryScore ?? 0}
                  <i> / {attempt.theoryMax}</i>
                </strong>
              </div>
            )}
          </div>
          {attempt && (
            <div className={`result-grade grade-${overallGradeTone}`}>
              <small>{theoryMarkingPending ? "PROVISIONAL GRADE" : "OVERALL GRADE"}</small>
              <strong>{overallGrade || "—"}</strong>
              <span>
                {theoryMarkingPending
                  ? "Paper 2 is still being marked, so this grade may change."
                  : overallGrade
                    ? gradeRecommendation(overallGrade, overallGradeTone)
                    : "Your overall grade is not available yet."}
              </span>
            </div>
          )}
          {paper2Pending && (
            <div className="pending-banner">
              Theory responses are saved and waiting for AI grading. Your
              teacher will see the updated report when grading is available.
            </div>
          )}
          <div className="answer-review-panel">
            <div>
              <strong><UiIcon name={examClosed ? "review" : "lock"} /> Review correct answers</strong>
              <small>
                {examClosed
                  ? "The examination is closed. You can now review the answer key."
                  : `Answers unlock after all writing and upload windows close at ${new Date(releaseTime || "").toLocaleString()}.`}
              </small>
            </div>
            <button
              className="secondary-button"
              onClick={() => void viewAnswerKey()}
              disabled={!examClosed || answerKeyLoading}
            >
              {answerKeyLoading ? "Loading…" : answerKeyData ? "Answers shown" : "View answers"}
            </button>
          </div>
          {answerKeyError && <div className="inline-error">{answerKeyError}</div>}
          {answerKeyData && (
            <div className="answer-key-list">
              {answerKeyData.paper1.map((question, index) => {
                const correct = question.options.find(
                  (option) => option.id === question.correctOptionId,
                )
                return (
                  <article key={question.id}>
                    <small>QUESTION {index + 1}</small>
                    <strong><ExamText text={question.stem} /></strong>
                    <span>Correct answer · {correct?.label}. <ExamText text={correct?.text || ""} /></span>
                  </article>
                )
              })}
              {answerKeyData.paper2.map((question, index) => (
                <article key={question.id}>
                  <small>THEORY {index + 1}</small>
                  <strong><ExamText text={question.prompt} /></strong>
                  <span>Model answer · <ExamText text={question.expectedAnswer || "See the marking guide."} /></span>
                </article>
              ))}
            </div>
          )}
          <small className="receipt-id">
            SUBMISSION ID · {attempt?.id.slice(0, 8).toUpperCase()}
          </small>
          {attemptSummary?.canRetry && exam && now < Date.parse(exam.endTime) && (
            <a className="primary-button" href={`/exam/${examId}`}>
              <UiIcon name="retry" /> Retry exam · {attemptSummary.attemptsRemaining} left
            </a>
          )}
          <a className="primary-button" href="/student?view=history"><UiIcon name="history" /> View attempt history</a>
        </section>
      </main>
    )

  if (screen === "preflight") {
    const cameraStatus = proctor.error
      ? "Camera check needs attention"
      : !proctor.active
        ? "Starting camera and face check…"
        : proctor.faceCount === null
          ? "Camera is on; checking your face…"
          : proctor.faceCount === 0
            ? "No face detected yet. You can still start; the exam will beep if this continues."
            : "Camera check ready. You can move naturally during the exam."
    const cameraStatusClass = proctor.error
      ? "preflight-status is-error"
      : proctor.ready
        ? "preflight-status is-ready"
        : "preflight-status is-waiting"

    return (
      <main className="student-page student-preflight-page">
        <section className="student-preflight">
          <Brand />
          <div className="preflight-heading">
            <span className="eyebrow">PRE-EXAM CAMERA CHECK</span>
            <h1>Get set before the exam</h1>
            {exam?.title && (
              <div className="preflight-exam-label">
                <strong>{exam.title}</strong>
                {exam.subject && <span>{exam.subject} · WASSCE Standard</span>}
              </div>
            )}
            <p>
              The timer starts when you first start this attempt. If you reconnect, your original deadline still applies.
            </p>
          </div>

          <div className="preflight-layout">
            <section className="preflight-camera-card">
              <div className="preflight-video-shell">
                <video ref={proctor.videoRef} autoPlay muted playsInline />
                <span className="preflight-live">
                  <UiIcon name="camera" /> LIVE CAMERA CHECK
                </span>
              </div>
              <div
                className={cameraStatusClass}
                role="status"
                aria-live="polite"
              >
                <i />
                <span>{cameraStatus}</span>
              </div>
              {proctor.error && (
                <div className="preflight-camera-error">
                  {proctor.error}
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={proctor.retry}
                  >
                    Retry camera
                  </button>
                </div>
              )}
              <p className="preflight-privacy">
                <UiIcon name="shield" /> Your camera preview stays on this device. Only answer photos you choose are uploaded.
              </p>
            </section>

            <section className="preflight-guidelines">
              <span className="eyebrow">EXAM RULES</span>
              <h2>Before you start</h2>
              <div className="exam-rules">
                <p><UiIcon name="full" /><span><strong>Stay in fullscreen.</strong> Switching tabs or apps, exiting fullscreen, refreshing or leaving the page submits your work during writing.</span></p>
                <p><UiIcon name="pasteBlocked" /><span><strong>Write your own answers.</strong> Copying, pasting, dragging text and printing are blocked.</span></p>
                <p><UiIcon name="saved" /><span><strong>Watch the save indicator.</strong> Only work received before time runs out counts. If disconnected, reconnect on this page.</span></p>
                {!!exam?.photoUploadWindowMinutes && <p><UiIcon name="camera" /><span><strong>Handwritten answers.</strong> Write during the exam. After writing ends, you have {exam.photoUploadWindowMinutes} minutes to upload approved photos with camera checks paused.</span></p>}
              </div>
              <div className="preflight-warning-note">
                <strong><UiIcon name="scan" /> Face presence reminder</strong>
                <p>Move naturally and look down to write. If no face is visible for about two seconds, a beep repeats until a face is visible. This never locks or submits your exam.</p>
                <p>Your teacher can see camera interruptions, blocked clipboard actions, session changes and how the exam ended.</p>
              </div>
              <div className="preflight-candidate">
                <span>
                  {candidateName.trim().slice(0, 1).toUpperCase() || "S"}
                </span>
                <div>
                  <strong>{candidateName}</strong>
                  <small>Candidate number · {candidateNumber}</small>
                </div>
              </div>
            </section>
          </div>

          <div className="preflight-footer">
            <div className="preflight-countdown" aria-live="polite">
              <small>
                {gate === "early" && countdown > 0
                  ? "EXAM OPENS IN"
                  : "EXAM STATUS"}
              </small>
              <strong>
                {gate === "early" && countdown > 0
                  ? formatWaitClock(countdown)
                  : countdown === 0
                    ? "Ready to start"
                    : formatWaitClock(countdown)}
              </strong>
              {exam?.startTime && (
                <span>
                  Scheduled for {new Date(exam.startTime).toLocaleString()}
                </span>
              )}
            </div>
            <div className="preflight-actions">
              <button
                className="primary-button"
                type="button"
                onClick={beginExam}
                disabled={busy || !proctor.ready || countdown > 0}
              >
                {busy
                  ? "Checking exam availability…"
                  : countdown > 0
                    ? "Waiting for exam to open"
                    : !proctor.ready
                      ? "Starting camera check…"
                      : "Start exam"} <UiIcon name="next" />
              </button>
              <button
                className="waiting-edit"
                type="button"
                onClick={() => window.location.assign("/student")}
              >
                <UiIcon name="back" /> Back to student dashboard
              </button>
            </div>
          </div>
          {error && <div className="inline-error">{error}</div>}
        </section>
      </main>
    )
  }

  if (screen === "gate")
    return (
      <main className="student-page">
        <section className="student-gate">
          <Brand />
          <span className="student-gate-icon" aria-hidden="true">
            <UiIcon name="lock" size={24} />
          </span>
          <span className="eyebrow">ASSIGNED EXAM ACCESS</span>
          <h1>Ready to begin?</h1>
          <p>
            This examination is assigned to your student account. Confirm your
            identity below to continue to the camera check.
          </p>
          {gate === "early" && (
            <div className="schedule-banner">
              <span><UiIcon name="clock" /></span>
              <div>
                <strong>Exam has not started yet</strong>
                <small>
                  {countdown
                    ? `Opens in ${formatWaitClock(countdown)}`
                    : "The exam opens shortly. Enter when the timer reaches zero."}
                </small>
              </div>
            </div>
          )}
          {gate === "closed" && <a className="secondary-button" href="/student?view=history"><UiIcon name="history" /> View history</a>}
          <form onSubmit={enter} className="gate-form">
            <div className="preflight-candidate account-candidate">
              <span>{candidateName.trim().slice(0, 1).toUpperCase() || "S"}</span>
              <div><strong>{candidateName}</strong><small>Student ID · {studentProfile?.studentNumber}</small></div>
            </div>
            {error && <div className="inline-error">{error}</div>}
            <button
              className="primary-button wide"
              disabled={busy || !studentProfile}
            >
              {busy ? "Checking assigned exam…" : "Continue to camera check"} <UiIcon name="next" />
            </button>
          </form>
          <div className="privacy-note">
            After your assignment is verified, you’ll complete a local camera check
            before the exam. Camera frames stay on this device.
          </div>
        </section>
      </main>
    )
  if (!exam)
    return (
      <main className="student-page">
        <div className="student-gate">
          <Brand />
          <span className="eyebrow">EXAM NOT FOUND</span>
          <h1>This exam link is unavailable</h1>
          <p>Check the link with your invigilator and try again.</p>
        </div>
      </main>
    )

  if (screen === "upload") {
    const photoQuestions = exam.questions.paper2.filter((question) => question.allowPhotoUpload)
    return (
      <main className="student-page student-upload-page">
        <section className="student-upload-card">
          <span className="eyebrow">HANDWRITTEN ANSWER UPLOAD</span>
          <h1>Photograph your written work</h1>
          <p>
            Your timed writing period is over. Camera checks are paused while you photograph and upload the approved answers. Each photo must finish uploading before the timer ends. Saved photos are submitted automatically at the deadline.
          </p>
          <div className="upload-countdown">
            <span>UPLOAD WINDOW REMAINING</span>
            <strong>{formatClock(uploadSeconds)}</strong>
          </div>
          <form onSubmit={(event) => { event.preventDefault(); void submit("manual") }} className="photo-upload-list">
            {photoQuestions.map((question, index) => (
              <article className="photo-upload-question" key={question.id}>
                <div>
                  <span className="eyebrow">QUESTION {question.label || exam.questions.paper2.indexOf(question) + 1} · {question.marks} MARKS</span>
                  <h2><ExamText text={question.prompt} /></h2>
                </div>
                {photoAnswers[question.id] ? (
                  <div className="photo-preview-wrap">
                    <strong><UiIcon name="saved" /> Photo saved</strong>
                    <img src={photoAnswers[question.id]} alt={`Handwritten answer for question ${index + 1}`} />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={uploadSeconds <= 0 || busy || Boolean(photoBusyQuestion)}
                      onClick={() => void savePhoto(question.id, null)}
                    >
                      <UiIcon name="delete" /> Remove photo
                    </button>
                  </div>
                ) : (
                  <label className="photo-picker">
                    <strong><UiIcon name="camera" /> {photoBusyQuestion === question.id ? "Uploading photo…" : "Take or choose a photo"}</strong>
                    <small>Keep the whole page in focus and make sure your writing is readable.</small>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={uploadSeconds <= 0 || busy || Boolean(photoBusyQuestion)}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0]
                        event.currentTarget.value = ""
                        if (file) void savePhoto(question.id, file)
                      }}
                    />
                  </label>
                )}
              </article>
            ))}
            <div className="upload-camera-note" role="status">
              {saveState === "Reconnecting…" ? "Connection lost. Reconnect before the upload timer ends." : "Your typed answers are locked. Check that each photo says “Photo saved” before submitting."}
            </div>
            {error && <div className="inline-error" role="alert">{error}</div>}
            <button className="primary-button wide" type="submit" disabled={busy || Boolean(photoBusyQuestion)}>
              <UiIcon name="send" /> {busy ? "Submitting and marking…" : "Submit answers for AI marking"}
            </button>
          </form>
        </section>
      </main>
    )
  }

  const questions =
    screen === "paper2" ? exam.questions.paper2 : exam.questions.paper1
  return (
    <main
      className="student-exam-shell exam-no-select"
      data-mobile-phone={isMobilePhone ? "true" : undefined}
    >
      <header className="student-exam-header">
        <Brand />
        <div className="student-mobile-face-alert">
          <span className="student-mobile-face-preview">
            <video ref={proctor.headerVideoRef} autoPlay muted playsInline />
            <i className={proctor.error || proctor.missingFace ? "is-alert" : ""} />
          </span>
          <span className="student-mobile-face-label">
            {proctor.error ? "Camera interrupted" : proctor.missingFace
              ? "Face not visible"
              : "Face check"}
          </span>
          <span
            className={
              proctor.error || proctor.missingFace
                ? "student-mobile-notification is-alert"
                : "student-mobile-notification"
            }
            role="img"
            aria-label={
              proctor.error ? "Camera interrupted" : proctor.missingFace
                ? "No face detected. A reminder beep is sounding."
                : "Face detection is monitoring face presence."
            }
          >
            <UiIcon name={proctor.error ? "cameraOff" : proctor.missingFace ? "alert" : "bell"} />
            {proctor.missingFace && (
              <b aria-hidden="true">!</b>
            )}
          </span>
        </div>
        <div className="student-exam-subject">
          <strong>{exam.title}</strong>
          <small>{exam.subject} · WASSCE Standard</small>
        </div>
        <div className={remaining < 300 ? "exam-clock urgent" : "exam-clock"}>
          <span><UiIcon name="timer" /> TIME REMAINING</span>
          <strong>{formatClock(remaining)}</strong>
        </div>
        <span className={proctor.error ? "proctor-badge camera-warning" : "proctor-badge proctor-active"}>
          <UiIcon name={proctor.error ? "cameraOff" : "scan"} /> {proctor.error ? "Camera interrupted" : proctor.active ? "Camera checks on" : "Starting camera checks"}
        </span>
      </header>
      <div className="student-progress">
        <span role="status" className={saveState === "Reconnecting…" ? "save-offline" : "save-state"}>
          <UiIcon name={saveState === "Saved" ? "saved" : saveState === "Saving…" ? "clock" : "offline"} /> {saveState}
        </span>
        <div
          role="progressbar"
          aria-label="Exam questions answered"
          aria-valuemin={0}
          aria-valuemax={totalQuestionCount}
          aria-valuenow={answeredQuestionCount}
        >
          <i
            style={{
              width: `${answerProgress}%`,
            }}
          />
        </div>
        <small>
          {answeredQuestionCount} of {totalQuestionCount}{" "}
          questions answered
        </small>
      </div>
      <div className="exam-workspace">
        <section className="question-area">
          {proctor.error && <div className="camera-retry" role="alert">
            <span><UiIcon name="cameraOff" /> Camera interrupted. You can keep writing.</span>
            <button type="button" onClick={proctor.retry}><UiIcon name="retry" /> Retry camera</button>
          </div>}
          <div className="question-list">
            {screen === "paper1"
              ? (questions as ObjectiveQuestion[]).map((question, index) => (
                  <article
                    id={`question-${question.id}`}
                    className="student-question"
                    key={question.id}
                  >
                    <span className="question-count">
                      QUESTION {index + 1} <i>{question.marks || 1} mark</i>
                    </span>
                    <h2><ExamText text={question.stem} /></h2>
                    <div className="student-options">
                      {question.options.map((option) => (
                        <label
                          className={
                            answers[question.id] === option.id
                              ? "student-option picked"
                              : "student-option"
                          }
                          key={option.id}
                        >
                          <input
                            type="radio"
                            name={question.id}
                            value={option.id}
                            checked={answers[question.id] === option.id}
                            onChange={() => setAnswer(question.id, option.id)}
                          />
                          <b>{option.label}</b>
                          <span><ExamText text={option.text} /></span>
                          {answers[question.id] === option.id && <i><UiIcon name="tick" /></i>}
                        </label>
                      ))}
                    </div>
                  </article>
                ))
              : (questions as TheoryPart[]).map((question, index) => (
                  <TheoryResponse
                    question={{
                      ...question,
                      label: question.label || String(index + 1),
                    }}
                    answers={answers}
                    setAnswer={setAnswer}
                    key={question.id}
                  />
                ))}
            {!questions.length && (
              <div className="no-questions">
                There are no questions in this paper. Choose the other paper or
                contact your invigilator.
              </div>
            )}
          </div>
          <footer className="exam-submit-bar">
            <span>
              <UiIcon name="shield" /> {saveState === "Reconnecting…" ? "Connection lost. Keep this page open." : "Fullscreen exam · " + candidateNumber}
            </span>
            {screen === "paper1" && exam.questions.paper2.length > 0 ? (
              <button
                key="continue"
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  setError("")
                  setScreen("paper2")
                  window.scrollTo(0, 0)
                }}
              >
                Paper 2 · Continue <UiIcon name="next" />
              </button>
            ) : needsPhotos ? (
              <button type="button" className="primary-button" disabled>
                <UiIcon name="camera" /> Photo upload in {formatClock(remaining)}
              </button>
            ) : (
              <button key="submit" type="button" className="primary-button" disabled={busy} onClick={() => void submit("manual")}>
                Submit examination <UiIcon name="send" />
              </button>
            )}
          </footer>
          {error && <div className="inline-error">{error}</div>}
        </section>
        <aside className="question-nav">
          <div>
            <span className="eyebrow">QUESTION NAVIGATOR</span>
            <h3>{screen === "paper1" ? "Paper 1" : "Paper 2"}</h3>
            <div className="question-nav-grid">
              {(screen === "paper1"
                ? exam.questions.paper1
                : exam.questions.paper2
              ).map((question, index) => (
                <button
                  type="button"
                  className={
                    hasAnswer(question, answers)
                      ? "answered"
                      : ""
                  }
                  key={question.id}
                  onClick={() =>
                    document
                      .getElementById(`question-${question.id}`)
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  }
                >
                  {index + 1}
                </button>
              ))}
            </div>
          </div>
          <div className="nav-legend">
            <span>
              <i className="answered-dot" />
              Answered
            </span>
            <span>
              <i />
              Unanswered
            </span>
          </div>
          <div className="candidate-card">
            <span>{candidateName.slice(0, 1).toUpperCase()}</span>
            <div>
              <strong>{candidateName}</strong>
              <small>{candidateNumber}</small>
            </div>
          </div>
          {proctorOn && (
            <div className="camera-card">
              <video ref={proctor.videoRef} autoPlay muted playsInline />
              <span
                className={
                  proctor.missingFace || proctor.error
                    ? "camera-status warning"
                    : "camera-status"
                }
              >
                <i />
                {proctor.error
                  ? "Camera check needs attention"
                  : proctor.missingFace
                    ? `No face detected · reminder beep · ${Math.ceil(proctor.missingFaceSeconds)}s`
                    : proctor.faceCount === 0
                      ? "No face detected yet"
                      : proctor.active
                        ? "Checking for face presence"
                        : "Starting camera…"}
              </span>
              {proctor.error && <small>{proctor.error}</small>}
            </div>
          )}
        </aside>
      </div>
    </main>
  )
}
