import type { MouseEvent } from "react";
import { Menu } from "obsidian";
import { t } from "i18next";

export function showDependencyEdgeMenu(event: MouseEvent, remove: () => void | Promise<void>) {
	const menu = new Menu();
	menu.addItem(item => item.setTitle(t("delete-dependency")).setIcon("trash").onClick(() => void remove()));
	menu.addItem(item => item.setTitle(t("toggle-animation")).setIcon("sparkles").setDisabled(true));
	menu.addItem(item => item.setTitle(t("change-color")).setIcon("palette").setDisabled(true));
	menu.showAtMouseEvent(event.nativeEvent);
}
