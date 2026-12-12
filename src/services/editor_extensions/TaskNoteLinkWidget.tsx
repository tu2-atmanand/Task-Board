import { syntaxTree, tokenClassNodeProp } from "@codemirror/language";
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
import {
	editorInfoField, editorLivePreviewField, MarkdownRenderChild, parseLinktext, TFile,
	type MarkdownFileInfo,
} from "obsidian";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type TaskBoard from "../../../main.js";
import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { isTaskNotePresentInTags } from "../../utils/task_note/TaskNoteUtils.js";
import TaskListItem from "../../ui/components/task_list_item/TaskListItem.js";
import { isTaskBoardUIMarkdown } from "../MarkdownUIRenderer.js";
import { eventEmitter } from "../EventEmitter.js";

const refreshWidgetsEffect = StateEffect.define<null>();
const taskNoteLinkRegex = /^(\s*[-*+]\s+)\[\[([^\]]+)\]\]\s*$/;

function isLivePreview(view: EditorView): boolean {
	// Obsidian exposes this field from a separately resolved CodeMirror
	// type instance.
	return view.state.field(
		editorLivePreviewField as unknown as StateField<boolean>,
		false,
	) ?? false;
}

const widgetClass = "taskBoardTaskNoteLinkWidget";
const widgetRoots = new WeakMap<HTMLElement, Root>();
const widgetLine = Decoration.line({ class: "taskBoardTaskNoteLinkLine" });

function sourcePath(view: EditorView): string | undefined {
	return view.state.field(editorInfoField as unknown as StateField<MarkdownFileInfo>, false)?.file?.path;
}

function resolveTaskNote(plugin: TaskBoard, link: string, source: string): taskItem | undefined {
	const { path } = parseLinktext(link);
	if (!path) return;
	const destination = plugin.app.metadataCache.getFirstLinkpathDest(path, source);
	if (!(destination instanceof TFile)) return;
	const { Pending, Completed } = plugin.vaultScanner.tasksCache;
	const isTaskNote = (task: taskItem) =>
		task[DEFAULT_TASK_CACHE_KEYS.FilePath] === destination.path &&
		isTaskNotePresentInTags(plugin.settings.data.taskNoteIdentifierTag, task[DEFAULT_TASK_CACHE_KEYS.Tags] ?? []);
	return Pending[destination.path]?.find(isTaskNote) ?? Completed[destination.path]?.find(isTaskNote);
}

function renderTaskLink(container: HTMLElement, plugin: TaskBoard, task: taskItem): void {
	let root = widgetRoots.get(container);
	if (!root) {
		root = createRoot(container);
		widgetRoots.set(container, root);
	}
	root.render(<TaskListItem plugin={plugin} task={task} variant="inline" />);
}

function unmountTaskLink(container: HTMLElement): void {
	widgetRoots.get(container)?.unmount();
	widgetRoots.delete(container);
}

function makeWidgetContainer(document: Document): HTMLSpanElement {
	const container = document.createElement("span");
	container.className = widgetClass;
	return container;
}

class TaskNoteLinkWidgetItem extends WidgetType {
	constructor(
		private readonly plugin: TaskBoard,
		private readonly task: taskItem,
		private readonly snapshot: string,
	) {
		super();
	}

	toDOM(view: EditorView): HTMLElement {
		const container = makeWidgetContainer(view.dom.ownerDocument);
		// Keep clicks on the rendered task from moving the editor cursor onto the link.
		container.addEventListener("mousedown", event => {
			if (event.button === 0) event.preventDefault();
		});
		renderTaskLink(container, this.plugin, this.task);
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
		unmountTaskLink(dom);
	}

	ignoreEvent(): boolean {
		return true;
	}
}

function selectionLines(view: EditorView): string {
	const { doc, selection } = view.state;
	return selection.ranges.map(range => `${doc.lineAt(range.from).number}:${doc.lineAt(range.to).number}`).join(",");
}

function buildTaskNoteLinkDecorations(
	view: EditorView,
	plugin: TaskBoard,
	source: string,
	snapshots: WeakMap<taskItem, string>,
): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const { doc, selection } = view.state;
	const links = new Map<string, taskItem | undefined>();
	let lastLine = 0;

	for (const range of view.visibleRanges) {
		for (let number = Math.max(lastLine + 1, doc.lineAt(range.from).number); number <= doc.lines; number++) {
			const line = doc.line(number);
			if (line.from > range.to) break;
			lastLine = number;
			const match = taskNoteLinkRegex.exec(line.text);
			if (!match || selection.ranges.some(({ from, to }) => from <= line.to && to >= line.from)) continue;

			const linkFrom = line.from + match[1].length;
			const node = syntaxTree(view.state).resolveInner(linkFrom, 1);
			const tokens = node.type.prop(tokenClassNodeProp as Parameters<typeof node.type.prop>[0]);
			if (typeof tokens === "string" && /(?:^|\s)hmd-(?:codeblock|frontmatter)(?:\s|$)/.test(tokens)) continue;

			const target = match[2].split("|", 1)[0].trim();
			if (!links.has(target)) links.set(target, resolveTaskNote(plugin, target, source));
			const task = links.get(target);
			if (!task) continue;
			let snapshot = snapshots.get(task);
			if (snapshot === undefined) {
				snapshot = JSON.stringify(task);
				snapshots.set(task, snapshot);
			}
			builder.add(line.from, line.from, widgetLine);
			builder.add(line.from, line.to, Decoration.replace({
				widget: new TaskNoteLinkWidgetItem(plugin, task, snapshot),
			}));
		}
	}
	return builder.finish();
}

export function taskNoteLinkWidgetExtension(plugin: TaskBoard): Extension {
	return ViewPlugin.fromClass(class {
		decorations = Decoration.none;
		private source?: string;
		private selectedLines = "";
		private snapshots = new WeakMap<taskItem, string>();
		private refreshFrame?: number;
		private readonly onTaskCacheUpdated = () => {
			if (this.refreshFrame !== undefined || !isLivePreview(this.view)) return;
			this.refreshFrame = this.window.requestAnimationFrame(() => {
				this.refreshFrame = undefined;
				this.view.dispatch({ effects: refreshWidgetsEffect.of(null) });
			});
		};

		constructor(private readonly view: EditorView) {
			this.rebuild();
			eventEmitter.on("TASKS_CACHE_UPDATED", this.onTaskCacheUpdated);
		}

		private get window() {
			return this.view.dom.ownerDocument.defaultView ?? activeWindow;
		}

		private rebuild() {
			this.source = isLivePreview(this.view) ? sourcePath(this.view) : undefined;
			this.selectedLines = this.source ? selectionLines(this.view) : "";
			this.decorations = this.source
				? buildTaskNoteLinkDecorations(this.view, plugin, this.source, this.snapshots)
				: Decoration.none;
		}

		update(update: ViewUpdate): void {
			const source = isLivePreview(update.view) ? sourcePath(update.view) : undefined;
			const refreshed = update.transactions.some(transaction =>
				transaction.effects.some(effect => effect.is(refreshWidgetsEffect)));
			if (refreshed) this.snapshots = new WeakMap();
			if (source !== this.source || (source && (
				update.docChanged || update.viewportChanged || refreshed ||
				syntaxTree(update.startState) !== syntaxTree(update.state) ||
				(update.selectionSet && selectionLines(update.view) !== this.selectedLines)
			))) this.rebuild();
		}

		destroy(): void {
			if (this.refreshFrame !== undefined) this.window.cancelAnimationFrame(this.refreshFrame);
			eventEmitter.off("TASKS_CACHE_UPDATED", this.onTaskCacheUpdated);
		}
	}, { decorations: value => value.decorations });
}

type RenderedTaskLink = {
	anchor: HTMLAnchorElement;
	target: string;
	widget?: HTMLSpanElement;
	snapshot?: string;
};

function isStandaloneBulletLink(anchor: HTMLAnchorElement): boolean {
	const parent = anchor.parentElement;
	const item = parent?.matches("p") ? parent.parentElement : parent;
	if (!parent || !item?.matches("ul > li")) return false;

	let foundLink = false;
	for (const node of Array.from(parent.childNodes)) {
		if (node === anchor) {
			foundLink = true;
		} else if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent ?? "";
			if (foundLink && /[\r\n]/.test(text)) {
				// Obsidian can render a lazy list continuation as a soft break.
				return !text.split(/[\r\n]/, 1)[0].trim();
			}
			if (text.trim()) return false;
		} else if (node.nodeType === Node.ELEMENT_NODE) {
			const child = node as Element;
			if (!foundLink && parent === item && child.matches("span.list-bullet")) continue;
			if (foundLink && child.matches("br")) return true;
			if (foundLink && parent === item && child.matches("ul, ol")) continue;
			return false;
		}
	}
	return foundLink;
}

function getRenderedTaskTarget(anchor: HTMLAnchorElement): string | null {
	const href = anchor.getAttribute("href")?.trim();
	if (href?.startsWith("app://")) {
		try {
			return decodeURIComponent(new URL(href).pathname).replace(/^\/+/, "");
		} catch {
			// Fall back to Obsidian's raw target for malformed URLs.
			return anchor.getAttribute("data-href");
		}
	}
	return href || anchor.getAttribute("data-href");
}

function getRenderedTaskLinks(element: HTMLElement): RenderedTaskLink[] {
	const links: RenderedTaskLink[] = [];
	for (const anchor of Array.from(element.querySelectorAll<HTMLAnchorElement>("li a.internal-link"))) {
		if (!isStandaloneBulletLink(anchor)) continue;
		const target = getRenderedTaskTarget(anchor);
		if (target) links.push({ anchor, target });
	}
	return links;
}

export function registerTaskNoteLinkPostProcessor(plugin: TaskBoard): void {
	const sections = new Set<MarkdownRenderChild>();
	const processed = new WeakSet<HTMLElement>();
	plugin.register(() => {
		for (const section of sections) section.unload();
	});
	plugin.registerMarkdownPostProcessor((element, context) => {
		if (isTaskBoardUIMarkdown(element) || processed.has(element)) return;
		const links = getRenderedTaskLinks(element);
		if (!links.length) return;
		processed.add(element);
		const child = new class extends MarkdownRenderChild {
			private refresh = () => {
				const tasks = new Map<string, taskItem | undefined>();
				const snapshots = new WeakMap<taskItem, string>();
				for (const link of links) {
					if (!element.contains(link.widget ?? link.anchor)) continue;
					if (!tasks.has(link.target)) tasks.set(link.target, resolveTaskNote(plugin, link.target, context.sourcePath));
					const task = tasks.get(link.target);
					if (!task) {
						this.restore(link);
						continue;
					}
					let snapshot = snapshots.get(task);
					if (snapshot === undefined) {
						snapshot = JSON.stringify(task);
						snapshots.set(task, snapshot);
					}
					if (!link.widget) {
						link.widget = makeWidgetContainer(element.ownerDocument);
						link.anchor.replaceWith(link.widget);
					}
					if (snapshot !== link.snapshot) {
						renderTaskLink(link.widget, plugin, task);
						link.snapshot = snapshot;
					}
				}
			};

			private restore(link: RenderedTaskLink) {
				if (!link.widget) return;
				unmountTaskLink(link.widget);
				link.widget.replaceWith(link.anchor);
				link.widget = undefined;
				link.snapshot = undefined;
			}

			onload() {
				sections.add(this);
				eventEmitter.on("TASKS_CACHE_UPDATED", this.refresh);
				this.refresh();
			}

			onunload() {
				eventEmitter.off("TASKS_CACHE_UPDATED", this.refresh);
				for (const link of links) this.restore(link);
				processed.delete(element);
				sections.delete(this);
			}
		}(element);
		context.addChild(child);
	});
}
