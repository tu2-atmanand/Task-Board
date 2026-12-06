import { Modal, setIcon } from "obsidian";
import type TaskBoard from "../../../../main.js";

const keyFor = (tag: string) => tag.toLowerCase();
const normalize = (tag: string) => `#${tag.trim().replace(/^#+/, "")}`;
const validNewTag = (tag: string) => /^#[\p{L}\p{M}\p{N}_/-]+$/u.test(tag) && /[^\p{N}/]/u.test(tag.slice(1));

export class TagPickerModal extends Modal {
	private readonly selected = new Map<string, string>();
	private readonly locked: Set<string>;
	private readonly candidates = new Map<string, string>();

	constructor(plugin: TaskBoard, initial: string[], locked: string[], private readonly onApply: (tags: string[]) => void) {
		super(plugin.app);
		this.setTitle("Edit tags");
		this.locked = new Set(locked.map((tag) => keyFor(normalize(tag))));
		for (const raw of [...initial, ...locked]) {
			const tag = normalize(raw);
			if (tag.length > 1) this.selected.set(keyFor(tag), tag);
		}
		for (const raw of [...Object.keys(plugin.app.metadataCache.getTags() ?? {}), ...initial]) {
			const tag = normalize(raw);
			if (tag.length > 1) this.candidates.set(keyFor(tag), tag);
		}
	}

	onOpen(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass("task-board-tag-picker");
		const selected = root.createDiv({ cls: "tb-tag-picker-chips", attr: { "aria-label": "Selected tags" } });
		const input = root.createEl("input", { type: "search", placeholder: "Search or create tags…", attr: { "aria-label": "Search or create tags" } });
		const results = root.createDiv({ cls: "tb-tag-picker-results", attr: { "aria-label": "Available tags" } });
		const footer = root.createDiv({ cls: "modal-button-container" });
		footer.createEl("button", { text: "Cancel", type: "button" }).onclick = () => this.close();
		footer.createEl("button", { text: "Apply", type: "button", cls: "mod-cta" }).onclick = () => {
			this.onApply([...this.selected.values()]);
			this.close();
		};

		const add = (tag: string) => {
			this.candidates.set(keyFor(tag), tag);
			this.selected.set(keyFor(tag), tag);
			input.value = "";
			render();
			input.focus();
		};
		const render = () => {
			selected.empty();
			for (const [key, tag] of this.selected) {
				const chip = selected.createSpan({ cls: "tb-tag-picker-chip", text: tag });
				if (this.locked.has(key)) {
					chip.title = "Task note identifier";
					continue;
				}
				const remove = chip.createEl("button", { type: "button", attr: { "aria-label": `Remove ${tag}` } });
				setIcon(remove, "x");
				remove.onclick = () => { this.selected.delete(key); render(); input.focus(); };
			}
			results.empty();
			const normalized = normalize(input.value);
			const query = keyFor(normalized).slice(1);
			const matches = [...this.candidates].filter(([key]) => !this.selected.has(key) && key.includes(query))
				.sort(([a], [b]) => Number(b.startsWith(`#${query}`)) - Number(a.startsWith(`#${query}`)) || a.localeCompare(b));
			for (const [, tag] of matches.slice(0, 80)) {
				results.createEl("button", { type: "button", text: tag }).onclick = () => add(tag);
			}
			const key = keyFor(normalized);
			if (validNewTag(normalized) && !this.candidates.has(key) && !this.selected.has(key)) {
				results.createEl("button", { type: "button", text: `Create ${normalized}` }).onclick = () => add(normalized);
			}
			if (!results.childElementCount) results.createDiv({ cls: "tb-tag-picker-empty", text: "No available tags" });
		};
		input.oninput = render;
		input.onkeydown = (event) => {
			if (event.isComposing) return;
			if (event.key === "ArrowDown" || (event.key === "Enter" && input.value.trim())) {
				event.preventDefault();
				const first = results.querySelector("button");
				if (event.key === "Enter") first?.click();
				else first?.focus();
			}
		};
		results.onkeydown = (event) => {
			if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
			const buttons = Array.from(results.querySelectorAll("button"));
			const index = buttons.findIndex((button) => button === event.target);
			if (index === -1) return;
			event.preventDefault();
			(event.key === "ArrowDown" ? buttons[index + 1] : buttons[index - 1] ?? input)?.focus();
		};
		render();
		input.focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
