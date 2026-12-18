import { DEFAULT_TASK_CACHE_KEYS } from "../../interfaces/Enums.js";

/**
 * Check if a note is a Task Note by looking for TASK_NOTE_IDENTIFIER_TAG tag in frontmatter
 * @param frontmatter - The frontmatter object from a file
 * @returns boolean - True if the note contains TASK_NOTE_IDENTIFIER_TAG tag
 */
export function isTaskNotePresentInFrontmatter(
	taskNoteIdentifierTag: string,
	frontmatter: Record<string, unknown> | undefined,
	tagsPropertyKey: string = DEFAULT_TASK_CACHE_KEYS.Tags,
): boolean {
	const tagValue = frontmatter?.[tagsPropertyKey];
	if (!tagValue) {
		return false;
	}

	let tags: string[] = [];

	if (Array.isArray(tagValue)) {
		tags = tagValue.map((tag: unknown) => String(tag).trim());
	} else if (typeof tagValue === "string") {
		tags = tagValue.split(",").map((tag: string) => tag.trim());
	}

	// Check for TASK_NOTE_IDENTIFIER_TAG tag (with or without #)
	return isTaskNotePresentInTags(taskNoteIdentifierTag, tags);
}

/**
 * Check if a note is a Task Note by looking for #TASK_NOTE_IDENTIFIER_TAG tag in tags
 * @param tags - The tags array from a file
 * @returns boolean - True if the note contains #TASK_NOTE_IDENTIFIER_TAG tag
 */
export function isTaskNotePresentInTags(
	taskNoteIdentifierTag: string,
	tags: string[],
): boolean {
	return tags
		? tags.some((tag) =>
				tag.toLowerCase().includes(taskNoteIdentifierTag.toLowerCase()),
			)
		: false;
}
