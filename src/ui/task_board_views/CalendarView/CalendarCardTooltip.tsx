import React, { useId, useState } from "react";
import { GanttBarTooltip, useTooltipReady } from "../TableView/GanttBarTooltip.js";

export function useCalendarCardTooltip(enabled = true) {
	const id = useId();
	const [anchor, setAnchor] = useState<HTMLButtonElement>();
	const [hover, setHover] = useState(false);
	const [focused, setFocused] = useState(false);
	const [dismissed, setDismissed] = useState(false);
	const target = enabled && !dismissed && (hover || focused) ? anchor : undefined;
	const ready = useTooltipReady(target, focused);
	return {
		dismiss: () => setDismissed(true),
		buttonProps: enabled ? {
			"aria-describedby": ready ? id : undefined,
			onPointerEnter: (event: React.PointerEvent<HTMLButtonElement>) => {
				if (event.pointerType === "touch" || event.buttons) return;
				setAnchor(event.currentTarget); setHover(true); setDismissed(false);
			},
			onPointerLeave: () => setHover(false),
			onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
				if (!event.currentTarget.matches(":focus-visible")) return;
				setAnchor(event.currentTarget); setFocused(true); setDismissed(false);
			},
			onBlur: () => setFocused(false),
			onPointerDown: () => setDismissed(true),
			onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
				if (event.key === "Escape") setDismissed(true);
			},
		} : {},
		render: (title: string, details: () => [string, string][]) => ready && target &&
			<GanttBarTooltip id={id} anchor={target} title={title} detail={
				<span className="taskBoardCalendarTooltipDetails">
					{details().map(([key, value]) => <span key={key}><b>{key}</b> {value}</span>)}
				</span>
			} />,
	};
}

export type CalendarCardType = "Inline task" | "Task note" | "Google event" | "Read-only event";

export function CalendarCardTypePill({ type }: { type: CalendarCardType }) {
	return <span className="taskBoardCalendarTypePill" data-task-type={type}>{type}</span>;
}
