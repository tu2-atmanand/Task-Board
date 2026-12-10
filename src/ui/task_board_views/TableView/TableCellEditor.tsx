import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { DEFAULT_TASK_CACHE_KEYS, PropertyTypeConfig } from "../../../interfaces/Enums.js";
import { createFloatingPanel, type FloatingPanelCloseReason } from "../../components/Common.js";
import type { DropDownOption } from "../../modals/drop_down/DropDown.js";

interface Props {
	anchor: HTMLButtonElement;
	label: string;
	column: string;
	type?: PropertyTypeConfig;
	value: string;
	options?: readonly DropDownOption[];
	saving: boolean;
	onChange: (value: string) => void;
	onSave: () => void;
	onCancel: () => void;
	onDismiss: () => void;
}

export function TableCellEditor({ anchor, label, column, type, value, options, saving, onChange, onSave, onCancel, onDismiss }: Props) {
	const [host, setHost] = useState<HTMLElement | null>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const latest = useRef({ saving, onCancel, onDismiss });
	latest.current = { saving, onCancel, onDismiss };

	useLayoutEffect(() => {
		let mounted = true;
		let reason: FloatingPanelCloseReason | undefined;
		const { panel, close } = createFloatingPanel(anchor, "task-board-floating-panel taskBoardTableEditorPanel", () => {
			if (!mounted) return;
			if (reason === "escape") latest.current.onCancel();
			else latest.current.onDismiss();
		}, {
			closeOnWindowResize: false,
			repositionOnScroll: true,
			shouldClose: (next) => {
				reason = next;
				return !latest.current.saving;
			},
		});
		setHost(panel);
		return () => {
			mounted = false;
			close();
		};
	}, [anchor]);

	// Filtering, grouping, or hiding a column can remove the original cell.
	useLayoutEffect(() => {
		if (!anchor.isConnected) latest.current.onDismiss();
	});

	useLayoutEffect(() => {
		if (!host) return;
		const selected = formRef.current?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
		const field = selected ?? formRef.current?.querySelector<HTMLElement>('[role="option"], input, textarea');
		field?.focus({ preventScroll: true });
	}, [host]);

	if (!host) return null;
	const choices = options && !options.some((item) => item.value === value)
		? [{ value, label: value || "—" }, ...options] : options;
	const moveOption = (event: React.KeyboardEvent<HTMLDivElement>) => {
		const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'));
		const current = buttons.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
		let index = current;
		if (event.key === "ArrowDown") index = (current + 1) % buttons.length;
		else if (event.key === "ArrowUp") index = (current - 1 + buttons.length) % buttons.length;
		else if (event.key === "Home") index = 0;
		else if (event.key === "End") index = buttons.length - 1;
		else return;
		if (!buttons.length) return;
		event.preventDefault();
		buttons[index].focus();
		onChange(buttons[index].value);
	};
	return createPortal(<form ref={formRef} className="taskBoardTableEditor" aria-label={label}
		onSubmit={(event) => { event.preventDefault(); onSave(); }}
		onKeyDown={(event) => {
			if (event.key === "Enter" && column === "body" && !event.shiftKey && !event.nativeEvent.isComposing) {
				event.preventDefault();
				onSave();
			}
		}}>
		{choices ? <div className="taskBoardTableEditorOptions" role="listbox" aria-label={label} onKeyDown={moveOption}>
			{choices.map((choice, index) => <React.Fragment key={choice.value}>
				{choice.group && choice.group !== choices[index - 1]?.group && <div className="tbDropDownGroup">{choice.group}</div>}
				<button type="button" role="option" className="tbDropDownOption" value={choice.value} title={choice.title}
					aria-selected={choice.value === value} disabled={saving || choice.disabled}
					tabIndex={choice.value === value ? 0 : -1} onClick={() => onChange(choice.value)}>{choice.label}</button>
			</React.Fragment>)}
		</div> : column === "body" ?
			<textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} readOnly={saving} className="taskBoardEditableCellInput" rows={3} /> :
			<input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} readOnly={saving}
				className="taskBoardEditableCellInput"
				type={type === PropertyTypeConfig.time ? "time" : type === PropertyTypeConfig.numeric && column !== DEFAULT_TASK_CACHE_KEYS.Duration ? "number" : "text"}
				step={type === PropertyTypeConfig.numeric ? "any" : undefined}
				inputMode={column === DEFAULT_TASK_CACHE_KEYS.Duration ? "decimal" : undefined}
				placeholder={column === DEFAULT_TASK_CACHE_KEYS.Duration ? "Minutes" : type === PropertyTypeConfig.list ? "Comma-separated values" : undefined} />}
		<div className="taskBoardTableEditorActions">
			<button type="submit" aria-label="Save cell edit" disabled={saving}><Check size={14} /> Save</button>
			<button type="button" aria-label="Cancel cell edit" disabled={saving} onClick={onCancel}><X size={14} /> Cancel</button>
		</div>
	</form>, host);
}
