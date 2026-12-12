import React, { useEffect, useRef, useState } from "react";
import { Component, Menu, Notice, setIcon } from "obsidian";
import { MoreHorizontal } from "lucide-react";
import type TaskBoard from "../../../main.js";
import { createEmbeddableMarkdownEditor, type EmbeddableMarkdownEditor } from "../../services/MarkdownEditor.js";
import { MarkdownUIRenderer } from "../../services/MarkdownUIRenderer.js";
import {
	activityMetadata, addActivityComment, changeActivityComment, readActivity,
	type ActivityComment,
} from "../../utils/task_note/TaskNoteActivity.js";
import { updateTaskNoteActivity } from "../../utils/task_note/TaskNoteActivityWrites.js";
import { t } from "../../utils/lang/helper.js";

export type CommentDraft = { kind: "new" } | { kind: "edit"; comment: ActivityComment };

function Author({ plugin, name }: { plugin: TaskBoard; name?: string }) {
	const icon = useRef<HTMLSpanElement>(null);
	const { activityUsername, activityUserIcon, activityUserColor } = plugin.settings.data;
	const isCurrentUser = name === activityUsername;
	useEffect(() => {
		if (icon.current) setIcon(icon.current, isCurrentUser ? activityUserIcon || "user" : "user");
	}, [isCurrentUser, activityUserIcon]);
	return name ? <span className="tb-activity-author">
		<span ref={icon} aria-hidden="true" style={{ color: isCurrentUser ? activityUserColor : undefined }} />
		{name}
	</span> : null;
}

function ActivityTime({ value }: { value: string }) {
	const iso = value.replace(/_/g, ":") + "Z";
	const date = new Date(iso);
	return <time dateTime={Number.isNaN(date.getTime()) ? undefined : iso}>{Number.isNaN(date.getTime()) ? value : date.toLocaleString()}</time>;
}

function CommentMarkdown({ plugin, path, body }: { plugin: TaskBoard; path: string; body: string }) {
	const container = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const element = container.current;
		if (!element) return;
		const component = new Component();
		component.load();
		const target = element.createDiv();
		void MarkdownUIRenderer.obsidianMarkdownRenderer(plugin.app, body, target, path, component).catch(() => {
			target.textContent = body;
		});
		return () => { component.unload(); target.remove(); };
	}, [plugin, path, body]);
	return <div className="tb-activity-markdown" ref={container} />;
}

function CommentEditor({ plugin, body, saving, onSave, onCancel }: {
	plugin: TaskBoard; body: string; saving: boolean;
	onSave: (value: string) => void; onCancel: () => void;
}) {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EmbeddableMarkdownEditor>();
	const submit = useRef(onSave);
	submit.current = onSave;
	const [value, setValue] = useState(body);
	useEffect(() => {
		if (!host.current) return;
		const instance = createEmbeddableMarkdownEditor(plugin, host.current, {
			value: body, placeholder: t("write-task-comment"), preserveFrontmatterText: true,
			cursorLocation: { anchor: body.length, head: body.length },
			onChange: update => setValue(update.state.doc.toString()),
			onSubmit: embedded => submit.current(embedded.value),
		});
		editor.current = instance;
		instance.editor.focus();
		host.current.parentElement?.scrollIntoView({ block: "end" });
		return () => { editor.current = undefined; instance.destroy(); };
	}, [plugin, body]);
	return <>
		<div className="tb-activity-comment-editor" ref={host} aria-label={t("write-task-comment")} />
		<div className="tb-activity-comment-controls">
			<button type="button" disabled={saving} onClick={onCancel}>{t("cancel")}</button>
			<button type="button" className="mod-cta" disabled={saving || !value.trim() || value === body}
				onClick={() => onSave(editor.current?.value ?? value)}>{t("save-task-comment")}</button>
		</div>
	</>;
}

const displayValue = (value: unknown) => value == null ? "—"
	: typeof value === "string" ? value : JSON.stringify(value);

export function TaskNoteActivityPanel({ plugin, path, activity, onUpdate, draft, setDraft }: {
	plugin: TaskBoard; path: string; activity: string; onUpdate: (activity: string) => void;
	draft: CommentDraft | null; setDraft: (draft: CommentDraft | null) => void;
}) {
	const busy = useRef(false);
	const [saving, setSaving] = useState(false);
	const persist = async (update: (current: string) => string, closeDraft = false) => {
		if (busy.current) return;
		busy.current = true;
		setSaving(true);
		try {
			const latest = await updateTaskNoteActivity(plugin, path, current => {
				if (!current) throw new Error("Activity is no longer enabled for this note.");
				return update(current);
			});
			onUpdate(latest);
			if (closeDraft) setDraft(null);
		} catch (error) {
			new Notice(`${t("task-activity-save-error")} ${String(error)}`);
		} finally {
			busy.current = false;
			setSaving(false);
		}
	};

	function saveComment(body: string) {
		if (!draft || !body.trim()) return;
		if (draft.kind === "new") {
			void persist(current => addActivityComment(current, body, activityMetadata(plugin.settings.data)), true);
		} else if (body !== draft.comment.body) {
			const original = draft.comment;
			void persist(current => changeActivityComment(current, original.id, comment => {
				if (comment.body !== original.body) throw new Error("This comment was edited elsewhere.");
				return { ...comment, body };
			}), true);
		}
	}

	return <div className="EditTaskModalActivityContainer">
		{readActivity(activity).map((entry, index) => {
			const { value } = entry;
			const metadata = <><ActivityTime value={value["date-time"]} /><Author plugin={plugin} name={value.author} /></>;
			if (entry.kind === "action") {
				const action = entry.value;
				return <div className="tb-activity-action" key={`action-${index}`}>
					{metadata}
					<span>{"action" in action ? action.action : <>
						<strong>{action.property}</strong>: {displayValue(action["old-value"])} → {displayValue(action["new-value"])}
					</>}</span>
				</div>;
			}
			const comment = entry.value;
			const editing = draft?.kind === "edit" && draft.comment.id === comment.id;
			return <article className="tb-activity-comment" key={comment.id}>
				<header>
					{metadata}
					{!comment.visible && <span className="tb-activity-hidden">{t("task-comment-hidden")}</span>}
					<button type="button" aria-label={t("task-comment-options")} disabled={saving || !!draft}
						onClick={event => {
							const anchor = event.currentTarget.getBoundingClientRect();
							const menu = new Menu();
							menu.addItem(item => item.setTitle(t("edit-task-comment")).setIcon("pencil").onClick(() => setDraft({ kind: "edit", comment })));
							menu.addItem(item => item.setTitle(t(comment.visible ? "hide-task-comment" : "show-task-comment"))
								.setIcon(comment.visible ? "eye-off" : "eye")
								.onClick(() => persist(current => changeActivityComment(current, comment.id, latest => ({ ...latest, visible: !comment.visible })))));
							menu.addItem(item => item.setTitle(t("delete-task-comment")).setIcon("trash")
								.onClick(() => persist(current => changeActivityComment(current, comment.id, () => undefined))));
							menu.showAtPosition({ x: anchor.right, y: anchor.bottom });
						}}><MoreHorizontal size={16} /></button>
				</header>
				{editing ? <CommentEditor plugin={plugin} body={comment.body} saving={saving} onSave={saveComment} onCancel={() => setDraft(null)} />
					: comment.visible && <CommentMarkdown plugin={plugin} path={path} body={comment.body} />}
			</article>;
		})}
		{draft?.kind === "new" && <div className="tb-activity-comment" key="new">
			<CommentEditor plugin={plugin} body="" saving={saving} onSave={saveComment} onCancel={() => setDraft(null)} />
		</div>}
	</div>;
}
