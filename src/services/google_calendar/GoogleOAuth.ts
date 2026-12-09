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

function loadSecret<T>(app: App, key: string): T | null {
	try { return JSON.parse(app.secretStorage.getSecret(key) ?? "null") as T | null; }
	catch { return null; }
}

async function tokenRequest(fields: Record<string, string>, previousRefresh?: string): Promise<Connection["tokens"]> {
	const response = await requestUrl({
		url: tokenEndpoint, method: "POST", contentType: "application/x-www-form-urlencoded",
		body: new URLSearchParams(fields).toString(), throw: false,
	});
	const result = response.json as {
		access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string;
	};
	if (response.status !== 200 || !result.access_token || !result.expires_in) {
		const expired = result.error === "invalid_grant" || result.error === "invalid_client";
		throw new GoogleCalendarError(expired
			? "Google authorization has expired or the client credentials changed. Disconnect and reconnect."
			: "Google couldn't authorize Calendar access. Try signing in again.", expired ? 401 : response.status);
	}
	if (result.scope && !scopes.every(scope => result.scope?.split(" ").includes(scope))) {
		throw new GoogleCalendarError("Grant both Calendar permissions in Google's consent screen and try again.");
	}
	const refresh = result.refresh_token ?? previousRefresh;
	if (!refresh) throw new GoogleCalendarError("Google didn't grant offline access. Sign in again and grant Calendar permissions.");
	return { access: result.access_token, refresh, expires: Date.now() + result.expires_in * 1000 };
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
			if (request.method !== "GET" || url.pathname !== "/oauth/callback" || url.searchParams.get("state") !== state) {
				response.writeHead(404, { Connection: "close" }).end();
				return;
			}
			response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", Connection: "close" })
				.end(code ? "Google authorization received. Return to Obsidian." : "Google authorization was declined. Return to Obsidian.");
			finish(code ? undefined : new GoogleCalendarError("Google authorization was declined."), code ?? undefined);
		});
		const cancel = () => finish(new GoogleCalendarError("Google sign-in was canceled."));
		const timeout = setTimeout(() => finish(new GoogleCalendarError("Google sign-in timed out. Try again.")), 180_000);
		const finish = (error?: unknown, code?: string) => {
			clearTimeout(timeout);
			signal.removeEventListener("abort", cancel);
			server.close();
			if (error) reject(error);
			else if (code) resolve({ code, redirectUri });
		};
		server.requestTimeout = 10_000;
		server.headersTimeout = 10_000;
		server.once("error", finish);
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
			const browserFailed = () => finish(new GoogleCalendarError("Couldn't open the browser for Google sign-in."));
			try { void Promise.resolve(openBrowser(url.href)).catch(browserFailed); }
			catch { browserFailed(); }
		});
	});
	signal.throwIfAborted();
	return tokenRequest({
		code, client_id: credentials.clientId, client_secret: credentials.clientSecret,
		grant_type: "authorization_code", redirect_uri: redirectUri, code_verifier: verifier,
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
		this.app.secretStorage.setSecret(credentialsKey, credentials ? JSON.stringify(credentials) : "");
	}

	private credentials(mode: GoogleMode) {
		return mode === "events" ? this.sharedCredentials : this.ownCredentials;
	}

	async connect(mode: GoogleMode) {
		const credentials = this.credentials(mode);
		if (this.closed || !this.available) throw new GoogleCalendarError("Google sign-in is available in Obsidian Desktop.");
		if (this.connection || this.authorizing) throw new GoogleCalendarError("Disconnect the existing Google connection before signing in.");
		if (!credentials?.clientId || !credentials.clientSecret) throw new GoogleCalendarError(
			mode === "events" ? "This build does not include the Task Board Google sign-in client." : "Enter a Desktop app client ID and secret first.",
		);
		const controller = new AbortController();
		this.authorization = controller;
		try {
			const tokens = await authorizeDesktop(credentials, controller.signal);
			controller.signal.throwIfAborted();
			this.save({ mode, tokens });
		} catch (error) {
			if (controller.signal.aborted) return;
			throw error;
		} finally {
			this.authorization = undefined;
		}
	}

	private save(connection: Connection) {
		this.app.secretStorage.setSecret(connectionKey, JSON.stringify(connection));
		this.connection = connection;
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
		const refresh = tokenRequest({
			client_id: credentials.clientId, client_secret: credentials.clientSecret,
			grant_type: "refresh_token", refresh_token: connection.tokens.refresh,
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
