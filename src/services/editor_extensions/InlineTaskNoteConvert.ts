import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
	Decoration,
	DecorationSet,
	EditorView,
	ViewPlugin,
	ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { Notice, setIcon, setTooltip, TFile } from "obsidian";
import type TaskBoard from "../../../main.js";
import type { taskItemWithCustomProperties } from "../../interfaces/TaskItem.js";
import { bugReporterManagerInsatance } from "../../core/managers/BugReporter.js";
import { isTaskLine } from "../../utils/CheckBoxUtils.js";
import { createTaskNoteFromInlineTask } from "../InlineTaskNoteConversion.js";

class InlineTaskNoteButton extends WidgetType {
	constructor(
		private readonly plugin: TaskBoard,
		private readonly lineNumber: number,
	) {
		super();
	}

	toDOM(view: EditorView): HTMLElement {
		const container = activeWindow.createSpan();
		const button = container.createEl("button", {
			cls: "task-board-inline-task-note-button",
			attr: {
				type: "button",
				"aria-label": "Convert inline task to task note",
			},
		});
		setTooltip(button, "Convert to task note", { placement: "top" });
		setIcon(button, "file-plus");

		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			button.disabled = true;
			void this.convertTask(view).finally(() => {
				button.disabled = false;
			});
		});

		return container;
	}

	eq(other: WidgetType): boolean {
		return (
			other instanceof InlineTaskNoteButton &&
			other.plugin === this.plugin &&
			other.lineNumber === this.lineNumber
		);
	}

	ignoreEvent(): boolean {
		return true;
	}

	private async convertTask(view: EditorView): Promise<void> {
		try {
			const sourceFile = this.plugin.app.workspace.getActiveFile();
			if (!(sourceFile instanceof TFile)) {
				throw new Error("The current editor does not have an active note.");
			}

			const sourceLine = view.state.doc.line(this.lineNumber);
			if (!isTaskLine(sourceLine.text)) {
				throw new Error("The inline task no longer exists on this line.");
			}

			const sourceContent = view.state.doc.sliceString(sourceLine.from);
			const task = this.plugin.vaultScanner.extractInlineTasksFromContent(
				sourceContent,
				sourceFile.path,
			)[0];
			if (!task || task.taskLocation.startLine !== 1) {
				throw new Error("Unable to parse the inline task.");
			}

			const originalTaskText = view.state.doc
				.sliceString(
					sourceLine.from,
					view.state.doc.line(
						this.lineNumber + task.taskLocation.endLine - 1,
					).to,
				);
			const taskNotePath = await this.createTaskNote(task);

			const currentSourceLine = view.state.doc.line(this.lineNumber);
			const currentTaskEndLine = view.state.doc.line(
				this.lineNumber + task.taskLocation.endLine - 1,
			);
			const currentTaskText = view.state.doc.sliceString(
				currentSourceLine.from,
				currentTaskEndLine.to,
			);
			if (currentTaskText !== originalTaskText) {
				new Notice(
					`Task note created at ${taskNotePath}, but the source task changed before it could be replaced.`,
					8000,
				);
				return;
			}

			const indentation = sourceLine.text.match(/^\s*/)?.[0] ?? "";
			const linkPath = taskNotePath.replace(/\.md$/i, "");
			view.dispatch({
				changes: {
					from: currentSourceLine.from,
					to: currentTaskEndLine.to,
					insert: `${indentation}- [[${linkPath}]]`,
				},
			});
			this.plugin.realTimeScanner.onFileModified(sourceFile);
			new Notice("Inline task converted to a task note.", 5000);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				149,
				String(error),
				"InlineTaskNoteConvert/convertTask",
			);
			new Notice(`Unable to convert inline task: ${String(error)}`, 8000);
		}
	}

	private async createTaskNote(
		task: taskItemWithCustomProperties,
	): Promise<string> {
		const created = await createTaskNoteFromInlineTask(
			this.plugin,
			task,
		);
		return created.file.path;
	}
}

function buildTaskNoteButtonDecorations(
	view: EditorView,
	plugin: TaskBoard,
): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const seenLines = new Set<number>();
	const ranges =
		view.visibleRanges.length > 0
			? view.visibleRanges
			: [{ from: 0, to: view.state.doc.length }];

	for (const range of ranges) {
		let line = view.state.doc.lineAt(range.from);
		while (line.from <= range.to) {
			if (!seenLines.has(line.number)) {
				seenLines.add(line.number);
				if (
					isTaskLine(line.text) &&
					plugin.vaultScanner.supportedChecklistSymbols.includes(
						line.text.match(/\[(.)\]/)?.[1] ?? "",
					)
				) {
					builder.add(
						line.to,
						line.to,
						Decoration.widget({
							widget: new InlineTaskNoteButton(
								plugin,
								line.number,
							),
							side: 1,
						}),
					);
				}
			}

			if (line.number >= view.state.doc.lines || line.to >= range.to) {
				break;
			}
			line = view.state.doc.line(line.number + 1);
		}
	}

	return builder.finish();
}

export function inlineTaskNoteConvertExtension(
	plugin: TaskBoard,
): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;

			constructor(view: EditorView) {
				this.decorations = buildTaskNoteButtonDecorations(
					view,
					plugin,
				);
			}

			update(update: ViewUpdate): void {
				if (
					update.docChanged ||
					update.viewportChanged ||
					update.geometryChanged
				) {
					this.decorations = buildTaskNoteButtonDecorations(
						update.view,
						plugin,
					);
				}
			}
		},
		{
			decorations: (value) => value.decorations,
		},
	);
}
