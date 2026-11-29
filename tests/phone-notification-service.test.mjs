import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({ entryPoints: ["src/interfaces/Enums.ts"], bundle: true, platform: "node", format: "esm", write: false });
const { NotificationService, normalizePhoneNotificationService } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);

test("retains supported services and maps retired or invalid selections to None", () => {
  assert.equal(normalizePhoneNotificationService(NotificationService.None), NotificationService.None);
  assert.equal(normalizePhoneNotificationService(NotificationService.ObsidApp), NotificationService.ObsidApp);
  for (const value of ["reminderPlugin", NotificationService.NotifianApp, undefined, "unknown"]) {
    assert.equal(normalizePhoneNotificationService(value), NotificationService.None);
  }
});

test("configuration migration normalizes retired choices and keeps Obsi App", async () => {
  const bundled = await build({
    entryPoints: ["src/settings/SettingSynchronizer.ts"], bundle: true, platform: "node", format: "esm", write: false,
    plugins: [{ name: "settings-stubs", setup(builder) {
      builder.onResolve({ filter: /(?:GlobalSettings|BugReporter)\.js$|^(obsidian|i18next)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: args.path.includes("GlobalSettings")
        ? 'export const DEFAULT_SETTINGS = {}; export function migrateLegacyPropertySettings() {}'
        : args.path.includes("BugReporter") ? 'export const bugReporterManagerInsatance = { showNotice() {} };'
        : args.path === "i18next" ? 'export function t(x) { return x; }'
        : 'export class Notice {}', loader: "js" }));
    } }],
  });
  const { migrateSettings } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`);
  const defaults = { data: { notificationService: NotificationService.None } };
  for (const [saved, expected] of [["reminderPlugin", NotificationService.None], [NotificationService.ObsidApp, NotificationService.ObsidApp]]) {
    const migrated = migrateSettings(defaults, { data: { notificationService: saved, unrelated: "kept" } });
    assert.equal(migrated.data.notificationService, expected);
    assert.equal(migrated.data.unrelated, "kept");
  }
  const toggleDefaults = { data: { ...defaults.data, reminderDelivery: true, showSystemNotification: false } };
  for (const [reminderDelivery, enabled, system] of [["off", false, false], ["notice", true, false], ["system", true, true], [false, false, false]]) {
    const { data } = migrateSettings(toggleDefaults, { data: { reminderDelivery } });
    assert.equal(data.reminderDelivery, enabled);
    assert.equal(data.showSystemNotification, system);
  }
});
