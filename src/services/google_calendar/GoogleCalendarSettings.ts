import { Modal, Notice, Setting, type SettingDefinition, type SettingDefinitionPage } from "obsidian";
import type TaskBoard from "../../../main.js";
import { canWrite } from "./GoogleCalendarApi.js";
import { eventEmitter } from "../EventEmitter.js";
import { GOOGLE_CALENDAR_CHANGED, GOOGLE_CALENDAR_STATUS_CHANGED, googleErrorMessage } from "./GoogleCalendarService.js";
import { clientIdInSecret, type GoogleMode } from "./GoogleOAuth.js";
import { eventNoteFolder } from "./GoogleEventNotes.js";
import { showColorPicker } from "../../ui/modals/color_picker/ColorPickerModal.js";

export function googleCalendarSettings(plugin: TaskBoard, update: () => void): SettingDefinitionPage {
	const service = plugin.googleCalendar;
	const oauth = service.oauth;

	const action = (name: string, label: string, run: () => void | Promise<void>, visible?: () => boolean, disabled?: () => boolean, desc?: string): SettingDefinition => ({
		name, visible, desc,
		render: setting => {
			setting.addButton(button => button.setButtonText(label).setDisabled(disabled?.() ?? false).onClick(async () => {
				try {
					const result = run();
					update();
					await result;
				} catch (error) { new Notice(googleErrorMessage(error)); }
				finally { update(); }
			}));
		},
	});
	const page = (mode: GoogleMode, name: string, desc: string, extra: SettingDefinition[]): SettingDefinitionPage => {
		const connected = () => service.mode === mode;
		const healthyConnection = () => connected() && !!service.lastRefresh && !service.connectionError;
		const missingClient = () => mode === "events" && !oauth.sharedCredentials;
		return { type: "page", name, desc,
			...(mode === "two-way" ? { displayValue: () => healthyConnection() ? "Connected" : "" } : {}),
			items: [{
			type: "group",
			items: [
				{
					name: "Connection status",
					render: setting => {
						const updateStatus = () => {
							if (healthyConnection() && service.lastRefresh) {
								const doc = setting.descEl.ownerDocument;
								const status = doc.createDocumentFragment();
								const pill = doc.createElement("span");
								pill.className = "taskBoardGoogleConnected";
								pill.textContent = "Connected";
								status.append(pill, ` Calendar list refreshed ${service.lastRefresh.toLocaleString()}`);
								setting.setDesc(status);
								return;
							}
							setting.setDesc(!oauth.available
							? "Google Calendar sign-in is available on Obsidian Desktop."
							: oauth.authorizing ? "Finish signing in in your browser."
								: connected() ? service.connectionError ?? "Connecting to Google Calendar…"
									: service.mode ? "Connected in the other Google Calendar mode."
										: missingClient() ? "Google sign-in is not configured in this build."
											: service.signInError?.mode === mode ? service.signInError.message : "Not connected");
						};
						updateStatus();
						eventEmitter.on(GOOGLE_CALENDAR_CHANGED, updateStatus);
						return () => eventEmitter.off(GOOGLE_CALENDAR_CHANGED, updateStatus);
					},
				},
				action(mode === "events" ? "Sign in with Google" : "Connect Google Calendar",
					mode === "events" ? "Sign in" : "Connect", () => service.connect(mode),
					() => !service.mode && !oauth.authorizing && oauth.available && !missingClient(),
					undefined, "Opens Google in your browser. Task Board connects directly to Google Calendar."),
				{
					name: "Task Board Google sign-in is unavailable",
					desc: "Install a Task Board build configured for Google sign-in, or use your own Google Cloud project in Two way sync.",
					visible: () => oauth.available && !service.mode && missingClient(),
				},
				action("Cancel sign-in", "Cancel", () => oauth.cancel(), () => oauth.authorizing),
				{
					name: "Refresh calendar events",
					visible: connected,
					render: setting => {
						let unsubscribe: (() => void) | undefined;
						setting.addButton(button => {
							const render = () => {
								const busy = service.eventsRefreshing;
								button.setButtonText(busy ? "Refreshing…" : "Refresh now").setDisabled(busy);
								button.buttonEl.setAttribute("aria-busy", String(busy));
								if (busy) {
									const spinner = button.buttonEl.ownerDocument.createElement("span");
									spinner.className = "taskBoardGoogleRefreshSpinner";
									spinner.setAttribute("aria-hidden", "true");
									button.buttonEl.prepend(spinner);
								}
							};
							render();
							eventEmitter.on(GOOGLE_CALENDAR_STATUS_CHANGED, render);
							unsubscribe = () => eventEmitter.off(GOOGLE_CALENDAR_STATUS_CHANGED, render);
							button.onClick(async () => {
								try {
									await service.refreshEvents();
									new Notice("Google Calendar events refreshed.");
								} catch (error) { new Notice(googleErrorMessage(error)); }
								finally { update(); }
							});
						});
						return unsubscribe;
					},
				},
				{
					name: "Calendars shown",
					desc: "Only selected calendars appear in Task Board.",
					visible: () => connected() && service.ready,
					render: setting => {
						for (const calendar of service.calendars) {
							new Setting(setting.descEl).setName(calendar.summaryOverride || calendar.summary || calendar.id)
								.setDesc(canWrite(calendar) ? "" : "Read only")
								.addToggle(toggle => toggle.setValue(service.shown.includes(calendar.id))
									.onChange(value => service.setShown(calendar.id, value)));
						}
					},
				},
				...extra,
				...(mode === "events" ? [action("Sign out on this device", "Sign out", () => service.disconnect(false), connected)] : []),
				action("Disconnect Google Calendar", "Disconnect", () => {
					new DisconnectModal(plugin, async () => { try { await service.disconnect(true); } finally { update(); } }).open();
				}, connected, undefined, "Revokes this connection in your Google Account. Existing events are kept."),
			],
		}] };
	};

	return {
		type: "page",
		name: "Google Calendar",
		items: [
			{
				type: "group",
				heading: "Connection modes",
				items: [
					page(
						"events",
						"Only Google Events",
						"View and edit Google events using the Task Board sign-in client.",
						[],
					),
					page(
						"two-way",
						"Two way sync",
						"Connect your own Google Cloud project to view and edit events and sync tasks.",
						[
							{
								name: "Google Cloud project setup",
								desc: "Enable the Google Calendar API, configure your OAuth consent screen, then create a Desktop app OAuth client.",
								render: (setting) => {
									setting.descEl.createEl("a", {
										text: "Google Cloud Console",
										href: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
									});
								},
							},
							{
								name: "Application credentials",
								desc: "Stored in Obsidian Secret Storage. Use credentials from a Desktop app client.",
								render: (setting) => {
									setting.addButton((button) =>
										button
											.setButtonText("Edit credentials")
											.setDisabled(
												!oauth.available ||
													oauth.authorizing ||
													service.mode === "two-way",
											)
											.onClick(() =>
												new CredentialsModal(
													plugin,
													update,
												).open(),
											),
									);
								},
							},
							action(
								"Forget saved credentials",
								"Forget credentials",
								() => oauth.saveCredentials(null),
								() => !!oauth.ownCredentials,
								() =>
									service.mode === "two-way" ||
									oauth.authorizing,
							),
							{
								name: "Task event calendar",
								desc: "New task events go here. Linked tasks keep their original calendar.",
								visible: () =>
									service.mode === "two-way" && service.ready,
								render: (setting) => {
									setting.addDropdown((dropdown) => {
										dropdown.addOption(
											"",
											"Select a calendar",
										);
										for (const calendar of service.calendars.filter(
											canWrite,
										))
											dropdown.addOption(
												calendar.id,
												calendar.summaryOverride ||
													calendar.summary,
											);
										dropdown
											.setValue(service.target?.id ?? "")
											.onChange((value) => {
												service.setTarget(value);
												update();
											});
									});
								},
							},
							{
								name: "Automatically sync eligible tasks",
								desc: "Exports tasks with a universal date and a time, or a date and time with a duration. Use Google Calendar → Sync in Google in a task’s menu to export it manually.",
								visible: () =>
									service.mode === "two-way" && service.ready,
								render: (setting) => {
									setting.addToggle((toggle) =>
										toggle
											.setValue(
												service.auto &&
													!!service.target,
											)
											.setDisabled(!service.target)
											.onChange((value) =>
												service.setAuto(value),
											),
									);
								},
							},
							{
								name: "Task sync status",
								visible: () =>
									service.mode === "two-way" && service.ready,
								render: (setting) => {
									const render = () =>
										setting.setDesc(
											service.syncError ??
												"No task sync errors.",
										);
									render();
									eventEmitter.on(
										GOOGLE_CALENDAR_STATUS_CHANGED,
										render,
									);
									return () =>
										eventEmitter.off(
											GOOGLE_CALENDAR_STATUS_CHANGED,
											render,
										);
								},
							},
						],
					),
				],
			},
			{
				type: "group",
				heading: "Appearance",
				items: [
					{
						name: "Google Calendar event color",
						desc: "Choose a color for Google events in the Calendar view. Clear it to use the theme color.",
						render: (setting) => {
							const data = plugin.settings.data;
							let closePicker: (() => void) | undefined;
							setting.addButton((button) => {
								button.setButtonText("Choose color");
								const swatch =
									button.buttonEl.ownerDocument.createElement(
										"span",
									);
								swatch.className = "taskBoardGoogleColorSwatch";
								swatch.style.backgroundColor =
									data.calendarView
										.googleCalendarEventColor ||
									"var(--interactive-accent)";
								swatch.setAttribute("aria-hidden", "true");
								button.buttonEl.prepend(swatch);
								const saveColor = (value: string) => {
									data.calendarView.googleCalendarEventColor = value;
									swatch.style.backgroundColor =
										value || "var(--interactive-accent)";
									eventEmitter.emit(
										"CALENDAR_DISPLAY_CHANGED",
									);
									void plugin.saveSettings();
								};
								button.onClick(() => {
									closePicker?.();
									closePicker = showColorPicker(
										button.buttonEl,
										{
											value: data.calendarView.googleCalendarEventColor,
											outputFormat: "hex",
											onSelect: saveColor,
											onClear: () => saveColor(""),
										},
									);
								});
							});
							return () => closePicker?.();
						},
					},
				],
			},
			{
				type: "group",
				heading: "Storage",
				items: [
					{
						name: "Auto convert an event to task-note",
						desc: "Save fetched single events as task notes when connected in Two way sync. Previously imported notes stay in the vault.",
						render: setting => {
							const data = plugin.settings.data.calendarView;
							setting.addToggle(toggle => toggle.setValue(data.autoConvertEventToNote).onChange(async value => {
								data.autoConvertEventToNote = value;
								await plugin.saveSettings();
								if (value && service.mode === "two-way" && service.ready) {
									try { await service.refreshEvents(); }
									catch (error) { new Notice(googleErrorMessage(error)); }
								}
							}));
						},
					},
					{
						name: "Sync linked note content through Google Calendar",
						desc: "Sync the note body and properties through the event description in Two way sync. People who can see the description can read the note. Enable this on each device you want to sync.",
						render: setting => {
							const data = plugin.settings.data.calendarView;
							setting.addToggle(toggle => toggle.setValue(data.syncEventNoteContent).onChange(async value => {
								data.syncEventNoteContent = value;
								await plugin.saveSettings();
								if (value && service.mode === "two-way" && service.ready) {
									try { await service.refreshEvents(); }
									catch (error) { new Notice(googleErrorMessage(error)); }
								}
							}));
						},
					},
					{
						name: "New event note folder",
						desc: "Vault folder for manually or automatically imported events. Leave blank to use the vault root.",
						render: setting => {
							const data = plugin.settings.data.calendarView;
							setting.addText(text => {
								text.setValue(data.newNoteFolder);
								text.inputEl.addEventListener("change", () => {
									try {
										data.newNoteFolder = eventNoteFolder(text.getValue());
										text.setValue(data.newNoteFolder);
										void plugin.saveSettings();
									} catch (error) {
										text.setValue(data.newNoteFolder);
										new Notice(googleErrorMessage(error));
									}
								});
							});
						},
					},
				],
			},
		],
	};
}

class CredentialsModal extends Modal {
	constructor(private readonly plugin: TaskBoard, private readonly update: () => void) { super(plugin.app); }

	onOpen() {
		this.setTitle("Google Cloud project credentials");
		const oauth = this.plugin.googleCalendar.oauth;
		const previous = oauth.ownCredentials;
		let clientId = previous?.clientId ?? "";
		let clientSecret = "";
		new Setting(this.contentEl).setName("Client ID").addText(text => text.setValue(clientId).onChange(value => { clientId = value.trim(); }));
		new Setting(this.contentEl).setName("Client secret")
			.setDesc("Copy the client secret from the same Desktop app in Google Cloud.")
			.addText(text => {
				text.inputEl.type = "password";
				text.inputEl.autocomplete = "new-password";
				text.setPlaceholder(previous?.clientSecret && !clientIdInSecret(previous)
					? "Leave empty to keep saved secret" : "Client secret")
					.onChange(value => { clientSecret = value.trim(); });
			});
		new Setting(this.contentEl).addButton(button => button.setButtonText("Save").setCta().onClick(() => {
			const secret = clientSecret || (clientId === previous?.clientId ? previous.clientSecret : "");
			if (!clientId || !secret) { new Notice("Enter the client ID and matching secret."); return; }
			try {
				oauth.saveCredentials({ clientId, clientSecret: secret });
				this.plugin.googleCalendar.signInError = undefined;
				this.update();
				this.close();
			} catch (error) { new Notice(googleErrorMessage(error)); }
		}));
	}

	onClose() { this.contentEl.empty(); }
}

class DisconnectModal extends Modal {
	constructor(plugin: TaskBoard, private readonly disconnect: () => Promise<void>) { super(plugin.app); }
	onOpen() {
		this.setTitle("Disconnect Google Calendar?");
		this.contentEl.createEl("p", { text: "Task Board will lose access to this account. Existing Google events and vault tasks stay in place." });
		new Setting(this.contentEl).addButton(button => button.setButtonText("Disconnect").setWarning().onClick(async () => {
			this.close();
			try { await this.disconnect(); }
			catch (error) { new Notice(googleErrorMessage(error)); }
		}));
	}
	onClose() { this.contentEl.empty(); }
}
