import { format } from "date-fns";
import { pauseSeconds, sessionSeconds } from "../../../core/managers/Pomodoro/TimeEntries.js";
import { formatClockTime } from "../../../utils/TimeEstimate.js";
import type { CalendarTask } from "./TaskCard.js";

function duration(seconds: number) {
 return [Math.floor(seconds / 3600) && `${Math.floor(seconds / 3600)}h`,
  Math.floor(seconds % 3600 / 60) && `${Math.floor(seconds % 3600 / 60)}m`, `${Math.floor(seconds % 60)}s`]
  .filter(Boolean).join(" ");
}

export function calendarCardDetails(entry: CalendarTask, now = Date.now()): [string, string][] {
 const session = entry.session;
 const clock = (minutes: number | null) => minutes === null ? "—" : formatClockTime(minutes);
 if (!session) return [
  ["Start time", clock(entry.startMinutes)],
  ["End time", clock(entry.endMinutes)],
  ["Pause duration", "—"],
  ["Time spent", "—"],
 ];

 const start = Date.parse(session.startTime);
 const end = session.endTime === undefined ? now : Date.parse(session.endTime);
 const timestamp = (value: number) => format(value, "MMM d, HH:mm:ss");
 return [
  ["Start time", timestamp(start)],
  ["End time", session.endTime === undefined ? "In progress" : timestamp(end)],
  ["Pause duration", duration(pauseSeconds(session.pauseTotal))],
  ["Time spent", duration(sessionSeconds(start, end, session.pauseTotal))],
 ];
}
