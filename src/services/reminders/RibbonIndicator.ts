/** Render activity without affecting the ribbon icon's click handler. */
export function renderRibbonActivity(icon: HTMLElement | null, count: number, highlighted: boolean, label: string): void {
	if (!icon) return;
	icon.classList.toggle("task-board-ribbon-class", highlighted);
	const badge = icon.querySelector<HTMLElement>(".task-board-ribbon-badge");
	if (badge) {
		badge.textContent = count > 99 ? "99+" : String(count);
		badge.hidden = count === 0;
	}
	icon.setAttribute("aria-label", label);
}
