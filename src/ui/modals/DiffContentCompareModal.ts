// /src/modal/DiffContentCompareModal.ts

import { Modal, ButtonComponent } from "obsidian";
import TaskBoard from "../../../main.js";
import { t } from "i18next";

export type DiffSelection = "old" | "new";

export class DiffContentCompareModal extends Modal {
	cachedTaskContent: string;
	EditedTaskContent: string;
	taskContentFromFile: string;
	onSelect: (which: DiffSelection) => void;

	constructor(
		plugin: TaskBoard,
		cachedTaskContent: string,
		EditedTaskContent: string,
		taskContentFromFile: string,
		onSelect: (sel: DiffSelection) => void,
	) {
		super(plugin.app);
		this.cachedTaskContent = cachedTaskContent;
		this.EditedTaskContent = EditedTaskContent;
		this.taskContentFromFile = taskContentFromFile;
		this.onSelect = onSelect;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		this.modalEl.setAttribute(
			"data-type",
			"task-board-diff-content-compare",
		);
		this.setTitle(t("task-board-safe-guard"));

		contentEl.classList.add("taskboard-diff-content-compare-modal");

		contentEl.createEl("h2", { text: "Content mismatch detected" });
		contentEl.createEl("p", {
			text: "Looks like the task content in your file is a little different from the content you just edited through task board. Choose which version of content you would like to keep:",
		});

		const comparisonContainer = contentEl.createDiv({
			cls: "taskboard-diff-content-compare-modal-container",
		});

		const rightDiv = comparisonContainer.createDiv({
			cls: "taskboard-diff-content-compare-modal-side",
		});
		rightDiv.createEl("h3", { text: "Current content in your note" });
		const newContentDiv = rightDiv.createDiv({
			cls: "taskboard-diff-content-compare-modal-content",
		});
		this.renderHighlightedDiff(
			newContentDiv,
			this.cachedTaskContent,
			this.taskContentFromFile,
			"left",
		);
		new ButtonComponent(rightDiv)
			.setButtonText("Keep this as it is")
			.setClass("taskboard-diff-content-compare-modal-new-content-button")
			.onClick(() => {
				this.onSelect("new");
				this.close();
			});

		const leftDiv = comparisonContainer.createDiv({
			cls: "taskboard-diff-content-compare-modal-side",
		});
		leftDiv.createEl("h3", { text: "Content you just edited" });
		const oldContentDiv = leftDiv.createDiv({
			cls: "taskboard-diff-content-compare-modal-content",
		});
		this.renderHighlightedDiff(
			oldContentDiv,
			this.cachedTaskContent,
			this.EditedTaskContent,
			"right",
		);
		new ButtonComponent(leftDiv)
			.setButtonText("Use this")
			.setClass("taskboard-diff-content-compare-modal-old-content-button")
			.onClick(() => {
				this.onSelect("old");
				this.close();
			});

		const noteOnSetting = contentEl.createEl("p", {
			// eslint-disable-next-line obsidianmd/ui/sentence-case
			text: "NOTE : If you think this safe guard modal shown is irrelevant and its also popping-up too many times, you can by-pass it and disable this from the settings under the 'general' tab.",
		});
		noteOnSetting.addClass("tb_color_red");

		const infoDiv = contentEl.createDiv({
			cls: "taskboard-diff-content-compare-modal-info",
		});
		infoDiv.createEl("ul", {}, (ul) => {
			ul.createEl("li", {
				text: "Red highlighted content indicates the characters which are different by comparing the task-board-cache content and the current content in your note.",
			});
			ul.createEl("li", {
				text: "Green highlighted content indicates the characters which are different by comparing the content you just now edited and the content from the task-board-cache..",
			});
			ul.createEl("li", {
				text: "Select the version of content you want task board to write in your note.",
			});
			ul.createEl("li", {
				text: "If the content shown on left-side is completely different from the content of the task you just edited. This probably means that, task board couldnt able to find the task you just edited through its cache inside the current file at the particular line. Either some other plugin updated the content or during sync the content was tempered. Use the abort button below to close this modal, to avoid updating any data. And scan the file using file-menu option or update the task manually.",
			});
		});

		new ButtonComponent(contentEl)
			.setButtonText("Abort")
			.setClass("taskboard-diff-content-compare-modal-abort-button")
			.onClick(() => {
				this.close();
			});

		// Below section is a temporary fix to show the debug info.
		// TODO: Remove this section once the issue is fixed.

		contentEl.createEl("hr");

		contentEl.createEl("h2", { text: "Debug info" });
		contentEl.createEl("p", {
			text: "Here is why this modal was shown in the first place. If you think this modal shown was unnecessary and if possible kindly share this information with the developer to improve the plugin.",
		});
		const debuInfoComparisonContainer = contentEl.createDiv({
			cls: "taskboard-diff-content-compare-modal-container",
		});

		const debuInfoComparisonContainerLefttDiv =
			debuInfoComparisonContainer.createDiv({
				cls: "taskboard-diff-content-compare-modal-side",
			});
		debuInfoComparisonContainerLefttDiv.createEl("h3", {
			text: "Current content in your note",
		});
		const debuInfoComparisonContainerLefttDivContent =
			debuInfoComparisonContainerLefttDiv.createDiv({
				cls: "taskboard-diff-content-compare-modal-content",
			});
		this.renderHighlightedDiff(
			debuInfoComparisonContainerLefttDivContent,
			this.cachedTaskContent,
			this.taskContentFromFile,
			"left",
		);
		const debuInfoComparisonContainerRightDiv =
			debuInfoComparisonContainer.createDiv({
				cls: "taskboard-diff-content-compare-modal-side",
			});
		debuInfoComparisonContainerRightDiv.createEl("h3", {
			text: t("task-board-cache"),
		});
		const debuInfoComparisonContainerRightDivContent =
			debuInfoComparisonContainerRightDiv.createDiv({
				cls: "taskboard-diff-content-compare-modal-content",
			});
		this.renderHighlightedDiff(
			debuInfoComparisonContainerRightDivContent,
			this.taskContentFromFile,
			this.cachedTaskContent,
			"right",
		);

		contentEl.createEl("p", {
			text: "This 'debug info' section is just provided to find out whether the safe guard genuinely captured the difference correctly or whether this was a false alarm. Will remove this section in the future, if this safe guard feature is working as expected.",
		});
	}

	onClose() {
		this.contentEl.empty();
	}

	/**
	 * Renders a highlighted diff between two contents into the given container.
	 * @param container The element to render the diff into.
	 * @param oldContent The content to compare against.
	 * @param newContent The content to display and highlight.
	 * @param side The side to highlight ("left" is red, "right" is green).
	 */
	renderHighlightedDiff(
		container: HTMLElement,
		oldContent: string,
		newContent: string,
		side: "left" | "right",
	): void {
		container.empty();

		const oldLines = oldContent.split("\n");
		const newLines = newContent.split("\n");
		const maxLines = Math.max(oldLines.length, newLines.length);
		const lineClass =
			side === "left"
				? "taskboard-diff-content-compare-modal-line-red"
				: "taskboard-diff-content-compare-modal-line-green";
		const charClass =
			side === "left"
				? "taskboard-diff-content-compare-modal-char-red"
				: "taskboard-diff-content-compare-modal-char-green";

		for (let i = 0; i < maxLines; i++) {
			const oldLine = oldLines[i] ?? "";
			const newLine = newLines[i] ?? "";
			const lineEl = container.createDiv();

			if (oldLine === newLine) {
				lineEl.textContent = side === "left" ? oldLine : newLine;
				continue;
			}

			lineEl.addClass(lineClass);

			const charsOld = oldLine.split("");
			const charsNew = newLine.split("");
			const maxChars = Math.max(charsOld.length, charsNew.length);

			for (let j = 0; j < maxChars; j++) {
				const charOld = charsOld[j] ?? " ";
				const charNew = charsNew[j] ?? " ";

				if (charOld === charNew) {
					lineEl.appendText(side === "left" ? charOld : charNew);
				} else {
					lineEl.createSpan({ cls: charClass, text: charNew });
				}
			}
		}
	}
}

/**
 * Returns true if the content diff is only due to space differences.
 * @param oldContent The content of the task before the user made the changes.
 * @param newContent The content of the task after the user made the changes.
 */
export function isTheContentDiffAreOnlySpaces(
	oldContent: string,
	newContent: string,
): boolean {
	const normalizeSpaces = (content: string) => content.replace(/ +/g, " ");
	const updatedOldContent = normalizeSpaces(oldContent);
	const updatedNewContent = normalizeSpaces(newContent);

	const maxLength = Math.max(
		updatedOldContent.length,
		updatedNewContent.length,
	);
	for (let i = 0; i < maxLength; i++) {
		const charOld = updatedOldContent[i] || "";
		const charNew = updatedNewContent[i] || "";
		if (charOld !== charNew) {
			if (charOld !== " " && charNew !== " ") {
				return false;
			}
		}
	}
	return true;
}

/**
 * Returns true if the content diff is only due to space differences.
 * @param oldContent The content of the task before the user made the changes.
 * @param newContent The content of the task after the user made the changes.
 */
export function isTheContentDiffAreOnlySpaces_V2(
	oldContent: string,
	newContent: string,
): boolean {
	const removeSpacesAndNewLines = (content: string) =>
		content.replace(/[\s\n\t]+/g, "");
	const updatedOldContent = removeSpacesAndNewLines(oldContent);
	const updatedNewContent = removeSpacesAndNewLines(newContent);

	if (updatedOldContent.length !== updatedNewContent.length) {
		return false;
	}

	for (let i = 0; i < updatedOldContent.length; i++) {
		const charOld = updatedOldContent[i];
		const charNew = updatedNewContent[i];
		if (charOld !== charNew) {
			return false;
		}
	}

	return true;
}
