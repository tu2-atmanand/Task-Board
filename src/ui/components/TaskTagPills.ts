import { setIcon } from "obsidian";
import { DEFAULT_TASK_CACHE_KEYS, TagColorType, taskCardStyleNames } from "../../interfaces/Enums.js";
import type { globalSettingsData } from "../../interfaces/GlobalSettings.js";
import { compareTwoTags } from "../../core/algorithms/ScanningFilterer.js";
import { updateRGBAOpacity } from "../../utils/UIHelpers.js";

/** Render read-only tag pills. The span markup also fits inside a button or inline text. */
export function renderTaskTagPills(
	tagsContainer: HTMLElement,
	lineTags: readonly string[],
	frontmatterTags: readonly string[],
	globalSettings: globalSettingsData,
	style: "bases" | "emoji" | "icons",
): void {
	const tagsProperty = globalSettings.taskProperties.find(({ key }) => key === DEFAULT_TASK_CACHE_KEYS.Tags);
	const create = (className: string) => {
		const element = tagsContainer.ownerDocument.createElement("span");
		element.className = className;
		return element;
	};
	tagsContainer.replaceChildren();
	const isTagBg = globalSettings.tagColorsType === TagColorType.TagBg;
	const isCardBg = globalSettings.tagColorsType === TagColorType.CardBg;

	lineTags.forEach((tag) => {
		const tagElement = create("taskItemTag");
		if (style === taskCardStyleNames.ICONS)
			tagElement.classList.add("taskItemTagIconStyle");

		// Style handling based on user preference
		const customTagColor = isCardBg
			? undefined
			: globalSettings.tagColors.find((item) =>
					compareTwoTags(item.name, tag),
				);
		const tagColor = customTagColor?.color;
		if (isTagBg && tagColor) {
			tagElement.style.color = "var(--caret-color)";
		} else if (tagColor) {
			tagElement.style.color = tagColor;
		} else if (isCardBg) {
			tagElement.style.backgroundColor =
				"var(--background-primary-alt)";
		}
		if (isTagBg) {
			tagElement.style.backgroundColor = tagColor ?? "";
		} else if (customTagColor) {
			tagElement.style.backgroundColor = updateRGBAOpacity(
				customTagColor.color,
				0.1,
			);
			tagElement.style.border = "1px solid";
			tagElement.style.borderColor = updateRGBAOpacity(
				customTagColor.color,
				0.5,
			);
		}

		if (tagsProperty?.icon) {
			const iconElement = create("taskItemTagHashIcon");
			setIcon(iconElement, tagsProperty.icon);
			tagElement.appendChild(iconElement);
		}
		const tagText = create("taskItemTagText");
		tagText.textContent = tag;
		tagElement.appendChild(tagText);
		tagsContainer.appendChild(tagElement);
	});

	frontmatterTags.forEach((tag) => {
		const tagElement = create("taskItemTag taskItemTagFrontmatter");
		tagElement.setAttribute("aria-label", `${tag}: tag from note frontmatter (read-only)`);
		tagElement.textContent = tag;
		tagsContainer.appendChild(tagElement);
	});
}
