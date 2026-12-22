/** Highlight the counterpart of a hovered row without rendering either pane. */
export function bindLinkedRowHover(split: HTMLElement): () => void {
	const tableRows = new Map<string, HTMLElement>();
	const ganttRows = new Map<string, HTMLElement>();
	for (const row of Array.from(split.querySelectorAll<HTMLElement>("[data-linked-row]"))) {
		const rows = row.classList.contains("taskBoardTableTaskRow") ? tableRows : ganttRows;
		rows.set(row.dataset.linkedRow!, row);
	}

	let highlighted: HTMLElement | undefined;
	const clear = () => {
		highlighted?.classList.remove("is-linked-hover");
		highlighted = undefined;
	};
	const update = (event: PointerEvent) => {
		if (event.pointerType === "touch") return;
		const target = event.type === "pointerout" ? event.relatedTarget : event.target;
		const row = (target as Element | null)?.closest?.<HTMLElement>("[data-linked-row]");
		const counterpart = row && split.contains(row)
			? (row.classList.contains("taskBoardTableTaskRow") ? ganttRows : tableRows).get(row.dataset.linkedRow!)
			: undefined;
		if (counterpart === highlighted) return;
		clear();
		highlighted = counterpart;
		highlighted?.classList.add("is-linked-hover");
	};

	split.addEventListener("pointerover", update);
	split.addEventListener("pointerout", update);
	return () => {
		clear();
		split.removeEventListener("pointerover", update);
		split.removeEventListener("pointerout", update);
	};
}
