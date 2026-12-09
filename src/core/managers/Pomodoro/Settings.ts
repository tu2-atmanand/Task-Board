import { Notice, type Setting } from "obsidian";
import type TaskBoard from "../../../../main.js";
import { eventEmitter } from "../../../services/EventEmitter.js";

export function renderPomodoroSettings(setting: Setting, plugin: TaskBoard): void {
 setting.setName("Initial Pomodoro duration")
  .setDesc("Default focus duration in minutes when a task has no time estimate.")
  .addText(text => {
   text.inputEl.type = "number";
   text.inputEl.min = "1";
   text.inputEl.step = "1";
   text.setValue(String(plugin.settings.data.pomodoroInitialDuration));
   text.onChange(value => {
    const minutes = Number(value);
    if (!value.trim() || !Number.isSafeInteger(minutes) || minutes < 1) return;
    plugin.settings.data.pomodoroInitialDuration = minutes;
    void plugin.saveSettings().then(() => eventEmitter.emit("POMODORO_SETTINGS_CHANGED"));
   });
   text.inputEl.addEventListener("blur", () => {
    const minutes = Number(text.inputEl.value);
    if (!text.inputEl.value.trim() || !Number.isSafeInteger(minutes) || minutes < 1) {
     text.setValue(String(plugin.settings.data.pomodoroInitialDuration));
     new Notice("Enter a positive whole number of minutes.");
    }
   });
  });
}

export function pomodoroAutomationSettings(plugin: TaskBoard) {
 const options = [
  ["pomodoroNotifyOnTaskStart", "Notify when a scheduled task starts", "Offer to start the task’s Pomodoro when its Calendar interval begins. Uses Reminders and notifications delivery settings."],
  ["pomodoroNotifyOnDurationComplete", "Notify when the task’s time is up", "Notify at the scheduled end or after the assigned duration of focus. Uses Reminders and notifications delivery settings."],
  ["pomodoroAutoSelectNextTask", "Automatically select the next task", "Select scheduled task notes when their Calendar interval starts."],
  ["pomodoroAutoStopTaskOnDurationComplete", "Stop when the assigned duration is complete", "Stop tracking when focus time reaches the task estimate, excluding pauses."],
  ["pomodoroAutoStopTaskOnEndTime", "Stop at the scheduled end time", "Stop tracking at the Calendar interval’s end, even if you started late."],
  ["pomodoroAutoClearTaskOnStop", "Clear task after an automatic stop", "Clear the selected task ten seconds after the timer stops automatically."],
  ["pomodoroStoreNewEntryForPause", "Store a new time entry after each pause", "When disabled, pauses are added to the current entry and excluded from tracked time."],
 ] as const;
 return options.map(([key, name, desc]) => ({
  name, desc,
  render: (setting: Setting) => {
   setting.setName(name).setDesc(desc).addToggle(toggle => toggle
    .setValue(plugin.settings.data[key])
    .onChange(async value => {
     plugin.settings.data[key] = value;
     eventEmitter.emit("POMODORO_SETTINGS_CHANGED");
     await plugin.saveSettings();
    }));
  },
 }));
}

export function renderPomodoroTimerStyle(setting: Setting, plugin: TaskBoard): void {
 setting.setName("Timer style").setDesc("Choose a circular timer or a compact rectangular progress bar.")
  .addDropdown(dropdown => dropdown
   .addOption("circle", "Circle")
   .addOption("rectangle", "Rectangle")
   .setValue(plugin.settings.data.pomodoroTimerStyle)
   .onChange(async value => {
    if (value !== "circle" && value !== "rectangle") return;
    plugin.settings.data.pomodoroTimerStyle = value;
    eventEmitter.emit("POMODORO_SETTINGS_CHANGED");
    await plugin.saveSettings();
   }));
}
