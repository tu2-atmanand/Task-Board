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
