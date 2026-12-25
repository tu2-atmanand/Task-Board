import { Modal, Setting, type App } from "obsidian";
import { t } from "../../utils/lang/helper.js";

export function confirmTaskActivityConversion(app: App, proceed: () => void) {
	const modal = new Modal(app);
	modal.setTitle(t("enable-task-activity"));
	modal.contentEl.createEl("p", { text: t("confirm-task-activity-conversion") });
	new Setting(modal.contentEl)
		.addButton(button => button.setButtonText(t("cancel")).onClick(() => modal.close()))
		.addButton(button => button.setButtonText(t("proceed")).setCta().onClick(() => {
			modal.close();
			proceed();
		}));
	modal.open();
}
