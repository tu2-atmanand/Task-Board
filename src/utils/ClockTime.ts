export const parseClockTime = (value: string): number | null => {
	const match = value.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
	if (!match) return null;

	let hours = Number(match[1]);
	const minutes = Number(match[2] ?? "0");
	const meridiem = match[3]?.toLowerCase();
	if (minutes > 59) return null;

	if (meridiem) {
		if (hours < 1 || hours > 12) return null;
		hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
	} else if (hours === 24 && minutes === 0) {
		return 24 * 60;
	} else if (hours > 23) {
		return null;
	}

	return hours * 60 + minutes;
};
