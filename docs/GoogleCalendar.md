<!-- coderabbit-ai-generated:v1 -->

# Google Calendar in Task Board

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:767bef3fcd5601651a09f77fe0334cf727a9b9c3714396ad453a7bf7c0ff6466 -->

Go to **Settings → Task Board → Features and board views → Calendar → Google Calendar** in Obsidian Desktop. Connect one Google account in one mode at a time.

<!-- /coderabbit-ai-generated:v1 -->

| Mode | What it does |
| --- | --- |
| **Only Google Events** | Sign in with Google using the Task Board OAuth client. See the selected Google calendars in Day, Week, and Month views. Open a card to see its details or change an event on a writable calendar. Vault tasks are not exported. |
| **Two way sync** | Connect using a Desktop app client from your own Google Cloud project. In addition to viewing and editing Google events, link Task Board tasks to Google events. |

Use **Calendars shown** to choose what appears. Click an event card to edit it or open it in Google Calendar. Edits to a recurring Google event apply to the selected occurrence. To create an event, choose **New Google event** in the Calendar view options. Task Board refreshes while Obsidian is open; use **Refresh Google Calendar** in the view options to refresh immediately.

## Connect your own Google Cloud project

1. In [Google Cloud Console](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), create a project and enable the Google Calendar API.
2. Configure the OAuth consent screen. If the app is in testing, add your Google account as a test user. Google may expire test connections after seven days.
3. Create OAuth 2.0 credentials of type **Desktop app**. In Task Board's **Two way sync** settings, enter the client ID and secret under **Application credentials**, then choose **Connect Google Calendar**.
4. Choose a writable **Task event calendar**.

Obsidian Secret Storage holds OAuth credentials and tokens. Calendar events are loaded directly from Google and kept in memory. Disconnect revokes Google access; it does not delete events. After disconnecting, **Forget saved credentials** clears a personal OAuth client's credentials on this device.

## Sync tasks

- Enable **Automatically sync eligible tasks** to export scanned tasks that have the configured universal date plus a valid **Time**. A **Duration** also qualifies when the universal date property is configured as **Date-time**. The setting is off by default. Sync sends the task title and schedule to the selected Google calendar and adds a Task Board ID to a task if needed.
- Choose **Sync to Google Calendar** in a task's context menu to link it manually. A manually linked date-only task without a time becomes an all-day event.
- Linked tasks continue to sync after automatic export is turned off. Local title changes and schedule changes are sent to Google. A compatible schedule edit in Google comes back to the linked task. If both schedules change before a sync, use the task menu to keep the Task Board schedule. Existing links stay on the calendar where they were created.
- Deleting an event leaves the vault task intact and stops that link from exporting again. Removing a task or its date leaves the Google event intact. Task Board exports the active date of a recurring vault task as a single event; it does not mirror the entire vault recurrence series into Google.

## Configure release sign-in

**Only Google Events** needs a Task Board owned [Google OAuth Desktop app client](https://developers.google.com/identity/protocols/oauth2/native-app), with the Calendar API enabled and consent configured for the intended audience. Set `TASK_BOARD_GOOGLE_OAUTH_CLIENT_ID` as a GitHub Actions variable and `TASK_BOARD_GOOGLE_OAUTH_CLIENT_SECRET` as an Actions secret, or supply both as environment variables to `npm run build`. These are installed app credentials: both are bundled in the distributed client and can be inspected by users. Use a dedicated Desktop app client and never supply a server or web application secret.

A build without those values disables shared sign-in. The personal Google Cloud project option remains available. Both modes use Google's desktop loopback OAuth flow with PKCE; Obsidian mobile cannot start either connection.
