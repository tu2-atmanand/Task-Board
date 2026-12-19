import React, { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type TaskBoard from "../../../main.js";
import type { taskItem } from "../../interfaces/TaskItem.js";
import { eventEmitter } from "../../services/EventEmitter.js";

export function useBlockingTasks(plugin: TaskBoard, ids?: string[]) {
	const [snapshot, setSnapshot] = useState<{
		ids: string[];
		tasks: (taskItem | undefined)[];
	}>();

	useEffect(() => {
		if (!ids?.length) return;
		let request = 0;
		const load = async () => {
			const current = ++request;
			const tasks = await Promise.all(ids.map((id) => plugin.vaultScanner.getTaskFromID(id)));
			if (request === current) setSnapshot({ ids, tasks });
		};
		void load();
		eventEmitter.on("SOFT_REFRESH", load);
		return () => {
			request++;
			eventEmitter.off("SOFT_REFRESH", load);
		};
	}, [plugin, ids]);

	return snapshot && snapshot.ids === ids ? snapshot.tasks : [];
}

export function TaskProgress({
	label, completed, total, expanded, controls, onToggle,
}: {
	label: string;
	completed: number;
	total: number;
	expanded: boolean;
	controls: string;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			className="taskProgress"
			aria-expanded={expanded}
			aria-controls={controls}
			aria-label={`${label}: ${completed}/${total}`}
			title={label}
			onClick={(event) => {
				event.stopPropagation();
				onToggle();
			}}
			onDoubleClick={(event) => event.stopPropagation()}
		>
			<span className="taskProgress__track" aria-hidden="true">
				{Array.from({ length: total }, (_, index) => (
					<span key={index} className={index < completed ? "is-complete" : undefined} />
				))}
			</span>
			<span aria-hidden="true">{completed}/{total}</span>
			<ChevronDown size={14} aria-hidden="true" />
		</button>
	);
}

export function TaskProgressSection({
	id, expanded, children,
}: React.PropsWithChildren<{ id: string; expanded: boolean }>) {
	return (
		<div className="taskProgressSection" id={id} data-expanded={expanded} aria-hidden={!expanded}>
			<div ref={(element) => element?.toggleAttribute("inert", !expanded)}>
				{children}
			</div>
		</div>
	);
}
