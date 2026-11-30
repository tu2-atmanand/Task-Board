import { t } from "i18next";
import {
	Modal,
	setIcon,
	ExtraButtonComponent,
	DropdownComponent,
} from "obsidian";
import type TaskBoard from "../../../../main.js";
import type {
	Filter,
	FilterCriterionGroup,
	FilterCriterion,
	FiltersWarehouse,
} from "../../../interfaces/BoardConfigs.js";
import {
	generateIdForFilters,
	createFilterItemElement as createFilterItemElementShared,
	addFilterToGroup as addFilterToGroupShared,
	updateFilterPropertyOptions as updateFilterPropertyOptionsShared,
	setupMultiSuggest as setupMultiSuggestShared,
	updateFilterConjunctions as updateFilterConjunctionsShared,
	updateGroupSeparatorsForFilter as updateGroupSeparatorsForFilterShared,
	type FilterUiContext,
} from "./Component.js";
import { MultiSuggest } from "../../../services/MultiSuggest.js";

export class FiltersWarehouseModal extends Modal {
	private plugin: TaskBoard;
	private onImport?: (filters: Filter[]) => void;
	private onCancel?: () => void;
	private selectedFilterIds = new Set<string>();
	private edited: boolean = false;
	private _filtersWarehouseData: FiltersWarehouse;
	get filtersWarehouseData() {
		return this._filtersWarehouseData;
	}
	set filtersWarehouseData(newData: FiltersWarehouse) {
		this.edited = true;
		this._filtersWarehouseData = newData;
	}

	private _saveBtn: HTMLButtonElement | null = null;
	private _importBtn: HTMLButtonElement | null = null;
	private _clearBtn: HTMLButtonElement | null = null;

	private expandedFilters = new WeakMap<Filter, boolean>();

	private multiSuggestInstances = new WeakMap<
		HTMLInputElement,
		MultiSuggest
	>();

	public isMultiSuggestDropdownActive = false;

	constructor(
		plugin: TaskBoard,
		onImport?: (filters: Filter[]) => void,
		onCancel?: () => void,
	) {
		super(plugin.app);
		this.plugin = plugin;
		this._filtersWarehouseData = plugin.settings.data.filtersWarehouse;
		this.onImport = onImport;
		this.onCancel = onCancel;
	}

	private get filterUiContext(): FilterUiContext {
		return {
			plugin: this.plugin,
			app: this.app,
			registerDomEvent: (el, type, listener, options) =>
				this.plugin.registerDomEvent(el, type, listener, options),
			multiSuggestInstances: this.multiSuggestInstances,
			onFilterEdit: () => this.markAsEdited(),
			onValueInputClick: () => {
				this.isMultiSuggestDropdownActive = true;
				window.setTimeout(() => {
					this.isMultiSuggestDropdownActive = false;
				}, 100);
			},
		};
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();

		this.setTitle(t("task-board-filters-warehouse"));

		this.render();
	}

	onClose() {
		this.multiSuggestInstances = new WeakMap();
		const { contentEl } = this;
		contentEl.empty();
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();

		const filtersList = contentEl.createDiv({
			cls: "advanced-filters-list",
		});

		const warehouseFilters =
			this.plugin.settings.data.filtersWarehouse || [];

		if (warehouseFilters.length === 0) {
			contentEl.createEl("p", {
				text: "No filters saved in the warehouse yet.",
				cls: "compact-text",
			});
			return;
		}

		warehouseFilters.forEach((filter, index) => {
			const filterEl = this.createFilterListItem(filter, index);
			filtersList.appendChild(filterEl);
		});

		this.renderStickyFooter();
	}

	private renderStickyFooter(): void {
		const { contentEl } = this;

		const footer = contentEl.createDiv({
			cls: "filters-warehouse-footer",
		});

		const leftSection = footer.createDiv({
			cls: "filters-warehouse-footer-left",
		});

		const importBtn = leftSection.createEl("button", {
			cls: ["compact-btn"],
			text: "Import selected filters",
		});
		importBtn.disabled = true;

		importBtn.addEventListener("click", () => {
			const warehouse = this.plugin.settings.data.filtersWarehouse || [];
			const selectedFilters = warehouse.filter((f) =>
				this.selectedFilterIds.has(f.id),
			);
			if (selectedFilters.length > 0) {
				if (this.onImport) {
					this.onImport(selectedFilters);
				}
				this.close();
			}
		});

		const clearBtn = leftSection.createEl("button", {
			cls: ["compact-btn"],
			text: "Clear selections",
		});
		clearBtn.hide();
		clearBtn.addEventListener("click", () => {
			this.selectedFilterIds.clear();
			contentEl
				.querySelectorAll<HTMLInputElement>(
					".filters-warehouse-checkbox",
				)
				.forEach((cb) => {
					cb.checked = false;
				});
			this.updateActionButtonsState(importBtn, clearBtn);
		});

		const rightSection = footer.createDiv({
			cls: "filters-warehouse-footer-right",
		});

		const saveBtn = rightSection.createEl("button", {
			cls: ["compact-btn"],
			text: t("save-changes"),
		});
		saveBtn.hide();
		saveBtn.addEventListener("click", () => {
			this.saveWarehouse();
		});
		this._saveBtn = saveBtn;
		if (this.edited) {
			this._saveBtn.show();
		}

		// No need of a special close button. An Obsidian modal already has one at top-right corner.
		// const closeBtn = rightSection.createEl("button", {
		// 	cls: ["compact-btn"],
		// 	text: "Close",
		// });
		// closeBtn.addEventListener("click", () => {
		// 	this.close();
		// });

		this._importBtn = importBtn;
		this._clearBtn = clearBtn;
		this._saveBtn = saveBtn;
	}

	private updateActionButtonsState(
		importBtn?: HTMLButtonElement,
		clearBtn?: HTMLButtonElement,
	): void {
		const btnImport = importBtn || this._importBtn;
		const btnClear = clearBtn || this._clearBtn;
		if (!btnImport || !btnClear) return;

		const hasSelection = this.selectedFilterIds.size > 0;
		btnImport.disabled = !hasSelection;
		if (hasSelection) btnClear.show();
		else btnClear.hide();
	}

	private createFilterListItem(filter: Filter, index: number): HTMLElement {
		const container = createEl("div", {
			cls: "advanced-filter-list-item",
		});

		const topSection = container.createDiv({
			cls: "advanced-filter-top-section",
		});

		const leftSection = topSection.createDiv({
			cls: "advanced-filter-top-left",
		});

		const checkboxAndTitle = leftSection.createDiv({
			cls: "advanced-filter-top-left-upper",
		});

		const checkbox = checkboxAndTitle.createEl("input", {
			attr: { type: "checkbox" },
			cls: "filters-warehouse-checkbox",
		});
		checkbox.addEventListener("change", () => {
			if (checkbox.checked) {
				this.selectedFilterIds.add(filter.id);
			} else {
				this.selectedFilterIds.delete(filter.id);
			}
			this.updateActionButtonsState();
		});

		checkboxAndTitle.createEl("span", {
			cls: "filter-name-text",
			text: filter.name || "Untitled filter",
		});

		const topRightSection = topSection.createDiv({
			cls: "advanced-filter-top-right",
		});

		const deleteBtn = topRightSection.createDiv({
			cls: "advanced-filter-top-right-toggle-btn",
		});

		deleteBtn.createEl(
			"div",
			{
				cls: ["filter-menu-btn", "compact-btn"],
			},
			(el) => {
				el.createEl(
					"span",
					{
						cls: "filter-menu-btn-icon",
					},
					(iconEl) => {
						setIcon(iconEl, "trash-2");
					},
				);
				el.addEventListener("click", () => {
					this.removeFilterFromWarehouse(filter);
				});
			},
		);

		if (filter.description) {
			const middleSection = container.createDiv({
				cls: "advanced-filter-description-section",
			});
			middleSection.createEl("span", {
				cls: "filter-description-text",
				text: filter.description,
			});
		}

		const bottomSection = container.createDiv({
			cls: "advanced-filter-bottom-section",
		});

		const expandableArea = container.createDiv({
			cls: "advanced-filter-expandable-area",
		});
		expandableArea.hide();

		// const expandBtn = bottomSection.createEl("button", {
		// 	cls: ["expand-filter-btn", "compact-btn"],
		// 	text: "Expand to edit",
		// });

		// Render for the first time
		this.collapseFilter(filter, expandableArea, bottomSection);

		this.plugin.registerDomEvent(bottomSection, "click", () => {
			const isExpanded = this.expandedFilters.get(filter) ?? false;
			if (isExpanded) {
				this.collapseFilter(filter, expandableArea, bottomSection);
			} else {
				this.expandFilter(filter, expandableArea, bottomSection);
			}
		});

		return container;
	}

	private collapseFilter(
		filter: Filter,
		expandableArea: HTMLElement,
		expandBtn: HTMLDivElement,
	): void {
		expandableArea.toggleClass("expand", false);
		expandableArea.toggleClass("collapse", true);

		expandBtn.replaceChildren();
		expandBtn.createEl(
			"div",
			{
				cls: ["expand-filter-btn", "compact-btn"],
			},
			(el) => {
				el.createEl(
					"span",
					{
						cls: "add-criterion-group-btn-icon",
					},
					(iconEl) => {
						setIcon(iconEl, "chevron-down");
					},
				);
				el.createEl("span", {
					cls: "add-criterion-group-btn-text",
					text: t("expand-to-edit"),
				});
			},
		);

		this.expandedFilters.set(filter, false);
		window.setTimeout(() => {
			expandableArea.hide();
		}, 300);
	}

	private expandFilter(
		filter: Filter,
		expandableArea: HTMLElement,
		expandBtn: HTMLDivElement,
	): void {
		if (expandableArea.children.length === 0) {
			this.renderExpandedFilterContent(filter, expandableArea);
		}
		expandableArea.show();
		expandableArea.toggleClass("collapse", false);
		expandableArea.toggleClass("expand", true);

		expandBtn.replaceChildren();
		expandBtn.createEl(
			"div",
			{
				cls: ["expand-filter-btn", "compact-btn"],
			},
			(el) => {
				el.createEl(
					"span",
					{
						cls: "add-criterion-group-btn-icon",
					},
					(iconEl) => {
						setIcon(iconEl, "chevron-up");
					},
				);
				el.createEl("span", {
					cls: "add-criterion-group-btn-text",
					text: t("minimize"),
				});
			},
		);

		this.expandedFilters.set(filter, true);
	}

	private renderExpandedFilterContent(
		filter: Filter,
		container: HTMLElement,
	): void {
		const nameSetting = container.createDiv({
			cls: "filter-name-setting",
		});
		nameSetting.createEl("label", {
			text: "Filter name",
			cls: "compact-text",
		});
		const nameInput = nameSetting.createEl("input", {
			cls: ["compact-input", "filter-name-input"],
			attr: { placeholder: "Enter filter name" },
		});
		nameInput.value = filter.name;
		nameInput.addEventListener("input", () => {
			filter.name = nameInput.value;
			const listItem = container.closest(".advanced-filter-list-item");
			if (listItem) {
				const nameText = listItem.querySelector(".filter-name-text");
				if (nameText) {
					nameText.textContent = filter.name || "Untitled filter";
				}
			}
			this.markAsEdited();
		});

		const descSetting = container.createDiv({
			cls: "filter-desc-setting",
		});
		descSetting.createEl("label", {
			text: "Filter description",
			cls: "compact-text",
		});
		const descInput = descSetting.createEl("input", {
			cls: ["compact-input", "filter-desc-input"],
			attr: { placeholder: "Enter filter description" },
		});
		descInput.value = filter.description || "";
		descInput.addEventListener("input", () => {
			filter.description = descInput.value || undefined;
			const listItem = container.closest(".advanced-filter-list-item");
			if (listItem) {
				const descText = listItem.querySelector(
					".filter-description-text",
				);
				if (descText) {
					if (filter.description) {
						descText.textContent = filter.description;
						descText.removeAttribute("style");
					} else {
						(descText as HTMLElement).hide();
					}
				} else if (filter.description) {
					const leftSection = listItem.querySelector(
						".advanced-filter-top-left",
					);
					if (leftSection) {
						leftSection.createEl("span", {
							cls: "filter-description-text",
							text: filter.description,
						});
					}
				}
			}
			this.markAsEdited();
		});

		const innerSection = container.createDiv({
			cls: "filter-inner-section",
		});

		const filterRootConditionSection = innerSection.createDiv({
			cls: "criterion-group-condition-section",
		});
		filterRootConditionSection.createEl("label", {
			text: t("match"),
			cls: ["compact-text", "root-condition-label"],
		});

		const filterRootConditionDropdown = new DropdownComponent(
			filterRootConditionSection,
		)
			.addOptions({
				any: t("any"),
				all: t("all"),
				none: t("none"),
			})
			.setValue(filter.rootCondition)
			.onChange((value) => {
				filter.rootCondition = value as "all" | "any" | "none";
				this.updateGroupSeparatorsForFilter(
					filter,
					filterGroupsContainerEl,
				);
				this.markAsEdited();
			});
		filterRootConditionDropdown.selectEl.toggleClass(
			["compact-select", "root-condition-select"],
			true,
		);

		filterRootConditionSection.createEl("span", {
			cls: ["compact-text", "root-condition-label"],
			text: t("of-the-below-criterion-groups"),
		});

		const filterGroupsContainerEl = innerSection.createDiv({
			cls: "criterion-group-container",
		});

		const validGroups = (filter.filterGroups || []).filter(
			(groupData) =>
				groupData &&
				typeof groupData === "object" &&
				groupData.groupCondition &&
				Array.isArray(groupData.filters),
		);

		if (validGroups.length !== (filter.filterGroups || []).length) {
			filter.filterGroups = validGroups;
		}

		validGroups.forEach((groupData) => {
			const groupElement = this.createFilterGroupElement(
				groupData,
				filter,
				filterGroupsContainerEl,
			);
			filterGroupsContainerEl.appendChild(groupElement);
		});

		this.updateGroupSeparatorsForFilter(filter, filterGroupsContainerEl);

		const addGroupSection = innerSection.createDiv({
			cls: "add-group-section",
		});

		addGroupSection.createEl(
			"div",
			{
				cls: ["add-criterion-group-btn", "compact-btn"],
			},
			(el) => {
				el.createEl(
					"span",
					{
						cls: "add-criterion-group-btn-icon",
					},
					(iconEl) => {
						setIcon(iconEl, "plus");
					},
				);
				el.createEl("span", {
					cls: "add-criterion-group-btn-text",
					text: t("add-criterion-group"),
				});

				el.addEventListener("click", () => {
					this.addFilterGroupToFilter(
						filter,
						filterGroupsContainerEl,
					);
				});
			},
		);
	}

	// ===================== FILTER GROUP MANAGEMENT =====================

	private createFilterGroupElement(
		groupData: FilterCriterionGroup,
		filter: Filter,
		filterGroupsContainerEl: HTMLElement,
	): HTMLElement {
		const newGroupEl = createEl("div", {
			attr: { id: groupData.id },
			cls: ["criterion-group"],
		});

		const groupHeader = newGroupEl.createDiv({
			cls: ["criterion-group-header"],
		});

		const groupHeaderLeft = groupHeader.createDiv({
			cls: ["criterion-group-header-left"],
		});

		groupHeaderLeft.createEl("label", {
			cls: ["compact-text"],
			text: t("match"),
		});

		const groupConditionSelect = new DropdownComponent(groupHeaderLeft)
			.addOptions({
				all: t("all"),
				any: t("any"),
				none: t("none"),
			})
			.onChange((value) => {
				groupData.groupCondition = value as "all" | "any" | "none";
				this.updateFilterConjunctions(
					newGroupEl.querySelector(".filters-list"),
					groupData.groupCondition,
				);
				this.markAsEdited();
			})
			.setValue(groupData.groupCondition);
		groupConditionSelect.selectEl.toggleClass(
			["group-condition-select", "compact-select"],
			true,
		);

		groupHeaderLeft.createEl("span", {
			cls: ["compact-text"],
			text: t("criterion-in-this-group"),
		});

		const groupHeaderRight = groupHeader.createDiv({
			cls: ["criterion-group-header-right"],
		});

		const removeGroupBtn = new ExtraButtonComponent(groupHeaderRight)
			.setIcon("trash-2")
			.setTooltip(t("remove-criterion-group"))
			.onClick(() => {
				filter.filterGroups = filter.filterGroups.filter(
					(g) => g.id !== groupData.id,
				);
				newGroupEl.remove();
				const nextSibling = newGroupEl.nextElementSibling;
				if (
					nextSibling &&
					nextSibling.classList.contains(
						"criterion-group-separator-container",
					)
				) {
					nextSibling.remove();
				} else {
					const prevSibling = newGroupEl.previousElementSibling;
					if (
						prevSibling &&
						prevSibling.classList.contains(
							"criterion-group-separator-container",
						)
					) {
						prevSibling.remove();
					}
				}
				this.updateGroupSeparatorsForFilter(
					filter,
					filterGroupsContainerEl,
				);
				this.markAsEdited();
			});
		removeGroupBtn.extraSettingsEl.addClasses([
			"remove-group-btn",
			"clickable-icon",
		]);

		const filtersListEl = newGroupEl.createDiv({
			cls: ["filters-list"],
		});

		groupData.filters.forEach((filterData) => {
			const filterElement = this.createFilterItemElement(
				filterData,
				groupData,
			);
			filtersListEl.appendChild(filterElement);
		});
		this.updateFilterConjunctions(filtersListEl, groupData.groupCondition);

		const groupFooter = newGroupEl.createDiv({
			cls: ["group-footer"],
		});

		groupFooter.createEl(
			"div",
			{
				cls: ["add-criterion-btn", "compact-btn"],
			},
			(el) => {
				el.createEl(
					"span",
					{
						cls: "add-criterion-btn-icon",
					},
					(iconEl) => {
						setIcon(iconEl, "plus");
					},
				);
				el.createEl("span", {
					cls: "add-criterion-btn-text",
					text: t("add-criterion"),
				});

				el.addEventListener("click", () => {
					this.addFilterToGroup(groupData, filtersListEl);
				});
			},
		);

		return newGroupEl;
	}

	private addFilterGroupToFilter(
		filter: Filter,
		filterGroupsContainerEl: HTMLElement,
	): void {
		const newGroupId = generateIdForFilters();
		const newGroupData: FilterCriterionGroup = {
			id: newGroupId,
			groupCondition: "all",
			filters: [],
		};

		filter.filterGroups.push(newGroupData);

		const newGroupElement = this.createFilterGroupElement(
			newGroupData,
			filter,
			filterGroupsContainerEl,
		);
		filterGroupsContainerEl.appendChild(newGroupElement);

		this.addFilterToGroup(
			newGroupData,
			newGroupElement.querySelector(".filters-list") as HTMLElement,
		);

		this.updateGroupSeparatorsForFilter(filter, filterGroupsContainerEl);
		this.markAsEdited();
	}

	// ===================== FILTER ITEM MANAGEMENT =====================

	private createFilterItemElement(
		filterData: FilterCriterion,
		groupData: FilterCriterionGroup,
	): HTMLElement {
		return createFilterItemElementShared(
			this.filterUiContext,
			filterData,
			groupData,
		);
	}

	private addFilterToGroup(
		groupData: FilterCriterionGroup,
		filtersListEl: HTMLElement,
	): void {
		addFilterToGroupShared(this.filterUiContext, groupData, filtersListEl);
	}

	private updateFilterPropertyOptions(
		filterItemEl: HTMLElement,
		filterData: FilterCriterion,
		propertySelect: DropdownComponent,
		conditionSelect: DropdownComponent,
		valueInput: HTMLInputElement,
		valueSelect: DropdownComponent,
		dropdownInputContainer: HTMLElement,
	): void {
		updateFilterPropertyOptionsShared(
			this.filterUiContext,
			filterItemEl,
			filterData,
			propertySelect,
			conditionSelect,
			valueInput,
			valueSelect,
			dropdownInputContainer,
		);
	}

	private setupMultiSuggest(
		property: string,
		valueInput: HTMLInputElement,
		filterData: FilterCriterion,
	): void {
		setupMultiSuggestShared(
			this.filterUiContext,
			property,
			valueInput,
			filterData,
		);
	}

	// ===================== UI UPDATES =====================

	private updateFilterConjunctions(
		filtersListEl: HTMLElement | null,
		groupCondition: "all" | "any" | "none" = "all",
	): void {
		updateFilterConjunctionsShared(filtersListEl, groupCondition);
	}

	private updateGroupSeparatorsForFilter(
		filter: Filter,
		filterGroupsContainerEl: HTMLElement,
	): void {
		updateGroupSeparatorsForFilterShared(filter, filterGroupsContainerEl);
	}

	// ===================== WAREHOUSE OPERATIONS =====================

	private removeFilterFromWarehouse(filter: Filter): void {
		const warehouse = this.plugin.settings.data.filtersWarehouse || [];
		const index = warehouse.indexOf(filter);
		if (index === -1) return;

		warehouse.splice(index, 1);
		this._filtersWarehouseData = warehouse;
		this.selectedFilterIds.delete(filter.id);
		this.markAsEdited();
		this.render();
	}

	private saveWarehouse(): void {
		let newSettings = this.plugin.settings;
		newSettings.data.filtersWarehouse = this.filtersWarehouseData;
		void this.plugin.saveSettings(newSettings);
		if (this._saveBtn) {
			this._saveBtn.hide();
		}
		this.edited = false;
	}

	private markAsEdited(): void {
		this.edited = true;
		if (this._saveBtn) {
			this._saveBtn.show();
		}
	}
}
