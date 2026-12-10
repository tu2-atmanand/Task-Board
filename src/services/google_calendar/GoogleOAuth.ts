import { Platform, requestUrl, type App } from "obsidian";

export type GoogleMode = "events" | "two-way";
export type Credentials = { clientId: string; clientSecret: string };

type Connection = {
	mode: GoogleMode;
	tokens: { access: string; refresh: string; expires: number };
};

declare const TASK_BOARD_GOOGLE_OAUTH_CLIENT_ID: string;
declare const TASK_BOARD_GOOGLE_OAUTH_CLIENT_SECRET: string;

const credentialsKey = "task-board-google-calendar-client";
const connectionKey = "task-board-google-calendar-connection";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const scopes = [
	"https://www.googleapis.com/auth/calendar.calendarlist.readonly",
	"https://www.googleapis.com/auth/calendar.events",
];

export class GoogleCalendarError extends Error {
	constructor(message: string, readonly status = 0) { super(message); }
}

type OAuthCode = "invalid_client" | "unauthorized_client" | "invalid_grant" | "invalid_scope"
	| "invalid_request" | "unsupported_grant_type" | "access_denied" | "server_error" | "temporarily_unavailable" | "unknown";

// Log only fixed stages and safe metadata. Never pass a URL, payload, or caught error.
export function googleConnectionLog(stage: string, details?: {
	mode?: GoogleMode; status?: number; grant?: "authorization_code" | "refresh_token"; code?: OAuthCode; calendars?: number;
}) {
	if (details) console.info(`[Task Board] [Google Calendar] ${stage}`, details);
	else console.info(`[Task Board] [Google Calendar] ${stage}`);
}

function oauthCode(value: unknown): OAuthCode {
	switch (value) {
		case "invalid_client": case "unauthorized_client": case "invalid_grant": case "invalid_scope":
		case "invalid_request": case "unsupported_grant_type": case "access_denied":
		case "server_error": case "temporarily_unavailable": return value;
		default: return "unknown";
	}
}

export function clientIdInSecret(credentials?: Credentials | null): boolean {
	return typeof credentials?.clientSecret === "string" && !!credentials.clientSecret &&
		(credentials.clientSecret === credentials.clientId ||
		credentials.clientSecret.toLowerCase().endsWith(".apps.googleusercontent.com"));
}

const clientIdInSecretMessage = "The Client secret field contains a client ID. Enter the client secret from the same Desktop app in Google Cloud.";

function loadSecret<T>(app: App, key: string): T | null {
	try { return JSON.parse(app.secretStorage.getSecret(key) ?? "null") as T | null; }
	catch { return null; }
}

async function tokenRequest(
	grant: "authorization_code" | "refresh_token",
	fields: Record<string, string>,
	previousRefresh?: string,
): Promise<Connection["tokens"]> {
	googleConnectionLog("Requesting tokens from Google.", { grant });
	let response: Awaited<ReturnType<typeof requestUrl>>;
	try {
		response = await requestUrl({
			url: tokenEndpoint, method: "POST", contentType: "application/x-www-form-urlencoded",
			body: new URLSearchParams({ ...fields, grant_type: grant }).toString(), throw: false,
		});
	} catch {
		googleConnectionLog("Couldn't reach the Google token endpoint.", { grant });
		throw new GoogleCalendarError("Couldn't reach Google to finish sign-in. Check your connection and try again.");
	}
	let result: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: unknown } | null;
	try { result = response.json as typeof result; }
	catch {
		googleConnectionLog("Google's token response wasn't JSON.", { grant, status: response.status });
		throw new GoogleCalendarError("Google returned an unreadable sign-in response. Try again.", response.status);
	}
	const access = result?.access_token;
	const expires = result?.expires_in;
	if (response.status !== 200 || typeof access !== "string" || !access ||
		typeof expires !== "number" || !Number.isFinite(expires) || expires <= 0) {
		const code = oauthCode(result?.error);
		googleConnectionLog("Google rejected the token request or returned no usable access token.", { grant, status: response.status, code });
		if (code === "invalid_client" || code === "unauthorized_client") {
			throw new GoogleCalendarError("Google rejected the OAuth client. Verify that the client ID and secret belong to the same Desktop app.", 401);
		}
		if (code === "invalid_grant") {
			throw new GoogleCalendarError(grant === "refresh_token"
				? "Google authorization has expired. Disconnect and reconnect."
				: "Google didn't accept the authorization code. Start a new sign-in and try again.", 401);
		}
		throw new GoogleCalendarError("Google couldn't authorize Calendar access. Try signing in again.", response.status);
	}
	const grantedScopes = result?.scope;
	if (typeof grantedScopes === "string" && !scopes.every(scope => grantedScopes.split(" ").includes(scope))) {
		googleConnectionLog("Google didn't grant both Calendar permissions.", { grant });
		throw new GoogleCalendarError("Grant both Calendar permissions in Google's consent screen and try again.");
	}
	const refresh = result?.refresh_token ?? previousRefresh;
	if (typeof refresh !== "string" || !refresh) {
		googleConnectionLog("Google didn't return a refresh token.", { grant });
		throw new GoogleCalendarError("Google didn't grant offline access. Sign in again and grant Calendar permissions.");
	}
	googleConnectionLog("Google token request succeeded.", { grant });
	return { access, refresh, expires: Date.now() + expires * 1000 };
}

async function openSystemBrowser(url: string) {
	try {
		const { shell } = window.require("electron") as { shell?: { openExternal(url: string): Promise<void> } };
		if (shell?.openExternal) {
			await shell.openExternal(url);
			return;
		}
	} catch {
		// Obsidian can also open external links through its window handler.
	}
	window.open(url, "_blank");
}

/** The port is assigned by the OS. The callback accepts only the matching state and path. */
export async function authorizeDesktop(
	credentials: Credentials,
	signal: AbortSignal,
	openBrowser: (url: string) => void | Promise<void> = openSystemBrowser,
	loadModules = () => ({
		http: window.require("node:http") as typeof import("node:http"),
		crypto: window.require("node:crypto") as typeof import("node:crypto"),
	}),
): Promise<Connection["tokens"]> {
	googleConnectionLog("Starting the local OAuth callback listener.");
	const { http: { createServer }, crypto: { randomBytes, createHash } } = loadModules();
	signal.throwIfAborted();
	const verifier = randomBytes(32).toString("base64url");
	const state = randomBytes(32).toString("base64url");
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
		let redirectUri = "";
		const server = createServer((request, response) => {
			let url: URL;
			try { url = new URL(request.url ?? "/", "http://127.0.0.1"); }
			catch { response.writeHead(400, { Connection: "close" }).end(); return; }
			const code = url.searchParams.get("code");
			if (request.method !== "GET" || url.pathname !== "/oauth/callback") {
				response.writeHead(404, { Connection: "close" }).end();
				return;
			}
			if (url.searchParams.get("state") !== state) {
				googleConnectionLog("Ignored an OAuth callback that didn't match the current sign-in attempt.");
				response.writeHead(404, { Connection: "close" }).end();
				return;
			}
			if (code) googleConnectionLog("Google authorization code received; token exchange still pending.");
			else googleConnectionLog("Google returned without an authorization code.", { code: oauthCode(url.searchParams.get("error")) });
			response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", Connection: "close" })
				.end(code ? "Authorization code received. Return to Obsidian to finish connecting." : "Google authorization was declined. Return to Obsidian.");
			finish(code ? undefined : new GoogleCalendarError("Google authorization was declined."), code ?? undefined);
		});
		const cancel = () => finish(new GoogleCalendarError("Google sign-in was canceled."));
		const timeout = setTimeout(() => {
			googleConnectionLog("Timed out waiting for the OAuth callback.");
			finish(new GoogleCalendarError("Google sign-in timed out. Try again."));
		}, 180_000);
		const finish = (error?: unknown, code?: string) => {
			clearTimeout(timeout);
			signal.removeEventListener("abort", cancel);
			server.close();
			if (error) reject(error);
			else if (code) resolve({ code, redirectUri });
		};
		server.requestTimeout = 10_000;
		server.headersTimeout = 10_000;
		server.once("error", () => {
			googleConnectionLog("The local OAuth callback listener failed.");
			finish(new GoogleCalendarError("Couldn't start the local Google sign-in callback. Try again."));
		});
		signal.addEventListener("abort", cancel, { once: true });
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (!address || typeof address === "string") return finish(new GoogleCalendarError("Could not start the Google sign-in callback."));
			redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;
			const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
			url.search = new URLSearchParams({
				client_id: credentials.clientId, redirect_uri: redirectUri, response_type: "code",
				scope: scopes.join(" "), state, code_challenge: challenge, code_challenge_method: "S256",
				access_type: "offline", prompt: "consent select_account",
			}).toString();
			const browserFailed = () => {
				googleConnectionLog("Couldn't open the browser for Google sign-in.");
				finish(new GoogleCalendarError("Couldn't open the browser for Google sign-in."));
			};
			googleConnectionLog("Callback listener ready. Opening the Google consent screen.");
			try { void Promise.resolve(openBrowser(url.href)).catch(browserFailed); }
			catch { browserFailed(); }
		});
	});
	signal.throwIfAborted();
	return tokenRequest("authorization_code", {
		code, client_id: credentials.clientId, client_secret: credentials.clientSecret,
		redirect_uri: redirectUri, code_verifier: verifier,
	});
}

export class GoogleOAuth {
	private connection: Connection | null;
	private authorization?: AbortController;
	private refreshing?: Promise<string>;
	private closed = false;

	constructor(private readonly app: App) {
		this.connection = loadSecret<Connection>(app, connectionKey);
	}

	get mode() { return this.connection?.mode; }
	get authorizing() { return !!this.authorization; }
	get available() { return Platform.isDesktopApp && !!this.app.secretStorage; }
	get ownCredentials() { return loadSecret<Credentials>(this.app, credentialsKey); }
	get sharedCredentials(): Credentials | null {
		const clientId = typeof TASK_BOARD_GOOGLE_OAUTH_CLIENT_ID === "string" ? TASK_BOARD_GOOGLE_OAUTH_CLIENT_ID : "";
		const clientSecret = typeof TASK_BOARD_GOOGLE_OAUTH_CLIENT_SECRET === "string" ? TASK_BOARD_GOOGLE_OAUTH_CLIENT_SECRET : "";
		return clientId && clientSecret ? { clientId, clientSecret } : null;
	}

	saveCredentials(credentials: Credentials | null) {
		if (!this.available || this.mode === "two-way" || this.authorizing)
			throw new GoogleCalendarError("Disconnect your Google Cloud project before changing its credentials.");
		if (clientIdInSecret(credentials)) {
			googleConnectionLog("Rejected a client ID pasted into the Client secret field.", { mode: "two-way" });
			throw new GoogleCalendarError(clientIdInSecretMessage);
		}
		try { this.app.secretStorage.setSecret(credentialsKey, credentials ? JSON.stringify(credentials) : ""); }
		catch {
			googleConnectionLog("Couldn't write application credentials to Obsidian Secret Storage.", { mode: "two-way" });
			throw new GoogleCalendarError("Couldn't save OAuth credentials in Obsidian Secret Storage.");
		}
		googleConnectionLog(credentials ? "Application credentials saved in Obsidian Secret Storage."
			: "Application credentials cleared from Obsidian Secret Storage.", { mode: "two-way" });
	}

	private credentials(mode: GoogleMode) {
		return mode === "events" ? this.sharedCredentials : this.ownCredentials;
	}

	async connect(mode: GoogleMode) {
		googleConnectionLog("Sign-in requested.", { mode });
		const credentials = this.credentials(mode);
		if (this.closed || !this.available) throw new GoogleCalendarError("Google sign-in is available in Obsidian Desktop.");
		if (this.connection || this.authorizing) throw new GoogleCalendarError("Disconnect the existing Google connection before signing in.");
		if (!credentials?.clientId || !credentials.clientSecret) throw new GoogleCalendarError(
			mode === "events" ? "This build does not include the Task Board Google sign-in client." : "Enter a Desktop app client ID and secret first.",
		);
		if (clientIdInSecret(credentials)) {
			googleConnectionLog("Sign-in stopped: stored Client secret is a client ID.", { mode });
			throw new GoogleCalendarError(clientIdInSecretMessage);
		}
		const controller = new AbortController();
		this.authorization = controller;
		try {
			const tokens = await authorizeDesktop(credentials, controller.signal);
			controller.signal.throwIfAborted();
			this.save({ mode, tokens });
		} catch (error) {
			if (controller.signal.aborted) {
				googleConnectionLog("Sign-in canceled.", { mode });
				return;
			}
			throw error;
		} finally {
			this.authorization = undefined;
		}
	}

	private save(connection: Connection) {
		try { this.app.secretStorage.setSecret(connectionKey, JSON.stringify(connection)); }
		catch {
			googleConnectionLog("Couldn't save the connection in Obsidian Secret Storage.", { mode: connection.mode });
			throw new GoogleCalendarError("Google authorized Calendar access, but Obsidian couldn't save the connection.");
		}
		this.connection = connection;
		googleConnectionLog("Connection saved in Obsidian Secret Storage.", { mode: connection.mode });
	}

	async access(rejectedToken?: string) {
		const connection = this.connection;
		if (this.closed || !this.available || !connection) throw new GoogleCalendarError("Connect Google Calendar first.", 401);
		if (this.refreshing) return this.refreshing;
		if (connection.tokens.expires > Date.now() + 60_000 && rejectedToken !== connection.tokens.access) {
			return connection.tokens.access;
		}
		const credentials = this.credentials(connection.mode);
		if (!credentials) throw new GoogleCalendarError("Google client credentials are unavailable. Disconnect and reconnect.", 401);
		const refresh = tokenRequest("refresh_token", {
			client_id: credentials.clientId, client_secret: credentials.clientSecret,
			refresh_token: connection.tokens.refresh,
		}, connection.tokens.refresh).then(tokens => {
			if (this.closed || this.connection !== connection) throw new GoogleCalendarError("The Google connection changed.");
			this.save({ ...connection, tokens });
			return tokens.access;
		});
		this.refreshing = refresh;
		try { return await refresh; }
		finally { if (this.refreshing === refresh) this.refreshing = undefined; }
	}

	cancel() { this.authorization?.abort(); }

	async disconnect(revoke: boolean) {
		const connection = this.connection;
		this.app.secretStorage.setSecret(connectionKey, "");
		this.connection = null;
		this.refreshing = undefined;
		if (!revoke || !connection) return;
		let status: number;
		try {
			({ status } = await requestUrl({
				url: "https://oauth2.googleapis.com/revoke", method: "POST", contentType: "application/x-www-form-urlencoded",
				body: new URLSearchParams({ token: connection.tokens.refresh }).toString(), throw: false,
			}));
		} catch {
			throw new GoogleCalendarError("Signed out here. To revoke access, remove Task Board in your Google Account.");
		}
		if (status !== 200 && status !== 400) throw new GoogleCalendarError("Signed out here. To revoke access, remove Task Board in your Google Account.");
	}

	dispose() {
		this.closed = true;
		this.cancel();
	}
}
