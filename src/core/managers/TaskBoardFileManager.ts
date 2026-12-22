/* eslint-disable @typescript-eslint/no-deprecated */
/**
 * @name TaskBoardFileManager.ts
 * @path /src/managers/TaskBoardFileManager.ts
 * Manages loading and saving individual board configurations from/to .taskboard files
 * This replaces the previous approach of storing all board data in data.json
 */

import { App, TFile, Notice, normalizePath } from "obsidian";
import TaskBoard from "../../../main.js";
import {
	Board,
	ColumnData,
	TaskBoardViewType,
} from "../../interfaces/BoardConfigs.js";
import {
	CURRENT_REVISION,
	LEAFID_FILEPATH_MAPPING_KEY,
	TASKBOARD_FILE_EXTENSION,
	VIEW_TYPE_TASKBOARD,
} from "../../interfaces/Constants.js";
import { taskBoardFilesRegistryType } from "../../interfaces/GlobalSettings.js";
import { generateRandomStringId } from "../../utils/TaskItemUtils.js";
import { bugReporterManagerInsatance } from "./BugReporter.js";

/**
 * Interface for storing recently loaded board data keyed by file path
 */
interface recentBoardsDataType {
	[filePath: string]: Board;
}

interface leafIdFilePathMapType {
	[leafID: string]: string;
}

export default class TaskBoardFileManager {
	private app: App;
	private plugin: TaskBoard;
	/**
	 * Caches the board-files data which user opened in the current Obsidian session. So, opening them again becomes faster.
	 */
	private recentBoardsData: recentBoardsDataType = {};
	private taskBoardFilesRegistry: taskBoardFilesRegistryType = {};
	private boardWrites = new Map<string, Promise<boolean>>();
	private debouncedSaveBoardTimers: Map<string, number> = new Map(); // Track debounce timers per board

	/**
	 * @deprecated
	 * This will hold the mapping of all the older leafs(Obsidian tabs) and which board-file they are rendering, opened in the past.
	 */
	private leafIdFilePathMapping: leafIdFilePathMapType = {};

	constructor(plugin: TaskBoard) {
		this.plugin = plugin;
		this.app = plugin.app;
	}

	async initializeFileRegistry(): Promise<void> {
		this.taskBoardFilesRegistry =
			this.plugin.settings.data.taskBoardFilesRegistry;
	}

	// --------------------------------------------------------------------
	// 					ALL READ / WRITE FUNCTION
	// --------------------------------------------------------------------

	/**
	 * Load board configuration from a .taskboard file from disk.
	 * After loading, checks if the boardID already exists in the registry:
	 * - If exists with same filePath: no action needed
	 * - If exists with different filePath: generates new boardID for this board
	 * - If doesn't exist: adds the board to the registry
	 * @param filePath - The path to the .taskboard file
	 * @returns The board configuration object, or null if file doesn't exist or cannot be parsed
	 */
	async loadBoardFromDisk(filePath: string): Promise<Board | null> {
		try {
			// Check if file exists
			const fileExists = await this.app.vault.adapter.exists(filePath);
			if (!fileExists) {
				throw new Error(`TaskBoard file not found: ${filePath}`);
			}

			// Read the file
			const fileContent = await this.app.vault.adapter.read(filePath);
			if (!fileContent) {
				throw new Error(`TaskBoard file is empty: ${filePath}`);
			}

			// Parse JSON content
			const parsedData: unknown = JSON.parse(fileContent);
			let boardData = parsedData as Board;

			// Same Board ID ChecK : Check if board with this ID already exists in registry
			// This is to ensure that, when a .taskboard file has been simply duplicated externally
			// We can detect it and only update its boardID to avoid have two same IDs on two different boards.
			const existingRegistryEntry = Object.entries(
				this.taskBoardFilesRegistry,
			).find(([, entry]) => entry.boardId === boardData.id);

			if (existingRegistryEntry) {
				const [, registryEntry] = existingRegistryEntry;
				if (registryEntry.filePath !== filePath) {
					// Same boardID but different filePath - generate new ID
					const oldId = boardData.id;
					boardData.id = generateRandomStringId("board");
					// console.log(
					// 	`Board ID conflict detected. Changed board ID from "${oldId}" to "${boardData.id}" for file: ${filePath}`,
					// );
				}
			}

			boardData = this.applyMigrationIfNeeded(boardData, filePath);

			return boardData;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				192,
				`Error loading board from file ${filePath} : ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return null;
		}
	}

	/**
	 * Load board configuration from a .taskboard file from disk.
	 * This function uses the readBinary API of Obsidian to load the data.
	 * Which also requires decoding and using extra operations.
	 *
	 * After loading, checks if the boardID already exists in the registry:
	 * - If exists with same filePath: no action needed
	 * - If exists with different filePath: generates new boardID for this board
	 * - If doesn't exist: adds the board to the registry
	 * @param filePath - The path to the .taskboard file
	 * @returns The board configuration object, or null if file doesn't exist or cannot be parsed
	 */
	async loadBoardFromDiskEncoded(filePath: string): Promise<Board | null> {
		try {
			// Check if file exists
			const fileExists = await this.app.vault.adapter.exists(filePath);
			if (!fileExists) {
				throw new Error(`TaskBoard file not found: ${filePath}`);
			}

			// Read the file
			const file = await this.app.vault.adapter.readBinary(filePath);
			const decodedData = new TextDecoder().decode(file);

			if (!decodedData) {
				throw new Error(`TaskBoard file is empty: ${filePath}`);
			}

			// Parse JSON content
			const parsedData: unknown = JSON.parse(decodedData);
			let boardData = parsedData as Board;

			// Check if board with this ID already exists in registry
			const existingRegistryEntry = Object.entries(
				this.taskBoardFilesRegistry,
			).find(([, entry]) => entry.boardId === boardData.id);

			if (existingRegistryEntry) {
				const [, registryEntry] = existingRegistryEntry;
				if (registryEntry.filePath !== filePath) {
					// Same boardID but different filePath - generate new ID
					const oldId = boardData.id;
					boardData.id = generateRandomStringId("board");
					// console.log(
					// 	`Board ID conflict detected. Changed board ID from "${oldId}" to "${boardData.id}" for file: ${filePath}`,
					// );
				}
			}

			boardData = this.applyMigrationIfNeeded(boardData, filePath);

			return boardData;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				193,
				`Error loading board from file ${filePath} : ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return null;
		}
	}

	/**
	 * Load board configuration from memory cache using board ID
	 * @param boardId - The ID of the board to load
	 * @returns The board configuration object, or null if board not found in cache
	 */
	async loadBoardUsingID(boardId: string): Promise<Board | null> {
		try {
			if (!boardId || boardId.trim() === "") {
				throw new Error(`No board ID provided to load the board`);
			}

			// Search for board by ID in the cached data
			const cachedBoard = Object.values(this.recentBoardsData).find(
				(board) => board.id === boardId,
			);

			if (cachedBoard) {
				return cachedBoard;
			}

			throw new Error(`Board with ID "${boardId}" not found in cache`);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				194,
				`Error loading board with ID ${boardId}: ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return null;
		}
	}

	/**
	 * First tries to see if the board is already cached in memory,
	 * If not, loads the board from the .taskboard file at the given path,
	 * and caches it in memory
	 * @param filePath - The path to the .taskboard file
	 * @returns The board configuration object, or null if file cannot be loaded
	 */
	async loadBoardUsingPath(filePath: string): Promise<Board | undefined> {
		try {
			if (!filePath || filePath.trim() === "") {
				throw new Error(
					`No board file path provided to load the board`,
				);
			}

			// Check if board is already cached in memory by file path
			if (this.recentBoardsData[filePath]) {
				// console.log(
				// 	`Board "${this.recentBoardsData[filePath].name}" already exists in cache for file: ${filePath}`,
				// );
				const foundBoard = this.recentBoardsData[filePath];
				void this.addNewBoardToRegistry(
					foundBoard.id,
					filePath,
					foundBoard,
				);

				return this.recentBoardsData[filePath];
			}

			// Load board from file (disk) since not found in cache
			const boardData = await this.loadBoardFromDisk(filePath);

			if (boardData) {
				// Cache the board data in memory using file path as key
				this.recentBoardsData[filePath] = boardData;
				// Update the registry to move this board on top
				void this.addNewBoardToRegistry(
					boardData.id,
					filePath,
					boardData,
				);
				// console.log(
				// 	`Loaded and cached board "${boardData.name}" from: ${filePath}`,
				// );
				return boardData;
			}

			throw new Error(`Board data is not valid : ${boardData}`);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				204,
				`Error loading board with file ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return undefined;
		}
	}

	/**
	 * Save board configuration to a .taskboard file
	 * @param filePath - The path to the .taskboard file
	 * @param boardData - The board configuration object to save
	 * @returns boolean - True if saved successfully, false otherwise
	 */
	async saveBoardToDisk(
		filePath: string,
		boardData: Board,
	): Promise<boolean> {
		try {
			if (!filePath) return false;

			// Convert board data to JSON string
			const jsonString = JSON.stringify(boardData);
			await this.app.vault.adapter.write(filePath, jsonString);

			return true;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				205,
				`Error saving board to file ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return false;
		}
	}

	/**
	 * Save board configuration to a .taskboard file.
	 * This function uses the {@link createBinary} API of Obsidian.
	 * Which requires encoding the data and few additional operations.
	 *
	 * @param filePath - The path to the .taskboard file
	 * @param boardData - The board configuration object to save
	 * @returns boolean - True if saved successfully, false otherwise
	 */
	async saveBoardToDiskEncoded(
		filePath: string,
		boardData: Board,
	): Promise<boolean> {
		try {
			// Check if file exists, if not create it
			const fileExists = await this.app.vault.adapter.exists(filePath);

			// Convert board data to JSON string, then to Uint8Array for binary storage
			const jsonString = JSON.stringify(boardData);
			const uint8Array = new TextEncoder().encode(jsonString);
			const arrayBuffer = uint8Array.buffer.slice(
				uint8Array.byteOffset,
				uint8Array.byteOffset + uint8Array.byteLength,
			);

			if (!fileExists) {
				// Create new file with binary data
				await this.app.vault.createBinary(
					filePath,
					arrayBuffer as ArrayBuffer,
				);
				// console.log(`Created new TaskBoard file: ${filePath}`);
			} else {
				// Update existing file with binary data
				const file = this.app.vault.getAbstractFileByPath(filePath);
				if (!file || !(file instanceof TFile)) {
					throw new Error(`Cannot find file at the path to update`);
				}
				await this.app.vault.modifyBinary(
					file,
					arrayBuffer as ArrayBuffer,
				);
				// console.log(`Updated TaskBoard file: ${filePath}`);
			}

			return true;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				206,
				`Error saving board to file ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/saveBoardToDiskEncoded",
			);
			return false;
		}
	}

	/**
	 * Save board configuration to disk using the filePath passed.
	 * If no filePath is passed, will try to get the filePath by matching the board.id
	 * from the fileRegistry.
	 * @param updatedBoardData - The updated board configuration object (must contain valid id)
	 * @param filePath (OPTIONAL) - The filepath of the .taskboard file.
	 * @returns boolean - True if saved successfully, false otherwise
	 */
	async saveBoard(
		updatedBoardData: Board,
		filePath?: string,
	): Promise<boolean> {
		try {
			if (!updatedBoardData.id || updatedBoardData.id.trim() === "") {
				throw new Error(`Board data does not contain a valid ID.`);
			}

			let filepathLocal: string;

			if (filePath) {
				filepathLocal = filePath;
			} else {
				// Find the registry entry using the board ID
				const registryEntry = Object.entries(
					this.taskBoardFilesRegistry,
				).find(
					([, entry]) => entry.boardId === updatedBoardData.id,
				)?.[1];

				if (!registryEntry) {
					// throw `No registry entry found for board ID: ${updatedBoardData.id}\nRetrying from the recentBoardsData`;

					const recentBoardEntry = Object.entries(
						this.recentBoardsData,
					).find(([, entry]) => entry.id === updatedBoardData.id);
					filepathLocal = recentBoardEntry ? recentBoardEntry[0] : "";
				} else {
					if (
						!registryEntry.filePath ||
						registryEntry.filePath.trim() === ""
					) {
						throw new Error(
							`No file path configured for board ID.`,
						);
					}

					filepathLocal = registryEntry.filePath;
				}
			}

			// Preserve the order of overlapping settings updates for the same file.
			const previousWrite = this.boardWrites.get(filepathLocal);
			const write = (previousWrite ?? Promise.resolve()).catch(() => undefined).then(async () => {
				const saved = await this.saveBoardToDisk(filepathLocal, updatedBoardData);
				if (saved) {
					this.recentBoardsData[filepathLocal] = updatedBoardData;
					const entry = this.taskBoardFilesRegistry[updatedBoardData.id];
					if (entry && (entry.icon !== updatedBoardData.icon || entry.iconColor !== updatedBoardData.iconColor
						|| entry.boardName !== updatedBoardData.name || entry.boardDescription !== (updatedBoardData.description ?? ""))) {
						entry.icon = updatedBoardData.icon;
						entry.iconColor = updatedBoardData.iconColor;
						entry.boardName = updatedBoardData.name;
						entry.boardDescription = updatedBoardData.description ?? "";
						await this.plugin.saveSettings();
					}
				}
				return saved;
			});
			this.boardWrites.set(filepathLocal, write);
			try {
				return await write;
			} finally {
				if (this.boardWrites.get(filepathLocal) === write) this.boardWrites.delete(filepathLocal);
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				207,
				`Error saving board with ID ${updatedBoardData.id}: ${String(error)}`,
				"TaskBoardFileManager.ts/saveBoard",
			);
			return false;
		}
	}

	/**
	 * Debounced version of saveBoard that prevents rapid successive saves.
	 * Each board ID has its own debounce timer. If called multiple times within the debounce window,
	 * only the most recent save operation will execute.
	 * @param updatedBoardData - The updated board configuration object (must contain valid id)
	 * @param filePath - (Optional) The file path to save to
	 * @param delayMs - (Optional) Debounce delay in milliseconds, default 1000ms
	 */
	debouncedSaveBoard(
		updatedBoardData: Board,
		filePath?: string,
		delayMs: number = 1000,
	): void {
		const boardId = updatedBoardData.id;

		if (!boardId || boardId.trim() === "") {
			throw new Error(
				`Cannot debounce save: Board data does not contain a valid ID`,
			);
		}

		// Clear any existing timer for this board
		const existingTimer = this.debouncedSaveBoardTimers.get(boardId);
		if (existingTimer) {
			window.clearTimeout(existingTimer);
		}

		// Set a new timer to save after the debounce delay
		const newTimer = window.setTimeout(() => {
			this.debouncedSaveBoardTimers.delete(boardId);
			void this.saveBoard(updatedBoardData, filePath)
				.catch((error) => {
					bugReporterManagerInsatance.addToLogs(
						208,
						`Error in debounced save for board ID ${boardId} and filePath ${filePath}: ${String(error)}`,
						"TaskBoardFileManager.ts/debouncedSaveBoard",
					);
				});
		}, delayMs);

		// Store the timer for potential cancellation
		this.debouncedSaveBoardTimers.set(boardId, newTimer);
	}

	/**
	 * Clear all pending debounced saves. Useful for cleanup on plugin unload.
	 */
	clearAllDebouncedSaves(): void {
		this.debouncedSaveBoardTimers.forEach((timer) => {
			window.clearTimeout(timer);
		});
		this.debouncedSaveBoardTimers.clear();
	}

	/**
	 * Force save immediately, canceling any pending debounced save for this board.
	 * @param updatedBoardData - The board configuration to save immediately
	 * @param filePath - (Optional) The file path to save to
	 * @returns Promise resolving to true if saved successfully
	 */
	async forceSaveBoard(
		updatedBoardData: Board,
		filePath?: string,
	): Promise<boolean> {
		const boardId = updatedBoardData.id;

		// Cancel any pending debounced save for this board
		const existingTimer = this.debouncedSaveBoardTimers.get(boardId);
		if (existingTimer) {
			window.clearTimeout(existingTimer);
			this.debouncedSaveBoardTimers.delete(boardId);
		}

		// Save immediately
		return await this.saveBoard(updatedBoardData, filePath);
	}

	// --------------------------------------------------------------------
	// 					ALL VALIDATION FUNCTIONS
	// --------------------------------------------------------------------

	/**
	 * Add a new task board file (.taskboard) inside the files registry maintained in
	 * the plugin's global setting which stores a mapping of boardID <-> and some board
	 * properties for quick reference.
	 *
	 * If boardData is passed, the board name and the description will be also saved inside
	 * registry data.
	 *
	 * @param boardId - The board id of the board to add inside the registry.
	 * @param filePath - The file path of the board file.
	 * @param boardData (OPTIONAL) - The board data of the board file.
	 */
	async addNewBoardToRegistry(
		boardId: string,
		filePath: string,
		boardData?: Board,
	): Promise<void> {
		try {
			let updatedTaskBoardFilesRegistry =
				this.plugin.settings.data.taskBoardFilesRegistry || {};

			// Clean up old numeric index entries (migrate from old format to boardId-based format)
			// Filter out entries where the key is a numeric string (e.g., "0", "1", "2")
			// const cleanedRegistry: typeof updatedTaskBoardFilesRegistry = {};
			// for (const [key, value] of Object.entries(
			// 	updatedTaskBoardFilesRegistry,
			// )) {
			// 	// Skip numeric string keys (old format)
			// 	if (isNaN(Number(key))) {
			// 		cleanedRegistry[key] = value;
			// 	} else {
			// 		console.log(
			// 			`Cleaning up old numeric index entry: key="${key}", boardId="${value.boardId}"`,
			// 		);
			// 	}
			// }

			// updatedTaskBoardFilesRegistry = cleanedRegistry;

			// Check if board with this ID already exists
			if (updatedTaskBoardFilesRegistry[boardId]) {
				// Delete the older entry incase user wants to update some configuration and to move the last viewed board on top.
				delete updatedTaskBoardFilesRegistry[boardId];
			}

			// Add or update the registry entry using boardId as key
			const newEntry = {
				boardId: boardId,
				filePath: filePath,
				boardName: boardData?.name || "",
				boardDescription: boardData?.description || "",
				icon: boardData?.icon,
				iconColor: boardData?.iconColor,
			};

			this.plugin.settings.data.taskBoardFilesRegistry = {
				[boardId]: newEntry,
				...updatedTaskBoardFilesRegistry,
			};
			void this.plugin.saveSettings(this.plugin.settings);
			this.taskBoardFilesRegistry =
				this.plugin.settings.data.taskBoardFilesRegistry;

			// console.log(
			// 	`Added new board to registry: ID="${boardId}", filePath="${filePath}"`,
			// );
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				209,
				`Error adding board to registry: ${String(error)}`,
				"TaskBoardFileManager.ts/addNewBoardToRegistry",
			);
		}
	}

	/**
	 * @note - Incomplete
	 * Helps to remove the specific board file entry from the registry to keep the registry valid.
	 *
	 * @param boardId The board ID.
	 * @param filePath The complete file-path of the board file.
	 */
	async removeBoardFromRegistry(
		boardId: string | null,
		filePath: string | null,
	) {
		try {
			let updatedTaskBoardFilesRegistry =
				this.plugin.settings.data.taskBoardFilesRegistry || {};

			let flag = false;

			// Check if board with this ID already exists
			if (boardId && updatedTaskBoardFilesRegistry[boardId]) {
				// Delete the older entry incase user wants to update some configuration and to move the last viewed board on top.
				delete updatedTaskBoardFilesRegistry[boardId];
				flag = true;
			}

			if (!flag && filePath) {
				// Try to find the entry using the filePath from the registry
				const boardID = this.getBoardIdhUsingBoardFilepath(filePath);
				if (boardID) {
					delete updatedTaskBoardFilesRegistry[boardID];
					flag = true;
				}
			}

			if (flag) {
				void this.plugin.saveSettings();
				this.taskBoardFilesRegistry = updatedTaskBoardFilesRegistry;
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				209,
				`Error removing board from registry: ${String(error)}`,
				"TaskBoardFileManager.ts/removeBoardFromRegistry",
			);
		}
	}

	/**
	 * Check if a .taskboard file exists for the given .taskboard file path.
	 * @param filePath - The path to the .taskboard file
	 * @returns boolean - True if file exists, false otherwise
	 */
	async boardFileExists(filePath: string): Promise<boolean> {
		try {
			return await this.app.vault.adapter.exists(filePath);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				210,
				`Error checking if file exists ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/addNewBoardToRegistry",
			);
			return false;
		}
	}

	/**
	 * Validates that all board files fromt the registry are also present on the disk.
	 * Clear the entries whose files are no longer present on the disk.
	 * This function basically keeps the registry valid, so we dont face issues during runtime.
	 * This function should run during plugin load time, that is when Obsidian opens.
	 *
	 * @returns void once the function has finished with its operations.
	 */
	async validateBoardFiles(): Promise<void> {
		let updatedTaskBoardFilesRegistry: taskBoardFilesRegistryType =
			this.plugin.settings.data.taskBoardFilesRegistry || {};
		let flag = false;

		// Iterate through registry entries and check file existence
		for (const [boardId, entry] of Object.entries(
			updatedTaskBoardFilesRegistry,
		)) {
			try {
				const exists = await this.boardFileExists(entry.filePath);

				if (!exists) {
					// Remove the orphaned entry from the registry
					delete updatedTaskBoardFilesRegistry[boardId];
					flag = true;
				}
			} catch (error) {
				bugReporterManagerInsatance.addToLogs(
					212,
					`Error validating board files from the registry: ${String(error)}`,
					"TaskBoardFileManager.ts/validateBoardFiles",
				);
			}
		}

		if (flag) {
			// Update settings with cleaned registry
			this.plugin.settings.data.taskBoardFilesRegistry =
				updatedTaskBoardFilesRegistry;
			await this.plugin.saveSettings(this.plugin.settings);
			this.taskBoardFilesRegistry = updatedTaskBoardFilesRegistry;
		}
	}

	// --------------------------------------------------------------------
	// 				ALL EVENT HANDLING FUNCTIONS
	// --------------------------------------------------------------------

	/**
	 * Create a new .taskboard file with initial board configuration
	 * @param filePath - The path where the new .taskboard file should be created
	 * @param boardData - The initial board configuration
	 * @returns boolean - True if the file is created successfully. False if the file already
	 * exists or there was some error while creating the board file.
	 */
	async createNewBoardFile(
		filePath: string,
		boardData: Board,
	): Promise<boolean> {
		try {
			// Check if file already exists
			const exists = await this.boardFileExists(filePath);
			if (exists) {
				new Notice(
					`Task Board : The board file already exists at the path : ${normalizePath(filePath)}`,
				);
				return true;
			}

			const normalizedFilePath = normalizePath(filePath);

			const parts = normalizedFilePath.split("/");
			parts.pop();
			const folderPath = parts.join("/");
			if (!(await this.plugin.app.vault.adapter.exists(folderPath))) {
				await this.plugin.app.vault.createFolder(folderPath);
			}

			// Cache the board data in memory using file path as key
			this.recentBoardsData[filePath] = boardData;
			// Update the registry to move this board on top
			void this.addNewBoardToRegistry(boardData.id, filePath, boardData);

			return await this.saveBoardToDisk(filePath, boardData);
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				211,
				`Error creating new board file ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/createNewBoardFile",
			);
			return false;
		}
	}

	/**
	 * Delete a .taskboard file
	 * @param filePath The path to the .taskboard file
	 * @returns True if deleted successfully, false otherwise
	 */
	async deleteBoardFile(filePath: string): Promise<boolean> {
		try {
			const file = this.app.vault.getAbstractFileByPath(filePath);
			if (!file || !(file instanceof TFile)) {
				throw new Error(`Cannot find file to delete.`);
			}

			// Remove from the fileRegistry and the recentBoardsCache

			await this.app.fileManager.trashFile(file);
			return true;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				195,
				`Error deleting board file ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardFromDisk",
			);
			return false;
		}
	}

	/**
	 * After user has deleted a .taskboard file from Obsidian,
	 * this function removes the file from registry as well as from the cache.
	 *
	 * Also, it will try to find if the board is already opened inside Obsidian
	 * and will attempt to close it. Else it will show a message to the user to close
	 * the tab.
	 * @param filePath The full path of the file which user deleted.
	 */
	async onBoardFileDelete(filePath: string) {
		try {
			// Get the boardId from the file path
			const boardId = this.getBoardIdhUsingBoardFilepath(filePath);

			// Remove from registry and cache
			await this.removeBoardFromRegistry(boardId, filePath);
			delete this.recentBoardsData[filePath];

			// Try to find and close the leaf if it's currently open
			const leaves =
				this.app.workspace.getLeavesOfType(VIEW_TYPE_TASKBOARD);
			const leafToClose = leaves.find(
				(leaf) => leaf.taskboardFilePath === filePath,
			);

			if (leafToClose) {
				leafToClose.detach();
			} else {
				new Notice(
					`Task Board: The board file "${normalizePath(filePath)}" has been deleted. Please close the corresponding tab if it's still open.`,
					0,
				);
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				215,
				`Error handling board file deletion for ${filePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/onBoardFileDelete",
			);
		}
	}

	/**
	 * After user has renamed or moved a .taskboard file from Obsidian,
	 * this function will update the filePath for the same in registry as well as in cache.
	 *
	 * Also, it will attempt to close the board file if its already in opened state. Else,
	 * it will show a notice to user to re-open the file again.
	 * @param newFilePath The full path of the file after it has been renamed/moved.
	 * @param oldFilePath The full path of the file before it was renamed/moved.
	 */
	async onBoardFileRenamed(newFilePath: string, oldFilePath: string) {
		try {
			// Get the boardId using the old file path
			const boardId = this.getBoardIdhUsingBoardFilepath(oldFilePath);
			if (!boardId) {
				throw new Error(`Board ID not found for file: ${oldFilePath}`);
			}

			// Get the board data from cache
			const boardData = this.recentBoardsData[oldFilePath];

			// Remove old entry from cache
			delete this.recentBoardsData[oldFilePath];

			// Add new entry to cache with new path
			if (boardData) {
				this.recentBoardsData[newFilePath] = boardData;
			}

			// Update registry with new file path
			await this.removeBoardFromRegistry(boardId, oldFilePath);
			await this.addNewBoardToRegistry(boardId, newFilePath, boardData);

			// Try to find and close the leaf if it's currently open
			const leaves =
				this.app.workspace.getLeavesOfType(VIEW_TYPE_TASKBOARD);
			const leafToClose = leaves.find(
				(leaf) => leaf.taskboardFilePath === oldFilePath,
			);

			if (leafToClose) {
				leafToClose.detach();
			} else {
				new Notice(
					`Task Board: The board file has been moved/renamed to "${normalizePath(newFilePath)}". Please re-open the file to continue.`,
					0,
				);
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				216,
				`Error handling board file rename for ${oldFilePath} to ${newFilePath}: ${String(error)}`,
				"TaskBoardFileManager.ts/onBoardFileRenamed",
			);
		}
	}

	// --------------------------------------------------------------------
	// 					ALL GET FUNCTIONS
	// --------------------------------------------------------------------

	/**
	 * Get all .taskboard files from the vault and creates a list of their paths.
	 *
	 * @returns Array of .taskboard file paths
	 */
	getAllTaskboardFilePaths(): string[] {
		try {
			const allFiles = this.app.vault.getAllLoadedFiles();
			const taskboardFiles = allFiles
				.filter(
					(file) =>
						file instanceof TFile &&
						file.extension === TASKBOARD_FILE_EXTENSION,
				)
				.map((file) => file.path);

			// console.log(
			// 	`Found ${taskboardFiles.length} .taskboard files:`,
			// 	taskboardFiles,
			// );
			return taskboardFiles;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				214,
				`Error getting all .taskboard files: ${String(error)}`,
				"TaskBoardFileManager.ts/addNewBoardToRegistry",
			);
			return [];
		}
	}

	/**
	 * Scans all .taskboard files in the vault, loads their data, and adds them to the registry and cache.
	 * This can be called by the user through the 'Vault scanner'.
	 * @returns Array of file paths that were scanned and loaded successfully
	 */
	async scanAllTaskBoardFiles(): Promise<string[]> {
		const allFilePaths = this.getAllTaskboardFilePaths();

		if (allFilePaths.length < 1) return [];

		let newTaskBoardFilesRegistry: taskBoardFilesRegistryType = {};

		for (const filepath of allFilePaths) {
			const boardData = await this.loadBoardFromDisk(filepath);

			if (boardData) {
				// Add board to registry and cache it in memory
				newTaskBoardFilesRegistry[boardData.id] = {
					boardId: boardData.id,
					filePath: filepath,
					boardName: boardData.name,
					boardDescription: boardData.description ?? "",
					icon: boardData.icon,
					iconColor: boardData.iconColor,
				};
			}
		}

		if (Object.keys(newTaskBoardFilesRegistry).length > 0) {
			this.plugin.settings.data.taskBoardFilesRegistry =
				newTaskBoardFilesRegistry;
			void this.plugin.saveSettings();
			this.taskBoardFilesRegistry = newTaskBoardFilesRegistry;
		}

		return allFilePaths;
	}

	/**
	 * @todo - Need to improve the logic.
	 *
	 * Fetches the first entry from the taskBoardFilesRegistry.
	 * Attempts to first get the board data if present in the cache.
	 * Otherwise, load the board from disk.
	 *
	 * @returns The last opened board data. undefined if there is any error.
	 */
	async getLastOpenedBoard(): Promise<Board | undefined> {
		try {
			// Get the first entry from the registry (regardless of key name)
			// Filter out old numeric index entries and get the first valid boardId entry
			// const registryEntries = Object.entries(taskBoardFilesRegistry)
			// 	.filter(([key]) => isNaN(Number(key))) // Filter out numeric string keys
			// 	.slice(0, 1); // Get the first entry

			// if (registryEntries.length === 0) {
			// 	throw `No board entries found in the registry.`;
			// 	return undefined;
			// }

			const firstItemFromRegistry = Object.values(
				this.taskBoardFilesRegistry,
			)[0];

			if (!firstItemFromRegistry?.filePath) {
				throw new Error(
					`First registry entry does not have a valid filePath.`,
				);
			}

			let boardData: Board | undefined;

			if (this.recentBoardsData[firstItemFromRegistry.filePath]) {
				boardData =
					this.recentBoardsData[firstItemFromRegistry.filePath];
			}

			if (!boardData) {
				boardData = await this.loadBoardUsingPath(
					firstItemFromRegistry.filePath,
				);
			}

			if (boardData) {
				return boardData;
			}
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				215,
				`Error loading the last opened board: ${String(error)}`,
				"TaskBoardFileManager.ts/addNewBoardToRegistry",
			);
			return undefined;
		}
	}

	/**
	 * Get the file path of a board from the registry based on its boardId
	 * @param boardId - The ID of the board
	 * @returns The file path of the board, or null if not found
	 */
	getBoardFilepathUsingBoardId(boardId: string): string | null {
		const entry = Object.values(this.taskBoardFilesRegistry).find(
			(e) => e.boardId === boardId,
		);
		return entry ? entry.filePath : null;
	}

	/**
	 * Get the boardId of a board from the registry based on its file-path
	 * @param filePath - The ID of the board
	 * @returns The bordId of the board, or null if not found
	 */
	getBoardIdhUsingBoardFilepath(filePath: string): string | null {
		const entry = Object.values(this.taskBoardFilesRegistry).find(
			(e) => e.filePath === filePath,
		);
		return entry ? entry.boardId : null;
	}

	/**
	 * Returns all the boards data cached in memory as a list of boards.
	 * The order doesnt mean anything.
	 * @returns Object of all board configurations as a list (Board[]).
	 */
	async getAllRecentBoardsCache(): Promise<Board[]> {
		const allBoardsData = Object.values(this.recentBoardsData);
		return allBoardsData;
	}

	/**
	 * Clear the cached board data
	 */
	clearRecentBoardsCache(): void {
		this.recentBoardsData = {};
	}

	// --------------------------------------------------------------------
	// BELOW ARE ALL THE MIGRATION FUNCTIONS
	// --------------------------------------------------------------------

	/**
	 * Example Migration function...
	 * Migration for the following properties :
	 * - Board.pluginVersion has been deprecated
	 * - Board.revision has been added
	 *
	 * @Date - 2026-04-27
	 */
	runMigrationForRevision_0(oldBoardData: Board): Board {
		if (oldBoardData.revision < CURRENT_REVISION) {
			let newBoardData = { ...oldBoardData };
			if (oldBoardData?.pluginVersion) {
				delete newBoardData.pluginVersion;
			}

			if (!oldBoardData?.revision) {
				newBoardData["revision"] = CURRENT_REVISION;
			}

			return newBoardData;
		}

		return oldBoardData;
	}

	/**
	 * @deprecated - This was used during the development time.
	 *
	 * Migration for the following properties :
	 * - Board.pluginVersion has been deprecated
	 * - Board.revision has been added
	 *
	 * @todo - Remove this migration while releasing the first beta version itself.
	 * Also, assign the {@link CURRENT_REVISION} to 0.
	 */
	runMigrationForRevision_1(oldBoardData: Board): Board {
		let newBoardData = { ...oldBoardData };
		if (oldBoardData?.pluginVersion) {
			delete newBoardData.pluginVersion;
		}

		if (!oldBoardData?.revision) {
			newBoardData["revision"] = CURRENT_REVISION;
		}

		return newBoardData;
	}

	/**
	 * Migration for the following properties :
	 * - Board.lastViewId => Deprecated
	 * - Board.lastViewIndex => We have replaced lastViewId with lastViewIndex
	 * - Board.views[].viewIndex => Added to find the view index faster without any extra calculations
	 *
	 * @todo - Remove this migration while releasing the first beta version itself.
	 * Also, assign the {@link CURRENT_REVISION} to 0.
	 */
	runMigrationForRevision_2(oldBoardData: Board): Board {
		let newBoardData = { ...oldBoardData };
		if (oldBoardData?.lastViewId) {
			delete newBoardData.lastViewId;
		}

		if (!oldBoardData?.lastViewIndex) {
			newBoardData["lastViewIndex"] = 0;
		}

		if (!oldBoardData.id.startsWith("board"))
			newBoardData.id = generateRandomStringId("board");

		newBoardData.views = newBoardData.views.map((view, index) => ({
			...view,
			viewIndex: index,
		}));

		return newBoardData;
	}

	/**
	 * Migration for the following properties :
	 * - Board.boardFilters
	 *
	 * @todo - Remove this migration while releasing the first beta version itself.
	 * Also, assign the {@link CURRENT_REVISION} to 0.
	 */
	runMigrationForRevision_3(oldBoardData: Board): Board {
		let newBoardData = { ...oldBoardData };

		if (!oldBoardData?.boardFilters) {
			newBoardData["boardFilters"] = {
				filters: [],
				rootCondition: "all",
			};
		}

		return newBoardData;
	}

	/**
	 * Migration for view-level and column-level filters:
	 * - Ensures every view has `viewFilters` (AdvancedFilter)
	 * - Ensures every column has `columnFilters` (AdvancedFilter)
	 * - Converts deprecated `viewFilter` (RootFilterState) to `viewFilters` (AdvancedFilter)
	 * - Converts deprecated column `filters` (Filter) to `columnFilters` (AdvancedFilter)
	 *
	 * This migration is needed because revision 3 only added `boardFilters` but didn't
	 * initialize view-level and column-level filter structures, causing filter data
	 * from older boards to be lost.
	 */
	runMigrationForRevision_4(oldBoardData: Board): Board {
		const parsedData: unknown = JSON.parse(JSON.stringify(oldBoardData)); // Deep clone to avoid mutations=
		let newBoardData = parsedData as Board;

		// Ensure views array exists; initialize empty if missing
		if (!newBoardData.views || !Array.isArray(newBoardData.views)) {
			newBoardData.views = [];
		}

		// Process each view
		if (newBoardData?.views && Array.isArray(newBoardData.views)) {
			newBoardData.views = newBoardData.views.map(
				(view: TaskBoardViewType) => {
					// Initialize viewFilters if missing
					if (!view.viewFilters) {
						// If deprecated viewFilter exists, convert it to AdvancedFilter
						if (view.viewFilter && view.viewFilter.filterGroups) {
							const deprecatedViewFilter = view.viewFilter;
							view.viewFilters = {
								filters: [
									{
										id: generateRandomStringId("filter"),
										name: "Migrated Filter",
										status: true, // Enable the migrated filter
										description:
											"Auto-migrated from legacy viewFilter",
										rootCondition:
											deprecatedViewFilter.rootCondition ||
											"all",
										filterGroups:
											deprecatedViewFilter.filterGroups ||
											[],
									},
								],
								rootCondition:
									deprecatedViewFilter.rootCondition || "all",
							};
						} else {
							// No deprecated filter, create empty AdvancedFilter
							view.viewFilters = {
								filters: [],
								rootCondition: "all",
							};
						}
					}

					// Process kanban view columns
					if (
						view.kanbanView &&
						Array.isArray(view.kanbanView.columns)
					) {
						view.kanbanView.columns = view.kanbanView.columns.map(
							(column: ColumnData) => {
								// Initialize columnFilters if missing
								if (!column.columnFilters) {
									// If deprecated filters (single Filter) exists, convert it to AdvancedFilter
									if (
										column.filters &&
										column.filters.filterGroups
									) {
										const deprecatedFilter = column.filters;
										column.columnFilters = {
											filters: [deprecatedFilter], // Wrap the single filter in an array
											rootCondition:
												deprecatedFilter.rootCondition ||
												"all",
										};
									} else {
										// No deprecated filter, create empty AdvancedFilter
										column.columnFilters = {
											filters: [],
											rootCondition: "all",
										};
									}
								}
								return column;
							},
						);
					}

					return view;
				},
			);
		}

		return newBoardData;
	}

	/**
	 * This function will be used to run a migration check whenever any board is loaded.
	 * Based on the revision property in the board data, we can decide if we need to
	 * run any migration steps to update the board data structure to be compatible with the
	 * current plugin version.
	 * This is important to ensure that users can still load their existing boards even
	 * after we release updates that may change the board data structure.
	 *
	 * First will check if the boardData.revision is different from the currentRevisionNumber.
	 * If they are different, it means the board data was last saved with an older version of the
	 * plugin, and we may need to run migrations.
	 * Then based on the revision in the board data, we can determine which migration steps
	 * to run to update the board data structure to be compatible with the current plugin version.
	 * After running the necessary migrations, we should also update the revision in the board
	 * data to the currentRevisionNumber, so that we don't run the same migrations again in the future.
	 * Finally, we save the migrated board data back to disk and return the updated board data object.
	 *
	 * @param boardData - The old board data to check if it needs migrations
	 *
	 * @returns - The migrated board data that is compatible with the current plugin version. If no migration was needed, it returns the original board data.
	 */
	applyMigrationIfNeeded(boardData: Board, filePath: string): Board {
		try {
			let updatedBoardData = boardData;
			if (updatedBoardData.revision === CURRENT_REVISION) {
				//Board data plugin version matches current plugin version. No migration needed.
				return updatedBoardData;
			}

			// Here we will keep each migration function sequentially.
			// When the migration function gets older than 6 months, it will be removed.

			// boardData = this.runMigrationForRevision_1(boardData);

			updatedBoardData = this.runMigrationForRevision_2(updatedBoardData);

			updatedBoardData = this.runMigrationForRevision_3(updatedBoardData);

			updatedBoardData = this.runMigrationForRevision_4(updatedBoardData);

			// After applying necessary migrations, update the revision in the board data
			updatedBoardData.revision = CURRENT_REVISION;

			void this.saveBoard(updatedBoardData, filePath);

			return updatedBoardData;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				213,
				`Error applying migration to board data: ${String(error)}`,
				"TaskBoardFileManager.ts/applyMigrationIfNeeded",
			);
			return boardData; // Return original data if migration fails to prevent data loss
		}
	}

	// --------------------------------------------------------------------
	// BELOW ARE SOME ONE TIME USE FUNCTIONS USED DURING PLUGIN INSTALLATION
	// --------------------------------------------------------------------

	// --------------------------------------------------------------------
	// DEPRECATED FUNCTIONS
	// --------------------------------------------------------------------

	/**
	 * @deprecated - Use getBoardFilepathFromRegistry instead.
	 *
	 * Get the index of a board from the registry based on its boardId
	 * @param boardId - The ID of the board
	 * @returns The index of the board in the registry, or null if not found
	 */
	getBoardIndexFromRegistry(boardId: string): number {
		console.warn(
			"getBoardIndexFromRegistry is deprecated. Use getBoardFilepathFromRegistry instead.",
		);
		// const index = Object.values(taskBoardFilesRegistry).findIndex(
		// 	(entry) => entry.boardId === boardId,
		// );

		const allBoardIDs = Object.keys(this.taskBoardFilesRegistry);
		const index = allBoardIDs.indexOf(boardId);
		return index >= 0 ? index : -1;
	}

	/**
	 * @deprecated This function is deprecated. Use loadBoardUsingID instead.
	 *
	 * Loads the specific board data from the memory cache (recentBoardsData),
	 * Based on the boardIndex passed. This method relies on board indexing which
	 * is being phased out in favor of ID-based lookup.
	 * @param boardIndex - The index of the board to load
	 * @returns The board configuration object, or null if file cannot be loaded
	 */
	async loadBoardUsingIndex(boardIndex: number): Promise<Board | null> {
		console.warn(
			"loadBoardUsingIndex is deprecated. Use loadBoardUsingID instead.",
		);
		try {
			const boardsArray = Object.values(this.recentBoardsData);

			// Validate board index
			if (boardIndex < 0 || boardIndex > boardsArray.length - 1) {
				throw new Error(
					`Invalid board index: ${boardIndex}. Available boards: ${boardsArray.length}`,
				);
			}

			return boardsArray[boardIndex] || null;
		} catch (error) {
			bugReporterManagerInsatance.addToLogs(
				216,
				`Error loading board at index ${boardIndex}: ${String(error)}`,
				"TaskBoardFileManager.ts/loadBoardUsingIndex",
			);
			return null;
		}
	}

	/**
	 * @deprecated This function is deprecated. Use saveBoard(updatedBoardData) instead.
	 *
	 * Save board configuration to disk by board index passed
	 * If no boardIndex has been passed, it will update currentBoard data
	 * Also updates the cached board data in memory
	 * @param updatedBoardData - The updated board configuration object
	 * @param boardIndex - (Optional) The index of the board to save
	 * @returns boolean - True if saved successfully, false otherwise
	 */
	async saveBoardUsingIndex(
		updatedBoardData: Board,
		boardIndex?: number,
	): Promise<boolean> {
		console.warn(
			"saveBoardDeprecated is deprecated. Use saveBoard(updatedBoardData) instead.",
		);
		try {
			if (!boardIndex && boardIndex !== 0) {
				console.error(`No board index provided`);
				return false;
			}

			const registryEntries = Object.entries(this.taskBoardFilesRegistry);
			if (boardIndex < 0 || boardIndex >= registryEntries.length) {
				console.error(
					`Invalid board index: ${boardIndex}. Available boards: ${registryEntries.length}`,
				);
				return false;
			}

			const [, registryEntry] = registryEntries[boardIndex];
			if (
				!registryEntry.filePath ||
				registryEntry.filePath.trim() === ""
			) {
				console.error(
					`No board file path configured for index: ${boardIndex}`,
				);
				return false;
			}

			// Save board to file
			const success = await this.saveBoardToDisk(
				registryEntry.filePath,
				updatedBoardData,
			);

			if (success) {
				this.recentBoardsData[registryEntry.filePath] =
					updatedBoardData;

				// console.log(
				// 	`Saved board "${updatedBoardData.name}" to: ${registryEntry.filePath}`,
				// );
			}

			return success;
		} catch (error) {
			console.error(`Error saving board:`, error);
			return false;
		}
	}

	/**
	 * @deprecated This method is deprecated. Use getBoardData(boardId) instead. We should no longer manage boards based on their boardIndex.
	 *
	 * Returns the board data that was last active/used by user.
	 * @returns The cached board data, or null if no board has been loaded
	 */
	async getCurrentBoardData(): Promise<Board | null> {
		console.warn(
			"getCurrentBoardData is deprecated. Use getBoardData(boardId) instead.",
		);
		const boards = Object.values(this.recentBoardsData);
		return boards.length > 0 ? boards[0] : null;
	}

	/**
	 * @deprecated This method is deprecated. currentBoardIndex is no longer used. We should no longer manage boards based on their boardIndex.
	 *
	 * Get the index of the last used board as per the saved files registry
	 * @returns The index of the currently loaded board, or null if no board has been loaded
	 */
	getCurrentBoardIndex(): number | null {
		console.warn(
			"getCurrentBoardIndex is deprecated. Index-based lookup is no longer supported.",
		);
		return null;
	}

	/**
	 * @deprecated - Found a better approach provide by Obsidian APIs itself for set and get viewState.
	 * Dont use this functions, as I am not storing the mapping inside localStorage, hence these funcs
	 * will not work.
	 *
	 * Store the mapping between a leaf ID and file path in localStorage
	 * This allows us to restore the correct board when a leaf tab is reopened
	 * @param leafID - The ID of the Obsidian leaf (tab)
	 * @param filePath - The path to the .taskboard file
	 */
	async setFilepathToLeafID(leafID: string, filePath: string): Promise<void> {
		try {
			if (!leafID) {
				console.error(
					"Cannot set filepath to leaf ID: leafID is empty",
				);
				return;
			}

			if (!filePath || filePath.trim() === "") {
				console.error(
					"Cannot set filepath to leaf ID: filePath is empty",
				);
				return;
			}
			let oldMappingData: leafIdFilePathMapType =
				this.leafIdFilePathMapping;
			// if (oldMappingData[leafID]) delete oldMappingData[leafID];

			oldMappingData = {
				[leafID]: filePath,
				...oldMappingData,
			};

			// const key = `taskboard-leaf-${leafID}`;
			this.app.saveLocalStorage(
				LEAFID_FILEPATH_MAPPING_KEY,
				JSON.stringify(oldMappingData),
			);
			// console.log(
			// 	`Stored filepath mapping: leaf ${leafID} -> ${filePath}`,
			// );
		} catch (error) {
			console.error(
				`Error storing filepath mapping for leaf ${leafID}:`,
				error,
			);
		}
	}

	/**
	 * @deprecated - Found a better approach provide by Obsidian APIs itself for set and get viewState.
	 * Dont use this functions, as I am not storing the mapping inside localStorage, hence these funcs
	 * will not work.
	 *
	 * Retrieve the file path associated with a leaf ID from localStorage
	 * @param leafID - The ID of the Obsidian leaf (tab)
	 * @returns
	 * string - The stored file path if found for the particular leafID
	 *
	 * undefined - If there was some error encountered
	 */
	async getFilepathFromLeafID(leafID: string): Promise<string | undefined> {
		try {
			if (!leafID) {
				console.error(
					"Cannot get filepath from leaf ID: leafID is empty",
				);
				return undefined;
			}

			const leafFilepath = this.leafIdFilePathMapping[leafID];
			if (leafFilepath) {
				return leafFilepath;
			} else {
				console.warn(`No filepath mapping found for leaf ${leafID}`);
				return undefined;
			}
		} catch (error) {
			console.error(
				`Error retrieving filepath mapping for leaf ${leafID}:`,
				error,
			);
			return undefined;
		}
	}

	/**
	 * @deprecated - We will going to create only a single template board file using the {@link createNewBoardFile} function.
	 * Hence no need of this function anymore.
	 *
	 * Create default board files that are configured in settings but don't exist yet
	 * This is called during plugin initialization
	 * @param defaultBoards - The default board configurations to create
	 * @returns number - Count of files created
	 */
	async createMissingDefaultBoardFiles(
		defaultBoards: Board[],
	): Promise<number> {
		let createdCount = 0;

		const registryEntries = Object.entries(this.taskBoardFilesRegistry);
		for (let i = 0; i < registryEntries.length; i++) {
			const [, registryEntry] = registryEntries[i];
			const exists = await this.boardFileExists(registryEntry.filePath);

			if (!exists && i < defaultBoards.length) {
				const created = await this.createNewBoardFile(
					registryEntry.filePath,
					defaultBoards[i],
				);
				if (created) {
					createdCount++;
					new Notice(
						`Created default board file: ${registryEntry.filePath} : ${defaultBoards[i].name}`,
					);
				}
			}
		}

		return createdCount;
	}

	/**
	 * @deprecated - This is a very bad design to load all the boards.
	 * A new approach has been adopted to have multiple views, instead of loading
	 * all the boards. Refer this {@link https://github.com/tu2-atmanand/Task-Board/issues/723}
	 *
	 * Loads all the boards data from disk,
	 * as per the file paths stored in the task board file path registry saved in the global settings.
	 * @returns All boards data as an object keyed by file path or an empty object if failed to load the boards.
	 */
	async loadAllBoards(): Promise<recentBoardsDataType | undefined> {
		try {
			let loadedBoardsData: recentBoardsDataType = {};

			for (const [, registryEntry] of Object.entries(
				this.taskBoardFilesRegistry,
			)) {
				if (
					!registryEntry.filePath ||
					registryEntry.filePath.trim() === ""
				) {
					console.error(
						`No board file path configured for registry entry`,
					);
					continue;
				}

				// Load board from file
				const boardData = await this.loadBoardFromDisk(
					registryEntry.filePath,
				);

				if (boardData) {
					// Cache the board data in memory using file path as key
					loadedBoardsData[registryEntry.filePath] = boardData;
				} else {
					console.warn(
						`Error loading board data from file: ${registryEntry.filePath}`,
					);
				}
			}

			this.recentBoardsData = loadedBoardsData;
			return loadedBoardsData;
		} catch (error) {
			console.error(`Error loading all boards:`, error);
			return;
		}
	}
}
