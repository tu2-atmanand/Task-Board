import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const bundle = await build({
	stdin: { resolveDir: process.cwd(), contents: `
		export * from "./src/utils/task_note/TaskNoteActivity.ts";
		export * from "./src/utils/task_note/TaskNoteActivityWrites.ts";
	` },
	bundle: true, platform: "node", format: "esm", write: false,
	plugins: [{ name: "obsidian-yaml", setup(builder) {
		builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
		builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
			resolveDir: process.cwd(),
			contents: 'export { load as parseYaml, dump as stringifyYaml } from "js-yaml";',
		}));
	} }],
});

const {
	activityMetadata, addActivityComment, changeActivityComment, enableActivity, readActivity,
	splitTaskNoteActivity, writeTaskNoteContent, processTaskNoteFrontmatter, recordDraftChanges, attachActivity, emptyActivity, auditTaskNoteWrite,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);

const now = new Date("2026-03-14T13:10:00Z");
const metadata = activityMetadata({ activityUsername: "alex" }, now);
const note = "---\ntitle: Original\nstatus: Ready\ncustom: {x: 1, y: 2}\n---\n\n## Description\nOriginal body\n";
const enabled = enableActivity(note, { ...metadata, action: "Activity was enabled." });

function fixture(content = enabled, autoAddActivity = false) {
	let saved = content;
	let nativeWrites = 0;
	const file = { path: "task.md" };
	const plugin = {
		settings: { data: { activityUsername: "alex", autoAddActivity, taskNoteIdentifierTag: "taskNote", taskProperties: [{ key: "tags", id: "labels" }] } },
		app: {
			vault: {
				getFileByPath: path => path === file.path ? file : null,
				read: async () => saved,
				process: async (_file, update) => { saved = update(saved); },
			},
			fileManager: { processFrontMatter: async (_file, update) => { nativeWrites++; update({}); } },
		},
	};
	return { file, plugin, saved: () => saved, nativeWrites: () => nativeWrites };
}

test("enable is opt in and idempotent; fenced examples and user headings are left alone", () => {
	const unmanaged = `${note}\n# Activity\nMy own notes\n\n~~~md\n${splitTaskNoteActivity(enabled).activity}\n~~~\n`;
	assert.equal(splitTaskNoteActivity(unmanaged).activity, "");
	const result = enableActivity(unmanaged, { ...metadata, action: "Enabled" });
	assert.equal(enableActivity(result, { ...metadata, action: "Twice" }), result);
	assert.ok(splitTaskNoteActivity(result).editable.startsWith(unmanaged));
	assert.deepEqual(readActivity(splitTaskNoteActivity(result).activity), [
		{ kind: "action", value: { "date-time": "2026-03-14T13_10_00", author: "alex", action: "Enabled" } },
	]);
	assert.deepEqual(activityMetadata({ activityUsername: "two words" }, now), { "date-time": "2026-03-14T13_10_00" });
});

test("comments round trip Markdown with fences and managed headings and preserve neighboring entries", async () => {
	const { plugin, saved } = fixture();
	const original = "Resource: [[Reference]]\n\n- [ ] sample\n\n`````tb-comment\n## Action\n# Activity\n`````";
	let activity = addActivityComment(splitTaskNoteActivity(enabled).activity, original, metadata);
	activity = addActivityComment(activity, "Second", activityMetadata({}, now));
	const [, first, second] = readActivity(activity);
	assert.match(first.value.id, /^\d{10}$/);
	assert.notEqual(first.value.id, second.value.id);
	assert.equal(first.value.body, original);
	assert.equal(second.value.author, undefined);
	activity = changeActivityComment(activity, first.value.id, comment => ({ ...comment, body: "Edited", visible: false }));
	const edited = readActivity(activity)[1].value;
	assert.deepEqual(edited, { ...first.value, body: "Edited", visible: false });
	activity = changeActivityComment(activity, first.value.id, () => undefined);
	assert.equal(readActivity(activity).length, 2);
	assert.deepEqual(readActivity(activity)[1], second);
	assert.equal(saved(), enabled, "Draft operations do not touch the vault");
	await writeTaskNoteContent(plugin, "task.md", attachActivity(note, activity), enabled);
	assert.deepEqual(readActivity(splitTaskNoteActivity(saved()).activity)[1], second);
});

test("commit writes comments and each draft transition together, including a reverted status", async () => {
	const { plugin, saved } = fixture();
	const start = splitTaskNoteActivity(enabled).activity;
	const interim = note.replace("Ready", "Done");
	let activity = recordDraftChanges(plugin, start, note, interim);
	activity = addActivityComment(activity, "Keep me", metadata);
	const draft = note.replace("title: Original", "title: Final").replace("x: 1, y: 2", "y: 2, x: 1");
	activity = recordDraftChanges(plugin, activity, interim, draft);
	assert.equal(saved(), enabled);
	await writeTaskNoteContent(plugin, "task.md", attachActivity(draft, activity), enabled);
	const entries = readActivity(splitTaskNoteActivity(saved()).activity).slice(1);
	assert.deepEqual(entries.map(({ kind, value }) => kind === "comment" ? value.body :
		[value.property, value["old-value"], value["new-value"], value.author]), [
		["status", "Ready", "Done", "alex"], "Keep me",
		["title", "Original", "Final", "alex"], ["status", "Done", "Ready", "alex"],
	]);
});

test("auto activity starts with the first direct property update, only for task notes", async () => {
	const source = note.replace("title: Original", "title: Original\nlabels: [taskNote]");
	const active = fixture(source, true);
	await processTaskNoteFrontmatter(active.plugin, active.file, () => {});
	assert.equal(active.saved(), source);
	await processTaskNoteFrontmatter(active.plugin, active.file, fm => { fm.status = "Done"; });
	const [{ value }] = readActivity(splitTaskNoteActivity(active.saved()).activity);
	assert.equal(value.property, "status");
	assert.equal(value["old-value"], "Ready");
	assert.equal(value["new-value"], "Done");
	assert.equal(value.author, "alex");

	const ordinary = fixture(note, true);
	await processTaskNoteFrontmatter(ordinary.plugin, ordinary.file, () => {});
	assert.equal(ordinary.nativeWrites(), 1);
	assert.equal(splitTaskNoteActivity(ordinary.saved()).activity, "");
	const draft = source.replace("Original body", "Edited description");
	assert.equal(readActivity(splitTaskNoteActivity(auditTaskNoteWrite(active.plugin, source, draft)).activity)[0].value.property, "description");
});

test("frontmatter-only writes keep existing activity and record the actual stored values", async () => {
	const active = fixture();
	await processTaskNoteFrontmatter(active.plugin, active.file, properties => { delete properties.status; properties.tags = ["wip"]; });
	assert.equal(active.nativeWrites(), 0);
	const actions = readActivity(splitTaskNoteActivity(active.saved()).activity).slice(1).map(entry => entry.value);
	assert.deepEqual(actions.map(action => [action.property, action["old-value"], action["new-value"]]),
		[["status", "Ready", null], ["tags", null, ["wip"]]]);
	const inactive = fixture(note);
	await processTaskNoteFrontmatter(inactive.plugin, inactive.file, () => {});
	assert.equal(inactive.nativeWrites(), 1);
	assert.equal(splitTaskNoteActivity(inactive.saved()).activity, "");
});

test("reads the documented plain metadata and CRLF notes", () => {
	const { activity } = splitTaskNoteActivity(enabled.replace(/\n/g, "\r\n"));
	const documented = ["", "## Comment", "Id: 5739261483", "visible: true", "date-time: 2026-03-14T13_12_00", "author: alex",
		"`````tb-comment", "My diary.\r\nAnother line.", "`````", ""].join("\r\n");
	assert.equal(readActivity(activity + documented)[1].value.body, "My diary.\r\nAnother line.");
});

test("a stale editor cannot overwrite a property change or a removed history", async () => {
	const active = fixture();
	await processTaskNoteFrontmatter(active.plugin, active.file, properties => { properties.status = "Done"; });
	const latest = active.saved();
	await assert.rejects(writeTaskNoteContent(active.plugin, "task.md", note.replace("Original", "Draft"), enabled), /changed while/);
	assert.equal(active.saved(), latest);

	const inactive = fixture(note);
	await assert.rejects(writeTaskNoteContent(inactive.plugin, "task.md", note, enabled), /changed while/);
	assert.equal(inactive.saved(), note);
});

test("rejects an unclosed fence that would swallow the activity section", async () => {
	const { plugin, saved } = fixture();
	await assert.rejects(writeTaskNoteContent(plugin, "task.md", note + "\n```md\nexample"), /open Markdown code fence/);
	assert.equal(saved(), enabled);
});

test("rejects concurrent comment changes when the task content itself has not changed", async () => {
	const { plugin, saved } = fixture();
	await writeTaskNoteContent(plugin, "task.md", attachActivity(note, addActivityComment(emptyActivity, "Other editor", metadata)), enabled);
	const latest = saved();
	await assert.rejects(writeTaskNoteContent(plugin, "task.md", attachActivity(note, addActivityComment(emptyActivity, "Stale editor", metadata)), enabled), /changed while/);
	assert.equal(saved(), latest);
});

test("commits an occurrence property update and a staged comment without replacing the note", async () => {
	const { plugin, file, saved } = fixture();
	const activity = addActivityComment(splitTaskNoteActivity(enabled).activity, "Occurrence note", metadata);
	assert.equal(saved(), enabled);
	await processTaskNoteFrontmatter(plugin, file, fm => {
		fm.modifiedInstances = [{ instance: "2026-03-14", status: "Done" }];
	}, { expectedNote: enabled, activity });
	const parts = splitTaskNoteActivity(saved());
	assert.match(parts.editable, /Original body/);
	const [, comment, action] = readActivity(parts.activity);
	assert.equal(comment.value.body, "Occurrence note");
	assert.equal(action.value.property, "modifiedInstances");
	assert.deepEqual(action.value["new-value"], [{ instance: "2026-03-14", status: "Done" }]);
});
