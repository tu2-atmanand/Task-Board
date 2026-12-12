// /src/services/MarkdownUIRenderer.ts

import { App, Component, MarkdownRenderer } from "obsidian";
import { bugReporterManagerInsatance } from "../core/managers/BugReporter.js";

export type TextRenderer = (
	app: App,
	text: string,
	element: HTMLSpanElement,
	path: string,
	obsidianComponent: Component | null, // null is allowed here only for tests
) => Promise<void>;

/**
 * Create an HTML element, and append it to a parent element.
 *
 * Unlike the equivalent Obsidian convenience function li.createEl(),
 * this can be called from our automated tests.
 *
 * @param tagName - the type of element to be created, for example 'ul', 'div', 'span', 'li'.
 * @param parentElement - the parent element, to which the created element will be appended.
 *
 * @example <caption>Example call:</caption>
 * const li = createAndAppendElement('li', parentElement);
 */
export function createAndAppendElement<K extends keyof HTMLElementTagNameMap>(
	tagName: K,
	parentElement: HTMLElement,
): HTMLElementTagNameMap[K] {
	// Maintenance note:
	//  We don't use the Obsidian convenience function li.createEl() here, because we don't have it available
	//  when running tests, and we want the tests to be able to create the full div and span structure,
	//  so had to convert all of these to the equivalent but more elaborate document.createElement() and
	//  appendChild() calls.

	const el: HTMLElementTagNameMap[K] = activeWindow.createEl(tagName);
	parentElement.appendChild(el);
	return el;
}

const uiMarkdownAttribute = "data-task-board-ui-markdown";

export function isTaskBoardUIMarkdown(element: HTMLElement): boolean {
	return element.closest(`[${uiMarkdownAttribute}]`) !== null;
}

function renderUIMarkdown(app: App, text: string, element: HTMLElement, path: string, component: Component) {
	// Mark the container before Obsidian invokes its Markdown post processors.
	element.setAttribute(uiMarkdownAttribute, "");
	return MarkdownRenderer.render(app, text, element, path, component);
}

export class MarkdownUIRenderer {
	private readonly obsidianComponent: Component | null;
	private readonly parentUlElement: HTMLElement;
	// private readonly taskLayoutOptions: TaskLayoutOptions;
	// private readonly queryLayoutOptions: QueryLayoutOptions;

	public static async obsidianMarkdownRenderer(
		app: App,
		text: string,
		element: HTMLSpanElement,
		path: string,
		obsidianComponent: Component | null,
	) {
		if (!obsidianComponent) {
			return;
		}

		await renderUIMarkdown(
			app,
			text,
			element,
			path,
			obsidianComponent,
		);
	}

	/**
	 * Builds a renderer for tasks with various options.
	 *
	 * @param textRenderer The optional renderer to be used. Skip this parameter for Obsidian rendering.
	 * For test purposes mock renderers shall be used.
	 *
	 * @param obsidianComponent One of the parameters needed by `MarkdownRenderer.renderMarkdown()` Obsidian API,
	 * that is called by the Obsidian renderer. Set this to null in test code.
	 *
	 * @param parentUlElement HTML element where the task shall be rendered.
	 */
	constructor({
		obsidianComponent,
		parentUlElement,
	}: {
		textRenderer?: TextRenderer;
		obsidianComponent: Component | null;
		parentUlElement: HTMLElement;
	}) {
		this.obsidianComponent = obsidianComponent;
		this.parentUlElement = parentUlElement;
	}

	public static async strictRender(
		app: App,
		taskDescText: string,
		element: HTMLDivElement,
		path: string,
		obsidianComponent: Component | null,
	) {
		if (!obsidianComponent) {
			return;
		}

		element.replaceChildren();

		await renderUIMarkdown(
			app,
			taskDescText,
			element,
			path,
			obsidianComponent,
		);
	}

	public static async safeRender(
		app: App,
		markdownText: string,
		el: HTMLElement,
		path: string,
		taskItemComponent: Component | null,
	) {
		try {
			// console.log("safeRender : Received following text : ", subtaskText);
			let componentEl = taskItemComponent ?? new Component();
			// if (!componentEl) {
			// 	return;
			// }

			el.replaceChildren();

			// Call Obsidian's MarkdownRenderer to render the subtaskText as markdown
			await renderUIMarkdown(
				app,
				markdownText,
				el,
				path,
				componentEl,
			);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				102,
				String(error),
				"MarkdownUIRenderer.ts/MarkdownUIRenderer.safeRender",
			);
		}
	}
}
