import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../interfaces/Enums.js";
import { EMPTY_TASK_ITEM } from "../../interfaces/Mapping.js";
import type { GoogleReminderMethod, Reminder } from "../../interfaces/TaskItem.js";
import { openReminderPicker } from "../../ui/modals/reminder_picker/ReminderPicker.js";
import { fromGoogleReminders, googleReminderKey, toGoogleReminders } from "./GoogleReminders.js";
import { googleDescriptionWithNote, splitGoogleNoteDescription } from "./GoogleNoteDescription.js";
import { addDays, format } from "date-fns";
import { Modal, Notice, Setting } from "obsidian";
import type TaskBoard from "../../../main.js";
import { canEditEvent, canWrite, type GoogleEventFields } from "./GoogleCalendarApi.js";
import { googleErrorMessage, type CalendarEntry } from "./GoogleCalendarService.js";

const DATE = "yyyy-MM-dd";
const DATE_TIME = "yyyy-MM-dd'T'HH:mm";

function slotAt(day: string, minutes: number) {
	const date = new Date(`${day}T00:00:00`);
	date.setMinutes(minutes);
	return format(date, DATE_TIME);
}

export class GoogleEventModal extends Modal {
	constructor(private readonly plugin: TaskBoard, private readonly day: string, private readonly entry?: CalendarEntry, private readonly initialRange?: { start: number; end: number }) {
		super(plugin.app);
	}

	onOpen() {
		const service = this.plugin.googleCalendar;
		const entry = this.entry;
		const event = entry?.event;
		if (entry?.feed && event) {
			this.setTitle(event.summary || "Untitled event");
			const display = (boundary: typeof event.start) =>
				boundary?.date ?? (boundary?.dateTime ? new Date(boundary.dateTime).toLocaleString() : "");
			new Setting(this.contentEl).setName("Calendar").setDesc(entry.calendar.summary);
			new Setting(this.contentEl).setName("Starts").setDesc(display(event.start));
			new Setting(this.contentEl).setName("Ends").setDesc(display(event.end) + (event.end?.date ? " (exclusive)" : ""));
			if (event.location) new Setting(this.contentEl).setName("Location").setDesc(event.location);
			if (event.description) new Setting(this.contentEl).setName("Description").setDesc(event.description);
			return;
		}
		const writable = !entry || canEditEvent(entry.calendar, entry.event);
		this.setTitle(event ? (writable ? "Edit Google event" : "Google event") : "New Google event");
		let calendarId = entry?.calendar.id ?? service.target?.id ??
			service.calendars.find(calendar => calendar.primary && canWrite(calendar))?.id ??
			service.calendars.find(canWrite)?.id ?? "";
		let summary = event?.summary ?? "";
		let location = event?.location ?? "";
		const originalDescription = splitGoogleNoteDescription(event?.description);
		let description = originalDescription.description;
		let allDay = !!event?.start?.date;
		let start = "";
		let end = "";
		if (entry) new Setting(this.contentEl).setName("Calendar").setDesc(entry.calendar.summaryOverride || entry.calendar.summary);
		else new Setting(this.contentEl).setName("Calendar").addDropdown(dropdown => {
			for (const calendar of service.calendars.filter(canWrite)) dropdown.addOption(calendar.id, calendar.summaryOverride || calendar.summary);
			dropdown.setValue(calendarId).onChange(value => { calendarId = value; });
		});
		new Setting(this.contentEl).setName("Title").addText(text => {
			text.inputEl.setAttribute("aria-label", "Title");
			text.setValue(summary).setDisabled(!writable).onChange(value => { summary = value; });
		});
		new Setting(this.contentEl).setName("Location").addText(text => {
			text.inputEl.setAttribute("aria-label", "Location");
			text.setValue(location).setDisabled(!writable).onChange(value => { location = value; });
		});
		new Setting(this.contentEl).setName("Description").addTextArea(text => {
			text.inputEl.setAttribute("aria-label", "Description");
			text.setValue(description).setDisabled(!writable).onChange(value => { description = value; });
		});
		const timeMode = new Setting(this.contentEl).setName("All day");
		const starts = new Setting(this.contentEl).setName("Starts");
		const ends = new Setting(this.contentEl).setName("Ends");
		const from = starts.controlEl.createEl("input", { attr: { "aria-label": "Starts" } });
		const to = ends.controlEl.createEl("input", { attr: { "aria-label": "Ends" } });
		const dates = () => {
			from.type = to.type = allDay ? "date" : "datetime-local";
			if (allDay) {
				from.value = event?.start?.date ?? (start.slice(0, 10) || this.day);
				to.value = event?.end?.date ?? format(addDays(new Date(`${from.value}T00:00:00`), 1), DATE);
			} else {
				const local = (value: string | undefined, fallback: string) => {
					const parsed = new Date(value ?? "");
					return Number.isFinite(+parsed) ? format(parsed, DATE_TIME) : fallback;
				};
				from.value = local(event?.start?.dateTime, start.includes("T") ? start : slotAt(start || this.day, this.initialRange?.start ?? 540));
				to.value = local(event?.end?.dateTime, end.includes("T") ? end : slotAt(start.slice(0, 10) || this.day, this.initialRange?.end ?? 570));
			}
			ends.setDesc(allDay ? "The first day after the event." : "Local time");
			start = from.value;
			end = to.value;
		};
		dates();
		const originalStart = start;
		const originalEnd = end;
		from.disabled = to.disabled = !writable;
		from.addEventListener("input", () => { start = from.value; });
		to.addEventListener("input", () => { end = to.value; });
		timeMode.addToggle(toggle => toggle.setValue(allDay).setDisabled(!writable).onChange(value => { allDay = value; dates(); }));
		let reminders = fromGoogleReminders(event?.reminders);
		let reminderMethod: GoogleReminderMethod = "popup";
		let remindersEdited = false;
		const startBoundary = () => allDay ? { date: start } : { dateTime: new Date(start).toISOString() };
		const calendarZone = () => service.calendars.find(calendar => calendar.id === calendarId)?.timeZone;
		const getReminders = (value: Reminder[] | undefined) =>
			toGoogleReminders({ ...EMPTY_TASK_ITEM, [Key.Reminder]: value }, startBoundary(), [], calendarZone());
		const reminderLabel = () => reminders === undefined ? "Google default" : !reminders.length ? "No reminders"
			: `${reminders.length} custom reminder${reminders.length === 1 ? "" : "s"}`;
		const reminderRow = new Setting(this.contentEl).setName("Reminders");
		if (writable) {
			const button = reminderRow.controlEl.createEl("button", { attr: { type: "button", "aria-haspopup": "menu" } });
			const label = button.createSpan({ text: reminderLabel() });
			const setReminders = (next: Reminder[] | undefined) => {
				try {
					getReminders(next);
					reminders = next;
					remindersEdited = true;
					label.textContent = reminderLabel();
				} catch (error) { new Notice(googleErrorMessage(error)); }
			};
			button.onclick = () => {
				if (!start || !Number.isFinite(+new Date(start))) { new Notice("Choose an event start first."); return; }
				const draft = { ...EMPTY_TASK_ITEM, title: summary || "Google event", [Key.Reminder]: reminders };
				openReminderPicker(this.plugin.app, this.plugin.settings.data, draft, setReminders, button, {
					googleEvent: true, defaultMethod: reminderMethod, useGoogleDefaults: () => setReminders(undefined),
				});
			};
			new Setting(this.contentEl).setName("Delivery for new reminders")
				.setDesc("Applies when you add a custom reminder.")
				.addDropdown(dropdown => dropdown.addOption("popup", "Notification").addOption("email", "Email")
					.setValue(reminderMethod).onChange(value => { reminderMethod = value === "email" ? "email" : "popup"; }));
		} else reminderRow.setDesc(reminderLabel());

		if (event?.updated && Number.isFinite(Date.parse(event.updated)))
			new Setting(this.contentEl).setName("Last modified in Google").setDesc(new Date(event.updated).toLocaleString());
		if (event?.recurringEventId) new Setting(this.contentEl).setName("Recurring event").setDesc("Changes apply to this occurrence.");
		const link = event?.htmlLink;
		if (link) {
			try {
				const url = new URL(link);
				if (url.origin === "https://www.google.com" || url.origin === "https://calendar.google.com")
					this.contentEl.createEl("a", { text: "Open in Google Calendar", href: url.href, attr: { target: "_blank", rel: "noopener noreferrer" } });
			} catch { /* Ignore malformed external URLs. */ }
		}
		if (event) {
			new Setting(this.contentEl)
				.setName("Inspect Google event data")
				.setDesc("Print the full event object to Developer Tools. It can include private event details.")
				.addButton(button => button.setButtonText("Log to console").onClick(() => {
					console.info("[Task Board] [Google Calendar] Event data", event);
					new Notice("Google event data logged to Developer Tools.");
				}));
		}
		if (entry && service.canImportEvent(entry)) {
			new Setting(this.contentEl).setName("Create linked task note")
				.addButton(button => button.setButtonText("Create task note").onClick(async () => {
					button.setDisabled(true);
					try {
						const file = await service.importEventNote(entry);
						this.close();
						await this.plugin.app.workspace.getLeaf(false).openFile(file);
					} catch (error) { new Notice(googleErrorMessage(error)); }
					finally { button.setDisabled(false); }
				}));
		}

		if (!writable) return;
		new Setting(this.contentEl).addButton(button => button.setButtonText("Save").setCta().onClick(async () => {
			const scheduleChanged = !entry || allDay !== !!event?.start?.date || start !== originalStart || end !== originalEnd;
			if (!summary.trim() || !calendarId || (scheduleChanged && (!start || !end ||
				(allDay ? end <= start : !(+new Date(end) > +new Date(start)))))) {
				new Notice("Enter a title, calendar, and an end after the start.");
				return;
			}
			const fields: GoogleEventFields = {};
			if (summary !== event?.summary) fields.summary = summary.trim();
			if (location !== (event?.location ?? "")) fields.location = location;
			if (description !== originalDescription.description)
				fields.description = originalDescription.markdown === undefined ? description : googleDescriptionWithNote(description, originalDescription.markdown);
			if (scheduleChanged) {
				fields.start = allDay ? { date: start } : { dateTime: new Date(start).toISOString() };
				fields.end = allDay ? { date: end } : { dateTime: new Date(end).toISOString() };
			}
			button.setDisabled(true);
			try {
				if (remindersEdited) {
					const next = getReminders(reminders);
					if (googleReminderKey(next) !== googleReminderKey(event?.reminders)) fields.reminders = next ?? { useDefault: true };
				}
				if (entry) { if (Object.keys(fields).length) await service.update(entry, fields); }
				else await service.create(calendarId, fields);
				this.close();
			} catch (error) { new Notice(googleErrorMessage(error)); }
			finally { button.setDisabled(false); }
		}));
		if (entry) new Setting(this.contentEl).addButton(button => button.setButtonText("Delete event").setWarning().onClick(() => {
			button.setDisabled(true);
			new Setting(this.contentEl).setName("Delete this event from Google Calendar?")
				.addButton(confirm => confirm.setButtonText("Delete").setWarning().onClick(async () => {
					confirm.setDisabled(true);
					try { await service.delete(entry); this.close(); }
					catch (error) { new Notice(googleErrorMessage(error)); confirm.setDisabled(false); }
				}));
		}));
	}

	onClose() { this.contentEl.empty(); }
}
