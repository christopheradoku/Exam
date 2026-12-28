import {
  ArrowLeft, ArrowRight, Bell, BellRing, CalendarCheck, CalendarClock, Camera,
  CameraOff, ChartColumn, Check, ChevronRight, CircleCheck, CircleHelp, ClipboardCheck,
  ClipboardX, Clock3, CloudCheck, CloudOff, Copy, ExternalLink, FileText, GraduationCap,
  History, Info, KeyRound, LayoutDashboard, Link2, LockKeyhole, LogOut, Maximize,
  Pencil, Plus, RotateCcw, ScanFace, Send, Settings, ShieldAlert, ShieldCheck, Shuffle,
  Timer, Trash2, UserPlus, Users, X,
} from "lucide-react"

const icons = {
  home: LayoutDashboard, exam: FileText, results: ChartColumn, settings: Settings,
  help: CircleHelp, shield: ShieldCheck, camera: Camera, users: Users, check: CircleCheck,
  chevron: ChevronRight, external: ExternalLink, link: Link2, close: X, plus: Plus,
  info: Info, delete: Trash2, logout: LogOut, edit: Pencil, copy: Copy, addStudent: UserPlus,
  key: KeyRound, schedule: CalendarClock, ready: CalendarCheck, history: History,
  lock: LockKeyhole, clock: Clock3, send: Send, tick: Check, back: ArrowLeft, next: ArrowRight,
  bell: Bell, alert: BellRing, retry: RotateCcw, student: GraduationCap, review: ClipboardCheck,
  pasteBlocked: ClipboardX, full: Maximize, timer: Timer, shuffle: Shuffle, scan: ScanFace,
  cameraOff: CameraOff, attention: ShieldAlert, saved: CloudCheck, offline: CloudOff,
}
export type IconName = keyof typeof icons

export function UiIcon({ name, size = "1em" }: { name: IconName; size?: number | string }) {
  const Icon = icons[name]
  return <Icon className="ui-icon" size={size} aria-hidden="true" />
}
