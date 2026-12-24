import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

export interface DropDownOption {
	value: string;
	label: React.ReactNode;
	title?: string;
	disabled?: boolean;
	group?: string;
}

interface Props {
	label: string;
	value: string;
	options: readonly DropDownOption[];
	onChange: (value: string) => void;
	placeholder?: string;
	className?: string;
	disabled?: boolean;
	autoFocus?: boolean;
}

export function DropDown({ label, value, options, onChange, placeholder, className, disabled, autoFocus }: Props) {
	const id = useId();
	const trigger = useRef<HTMLButtonElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [position, setPosition] = useState<React.CSSProperties>();
	const selected = options.find((option) => option.value === value);
	const focus = (edge: "selected" | "first" | "last" | "next" | "previous") => {
		const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
		const active = buttons.findIndex((button) => button === button.ownerDocument.activeElement);
		const index = edge === "selected" ? Math.max(0, buttons.findIndex((button) => button.getAttribute("aria-selected") === "true"))
			: edge === "first" ? 0 : edge === "last" ? buttons.length - 1
				: active < 0 ? edge === "previous" ? buttons.length - 1 : 0
					: (active + (edge === "next" ? 1 : buttons.length - 1)) % buttons.length;
		buttons[index]?.focus();
	};
	useLayoutEffect(() => {
		const button = trigger.current;
		const win = button?.ownerDocument.defaultView;
		if (!open || !button || !win || disabled) return;
		const panel = menu.current;
		if (!panel) return;
		const inModal = Boolean(button.closest(".modal"));
		const topLayer = inModal && typeof panel.showPopover === "function";
		if (topLayer) {
			panel.setAttribute("popover", "manual");
			panel.showPopover();
		}
		const place = () => {
			const rect = button.getBoundingClientRect();
			const above = rect.top - 8;
			const below = win.innerHeight - rect.bottom - 8;
			const minWidth = Math.min(rect.width, win.innerWidth - 16);
			const menuWidth = Math.max(minWidth, panel.offsetWidth);
			const up = below < 180 && above > below;
			const left = Math.max(8, Math.min(inModal ? rect.right - menuWidth : rect.left, win.innerWidth - menuWidth - 8));
			// Older engines keep the fixed panel inside the modal's containing block.
			// Measure the zero point in that coordinate system instead of guessing the modal offset.
			let originX = 0, originY = 0;
			if (inModal && !topLayer) {
				const old = panel.style.cssText;
				Object.assign(panel.style, { left: "0px", top: "0px", bottom: "auto" });
				const origin = panel.getBoundingClientRect();
				originX = origin.left;
				originY = origin.top;
				panel.style.cssText = old;
			}
			setPosition({
				left: left - originX,
				top: !up || inModal ? (up ? rect.top - Math.min(panel.offsetHeight, Math.max(40, above)) - 4 : rect.bottom + 4) - originY : undefined,
				bottom: up && !inModal ? win.innerHeight - rect.top + 4 : undefined,
				minWidth,
				maxHeight: Math.max(40, Math.min(300, up ? above : below)),
			});
		};
		place();
		const frame = win.requestAnimationFrame(place);
		win.addEventListener("resize", place);
		win.addEventListener("scroll", place, true);
		return () => {
			win.cancelAnimationFrame(frame);
			if (topLayer) panel.hidePopover();
			win.removeEventListener("resize", place);
			win.removeEventListener("scroll", place, true);
		};
	}, [open, disabled]);
	useLayoutEffect(() => {
		if (open && !disabled) focus("selected");
	}, [open, disabled]);
	useEffect(() => {
		const doc = trigger.current?.ownerDocument;
		if (!open || !doc) return;
		const closeOutside = (event: Event) => {
			const target = event.target as Node;
			if (!trigger.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
		};
		doc.addEventListener("pointerdown", closeOutside);
		doc.addEventListener("focusin", closeOutside);
		return () => {
			doc.removeEventListener("pointerdown", closeOutside);
			doc.removeEventListener("focusin", closeOutside);
		};
	}, [open]);

	const close = () => { trigger.current?.focus(); setOpen(false); };
	const button = trigger.current;
	// Keep focusable options inside Obsidian's modal focus boundary.
	const portalHost = button?.closest(".modal") ?? button?.ownerDocument.body;
	return <>
		<button type="button" ref={trigger} className={`tbDropDownTrigger ${className ?? ""}`} autoFocus={autoFocus} disabled={disabled}
			aria-label={label} aria-haspopup="listbox" aria-expanded={open && !disabled} aria-controls={open && !disabled ? id : undefined}
			onClick={() => setOpen(!open)}
			onKeyDown={(event) => {
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					if (open) focus(event.key === "ArrowDown" ? "next" : "previous");
					else setOpen(true);
				} else if (event.key === "Escape" && open) {
					event.stopPropagation();
					close();
				}
			}}><span>{selected?.label ?? (value || placeholder || "—")}</span><ChevronDown size={15} aria-hidden="true" /></button>
		{open && !disabled && portalHost && createPortal(<div id={id} ref={menu} role="listbox" aria-label={label} className="tbDropDownMenu" style={position}
			onKeyDown={(event) => {
				if (event.key === "Tab") { close(); return; }
				if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); return; }
				const keys = { ArrowDown: "next", ArrowUp: "previous", Home: "first", End: "last" } as const;
				const move = keys[event.key as keyof typeof keys];
				if (move) { event.preventDefault(); focus(move); }
			}}>
			{options.map((option, index) => <React.Fragment key={option.value}>
				{option.group && option.group !== options[index - 1]?.group && <div className="tbDropDownGroup" role="presentation">{option.group}</div>}
				<button type="button" role="option" tabIndex={-1} aria-selected={option.value === value} disabled={option.disabled} aria-label={option.title}
					className="tbDropDownOption" onClick={() => { close(); onChange(option.value); }}>{option.label}</button>
			</React.Fragment>)}
		</div>, portalHost)}
	</>;
}
