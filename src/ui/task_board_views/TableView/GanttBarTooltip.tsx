import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function useTooltipReady(anchor?: HTMLElement, focused = false) {
	const [ready, setReady] = useState<HTMLElement>();
	useEffect(() => {
		setReady(undefined);
		const host = anchor?.ownerDocument.defaultView;
		if (!anchor || !host || focused) return;
		const timer = host.setTimeout(() => setReady(anchor), 450);
		return () => host.clearTimeout(timer);
	}, [anchor, focused]);
	return Boolean(anchor && (focused || ready === anchor));
}

export function GanttBarTooltip({ id, anchor, pointerX, title, detail, color }: {
	id: string;
	anchor: HTMLElement;
	pointerX?: number;
	title: string;
	detail: React.ReactNode;
	color?: string;
}) {
	const tooltip = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const panel = tooltip.current;
		const win = anchor.ownerDocument.defaultView;
		if (!panel || !win) return;
		const rect = anchor.getBoundingClientRect();
		const bounds = anchor.closest(".taskBoardGanttScroller")?.getBoundingClientRect();
		const leftEdge = Math.max(8, (bounds?.left ?? 0) + 8);
		const rightEdge = Math.min(win.innerWidth - 8, (bounds?.right ?? win.innerWidth) - 8);
		const x = pointerX ?? rect.left + rect.width / 2;
		const maxLeft = Math.max(8, win.innerWidth - panel.offsetWidth - 8);
		panel.style.left = `${Math.max(8, Math.min(maxLeft, Math.max(leftEdge, Math.min(x, rightEdge - panel.offsetWidth))))}px`;
		const below = rect.bottom + 8;
		const preferredTop = below + panel.offsetHeight <= win.innerHeight - 8 ? below : rect.top - panel.offsetHeight - 8;
		panel.style.top = `${Math.max(8, preferredTop)}px`;
	}, [anchor, pointerX, title, detail]);
	return createPortal(<div id={id} ref={tooltip} role="tooltip" className="taskBoardGanttTooltip"
		style={color ? { "--tb-gantt-tooltip-color": color } as React.CSSProperties : undefined}>
		<strong>{title}</strong><span>{detail}</span>
	</div>, anchor.ownerDocument.body);
}
