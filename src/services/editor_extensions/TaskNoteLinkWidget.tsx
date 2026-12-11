import {
	RangeSetBuilder,
	StateEffect,
	type Extension,
	type StateField,
} from "@codemirror/state";
import {
	Decoration,
	DecorationSet,
	EditorView,
	ViewPlugin,
	ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { editorLivePreviewField, TFile } from "obsidian";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import TaskListItem from "../../ui/components/task_list_item/TaskListItem.js";
import { eventEmitter } from "../EventEmitter.js";

const refreshWidgetsEffect = StateEffect.define<null>();
const taskNoteLinkRegex = /^(\s*[-*+]\s+)(\[\[([^\]]+)\]\])\s*$/;

function isLivePreview(view: EditorView): boolean {
	// Obsidian exposes this field from a separately resolved CodeMirror
	// type instance.
	return view.state.field(
		editorLivePreviewField as unknown as StateField<boolean>,
		false,
	) ?? false;
}

function getTaskNoteForPath(
	plugin: TaskBoard,
	filePath: string,
): taskItem | undefined {
	const taskNotes = [
		...Object.values(plugin.vaultScanner.tasksCache.Pending).flat(),
		...Object.values(plugin.vaultScanner.tasksCache.Completed).flat(),
	];
	return taskNotes.find(
		(task) =>
			task[DEFAULT_TASK_CACHE_KEYS.FilePath] === filePath &&
			isTaskNotePresentInTags(
				plugin.settings.data.taskNoteIdentifierTag,
				task[DEFAULT_TASK_CACHE_KEYS.Tags] ?? [],
			),
	);
}

class TaskNoteLinkWidgetItem extends WidgetType {
	private readonly roots = new WeakMap<HTMLElement, Root>();

	constructor(
		private readonly plugin: TaskBoard,
		private readonly task: taskItem,
		private readonly snapshot: string,
	) {
		super();
	}

	toDOM(): HTMLElement {
		const container = activeWindow.createSpan({
			cls: "taskBoardTaskNoteLinkWidget",
		});
		const root = createRoot(container);
		this.roots.set(container, root);
		root.render(
			<TaskListItem
				plugin={this.plugin}
				task={this.task}
				variant="inline"
			/>,
		);
		return container;
	}

	eq(other: WidgetType): boolean {
		return (
			other instanceof TaskNoteLinkWidgetItem &&
			other.plugin === this.plugin &&
			other.snapshot === this.snapshot
		);
	}

	destroy(dom: HTMLElement): void {
		this.roots.get(dom)?.unmount();
		this.roots.delete(dom);
	}

	ignoreEvent(): boolean {
		return true;
	}
}

function buildTaskNoteLinkDecorations(
	view: EditorView,
	plugin: TaskBoard,
): DecorationSet {
	if (!isLivePreview(view)) {
		return Decoration.none;
	}

	const builder = new RangeSetBuilder<Decoration>();
	const ranges =
		view.visibleRanges.length > 0
			? view.visibleRanges
			: [{ from: 0, to: view.state.doc.length }];
	const seenLines = new Set<number>();
	const sourceFile = plugin.app.workspace.getActiveFile();
	if (!(sourceFile instanceof TFile)) return Decoration.none;

	for (const range of ranges) {
		let line = view.state.doc.lineAt(range.from);
		while (line.from <= range.to) {
			if (!seenLines.has(line.number)) {
				seenLines.add(line.number);
				const match = line.text.match(taskNoteLinkRegex);
				const cursorOnLine = view.state.selection.ranges.some(
					(selection) =>
						selection.from >= line.from &&
						selection.from <= line.to,
				);
				if (match && !cursorOnLine) {
					const linkTarget = match[3]
						.split("|", 1)[0]
						.split("#", 1)[0]
						.trim();
					const destination =
						plugin.app.metadataCache.getFirstLinkpathDest(
							linkTarget,
							sourceFile.path,
						);
					if (destination instanceof TFile) {
						const task = getTaskNoteForPath(
							plugin,
							destination.path,
						);
						if (task) {
							const snapshot = JSON.stringify(task);
							const linkFrom = line.from + match[1].length;
							builder.add(
								linkFrom,
								linkFrom + match[2].length,
								Decoration.replace({
									widget: new TaskNoteLinkWidgetItem(
										plugin,
										task,
										snapshot,
									),
								}),
							);
						}
					}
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

export function taskNoteLinkWidgetExtension(plugin: TaskBoard): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			private livePreviewEnabled: boolean;
			private readonly onTaskCacheUpdated = () => {
				this.view.dispatch({
					effects: refreshWidgetsEffect.of(null),
				});
			};

			constructor(private readonly view: EditorView) {
				this.livePreviewEnabled = isLivePreview(view);
				this.decorations = buildTaskNoteLinkDecorations(view, plugin);
				eventEmitter.on(
					"TASKS_CACHE_UPDATED",
					this.onTaskCacheUpdated,
				);
			}

			update(update: ViewUpdate): void {
				const livePreviewEnabled = isLivePreview(update.view);
				const livePreviewChanged =
					livePreviewEnabled !== this.livePreviewEnabled;
				this.livePreviewEnabled = livePreviewEnabled;
				if (
					update.docChanged ||
					update.viewportChanged ||
					update.geometryChanged ||
					update.selectionSet ||
					livePreviewChanged ||
					update.transactions.some((transaction) =>
						transaction.effects.some((effect) =>
							effect.is(refreshWidgetsEffect),
						),
					)
				) {
					this.decorations = buildTaskNoteLinkDecorations(
						update.view,
						plugin,
					);
				}
			}

			destroy(): void {
				eventEmitter.off(
					"TASKS_CACHE_UPDATED",
					this.onTaskCacheUpdated,
				);
			}
		},
		{
			decorations: (value) => value.decorations,
		},
	);
}
