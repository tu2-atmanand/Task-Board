import React, { useLayoutEffect, useRef } from "react";
import { setIcon } from "obsidian";
import type { CustomPriority, CustomStatus } from "../../../interfaces/GlobalSettings.js";
import type { DropDownOption } from "./DropDown.js";

function FieldIcon({ icon, color }: { icon?: string; color?: string }) {
	const ref = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		if (!ref.current) return;
		ref.current.replaceChildren();
		if (icon) setIcon(ref.current, icon);
	}, [icon]);
	return <span ref={ref} className={`tbDropDownFieldIcon${icon ? "" : " is-dot"}`} style={{ color }} aria-hidden="true" />;
}

export const booleanOptions: DropDownOption[] = [
	{ value: "", label: "—" }, { value: "true", label: "True" }, { value: "false", label: "False" },
];

export function statusOption(status: CustomStatus, group?: string): DropDownOption {
	return {
		value: status.symbol, title: status.desc, group,
		label: <><FieldIcon icon={status.lucideIcon} color={status.color} />{status.name}<small>[{status.symbol}]</small></>,
	};
}

export function priorityOptions(priorities: CustomPriority[], none: string): DropDownOption[] {
	return [
		{ value: "0", label: <>{none}<small>0</small></> },
		...priorities.slice().sort((a, b) => a.rank - b.rank).map((priority) => ({
			value: String(priority.rank), title: priority.desc,
			label: <><FieldIcon icon={priority.lucideIcon} color={priority.color} />{priority.name}<small>{priority.emoji} {priority.rank}</small></>,
		})),
	];
}
