import { App, Menu, Modal, Notice, setIcon } from "obsidian";
import { DEFAULT_TASK_CACHE_KEYS as Key, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import type { globalSettingsData } from "../../../interfaces/GlobalSettings.js";
import type { GoogleReminderMethod, Reminder, taskItem } from "../../../interfaces/TaskItem.js";
import { readEventNoteLink } from "../../../services/google_calendar/GoogleEventNoteData.js";
import { GOOGLE_EVENT_START } from "../../../services/google_calendar/GoogleReminderTiming.js";
import { durationMilliseconds, reminderAnchorName, remindersForEditing } from "../../../services/reminders/ReminderValues.js";

const quickOffsets = [["PT0M", "At time of event"], ["-PT5M", "5 minutes before"], ["-PT15M", "15 minutes before"], ["-PT1H", "1 hour before"], ["-P1D", "1 day before"]] as const;
const newId = () => `rem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

function describeReminder(reminder: Reminder, properties: { key: string; name: string }[]): string {
	if (reminder.type === "absolute") {
		const date = new Date(reminder.absoluteTime || "");
		return `At ${Number.isFinite(+date) ? date.toLocaleString() : reminder.absoluteTime || ""}`;
	}
	const name = properties.find(p => reminderAnchorName(p.key) === reminder.relatedTo)?.name || reminder.relatedTo || "";
	const ms = durationMilliseconds(reminder.offset || "");
	if (ms === undefined) return `${reminder.offset || ""} · ${name}`;
	if (ms === 0) return `At time of ${name}`;
	const abs = Math.abs(ms);
	const [amount, unit] = abs % 86400000 === 0 ? [abs / 86400000, "day"] : abs % 3600000 === 0 ? [abs / 3600000, "hour"] : abs % 60000 === 0 ? [abs / 60000, "minute"] : [abs / 1000, "second"];
	return `${amount} ${unit}${amount === 1 ? "" : "s"} ${ms < 0 ? "before" : "after"} ${name}`;
}

const deliveryLabels = { popup: "Notification", email: "Email" } as const;
type PickerOptions = {
	googleEvent?: boolean;
	defaultMethod?: GoogleReminderMethod;
	useGoogleDefaults?: () => void;
};

function anchors(settings: globalSettingsData, google: boolean, eventOnly = false) {
	const dates = eventOnly ? [] : settings.taskProperties
		.filter(p => p.key !== Key.Reminder && (p.type === PropertyTypeConfig.date || p.type === PropertyTypeConfig.dateTime))
		.map(({ key, name }) => ({ key, name }));
	return google ? [{ key: GOOGLE_EVENT_START, name: "Event start" }, ...dates] : dates;
}

/** Quick choices and the full editor share the same draft and save callback. */
export function openReminderPicker(app: App, settings: globalSettingsData, task: taskItem, save: (value: Reminder[]) => void, anchor?: Element, options: PickerOptions = {}) {
	const current = remindersForEditing(task.reminder);
	const google = options.googleEvent === true || !!readEventNoteLink(task.googleCalendarEvent);
	const method = options.defaultMethod ?? "popup";
	const properties = anchors(settings, google, options.googleEvent);
	const menu = new Menu();
	for (const property of properties) {
		if (property.key !== GOOGLE_EVENT_START && typeof task[property.key] !== "number") continue;
		const relatedTo = reminderAnchorName(property.key);
		for (const [offset, label] of quickOffsets) {
			const matches = (r: Reminder) => r.type === "relative" && r.relatedTo === relatedTo && (google
				? (r.googleMethod ?? "popup") === method && durationMilliseconds(r.offset ?? "") === durationMilliseconds(offset)
				: r.offset === offset);
			const selected = current.some(matches);
			menu.addItem(item => item.setTitle(`${property.name}: ${label}`).setIcon("bell").setChecked(selected).onClick(() => {
				save(selected ? current.filter(r => !matches(r)) : [...current, {
					id: newId(), type: "relative", relatedTo, offset, ...(google ? { googleMethod: method } : {}),
				}]);
			}));
		}
	}
	menu.addSeparator();
	menu.addItem(item => item.setTitle("Manage all reminders...").setIcon("settings").onClick(() => new ReminderModal(
		app, settings, task, current, next => {
			if (!google || current.length || next.length) save(next);
		}, google, method, properties,
	).open()));
	if (current.length || (google && task.reminder === undefined))
		menu.addItem(item => item.setTitle(google ? "No reminders" : "Clear all reminders").setIcon("x").onClick(() => save([])));
	const { useGoogleDefaults } = options;
	if (google && task.reminder !== undefined && useGoogleDefaults)
		menu.addItem(item => item.setTitle("Use Google default").setIcon("rotate-ccw").onClick(useGoogleDefaults));
	const rect = (anchor ?? document.activeElement as HTMLElement | null)?.getBoundingClientRect();
	menu.showAtPosition({ x: rect?.left ?? 0, y: rect?.bottom ?? 0 });
}

export class ReminderModal extends Modal {
	private reminders: Reminder[];
	private editing: number | null = null;
	private type: "relative" | "absolute" = "relative";
	private relatedTo: string;
	private amount = "15";
	private unit = "M";
	private direction = "before";
	private absoluteTime = "";
	private description = "";
	private loadedOffset?: string;
	private loadedAbsoluteTime?: string;
	private timingChanged = false;
	private method: GoogleReminderMethod;
	constructor(app: App, settings: globalSettingsData, private task: taskItem, reminders: Reminder[],
		private save: (value: Reminder[]) => void, private google = false, private defaultMethod: GoogleReminderMethod = "popup",
		private properties = anchors(settings, google),
	) {
		super(app);
		this.reminders = reminders.map(r => ({ ...r }));
		this.relatedTo = google ? GOOGLE_EVENT_START : reminderAnchorName(settings.universalDate || properties[0]?.key || Key.DueDate);
		this.method = defaultMethod;
	}
	onOpen() { this.render(); }
	onClose() { this.contentEl.empty(); }
	private reset() { this.editing = null; this.method = this.defaultMethod; this.amount = "15"; this.unit = "M"; this.direction = "before"; this.absoluteTime = ""; this.description = ""; this.loadedOffset = undefined; this.loadedAbsoluteTime = undefined; this.timingChanged = false; }
	private edit(index: number) {
		const r = this.reminders[index]; this.editing = index; this.type = r.type; this.relatedTo = r.relatedTo || this.relatedTo; this.description = r.description || "";
		this.method = r.googleMethod ?? "popup";
		this.loadedOffset = r.offset; this.loadedAbsoluteTime = r.absoluteTime; this.timingChanged = false;
		const match = /^(-?)P(?:(\d+)D|T(?:(\d+)H|(\d+)M))$/.exec(r.offset || "");
		this.direction = match?.[1] ? "before" : "after"; this.unit = match?.[2] ? "D" : match?.[3] ? "H" : "M"; this.amount = match?.[2] || match?.[3] || match?.[4] || "0";
		const d = r.absoluteTime ? new Date(r.absoluteTime) : null;
		this.absoluteTime = d && Number.isFinite(+d) ? `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}T${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}` : "";
		this.render();
	}
	private render() {
		const el = this.contentEl; el.empty(); el.addClass("task-board-reminder-modal");
		el.createEl("h2", { text: "Task reminders" });
		el.createDiv({ cls: "tb-reminder-task", text: this.task.title });
		const section = el.createDiv({ cls: "tb-reminder-section" });
		section.createEl("h3", { text: `Current reminders${this.reminders.length ? ` (${this.reminders.length})` : ""}` });
		if (!this.reminders.length) section.createDiv({ cls: "tb-reminder-muted", text: "No reminders set" });
		this.reminders.forEach((r, index) => {
			const row = section.createDiv({ cls: "tb-reminder-row" });
			setIcon(row.createSpan({ cls: "tb-reminder-icon" }), r.type === "absolute" ? "calendar-clock" : "timer");
			const text = row.createDiv({ cls: "tb-reminder-info" });
			text.createDiv({ text: describeReminder(r, this.properties) + (this.google ? ` · ${deliveryLabels[r.googleMethod ?? "popup"]}` : "") });
			if (r.description) text.createDiv({ cls: "tb-reminder-muted", text: r.description });
			for (const [icon, label, action] of [["pencil", "Edit reminder", () => this.edit(index)], ["trash-2", "Delete reminder", () => { this.reminders.splice(index, 1); this.reset(); this.render(); }]] as const) {
				const button = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label, title: label } }); setIcon(button, icon); button.onclick = action;
			}
		});
		const form = el.createDiv({ cls: "tb-reminder-section" });
		form.createEl("h3", { text: this.editing === null ? "Add new reminder" : "Edit reminder" });
		const quick = form.createDiv({ cls: "tb-reminder-quick" });
		if (this.editing === null) for (const [offset, label] of quickOffsets.slice(1)) {
			const b = quick.createEl("button", { text: label }); b.onclick = () => { this.reminders.push({ id: newId(), type: "relative", relatedTo: this.relatedTo, offset, ...(this.google ? { googleMethod: this.method } : {}) }); this.render(); };
		}
		const tabs = form.createDiv({ cls: "tb-reminder-tabs" });
		for (const type of ["relative", "absolute"] as const) { const b = tabs.createEl("button", { text: type === "relative" ? "Relative" : "Absolute", cls: this.type === type ? "is-active" : "" }); b.onclick = () => { this.type = type; this.render(); }; }
		const field = (label: string) => { const row = form.createEl("label", { cls: "tb-reminder-field" }); row.createSpan({ text: label }); return row; };
		if (this.type === "relative") {
			const select = field("Related to").createEl("select");
			const properties = this.properties;
			if (!properties.some(p => reminderAnchorName(p.key) === this.relatedTo)) select.createEl("option", { text: this.relatedTo, value: this.relatedTo });
			for (const p of properties) select.createEl("option", { text: p.name, value: reminderAnchorName(p.key) });
			select.value = this.relatedTo; select.onchange = () => { this.relatedTo = select.value; };
			const timing = field("Timing").createDiv({ cls: "tb-reminder-timing" });
			const amount = timing.createEl("input", { type: "number", value: this.amount, attr: { min: "0", step: "1", "aria-label": "Offset" } }); amount.oninput = () => { this.amount = amount.value; this.timingChanged = true; };
			const unit = timing.createEl("select", { attr: { "aria-label": "Offset unit" } }); for (const [value, label] of [["M", "Minutes"], ["H", "Hours"], ["D", "Days"]]) unit.createEl("option", { value, text: label }); unit.value = this.unit; unit.onchange = () => { this.unit = unit.value; this.timingChanged = true; };
			const direction = timing.createEl("select", { attr: { "aria-label": "Direction" } }); for (const value of ["before", "after"]) direction.createEl("option", { value, text: value }); direction.value = this.direction; direction.onchange = () => { this.direction = direction.value; this.timingChanged = true; };
			if (this.loadedOffset && !/^(-?)P(?:(\d+)D|T(?:(\d+)H|(\d+)M))$/.test(this.loadedOffset)) form.createDiv({ cls: "tb-reminder-muted", text: `Stored offset: ${this.loadedOffset}. Change timing to replace it.` });
		} else {
			const input = field("Date and time").createEl("input", { type: "datetime-local", value: this.absoluteTime }); input.oninput = () => { this.absoluteTime = input.value; this.timingChanged = true; };
		}
		if (this.google) {
			const delivery = field("Google delivery").createEl("select");
			for (const method of ["popup", "email"] as const) delivery.createEl("option", { value: method, text: deliveryLabels[method] });
			delivery.value = this.method;
			delivery.onchange = () => { this.method = delivery.value === "email" ? "email" : "popup"; };
		}
		const desc = field("Description (optional)").createEl("input", { type: "text", value: this.description }); desc.oninput = () => { this.description = desc.value; };
		const add = form.createEl("button", { text: this.editing === null ? "Add reminder" : "Update reminder" });
		add.onclick = () => {
			const id = this.editing === null ? newId() : this.reminders[this.editing].id;
			let reminder: Reminder;
			if (this.type === "absolute") {
				if (!this.absoluteTime || !Number.isFinite(+new Date(this.absoluteTime))) { new Notice("Choose a valid date and time."); return; }
				reminder = { id, type: "absolute", absoluteTime: this.loadedAbsoluteTime && !this.timingChanged ? this.loadedAbsoluteTime : this.absoluteTime };
			} else {
				if (!this.relatedTo || !/^\d+$/.test(this.amount) || !Number.isSafeInteger(Number(this.amount))) { new Notice("Choose a date property and a valid offset."); return; }
				const offset = this.loadedOffset && !this.timingChanged ? this.loadedOffset : `${this.direction === "before" ? "-" : ""}P${this.unit === "D" ? "" : "T"}${this.amount}${this.unit}`;
				reminder = { id, type: "relative", relatedTo: this.relatedTo, offset };
			}
			if (this.google) reminder.googleMethod = this.method;
			if (this.description.trim()) reminder.description = this.description.trim();
			if (this.editing === null) this.reminders.push(reminder); else this.reminders[this.editing] = reminder;
			this.reset(); this.render();
		};
		const actions = el.createDiv({ cls: "tb-reminder-actions" });
		actions.createEl("button", { text: "Cancel" }).onclick = () => this.close();
		actions.createEl("button", { text: "Save changes", cls: "mod-cta" }).onclick = () => { this.save(this.reminders); this.close(); };
	}
}
