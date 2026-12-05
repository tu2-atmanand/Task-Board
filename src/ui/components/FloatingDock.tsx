import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { GripHorizontal, X } from "lucide-react";

type Bounds = { x: number; y: number; width: number; height: number };
type DockProps = {
	title: string;
	children: React.ReactNode;
	onClose?: () => void;
	initialWidth?: number;
	initialHeight?: number;
};

const GAP = 8;

function fitDock(bounds: Bounds, host: HTMLElement): Bounds {
	const width = Math.min(bounds.width, Math.max(0, host.clientWidth - 2 * GAP));
	const height = Math.max(Math.min(140, host.clientHeight - 2 * GAP), Math.min(bounds.height, host.clientHeight - 2 * GAP));
	return {
		width,
		height: Math.max(0, height),
		x: Math.max(GAP, Math.min(bounds.x, host.clientWidth - width - GAP)),
		y: Math.max(GAP, Math.min(bounds.y, host.clientHeight - height - GAP)),
	};
}

/** Mount inside a positioned host. The dock stays within the host and accepts arbitrary content. */
export function FloatingDock({ title, children, onClose, initialWidth = 440, initialHeight = 310 }: DockProps) {
	const titleId = useId();
	const dock = useRef<HTMLElement>(null);
	const [bounds, setBounds] = useState<Bounds>();
	const interaction = useRef<{ mode: "move" | "resize"; pointerId: number; x: number; y: number; bounds: Bounds }>();

	useLayoutEffect(() => {
		const host = dock.current?.parentElement;
		if (!host) return;
		const adjust = () => setBounds((current) => {
			const size = current ?? { x: host.clientWidth - initialWidth - GAP, y: GAP, width: initialWidth, height: initialHeight };
			// Keep the preferred width as the workspace is narrowed and expanded.
			return fitDock({ ...size, width: initialWidth }, host);
		});
		adjust();
		const Observer = host.ownerDocument.defaultView?.ResizeObserver;
		if (!Observer) return;
		const observer = new Observer(adjust);
		observer.observe(host);
		return () => observer.disconnect();
	}, [initialWidth, initialHeight]);

	const update = (mode: "move" | "resize", start: Bounds, dx: number, dy: number) => {
		const host = dock.current?.parentElement;
		if (!host) return;
		const next = mode === "move" ? { ...start, x: start.x + dx, y: start.y + dy } : {
			...start,
			height: Math.min(start.height + dy, host.clientHeight - start.y - GAP),
		};
		setBounds(fitDock(next, host));
	};
	const handle = (mode: "move" | "resize") => ({
		onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
			if (!bounds || event.button !== 0 || !event.isPrimary) return;
			event.currentTarget.setPointerCapture(event.pointerId);
			interaction.current = { mode, pointerId: event.pointerId, bounds, x: event.clientX, y: event.clientY };
		},
		onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => {
			const active = interaction.current;
			if (active?.pointerId !== event.pointerId) return;
			update(active.mode, active.bounds, event.clientX - active.x, event.clientY - active.y);
		},
		onLostPointerCapture: () => { interaction.current = undefined; },
		onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
			if (!bounds) return;
			const dx = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
			const dy = event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0;
			if (!dy && (mode === "resize" || !dx)) return;
			event.preventDefault();
			update(mode, bounds, dx, dy);
		},
	});

	return <section ref={dock} className="taskBoardFloatingDock" role="dialog" aria-labelledby={titleId}
		style={bounds ? { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height } : { visibility: "hidden" }}
		onKeyDown={(event) => { if (event.key === "Escape" && onClose && !event.defaultPrevented) { event.stopPropagation(); onClose(); } }}>
		<header className="taskBoardFloatingDockHeader">
			<button type="button" className="taskBoardFloatingDockGrip" aria-label={`Move ${title}`} {...handle("move")}>
				<GripHorizontal size={16} aria-hidden="true" /> <strong id={titleId}>{title}</strong>
			</button>
			{onClose && <button type="button" aria-label={`Close ${title}`} onClick={onClose}><X size={16} aria-hidden="true" /></button>}
		</header>
		<div className="taskBoardFloatingDockContent">{children}</div>
		<button type="button" className="taskBoardFloatingDockResize" aria-label={`Resize ${title} vertically`} {...handle("resize")}>
			<GripHorizontal size={16} aria-hidden="true" />
		</button>
	</section>;
}
