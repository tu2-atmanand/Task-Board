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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:263abcc8f4583b3c7a3cd026315d8840c70dec113c48bcdeaec93347ae704fd9 -->

Use **Calendars shown** to choose what appears. Click an event card to edit it or open it in Google Calendar. Drag a writable event in Day or Week to move it, or drop it on a different date in Month to keep its time and duration. All-day events stay all day. Changes to a recurring Google event apply to the selected occurrence. To create an event, choose **New Google event** in the Calendar view options.

Use **Refresh Google Calendar** in Calendar options or **Refresh now** in Google Calendar settings to reload events. Set **Google Calendar event color** under **Google Calendar → Appearance** to change how cards look in Task Board.

<!-- /coderabbit-ai-generated:v1 -->

## Connect your own Google Cloud project

1. In [Google Cloud Console](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), create a project and enable the Google Calendar API.
2. Configure the OAuth consent screen. If the app is in testing, add your Google account as a test user. Google may expire test connections after seven days.
3. Create OAuth 2.0 credentials of type **Desktop app**. In Task Board's **Two way sync** settings, enter the client ID and secret under **Application credentials**, then choose **Connect Google Calendar**.
4. Choose a writable **Task event calendar**.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c29c8e45f0d427bfa4a4558852088bd7daa5eef4497ca05a173c6c9f2c3fc5b1 -->

Obsidian Secret Storage holds OAuth credentials and tokens. Calendar events are loaded directly from Google and kept in memory. Disconnect revokes Google access; it does not delete events. After disconnecting, **Forget saved credentials** clears a personal OAuth client's credentials on this device.

### Troubleshoot a connection

If the browser tells you to return to Obsidian, Task Board still needs to exchange the authorization code for tokens and load your calendar list. Check **Connection status** for the result. If the client is rejected, use **Edit credentials** to enter the client ID and the separate client secret from the same Desktop app in Google Cloud.

To inspect the attempt, open **Developer Tools → Console** in Obsidian Desktop and filter for `[Task Board] [Google Calendar]`. Click **Connect** again. Task Board logs the callback, token exchange, storage and calendar list stages. The log includes HTTP statuses and known OAuth error codes when available. Credentials, tokens, authorization codes, and calendar data are excluded.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:208185efcc1df388202b95aa516f2902c91bd3b50c4a138e5afc5cf1ac8397b4 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:66e60574a3a940f2be8651c042d2e98afdfb846349a888a09ab8bbe648622e32 -->

## Google event reminders

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:31f500f81e042f752aa9c6f9102a69452ab7304546bf65c97cc2a650f5137a43 -->

In **New Google event** or **Edit Google event**, click **Reminders** to open Task Board’s Reminder picker. Choose **Notification** or **Email** under **Delivery for new reminders**, or change the delivery of an existing reminder under **Manage all reminders**. Choose **No reminders** to disable reminders for an event, or **Use Google default** to restore the calendar’s defaults. Google accepts up to five custom reminders in whole minutes, from the event start to four weeks before it.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e7718b4afc06acc6f1efa9af7ebb80d459ca60350cb1425714993cb9187913d3 -->

In **Two way sync**, custom Google reminders are copied into a linked task note’s Reminder property and edits sync in both directions. The note’s Reminder picker shows a **Google delivery** field for each reminder. Task Board converts absolute and relative times to minutes before the event starts and reports times Google cannot represent. An empty list in the note means no reminders; removing the property restores Google’s defaults. Calendar defaults are managed in Google and are not copied into the note as custom reminders. If reminders are changed on both sides and the changes differ, Task Board asks you to make them agree before syncing.

When a timed event falls on the task note’s date-only Start Date, a reminder relative to Start Date uses the event’s start time. For example, a reminder set to 15 minutes before Start Date on a task scheduled at 20:30 fires at 20:15 in Google Calendar.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->

## Map Google events to task notes

<!-- /coderabbit-ai-generated:v1 -->

In **Two way sync**, open a single Google event and choose **Create task note**. To save single events as Task Board fetches them, enable **Auto convert an event to task-note** under **Google Calendar → Storage**. Choose the **New event note folder** and include it in Task Board's vault scan. Imported notes can appear in the Calendar from the local task cache before Google responds.

Each note keeps its Task Board ID. Its `googleCalendarEvent` frontmatter records the Google account, calendar and event IDs, plus the last synced title, schedule, location, and description. Background refreshes update this record and reconcile title and schedule changes. If the note and Google change the same field differently, Task Board reports a conflict in **Task sync status**. Make the values agree and refresh again. Events deleted in Google leave an archived task note.

To send a normal task note to Google, give it a universal date, select a writable **Task event calendar**, and choose **Google Calendar → Sync in Google** in the task menu. **Remove from Google** deletes the linked event and clears its Google frontmatter while keeping the task note. Recurring Google events and instances remain visible as Google events; importing their recurrence into task notes is not supported yet.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:ba84895b2742c198337fce1ac82ead236bd5595de57ca9ccba55bbf08aff3453 -->

### Sync the complete linked note

Enable **Sync linked note content through Google Calendar** under **Google Calendar → Storage** on each device that should participate. Task Board preserves the regular Google description and adds an encoded copy of the note body and frontmatter. The destination keeps its own Task Board ID and Google link metadata. Anyone who can see the event description can read the encoded note. Turning the setting off stops document sync; copies already published in Google stay there.

Open the Google event on another device and choose **Create task note**, or use automatic import. An untouched imported note can also pull a copy when you enable sync. If both copies change before syncing, Task Board leaves both intact and reports a conflict in **Task sync status**. The linked note stores Google's last modification time in `googleCalendarEvent.event.updated` when Google provides it.

## Sync tasks

<!-- /coderabbit-ai-generated:v1 -->

- Enable **Automatically sync eligible tasks**

<!-- /coderabbit-ai-generated:v1 --> to export scanned tasks that have the configured universal date plus a valid **Time**. A **Duration** also qualifies when the universal date property is configured as **Date-time**. The setting is off by default. Sync sends the task title and schedule to the selected Google calendar and adds a Task Board ID to a task if needed.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:a7570c604a2dfb30441a9d001c136484dc0d1d137f0bdaa32826b52333c4efbd -->

- Choose **Google Calendar → Sync in Google** in a task's context menu to link it manually. A manually linked date-only task without a time becomes an all-day event.

<!-- /coderabbit-ai-generated:v1 -->
- Linked tasks continue to sync after automatic export is turned off. Local title changes and schedule changes are sent to Google. A compatible schedule edit in Google comes back to the linked task. If both schedules change before a sync, use the task menu to keep the Task Board schedule. Existing links stay on the calendar where they were created.
- Deleting an event leaves the vault task intact and stops that link from exporting again. Removing a task or its date leaves the Google event intact. Task Board exports the active date of a recurring vault task as a single event; it does not mirror the entire vault recurrence series into Google.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:428a728193bdeafc66063ae329ce490abfb6b63d7b0ced516276778232386cbd -->

## Configure shared sign-in for a Task Board release

The Task Board maintainer configures a Google Cloud project once. Users of the resulting plugin can click **Sign in with Google** without creating a project.

1. In [Google Cloud Console](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), enable the Google Calendar API. In Google Auth Platform, set the app name to Task Board, configure the OAuth audience and consent screen, and add the Calendar List Read Only (`calendar.calendarlist.readonly`) and Calendar Events (`calendar.events`) scopes. Add test users while the app is in testing. For public distribution, follow [Google's OAuth verification process](https://support.google.com/cloud/answer/13463073).
2. Create a dedicated [Desktop app OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app). In the Task Board GitHub repository, open **Settings → Secrets and variables → Actions**. Set the variable `TASK_BOARD_GOOGLE_OAUTH_CLIENT_ID` and the secret `TASK_BOARD_GOOGLE_OAUTH_CLIENT_SECRET` from that client. Both values are embedded in the release bundle; use a Desktop app client dedicated to distribution.
3. To test locally, provide the same environment variables to `npm run build -- --require-google-sign-in`, then install the resulting plugin bundle in an Obsidian Desktop test vault. Click **Sign in with Google**, grant both Calendar permissions, open an existing event in the Calendar view, and verify that a saved edit appears in Google Calendar.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:440e1522497f79f97709b08ca4d4ac60ca52ac346fb71a91dfe06591215a4971 -->

Tagged GitHub releases and local builds can ship without the shared credentials. **Two way sync** remains available with a personal project. Use `--require-google-sign-in` when you want a local build to require the shared client. Both modes use Google's desktop loopback OAuth flow with PKCE and require Obsidian Desktop.

<!-- /coderabbit-ai-generated:v1 -->

<!-- /coderabbit-ai-generated:v1 -->
