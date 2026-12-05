import { Menu } from "obsidian";
import type { TableSummary, TableView } from "../../../interfaces/BoardConfigs.js";
import type { TableColumn } from "./TableToolbar.js";
import { summaryLabels } from "./TableToolbar.js";

type Style = NonNullable<TableView["columnStyles"]>[string];

export function buildTableHeaderMenu(options: {
	column: TableColumn;
	config: TableView;
	hidden: TableColumn[];
	pinned: boolean;
	canHide: boolean;
	update: (patch: Partial<TableView>) => void;
	setPinned: () => void;
	add: (key: string, side: "left" | "right") => void;
	hide: () => void;
}) {
	const { column, config, hidden, pinned, canHide, update } = options;
	const { key } = column;
	const style = config.columnStyles?.[key];
	const setStyle = (patch: Style) => update({ columnStyles: { ...config.columnStyles, [key]: { ...style, ...patch } } });
	const menu = new Menu();
	for (const align of ["left", "center", "right"] as const) {
		menu.addItem((item) => item.setTitle(`Align ${align}`).setIcon(`align-${align}`)
			.setChecked((style?.align ?? "left") === align).onClick(() => setStyle({ align })));
	}
	menu.addItem((item) => item.setTitle(pinned ? "Unpin column" : "Pin column").setIcon(pinned ? "pin-off" : "pin").onClick(options.setPinned));
	if (key === "status") {
		menu.addItem((item) => item.setTitle("Show only icon").setIcon("circle-check")
			.setChecked(!!style?.statusIconOnly).onClick(() => setStyle({ statusIconOnly: !style?.statusIconOnly })));
	} else if (key === "priority") {
		menu.addItem((item) => {
			item.setTitle("Show…").setIcon("list");
			const submenu = item.setSubmenu();
			for (const [mode, label] of [["icon", "Only icon"], ["emoji", "Only emoji"], ["icon-name", "Icon and name"],
				["emoji-name", "Emoji and name"], ["name", "Only name"]] as const) {
				submenu.addItem((choice) => choice.setTitle(label)
					.setChecked((style?.priorityDisplay ?? (style?.display === "compact" ? "icon" : "emoji-name")) === mode)
					.onClick(() => setStyle({ priorityDisplay: mode })));
			}
		});
	} else if (!["title", "filePath", "subtasksProgress", "blockedByProgress"].includes(key)) {
		menu.addItem((item) => item.setTitle(style?.display === "compact" ? "Show detailed cells" : "Show compact cells")
			.setIcon("text").onClick(() => setStyle({ display: style?.display === "compact" ? "details" : "compact" })));
	}
	menu.addSeparator();
	for (const side of ["left", "right"] as const) {
		menu.addItem((item) => {
			item.setTitle(`Add column to ${side}`).setIcon(side === "left" ? "panel-right-open" : "panel-left-open").setDisabled(!hidden.length);
			if (hidden.length) {
				const submenu = item.setSubmenu();
				for (const field of hidden) submenu.addItem((choice) => choice.setTitle(field.label).onClick(() => options.add(field.key, side)));
			}
		});
	}
	if (key === "trackedTime") {
		const sessions = config.trackedTimeDisplay === "sessions";
		menu.addItem((item) => item.setTitle(sessions ? "Show tracked time total" : "Show tracked time sessions").setIcon("clock")
			.onClick(() => update({ trackedTimeDisplay: sessions ? "total" : "sessions" })));
	}
	if (key === "dueCountdown") {
		for (const [target, label] of [["earlier", "Earlier of scheduled and due"], ["scheduled", "Scheduled date"], ["due", "Due date"]] as const) {
			menu.addItem((item) => item.setTitle(`Countdown: ${label}`).setChecked((config.countdownTarget ?? "due") === target)
				.onClick(() => update({ countdownTarget: target })));
		}
	}
	menu.addSeparator();
	if (!["body", "description", "filePath", "trackedTime"].includes(key)) {
		const defaultColor = key === "status" || key === "priority" ? key : "none";
		for (const [colorMode, label] of [["none", "No color"], ["priority", "Priority color"], ["status", "Status color"], ["tag", "Tag color"], ["value", "Color by value"]] as const) {
			menu.addItem((item) => item.setTitle(label).setChecked((style?.colorMode ?? defaultColor) === colorMode)
				.onClick(() => setStyle({ color: undefined, colorMode })));
		}
	}
	menu.addItem((item) => {
		const current = config.summaries?.[key];
		item.setTitle(current ? "Edit summary" : "Summarize column").setIcon("sigma");
		const submenu = item.setSubmenu();
		const choices: TableSummary[] = column.numeric ? ["count", "sum", "average", "min", "max"] : ["count"];
		const selectSummary = (mode?: TableSummary) => {
			const summaries = { ...config.summaries };
			if (mode) summaries[key] = mode;
			else delete summaries[key];
			update({ summaries, ...(mode ? { showTotals: true } : {}) });
		};
		for (const mode of choices) submenu.addItem((choice) => choice.setTitle(summaryLabels[mode])
			.setChecked(current === mode).onClick(() => selectSummary(mode)));
		if (current) submenu.addItem((choice) => choice.setTitle("Remove summary").onClick(() => selectSummary()));
	});
	menu.addItem((item) => item.setTitle("Hide column").setIcon("eye-off").setDisabled(!canHide).onClick(options.hide));
	return menu;
}
