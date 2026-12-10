import { Menu } from "obsidian";
import { t } from "i18next";
import type TaskBoard from "../../../../main.js";
import { ESSENTIAL_VISIBLE_TASK_PROPERTIES } from "../../../interfaces/BoardConfigs.js";
import { DEFAULT_TASK_CACHE_KEYS as Key } from "../../../interfaces/Enums.js";
import { TASK_PROPERTIES_TO_ICON_MAPPING } from "../../../interfaces/Icons.js";
import { eventEmitter } from "../../../services/EventEmitter.js";

export const POMODORO_PROPERTIES_CHANGED = "POMODORO_PROPERTIES_CHANGED";

export function visiblePomodoroProperties(plugin: TaskBoard): string[] {
 const value = plugin.settings.data.pomodoroTaskVisibleProperties;
 return Array.isArray(value) ? value : ESSENTIAL_VISIBLE_TASK_PROPERTIES;
}

export function showPomodoroOptions(plugin: TaskBoard, button: HTMLElement): void {
 const menu = new Menu();
 const setProperties = (value: string[]) => {
  plugin.settings.data.pomodoroTaskVisibleProperties = value;
  eventEmitter.emit(POMODORO_PROPERTIES_CHANGED);
  void plugin.saveSettings();
 };
 const variant = (parent: Menu, title: string, choices: [string, string][]) => {
  parent.addItem(item => {
   item.setTitle(title);
   const submenu = item.setSubmenu();
   for (const [label, key] of choices) submenu.addItem(choice => {
    choice.setTitle(label).setChecked(visiblePomodoroProperties(plugin).includes(key)).onClick(() => {
     const current = visiblePomodoroProperties(plugin);
     setProperties([...current.filter(property => !choices.some(([, candidate]) => candidate === property)), key]);
    });
   });
   submenu.addItem(choice => choice.setTitle(t("hidden"))
    .setChecked(choices.every(([, key]) => !visiblePomodoroProperties(plugin).includes(key)))
    .onClick(() => setProperties(visiblePomodoroProperties(plugin).filter(property => !choices.some(([, key]) => key === property)))));
  });
 };
 const toggle = (key: string) => {
  const current = visiblePomodoroProperties(plugin);
  setProperties(current.includes(key) ? current.filter(property => property !== key) : [...current, key]);
 };
 menu.addItem(item => {
  item.setTitle("Task properties").setIcon("list-filter");
  const properties = item.setSubmenu();
  properties.addItem(label => label.setTitle(t("components")).setIsLabel(true));
  variant(properties, t("checkbox"), [[t("normal"), Key.Checkbox], [t("icon"), Key.CheckboxIcon]]);
  variant(properties, t("sub-tasks"), [[t("visible"), Key.SubTasks], [t("minimized"), Key.SubTasksMinimized]]);
  variant(properties, t("description"), [[t("visible"), Key.Description], [t("minimized"), Key.DescriptionMinimized]]);
  properties.addSeparator();
  properties.addItem(label => label.setTitle(t("properties")).setIsLabel(true));
  const excluded = new Set<string>([Key.Title, Key.SubTasks, Key.SubTasksMinimized, Key.Description, Key.DescriptionMinimized, Key.Checkbox, Key.CheckboxIcon, Key.FilePathInHeader, Key.ParentFolder, Key.FullPath]);
  [...plugin.settings.data.taskProperties].filter(property => !excluded.has(property.key)).sort((a, b) => a.rank - b.rank).forEach(property => {
   properties.addItem(entry => {
    entry.setTitle(property.name || property.key).setChecked(visiblePomodoroProperties(plugin).includes(property.key));
    if (property.icon) entry.setIcon(property.icon);
    if (property.color) entry.titleEl.parentElement?.querySelector<HTMLElement>(".menu-item-icon")?.style.setProperty("color", property.color);
    entry.onClick(() => toggle(property.key));
   });
  });
  properties.addSeparator();
  properties.addItem(label => label.setTitle(t("extras")).setIsLabel(true));
  for (const [key, label, icon] of [
   [Key.FilePathInHeader, t("file-name-in-header"), "panel-top"],
   [Key.ParentFolder, t("parent-folder"), TASK_PROPERTIES_TO_ICON_MAPPING.ParentFolder],
   [Key.FullPath, t("full-path"), TASK_PROPERTIES_TO_ICON_MAPPING.FullPath],
  ]) properties.addItem(entry => entry.setTitle(label).setIcon(icon).setChecked(visiblePomodoroProperties(plugin).includes(key)).onClick(() => toggle(key)));
 });
 menu.addItem(item => {
  item.setTitle("Progress style").setIcon("palette");
  const styles = item.setSubmenu();
  for (const [value, label] of [["circle", "Circular"], ["rectangle", "Rectangle"]] as const) {
   styles.addItem(entry => entry.setTitle(label).setChecked((plugin.settings.data.pomodoroTimerStyle ?? "circle") === value).onClick(() => {
    plugin.settings.data.pomodoroTimerStyle = value;
    eventEmitter.emit("POMODORO_SETTINGS_CHANGED");
    void plugin.saveSettings();
   }));
  }
 });
 const rect = button.getBoundingClientRect();
 menu.showAtPosition({ x: rect.right, y: rect.bottom }, button.ownerDocument);
}
