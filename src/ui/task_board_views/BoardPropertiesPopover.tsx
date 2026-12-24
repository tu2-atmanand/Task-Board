import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, GripVertical } from "lucide-react";
import Sortable from "sortablejs";
import { Menu, setIcon } from "obsidian";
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
	const propertyList = useRef<HTMLDivElement>(null);
	const componentMenu = useRef<Menu>();
	const [query, setQuery] = useState("");
	const [position, setPosition] = useState<React.CSSProperties>({});
	const { ownerDocument: doc } = anchor;
	useLayoutEffect(() => {
		const win = doc.defaultView;
		if (!win) return;
		const place = (event?: Event) => {
			if (event?.type === "scroll" && panel.current?.contains(event.target as Node)) return;
			const rect = anchor.getBoundingClientRect();
			const width = Math.min(275, win.innerWidth - 16);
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
			if (!componentMenu.current && !panel.current?.contains(target) && !anchor.contains(target)) onClose();
		};
		const escape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || componentMenu.current) return;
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
			componentMenu.current?.hide();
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
	// Keep filtered-out properties and component keys in their original slots.
	const sortingInputs = useRef({ visible, pinned, onChange });
	useLayoutEffect(() => { sortingInputs.current = { visible, pinned, onChange }; }, [visible, pinned, onChange]);
	useLayoutEffect(() => {
		const list = propertyList.current;
		if (!list) return;
		let original: string[] = [];
		let nextSibling: ChildNode | null = null;
		const sortable = Sortable.create(list, {
			animation: 150,
			draggable: ".taskBoardPropertiesRow.is-sortable",
			handle: ".taskBoardPropertiesGrip",
			dataIdAttr: "data-property-key",
			forceFallback: true,
			fallbackOnBody: true,
			ghostClass: "taskBoardPropertiesGhost",
			fallbackClass: "taskBoardPropertiesDrag",
			onStart: ({ oldIndex }) => {
				original = sortable.toArray();
				nextSibling = oldIndex === undefined ? null : list.children.item(oldIndex + 1);
			},
			onMove: ({ dragged, related }) => {
				const from = dragged.dataset.propertyKey;
				const to = related.dataset.propertyKey;
				const { pinned } = sortingInputs.current;
				return !!from && !!to && related.classList.contains("is-sortable") && pinned.has(from) === pinned.has(to);
			},
			onEnd: ({ item }) => {
				const order = sortable.toArray();
				// Restore React's DOM order before committing the new order to state.
				list.insertBefore(item, nextSibling?.parentNode === list ? nextSibling : null);
				if (order.length !== original.length || order.every((key, index) => key === original[index])) return;
				const { visible, onChange } = sortingInputs.current;
				const reordered = new Set(order);
				if (order.some((key) => !visible.includes(key))) return;
				let index = 0;
				onChange(visible.map((key) => reordered.has(key) ? order[index++] : key));
			},
		});
		return () => sortable.destroy();
	}, []);

	function openComponentMenu(trigger: HTMLButtonElement, choices: BoardComponentOption["choices"], current: string) {
		componentMenu.current?.hide();
		const menu = new Menu();
		componentMenu.current = menu;
		menu.onHide(() => {
			if (componentMenu.current === menu) componentMenu.current = undefined;
		});
		for (const option of [{ key: "", label: t("hidden") }, ...choices]) {
			menu.addItem((item) => item.setTitle(option.label).setChecked(option.key === current).onClick(() => {
				if (option.key === current) return;
				const next = visible.filter((key) => !choices.some((choice) => choice.key === key));
				if (option.key) next.push(option.key);
				onChange(next);
			}));
		}
		const rect = trigger.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, trigger.ownerDocument);
	}

	const selected = shown.filter(({ key }) => checked.has(key));
	return createPortal(
		<section ref={panel} className="taskBoardTablePanel taskBoardPropertiesPopover" style={position}
			role="dialog" aria-label={t("show-hide-properties")}>
			{components.length > 0 && <>
				<h3>{t("components")}</h3>
				{components.map(({ label, choices }) => {
					const current = choices.find(({ key }) => checked.has(key));
					return choices.length === 1 ? (
						<label className="taskBoardPropertiesComponent" key={label}>
							<span>{label}</span>
							<input type="checkbox" checked={!!current} onChange={(event) => onChange(event.target.checked
								? [...visible, choices[0].key] : visible.filter((key) => key !== choices[0].key))} />
						</label>
					) : (
						<div className="taskBoardPropertiesComponent" key={label}>
							<span>{label}</span>
							<button type="button" className="taskBoardPropertiesValue" aria-label={`${label}: ${current?.label ?? t("hidden")}`}
								aria-haspopup="menu" onClick={(event) => openComponentMenu(event.currentTarget, choices, current?.key ?? "")}>
								<span>{current?.label ?? t("hidden")}</span><ChevronDown size={12} aria-hidden="true" />
							</button>
						</div>
					);
				})}
			</>}
			<h3>{t("properties")}</h3>
			<input ref={input} type="search" aria-label="Search properties" placeholder="Search properties…" value={query}
				onChange={(event) => setQuery(event.target.value)} />
			{!shown.length && <p>No matching properties</p>}
			<div ref={propertyList} className="taskBoardPropertiesList">
				{shown.map(({ key, label, icon, color }) => {
					const active = checked.has(key);
					return <div key={key} data-property-key={key} className={`taskBoardPropertiesRow${active ? " is-sortable" : ""}`}>
						{active && <button type="button" className="taskBoardPropertiesGrip"
							aria-label={`Reorder ${label}`} aria-keyshortcuts="ArrowUp ArrowDown" onKeyDown={(event) => {
								const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
								if (!step) return;
								const other = selected[selected.findIndex((item) => item.key === key) + step]?.key;
								if (!other || pinned.has(key) !== pinned.has(other)) return;
								event.preventDefault();
								onChange(visible.map((item) => item === key ? other : item === other ? key : item));
							}}><GripVertical size={14} aria-hidden="true" /></button>}
						<label>
							<span className="taskBoardPropertiesIcon" style={{ color }} ref={(el) => { if (el) setIcon(el, icon || "list"); }} />
							<span>{label}</span>
							<input type="checkbox" checked={active} disabled={requireOne && active && visible.length === 1}
								onChange={(event) => onChange(event.target.checked ? [...visible, key] : visible.filter((item) => item !== key))} />
						</label>
					</div>;
				})}
			</div>
		</section>, doc.body);
}
