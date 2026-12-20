import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { setIcon } from "obsidian";
import { t } from "../../utils/lang/helper.js";

export interface BoardPropertyOption {
	key: string;
	label: string;
	icon?: string;
	color?: string;
}

export interface BoardComponentOption {
	label: string;
	choices: { key: string; label: string }[];
}

export function BoardPropertiesPopover({ anchor, properties, components, visible, pinned, requireOne, onChange, onClose }: {
	anchor: HTMLButtonElement;
	properties: BoardPropertyOption[];
	components: BoardComponentOption[];
	visible: string[];
	pinned: ReadonlySet<string>;
	requireOne: boolean;
	onChange: (visible: string[]) => void;
	onClose: () => void;
}) {
	const panel = useRef<HTMLElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const dragged = useRef<string>();
	const [query, setQuery] = useState("");
	const [position, setPosition] = useState<React.CSSProperties>({});
	const [target, setTarget] = useState<string>();
	const { ownerDocument: doc } = anchor;
	useLayoutEffect(() => {
		const win = doc.defaultView;
		if (!win) return;
		const place = (event?: Event) => {
			if (event?.type === "scroll" && panel.current?.contains(event.target as Node)) return;
			const rect = anchor.getBoundingClientRect();
			const width = Math.min(350, win.innerWidth - 16);
			const below = win.innerHeight - rect.bottom - 8;
			const above = rect.top - 8;
			const up = below < 260 && above > below;
			setPosition({
				width, left: Math.max(8, Math.min(rect.right - width, win.innerWidth - width - 8)),
				top: up ? "auto" : rect.bottom + 4, bottom: up ? win.innerHeight - rect.top + 4 : undefined,
				maxHeight: Math.max(0, (up ? above : below) - 4),
			});
		};
		const outside = (event: PointerEvent) => {
			const target = event.target as Node;
			if (!panel.current?.contains(target) && !anchor.contains(target)) onClose();
		};
		const escape = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			onClose();
			anchor.focus();
		};
		place();
		input.current?.focus({ preventScroll: true });
		doc.addEventListener("pointerdown", outside);
		doc.addEventListener("keydown", escape, true);
		win.addEventListener("resize", place);
		win.addEventListener("scroll", place, true);
		return () => {
			doc.removeEventListener("pointerdown", outside);
			doc.removeEventListener("keydown", escape, true);
			win.removeEventListener("resize", place);
			win.removeEventListener("scroll", place, true);
		};
	}, [anchor, doc, onClose]);
	const byKey = new Map(properties.map((property) => [property.key, property]));
	const checked = new Set(visible);
	const ordered = [...visible.flatMap((key) => {
		const property = byKey.get(key);
		return property ? [property] : [];
	}), ...properties.filter(({ key }) => !checked.has(key))];
	const term = query.trim().toLowerCase();
	const shown = ordered.filter(({ key, label }) => `${label} ${key}`.toLowerCase().includes(term));
	const canMove = (from?: string, to?: string) => !!from && !!to && from !== to &&
		checked.has(from) && checked.has(to) && pinned.has(from) === pinned.has(to);
	const move = (from: string, to: string) => {
		if (!canMove(from, to)) return;
		const next = visible.filter((key) => key !== from);
		next.splice(visible.indexOf(to), 0, from);
		onChange(next);
	};
	const selected = ordered.filter(({ key }) => checked.has(key) && shown.some((item) => item.key === key));
	return createPortal(
		<section ref={panel} className="taskBoardTablePanel taskBoardPropertiesPopover" style={position}
			role="dialog" aria-label={t("show-hide-properties")}>
			{components.length > 0 && <>
				<h3>{t("components")}</h3>
				{components.map(({ label, choices }) => {
					const current = choices.find(({ key }) => checked.has(key))?.key ?? "";
					return <label className="taskBoardPropertiesComponent" key={label}>
						<span>{label}</span>
						{choices.length === 1
							? <input type="checkbox" checked={!!current} onChange={(event) => onChange(event.target.checked
								? [...visible, choices[0].key] : visible.filter((key) => key !== choices[0].key))} />
							: <select value={current} onChange={(event) => {
								const next = visible.filter((key) => !choices.some((choice) => choice.key === key));
								if (event.target.value) next.push(event.target.value);
								onChange(next);
							}}><option value="">{t("hidden")}</option>
								{choices.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}</select>}
					</label>;
				})}
			</>}
			<h3>{t("properties")}</h3>
			<input ref={input} type="search" aria-label="Search properties" placeholder="Search properties…" value={query}
				onChange={(event) => setQuery(event.target.value)} />
			{!shown.length && <p>No matching properties</p>}
			{shown.map(({ key, label, icon, color }) => {
				const active = checked.has(key);
				const index = selected.findIndex((property) => property.key === key);
				const above = selected[index - 1]?.key;
				const below = selected[index + 1]?.key;
				return <div key={key} className="taskBoardPropertiesRow" data-drop-target={target === key}
					onDragOver={(event) => {
						if (!canMove(dragged.current, key)) return;
						event.preventDefault();
						event.dataTransfer.dropEffect = "move";
						setTarget(key);
					}}
					onDragLeave={(event) => {
						if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(undefined);
					}}
					onDrop={(event) => {
						event.preventDefault();
						if (dragged.current) move(dragged.current, key);
						dragged.current = undefined;
						setTarget(undefined);
					}}>
					{active && <span className="taskBoardPropertiesGrip" draggable onDragStart={(event) => {
						dragged.current = key;
						event.dataTransfer.effectAllowed = "move";
						event.dataTransfer.setData("text/plain", key);
					}} onDragEnd={() => { dragged.current = undefined; setTarget(undefined); }}><GripVertical size={14} /></span>}
					<label>
						<span className="taskBoardPropertiesIcon" style={{ color }} ref={(el) => { if (el) setIcon(el, icon || "list"); }} />
						<span>{label}</span>
						<input type="checkbox" checked={active} disabled={requireOne && active && visible.length === 1}
							onChange={(event) => onChange(event.target.checked ? [...visible, key] : visible.filter((item) => item !== key))} />
					</label>
					{active && <div className="taskBoardPropertiesMoves">
						<button type="button" aria-label={`Move ${label} up`} disabled={!canMove(key, above)} onClick={() => above && move(key, above)}><ArrowUp size={13} /></button>
						<button type="button" aria-label={`Move ${label} down`} disabled={!canMove(key, below)} onClick={() => below && move(key, below)}><ArrowDown size={13} /></button>
					</div>}
				</div>;
			})}
		</section>, doc.body);
}
