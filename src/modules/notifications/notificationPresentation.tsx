// How a notification looks, shared by the notification centre and the bell: an icon for the
// kind of work, a tone (alert, warn, ok, attention, neutral) and a due-date chip read from the
// text. Modelled on the UWAZI notification centre.
import {
  AlarmClock,
  Bell,
  CalendarDays,
  ClipboardList,
  FileCheck2,
  FileText,
  FolderKanban,
  Mail,
  Megaphone,
  Microscope,
  Plane,
  type LucideIcon,
} from "lucide-react";
import "./notification-cards.css";

export type NotificationLike = {
  title?: string | null;
  body?: string | null;
  entity_type?: string | null;
  reminder_kind?: string | null;
  priority?: string | null;
  read_at?: string | null;
};

export type NotificationTone = "danger" | "warning" | "success" | "attention" | "neutral";

const textOf = (item: NotificationLike) =>
  `${item.title || ""} ${item.body || ""} ${item.entity_type || ""} ${item.reminder_kind || ""}`.toLowerCase();

export function notificationTone(item: NotificationLike): NotificationTone {
  const text = textOf(item);
  if (item.priority === "Critical") return "danger";
  if (/overdue|past due|rejected|failed|blocked/.test(text)) return "danger";
  if (item.priority === "High" || /due soon|due today|deadline|awaiting|action required|changes requested|returned for correction/.test(text)) return "warning";
  if (/completed|approved|published|finalised|finalized|restored/.test(text)) return "success";
  if (!item.read_at || /assigned|allocated|new task|new assignment|research task/.test(text)) return "attention";
  return "neutral";
}

/** An icon that says what kind of work the notification is about. */
export function notificationIcon(item: NotificationLike): LucideIcon {
  const type = (item.entity_type || "").toLowerCase();
  const text = textOf(item);
  if (item.reminder_kind || /due soon|overdue|reminder/.test(text)) return AlarmClock;
  if (type === "knowledge" || type === "document" || type.startsWith("document_")) return /review/.test(text) ? FileCheck2 : FileText;
  if (type === "generated_document") return FileText;
  if (type.includes("meeting")) return CalendarDays;
  if (type === "notice") return Megaphone;
  if (type === "leave_request") return Plane;
  if (type.startsWith("research")) return Microscope;
  if (type.includes("task")) return ClipboardList;
  if (type.startsWith("assignment")) return FolderKanban;
  if (/message|email/.test(type)) return Mail;
  return Bell;
}

export function NotificationIcon({ item, size = 18 }: { item: NotificationLike; size?: number }) {
  const Icon = notificationIcon(item);
  return (
    <span className={`notification-kind-icon notification-kind-${notificationTone(item)}`} aria-hidden="true">
      <Icon size={size} strokeWidth={1.9} />
    </span>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today in Nairobi (UTC+3) as days since 1970, so due dates compare by calendar day. */
const nairobiDayNumber = (now: Date) => Math.floor((now.getTime() + 3 * 3600 * 1000) / 86400000);

export type NotificationDue = { daysLeft: number; label: string; tone: "alert" | "warn" | "plain" };

/** A due date written in the text, such as "Due 16 Dec 2026" or "was due on 3 Dec 2026". */
export function notificationDue(item: NotificationLike, now = new Date()): NotificationDue | null {
  const match = `${item.title || ""} ${item.body || ""}`.match(/\bdue (?:by |on )?(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})\b/i);
  if (!match) return null;
  const month = MONTHS.findIndex((name) => name.toLowerCase() === match[2].toLowerCase());
  if (month < 0) return null;
  const dueDay = Math.floor(Date.UTC(Number(match[3]), month, Number(match[1])) / 86400000);
  const daysLeft = dueDay - nairobiDayNumber(now);
  const day = `${Number(match[1])} ${MONTHS[month]} ${match[3]}`;
  if (daysLeft < 0) return { daysLeft, label: `Overdue since ${day}`, tone: "alert" };
  if (daysLeft === 0) return { daysLeft, label: "Due today", tone: "warn" };
  return { daysLeft, label: `Due ${day} · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left`, tone: daysLeft <= 3 ? "warn" : "plain" };
}

export function NotificationDueChip({ item }: { item: NotificationLike }) {
  const due = notificationDue(item);
  if (!due) return null;
  return (
    <span className={`notification-chip notification-chip-${due.tone}`}>
      <CalendarDays size={13} strokeWidth={2} aria-hidden="true" />
      {due.label}
    </span>
  );
}

/** "Just now", "12 min ago", "14:05" today, otherwise "8 Dec, 14:05". */
export function notificationAgo(createdAt: string, now = new Date()) {
  const when = new Date(createdAt);
  const minutes = Math.floor((now.getTime() - when.getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const time = when.toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (when.toDateString() === now.toDateString()) return time;
  return `${when.getDate()} ${MONTHS[when.getMonth()]}, ${time}`;
}
