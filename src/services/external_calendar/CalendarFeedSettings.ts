import { Modal, Notice, Setting, type SettingDefinition, type SettingDefinitionPage } from "obsidian";
import type TaskBoard from "../../../main.js";
import { eventEmitter } from "../EventEmitter.js";
import { CALENDAR_FEEDS_CHANGED, feedUrl, isCalendarFile, type CalendarFeed, type FeedGroup } from "./CalendarFeeds.js";

export function calendarFeedSettings(plugin: TaskBoard, group: FeedGroup, update: () => void): SettingDefinitionPage {
	const service = plugin.calendarFeeds;
	const google = group === "google";
	const blocked = () => google && plugin.googleCalendar.mode === "two-way";
	return {
		type: "page",
		name: google ? "One way sync" : "Other calendar integration (Read only)",
		desc: google ? "Show Google Calendar events from iCalendar subscriptions." : "Show events from other calendar services.",
		items: [{
			type: "group",
			items: [
				{
					name: "Connection status",
					desc: "Connected in the other Google Calendar mode.",
					visible: blocked,
				},
				{
					name: "Add calendar",
					desc: google
						? "In Google Calendar, open Settings and sharing → Integrate calendar. Copy the secret or public address in iCal format."
						: "Use a calendar subscription URL from your provider or an .ics file in this vault.",
					visible: () => !blocked(),
					render: setting => {
						setting.addButton(button => button.setButtonText("Add calendar").setCta()
							.onClick(() => new FeedModal(plugin, {
								id: crypto.randomUUID(), group, name: "", kind: "url", address: "",
								enabled: true, color: "#5484c4", hours: 1,
							}, true, update).open()));
					},
				},
				...service.sources.filter(source => source.group === group).map((source): SettingDefinition => ({
					name: source.name,
					visible: () => !blocked(),
					render: setting => {
						const status = () => {
							const state = service.status(source.id);
							setting.setDesc(!source.enabled ? "Off" : state?.busy ? "Refreshing…" :
								state?.error ?? (state?.lastSuccess ? `Refreshed ${state.lastSuccess.toLocaleString()}` : "Waiting for refresh"));
						};
						status();
						eventEmitter.on(CALENDAR_FEEDS_CHANGED, status);
						setting.addToggle(toggle => toggle.setTooltip("Show calendar").setValue(source.enabled)
							.onChange(value => {
								try { service.set({ ...source, enabled: value }); }
								catch (error) { new Notice((error as Error).message); }
								update();
							}));
						setting.addButton(button => button.setButtonText("Edit")
							.onClick(() => new FeedModal(plugin, source, false, update).open()));
						setting.addExtraButton(button => button.setIcon("trash-2").setTooltip("Remove calendar")
							.onClick(() => {
								try { service.remove(source.id); update(); }
								catch { new Notice("Couldn't remove the calendar."); }
							}));
						return () => eventEmitter.off(CALENDAR_FEEDS_CHANGED, status);
					},
				})),
			],
		}],
	};
}

class FeedModal extends Modal {
	private readonly draft: CalendarFeed;

	constructor(
		private readonly plugin: TaskBoard, private readonly saved: CalendarFeed,
		private readonly isNew: boolean, private readonly update: () => void,
	) {
		super(plugin.app);
		this.draft = { ...saved };
	}

	onOpen() {
		this.setTitle(this.isNew ? "Add external calendar" : "Edit external calendar");
		this.renderForm();
	}

	private renderForm() {
		const content = this.contentEl;
		const draft = this.draft;
		content.empty();
		content.createEl("p", { text: "Events appear in the Calendar view. Changes to the source calendar are read only." });
		new Setting(content).setName("Source").setHeading();
		new Setting(content).setName("Calendar name")
			.addText(text => text.setValue(draft.name).onChange(value => { draft.name = value; }));
		new Setting(content).setName("Source type").addDropdown(dropdown => dropdown
			.addOption("url", "Calendar subscription URL").addOption("file", "Vault file")
			.setValue(draft.kind).onChange(value => {
				draft.kind = value === "file" ? "file" : "url";
				draft.address = draft.kind === this.saved.kind ? this.saved.address : "";
				this.renderForm();
			}));
		let updateSync: (() => void) | undefined;
		const address = new Setting(content);
		if (draft.kind === "file") {
			address.setName("Calendar file").addDropdown(dropdown => {
				dropdown.addOption("", "Select an .ics file");
				for (const file of this.app.vault.getFiles().filter(file => isCalendarFile(file.path)))
					dropdown.addOption(file.path, file.path);
				dropdown.setValue(draft.address).onChange(value => { draft.address = value; updateSync?.(); });
			});
		} else {
			address.setName("Calendar URL").setDesc("Use the iCalendar subscription link. Keep secret links private.")
				.addText(text => {
					text.inputEl.type = "password";
					text.inputEl.autocomplete = "off";
					text.setPlaceholder("https://…").setValue(draft.address).onChange(value => {
						draft.address = value;
						updateSync?.();
					});
				});
		}
		new Setting(content).setName("Display").setHeading();
		new Setting(content).setName("Calendar color").addColorPicker(picker => picker
			.setValue(draft.color).onChange(value => { draft.color = value; }));
		new Setting(content).setName("Sync").setHeading();
		let hours = String(draft.hours);
		new Setting(content).setName("Refresh interval (hours)").setDesc("Choose a whole number from 1 to 720.")
			.addText(text => {
				text.inputEl.type = "number";
				text.inputEl.min = "1";
				text.inputEl.max = "720";
				text.setValue(hours).onChange(value => { hours = value; });
			})
			.addButton(button => {
				const canSync = () => !this.isNew && this.saved.enabled && draft.kind === this.saved.kind &&
					draft.address.trim() === this.saved.address;
				updateSync = () => { button.setDisabled(!canSync()); };
				button.setButtonText("Sync now").onClick(async () => {
					if (!canSync()) return;
					button.setDisabled(true);
					await this.plugin.calendarFeeds.refresh(draft.id);
					const state = this.plugin.calendarFeeds.status(draft.id);
					if (state) new Notice(state.error ?? "Calendar refreshed.");
					updateSync?.();
				});
				updateSync();
			});
		new Setting(content)
			.addButton(button => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton(button => button.setButtonText("Save").setCta().onClick(() => {
				try {
					const name = draft.name.trim();
					const interval = Number(hours);
					if (!name) throw new Error("Enter a calendar name.");
					if (!Number.isInteger(interval) || interval < 1 || interval > 720)
						throw new Error("Enter a refresh interval between 1 and 720 hours.");
					const address = draft.kind === "url" ? feedUrl(draft.address) : draft.address.trim();
					if (draft.kind === "file" && !isCalendarFile(address)) throw new Error("Select an .ics file.");
					this.plugin.calendarFeeds.set({ ...draft, name, address, hours: interval });
					this.update();
					this.close();
				} catch (error) { new Notice((error as Error).message); }
			}));
	}

	onClose() { this.contentEl.empty(); }
}
