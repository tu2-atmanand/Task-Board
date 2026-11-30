// Preset choices adapted from TaskNotes (Callum Alpass), 9807bb91.
// See LICENSE.tasknotes in this directory.
import { FuzzySuggestModal, type App } from "obsidian";
import { RRule, type Options } from "rrule";
import { calendarDay, describeRule, serializeRule, type RecurrenceAnchor } from "./Rule.js";
import { CustomRecurrenceModal } from "./CustomRecurrenceModal.js";

export interface RecurrenceChoice {
	rule: string;
	anchor: RecurrenceAnchor;
}

type Apply = (choice?: RecurrenceChoice) => void;
type Pick = { label: string; choose: () => void };

export function recurrencePresets(start: string) {
	const dtstart = calendarDay(start);
	const weekday = [RRule.SU, RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA][dtstart.getUTCDay()];
	const monthDay = dtstart.getUTCDate();
	const result: { label: string; choice: RecurrenceChoice }[] = [];
	const add = (label: string, options: Partial<Options>, anchor: RecurrenceAnchor = "scheduled") =>
		result.push({ label, choice: { rule: serializeRule({ ...options, dtstart }), anchor } });
	add("Daily", { freq: RRule.DAILY });
	add("Weekdays", { freq: RRule.WEEKLY, byweekday: [RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR] });
	add("Weekly", { freq: RRule.WEEKLY, byweekday: weekday });
	add("Every two weeks", { freq: RRule.WEEKLY, interval: 2, byweekday: weekday });
	add("Monthly", { freq: RRule.MONTHLY, bymonthday: monthDay });
	add("Every three months", { freq: RRule.MONTHLY, interval: 3, bymonthday: monthDay });
	add("Yearly", { freq: RRule.YEARLY, bymonth: dtstart.getUTCMonth() + 1, bymonthday: monthDay });
	add("Daily after completion", { freq: RRule.DAILY }, "completion");
	add("Every three days after completion", { freq: RRule.DAILY, interval: 3 }, "completion");
	add("Weekly after completion", { freq: RRule.WEEKLY }, "completion");
	add("Monthly after completion", { freq: RRule.MONTHLY }, "completion");
	return result;
}

export class RecurrencePicker extends FuzzySuggestModal<Pick> {
	constructor(app: App, private current: RecurrenceChoice | undefined, private start: string, private apply: Apply) {
		super(app);
		this.setPlaceholder("Choose recurrence");
	}

	getItems(): Pick[] {
		const items = recurrencePresets(this.start).map(({ label, choice }) => ({
			label,
			choose: () => this.apply(choice),
		}));
		if (this.current) {
			const current = this.current;
			items.unshift({ label: `Current: ${describeRule(current.rule)}`, choose: () => {} });
			items.push({ label: "Clear recurrence", choose: () => this.apply() });
		}
		items.push({
			label: "Custom recurrence…",
			choose: () => new CustomRecurrenceModal(this.app, this.start, this.current, this.apply).open(),
		});
		return items;
	}

	getItemText(item: Pick): string {
		return item.label;
	}

	onChooseItem(item: Pick): void {
		item.choose();
	}
}
