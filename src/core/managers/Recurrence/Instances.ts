import { format } from "date-fns";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig, statusTypeNames } from "../../../interfaces/Enums.js";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { formatDateStringAsPerSettings } from "../../../utils/DateTimeCalculations.js";
import { calendarDay } from "./Rule.js";

export type ModifiedInstance = { instance: string; [key: string]: unknown };
const excluded = new Set<string>([
 Key.ID, Key.LegacyID, Key.FilePath, Key.TaskLocation, Key.Body, Key.Description, Key.DescriptionMinimized,
 Key.SubTasks, Key.SubTasksMinimized, Key.SubTasksProgress, Key.Recurrence, Key.TimeEntries,
 Key.PomodoroProgress, "recurrenceAnchor", "modifiedInstances", "recurrenceInstance",
]);

export function canOverrideInstanceProperty(key: string) { return !excluded.has(key); }

export function instanceDay(value: unknown): string | undefined {
 const day = value instanceof Date && Number.isFinite(+value) ? value.toISOString().slice(0, 10) : value;
 if (typeof day !== "string") return;
 try { calendarDay(day); return day; } catch { return; }
}

export function universalDateKey(settings: globalSettingsData): string {
 return settings.universalDate || Key.ScheduledDate;
}

export function occurrenceDay(settings: globalSettingsData, task: taskItem, key = universalDateKey(settings)) {
 const value = task[key];
 if (typeof value !== "number" || !Number.isFinite(new Date(value).getTime())) return;
 return settings.taskProperties?.some(p => p.key === key && p.type === PropertyTypeConfig.date)
  ? formatDateStringAsPerSettings(value, "yyyy-MM-dd")
  : format(value, "yyyy-MM-dd");
}

export function occurrenceDateValue(settings: globalSettingsData, day: string, existing?: unknown, key = universalDateKey(settings)) {
 const midnight = calendarDay(day);
 const type = settings.taskProperties?.find(p => p.key === key)?.type;
 if (type === PropertyTypeConfig.date) return +midnight + 43_200_000;
 const date = new Date(`${day}T00:00:00`);
 if (type === PropertyTypeConfig.dateTime && typeof existing === "number") {
  const time = new Date(existing);
  date.setHours(time.getHours(), time.getMinutes(), time.getSeconds(), time.getMilliseconds());
 }
 return +date;
}

export function readModifiedInstances(frontmatter?: Record<string, unknown>): Map<string, ModifiedInstance> {
 const result = new Map<string, ModifiedInstance>();
 for (const field of ["completeInstances", "skippedInstances", "skipInstances"] as const) {
  const values = frontmatter?.[field];
  if (!Array.isArray(values)) continue;
  for (const value of values) {
   const instance = instanceDay(value);
   if (!instance) continue;
   result.set(instance, field === "completeInstances" ? { instance, completedDate: instance } : { instance, skipped: true });
  }
 }
 if (Array.isArray(frontmatter?.modifiedInstances)) for (const row of frontmatter.modifiedInstances) {
  const instance = instanceDay(row?.instance);
  if (instance) result.set(instance, { ...result.get(instance), ...row, instance });
 }
 return result;
}

export function writeModifiedInstances(frontmatter: Record<string, unknown>, instances: Map<string, ModifiedInstance>) {
 frontmatter.modifiedInstances = [...instances.values()].sort((a, b) => a.instance.localeCompare(b.instance));
 for (const field of ["completeInstances", "skippedInstances", "skipInstances"]) delete frontmatter[field];
}

export function instanceCompleted(settings: globalSettingsData, row: ModifiedInstance) {
 const statusKey = settings.taskProperties?.find(p => p.key === Key.Status)?.id ?? "status";
 const status = row[statusKey] ?? row.status;
 return row.completedDate != null || settings.customStatuses.some(s => s.name === status && s.type === statusTypeNames.DONE);
}
