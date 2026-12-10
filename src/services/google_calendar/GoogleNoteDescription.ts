// ASCII markers survive Google Calendar's HTML descriptions. Encoding keeps Markdown,
// HTML, and Unicode in the note from being interpreted or rewritten as markup.
const prefix = "[[TaskBoardNote:v1:";
const suffix = ":TaskBoardNote]]";

export function splitGoogleNoteDescription(value = ""): { description: string; markdown?: string; malformed?: true } {
	const start = value.indexOf(prefix);
	if (start === -1) return { description: value };
	const end = value.indexOf(suffix, start + prefix.length);
	if (end === -1 || value.includes(prefix, end + suffix.length)) return { description: value, malformed: true };
	const base64 = value.slice(start + prefix.length, end);
	try {
		if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { description: value, malformed: true };
		const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
		const markdown = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		const before = value.slice(0, start).replace(/(?:\r?\n){2}$/, "");
		return { description: before + value.slice(end + suffix.length), markdown };
	} catch { return { description: value, malformed: true }; }
}

export function googleDescriptionWithNote(description: string, markdown: string) {
	const bytes = new TextEncoder().encode(markdown);
	let binary = "";
	for (let offset = 0; offset < bytes.length; offset += 4096) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + 4096));
	}
	return `${description ? `${description}\n\n` : ""}${prefix}${btoa(binary)}${suffix}`;
}

export function compareNoteContent(
	baseline: { local: string; remote: string } | undefined, local: string, remote: string,
): "same" | "push" | "pull" | "conflict" {
	if (remote && local === remote) return "same";
	if (!remote) return baseline?.remote ? "conflict" : "push"; // Never interpret removal as an empty note.
	if (!baseline) return "conflict";
	const localEdited = local !== baseline.local;
	const remoteEdited = remote !== baseline.remote;
	return localEdited && remoteEdited ? "conflict" : localEdited ? "push" : remoteEdited ? "pull" : "same";
}
