import { DEFAULT_SETTINGS, type globalSettingsData } from "../interfaces/GlobalSettings.js";

type CalendarSettings = globalSettingsData["calendarView"];
type MovedSetting = "calendarShowRecurringOccurrences" | "calendarShowCompletedTasks" | "calendarShowAllDayRow"
	| "calendarTimeDisplay" | "googleCalendarVaultId" | "googleCalendarEventColor";
type StoredSettings = Partial<Record<MovedSetting, unknown>> & { calendarView?: Partial<CalendarSettings> };

export function migrateCalendarView(stored?: StoredSettings): CalendarSettings {
	const next = { ...DEFAULT_SETTINGS.data.calendarView, ...stored?.calendarView };
	for (const key of ["calendarShowRecurringOccurrences", "calendarShowCompletedTasks", "calendarShowAllDayRow"] as const) {
		if (typeof next[key] !== "boolean") next[key] = DEFAULT_SETTINGS.data.calendarView[key];
		const value = stored?.[key];
		if (typeof stored?.calendarView?.[key] !== "boolean" && typeof value === "boolean") next[key] = value;
	}
	const display = stored?.calendarView?.calendarTimeDisplay ?? stored?.calendarTimeDisplay;
	if (display === "assigned" || display === "actual" || display === "both") next.calendarTimeDisplay = display;
	else next.calendarTimeDisplay = DEFAULT_SETTINGS.data.calendarView.calendarTimeDisplay;
	for (const key of ["googleCalendarVaultId", "googleCalendarEventColor"] as const) {
		const value = stored?.calendarView?.[key] ?? stored?.[key];
		if (typeof value === "string") next[key] = value;
	}
	if (typeof next.newNoteFolder !== "string") next.newNoteFolder = DEFAULT_SETTINGS.data.calendarView.newNoteFolder;
	next.autoConvertEventToNote = next.autoConvertEventToNote === true;
	next.syncEventNoteContent = next.syncEventNoteContent === true;
	return next;
}
