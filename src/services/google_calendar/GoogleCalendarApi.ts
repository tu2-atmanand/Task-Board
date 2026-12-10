import { requestUrl } from "obsidian";
import { GoogleCalendarError, type GoogleOAuth } from "./GoogleOAuth.js";

export type Boundary = { date?: string; dateTime?: string; timeZone?: string };
export interface GoogleReminderOverride {
	method: "popup" | "email";
	minutes: number;
}

export interface GoogleReminders {
	useDefault: boolean;
	overrides?: GoogleReminderOverride[];
}

export interface GoogleEventFields {
	summary?: string;
	description?: string;
	location?: string;
	reminders?: GoogleReminders;
	start?: Boundary;
	end?: Boundary;
}
export interface GoogleEvent extends GoogleEventFields {
	id: string;
	etag?: string;
	updated?: string;
	htmlLink?: string;
	status?: string;
	recurringEventId?: string;
	recurrence?: string[];
	eventType?: string;
	locked?: boolean;
	organizer?: { self?: boolean };
	extendedProperties?: { private?: Record<string, string> };
}
export interface GoogleCalendar {
	id: string;
	summary: string;
	summaryOverride?: string;
	backgroundColor?: string;
	primary?: boolean;
	timeZone?: string;
	selected?: boolean;
	hidden?: boolean;
	accessRole: "freeBusyReader" | "reader" | "writer" | "owner";
}
export const canWrite = (calendar: GoogleCalendar) => calendar.accessRole === "owner" || calendar.accessRole === "writer";
export const canEditEvent = (calendar: GoogleCalendar, event: GoogleEvent) =>
	canWrite(calendar) && !event.locked && (event.eventType === undefined || event.eventType === "default");

type Page<T> = { items?: T[]; nextPageToken?: string };

export class GoogleCalendarApi {
	constructor(
		private readonly oauth: Pick<GoogleOAuth, "access">,
		private readonly request = requestUrl,
		private readonly baseUrl = "https://www.googleapis.com/calendar/v3",
	) {}

	private async send<T>(path: string, method = "GET", body?: unknown, etag?: string): Promise<T> {
		const send = (token: string) => this.request({
			url: this.baseUrl + path, method,
			headers: { Authorization: `Bearer ${token}`, ...(etag ? { "If-Match": etag } : {}) },
			...(body === undefined ? {} : { contentType: "application/json", body: JSON.stringify(body) }),
			throw: false,
		});
		const token = await this.oauth.access();
		let response = await send(token);
		if (response.status === 401) response = await send(await this.oauth.access(token));
		const { status } = response;
		if (status >= 200 && status < 300) return (status === 204 ? undefined : response.json) as T;
		throw new GoogleCalendarError({
			401: "Google Calendar authorization expired. Disconnect and reconnect.",
			403: "Google denied Calendar access. Check the Calendar API and your account permissions.",
			404: "This Google Calendar or event is no longer available.",
			409: "An event with this Google Calendar ID already exists.",
			410: "This Google Calendar event was deleted.",
			412: "This event changed in Google Calendar. Refresh and try again.",
			429: "Google Calendar is busy. Wait a moment and try again.",
		}[status] ?? `Google Calendar request failed (HTTP ${status}).`, status);
	}

	private async pages<T>(path: string, query: Record<string, string>) {
		const result: T[] = [];
		const seen = new Set<string>();
		let token: string | undefined;
		do {
			if (token) {
				if (seen.has(token)) throw new GoogleCalendarError("Google Calendar returned an invalid page token.");
				seen.add(token);
			}
			const page = await this.send<Page<T>>(`${path}?${new URLSearchParams(token ? { ...query, pageToken: token } : query)}`);
			result.push(...page.items ?? []);
			token = page.nextPageToken;
		} while (token);
		return result;
	}

	listCalendars() {
		return this.pages<GoogleCalendar>("/users/me/calendarList", { minAccessRole: "reader", maxResults: "250" });
	}

	private path(calendarId: string, id?: string) {
		const events = `/calendars/${encodeURIComponent(calendarId)}/events`;
		return id === undefined ? events : `${events}/${encodeURIComponent(id)}`;
	}

	listEvents(calendarId: string, start: Date, end: Date) {
		return this.pages<GoogleEvent>(this.path(calendarId), {
			timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true",
			showDeleted: "false", orderBy: "startTime", maxResults: "250",
		});
	}

	listTaskEvents(calendarId: string, vaultId: string) {
		return this.pages<GoogleEvent>(this.path(calendarId), {
			privateExtendedProperty: `taskBoardVault=${vaultId}`, maxResults: "250",
		});
	}

	listNoteEvents(calendarId: string, noteKey: string) {
		return this.pages<GoogleEvent>(this.path(calendarId), {
			privateExtendedProperty: `taskBoardNote=${noteKey}`, maxResults: "250",
		});
	}

	getEvent(calendarId: string, id: string) {
		return this.send<GoogleEvent>(this.path(calendarId, id));
	}

	createEvent(calendarId: string, fields: GoogleEventFields & {
		id?: string; extendedProperties?: GoogleEvent["extendedProperties"];
	}) {
		return this.send<GoogleEvent>(this.path(calendarId), "POST", fields);
	}

	updateEvent(calendarId: string, event: Pick<GoogleEvent, "id" | "etag">, fields: GoogleEventFields) {
		return this.send<GoogleEvent>(this.path(calendarId, event.id), "PATCH", fields, event.etag);
	}

	deleteEvent(calendarId: string, event: Pick<GoogleEvent, "id" | "etag">) {
		return this.send<void>(this.path(calendarId, event.id), "DELETE", undefined, event.etag);
	}
}
