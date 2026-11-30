import { Modal, Setting, setIcon, type App, ButtonComponent } from "obsidian";
import { RRule, type Options } from "rrule";
import { calendarDay, describeRule, initialOccurrence, parseRule, serializeRule } from "./Rule.js";
import type { RecurrenceChoice } from "./Picker.js";

const days = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

export class CustomRecurrenceModal extends Modal {
	constructor(app: App, private start: string, private current: RecurrenceChoice | undefined,
		private apply: (choice: RecurrenceChoice) => void) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Custom recurrence");
		const { contentEl } = this;
		contentEl.empty();
		let existing: RRule | undefined;
		try {
			if (this.current) existing = parseRule(this.current.rule, this.start);
		} catch {
			// An unrecognized stored rule can still be replaced here.
		}
		let start = existing?.options.dtstart.toISOString().slice(0, 10) ?? this.start;
		let freq = existing?.options.freq ?? RRule.WEEKLY;
		let anchor = this.current?.anchor ?? "scheduled";
		let interval = existing?.options.interval ?? 1;
		let count = existing?.options.count ?? 10;
		let until = existing?.options.until?.toISOString().slice(0, 10) ?? start;
		let end = existing?.options.until ? "until" : existing?.options.count ? "count" : "never";
		const weekdayFromStart = () => (calendarDay(start).getUTCDay() + 6) % 7;
		const selected = new Set(existing?.origOptions.byweekday == null ? [] : existing.options.byweekday ?? []);
		const ordinal = existing?.options.bynweekday?.[0];
		let monthMode = ordinal ? "weekday" : existing?.options.bynmonthday?.[0] === -1 ? "last" :
			existing?.origOptions.bymonthday == null ? "anchor" : "day";
		let monthDay = existing?.options.bymonthday?.[0] ?? calendarDay(start).getUTCDate();
		let month = existing?.options.bymonth?.[0] ?? calendarDay(start).getUTCMonth() + 1;
		let nth = ordinal?.[1] ?? 1;
		let nthDay = ordinal?.[0] ?? weekdayFromStart();
		let raw = this.current?.rule ?? "";
		let advanced = Boolean(this.current?.rule && !existing) || Boolean(existing && (
			Object.keys(existing.origOptions).some((key) => !["freq", "dtstart", "interval", "byweekday",
				"bymonthday", "bymonth", "count", "until"].includes(key)) ||
			(existing.options.bynweekday?.length ?? 0) > 1 ||
			existing.options.bymonthday.length + existing.options.bynmonthday.length > 1 ||
			(existing.options.bymonth?.length ?? 0) > 1 ||
			(freq !== RRule.WEEKLY && Boolean(existing.options.byweekday?.length))
		));

		const dateField = (label: string, value: string, change: (value: string) => void) =>
			new Setting(contentEl).setName(label).addText((input) => {
				input.inputEl.type = "date";
				input.inputEl.setAttribute("aria-label", label);
				input.setValue(value).onChange((next) => { change(next); refresh(); });
			});
		const numberField = (label: string, value: number, change: (value: number) => void, max?: number) =>
			new Setting(contentEl).setName(label).addText((input) => {
				input.inputEl.type = "number";
				input.inputEl.min = "1";
				if (max) input.inputEl.max = String(max);
				input.inputEl.setAttribute("aria-label", label);
				input.setValue(String(value)).onChange((next) => { change(Number(next)); refresh(); });
			});
		// The preview and its editor share a single box so the rule stays visible.
		const previewBox = contentEl.createDiv({ cls: "taskBoardRecurrencePreview" });
		const previewContent = previewBox.createDiv({ cls: "taskBoardRecurrencePreviewContent" });
		const preview = previewContent.createEl("p", {
			cls: "taskBoardRecurrencePreviewText",
			attr: { role: "status", "aria-live": "polite" },
		});
		const rawInput = previewContent.createEl("textarea", {
			cls: "taskBoardRecurrenceRuleInput",
			attr: { "aria-label": "Recurrence rule", rows: "3" },
		});
		const editingError = previewContent.createEl("p", {
			cls: "taskBoardRecurrenceError",
			attr: { role: "status", "aria-live": "polite" },
		});
		const editButton = previewBox.createEl("button", {
			cls: "clickable-icon taskBoardRecurrenceEditButton",
			attr: { type: "button" },
		});
		setIcon(editButton, "pencil");
		let editingRule = false;
		rawInput.value = raw;
		rawInput.addEventListener("input", () => { raw = rawInput.value; refresh(); });
		editButton.addEventListener("click", () => {
			if (!editingRule) {
				if (!advanced) raw = makeChoice().choice?.rule ?? raw;
				advanced = true;
				rawInput.value = raw;
				editingRule = true;
				refresh();
				rawInput.focus();
				return;
			}

			const result = makeChoice();
			if (result.choice) {
				// Rebuild the structured controls from the edited rule when possible.
				this.current = result.choice;
				this.onOpen();
				contentEl.querySelector<HTMLButtonElement>(".taskBoardRecurrenceEditButton")?.focus();
			} else {
				editingRule = false;
				refresh();
			}
		});

		new Setting(contentEl).setName("Repeat from").addDropdown((input) => input
			.addOption("scheduled", "Scheduled date").addOption("completion", "Completion date")
			.setValue(anchor).onChange((next) => { anchor = next === "completion" ? "completion" : "scheduled"; refresh(); }));

		const startField = dateField("Starts on", start, (next) => { start = next; });
		const freqField = new Setting(contentEl).setName("Frequency").addDropdown((input) => input
			.addOption(String(RRule.DAILY), "Daily").addOption(String(RRule.WEEKLY), "Weekly")
			.addOption(String(RRule.MONTHLY), "Monthly").addOption(String(RRule.YEARLY), "Yearly")
			.setValue(String(freq)).onChange((next) => { freq = Number(next); refresh(); }));
		const intervalField = numberField("Repeat every", interval, (next) => { interval = next; });
		const weekdayField = new Setting(contentEl).setName("Repeat on");
		weekdayField.settingEl.addClass("taskBoardRecurrenceWeekdaySetting");
		const daysContainer = weekdayField.controlEl.createDiv({ cls: "taskBoardRecurrenceWeekdays" });
		const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
		const weekdayInputs: { label: HTMLLabelElement; input: HTMLInputElement }[] = [];
		days.forEach((day, index) => {
			const dayLabel = daysContainer.createEl("label", { cls: "taskBoardRecurrenceWeekday" });
			const checkbox = dayLabel.createEl("input", {
				type: "checkbox",
				attr: { "aria-label": dayNames[index] },
			});
			weekdayInputs.push({ label: dayLabel, input: checkbox });
			checkbox.addEventListener("change", () => {
				if (checkbox.checked) selected.add(index);
				else selected.delete(index);
				refresh();
			});
			dayLabel.createSpan({ text: day });
		});
		const monthModeField = new Setting(contentEl).setName("Repeat on").addDropdown((input) => input
			.addOption("anchor", "Day of the start or completion date").addOption("day", "Day of the month")
			.addOption("last", "Last day of the month").addOption("weekday", "Weekday of the month")
			.setValue(monthMode).onChange((next) => { monthMode = next; refresh(); }));
		const monthField = numberField("Month (1–12)", month, (next) => { month = next; }, 12);
		const monthDayField = numberField("Day of the month", monthDay, (next) => { monthDay = next; }, 31);
		const ordinalField = new Setting(contentEl).setName("Weekday of the month")
			.addDropdown((input) => input.addOption("1", "First").addOption("2", "Second").addOption("3", "Third")
				.addOption("4", "Fourth").addOption("5", "Fifth").addOption("-1", "Last")
				.setValue(String(nth)).onChange((next) => { nth = Number(next); refresh(); }))
			.addDropdown((input) => {
				days.forEach((day, index) => input.addOption(String(index), day));
				input.setValue(String(nthDay)).onChange((next) => { nthDay = Number(next); refresh(); });
			});
		const endField = new Setting(contentEl).setName("Ends").addDropdown((input) => input
			.addOption("never", "Never").addOption("count", "After a number of occurrences").addOption("until", "On a date")
			.setValue(end).onChange((next) => { end = next; refresh(); }));
		const countField = numberField("Occurrences", count, (next) => { count = next; });
		const untilField = dateField("Last date", until, (next) => { until = next; });
		const buttons = new Setting(contentEl).addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
		const applyButton = new ButtonComponent(buttons.controlEl).setButtonText("Apply").setCta();

		const makeChoice = (): { choice?: RecurrenceChoice; text: string } => {
			try {
				let candidate = raw.trim();
				if (!advanced) {
					if (!Number.isInteger(interval) || interval < 1) throw new Error("Enter a positive whole number for the interval.");
					const options: Partial<Options> & { dtstart: Date } = { freq, interval, dtstart: calendarDay(start) };
					if (freq === RRule.WEEKLY && (selected.size || anchor === "scheduled")) {
						options.byweekday = selected.size ? [...selected] : [weekdayFromStart()];
					}
					if (freq === RRule.MONTHLY || freq === RRule.YEARLY) {
						if (freq === RRule.YEARLY && monthMode !== "anchor") {
							if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error("Enter a month from 1 to 12.");
							options.bymonth = month;
						}
						if (monthMode === "last") options.bymonthday = -1;
						if (monthMode === "day") {
							if (!Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31) throw new Error("Enter a day from 1 to 31.");
							options.bymonthday = monthDay;
						}
						if (monthMode === "weekday") options.byweekday = RRule[days[nthDay]].nth(nth);
					}
					if (end === "count") {
						if (!Number.isInteger(count) || count < 1) throw new Error("Enter a positive whole number for occurrences.");
						options.count = count;
					}
					if (end === "until") options.until = calendarDay(until);
					candidate = serializeRule(options);
				}
				const result = initialOccurrence(candidate, this.start);
				return { choice: { rule: result.recurrence, anchor }, text: `${describeRule(result.recurrence)} · First occurrence: ${result.date}` };
			} catch (error) {
				return { text: error instanceof Error ? error.message : String(error) };
			}
		};
		function refresh() {
			const show = (setting: Setting, visible: boolean) => { setting.settingEl.style.display = visible ? "" : "none"; };
			const monthly = freq === RRule.MONTHLY || freq === RRule.YEARLY;
			preview.hidden = editingRule;
			rawInput.hidden = !editingRule;
			editButton.setAttribute("aria-label", editingRule ? "Show recurrence preview" : "Edit recurrence rule");
			editButton.setAttribute("title", editingRule ? "Show recurrence preview" : "Edit recurrence rule");
			editButton.setAttribute("aria-pressed", String(editingRule));
			for (const field of [startField, freqField, intervalField, endField]) show(field, !advanced);
			show(weekdayField, !advanced && freq === RRule.WEEKLY);
			show(monthModeField, !advanced && monthly);
			show(monthField, !advanced && freq === RRule.YEARLY && monthMode !== "anchor");
			show(monthDayField, !advanced && monthly && monthMode === "day");
			show(ordinalField, !advanced && monthly && monthMode === "weekday");
			show(countField, !advanced && end === "count");
			show(untilField, !advanced && end === "until");
			let defaultDay = -1;
			try {
				if (!selected.size && anchor === "scheduled") defaultDay = weekdayFromStart();
			} catch {
				// The date input may be incomplete while it is being edited.
			}
			weekdayInputs.forEach(({ label, input }, index) => {
				input.checked = selected.has(index) || index === defaultDay;
				label.toggleClass("is-selected", input.checked);
			});
			const { text, choice } = makeChoice();
			preview.setText(text);
			editingError.hidden = !editingRule || Boolean(choice);
			editingError.setText(choice ? "" : text);
			applyButton.setDisabled(!choice);
		}
		applyButton.onClick(() => {
			const { choice } = makeChoice();
			if (choice) {
				this.apply(choice);
				this.close();
			}
		});
		// If the controls cannot express the stored rule exactly, keep the rule
		// as the source of truth instead of dropping any of its clauses.
		if (existing && !advanced) {
			try {
				const structured = makeChoice().choice?.rule;
				if (!structured) {
					advanced = true;
				} else {
					const rebuilt = parseRule(structured, this.start);
					advanced = JSON.stringify(rebuilt.options) !== JSON.stringify(existing.options) ||
						(anchor === "completion" &&
							["byweekday", "bymonthday", "bymonth"].some((key) =>
								(existing.origOptions[key as keyof Options] == null) !==
								(rebuilt.origOptions[key as keyof Options] == null)));
				}
			} catch {
				advanced = true;
			}
		}
		refresh();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
