/** Preserve the former dropdown choice when loading or importing settings. */
export function migrateReminderSettings(data?: {
	reminderDelivery?: unknown;
	showSystemNotification?: boolean;
}): { reminderDelivery?: boolean; showSystemNotification?: boolean } {
	const delivery = data?.reminderDelivery;
	if (delivery !== "off" && delivery !== "notice" && delivery !== "system") return {};
	return {
		reminderDelivery: delivery !== "off",
		showSystemNotification: data?.showSystemNotification ?? (delivery === "system"),
	};
}
