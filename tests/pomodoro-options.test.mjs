import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
 stdin: { resolveDir: process.cwd(), contents: `export * from "./src/core/managers/Pomodoro/Options.ts"; export { eventEmitter } from "./src/services/EventEmitter.ts"; export { menus } from "obsidian";` },
 bundle: true, platform: "node", format: "esm", write: false,
 plugins: [{ name: "stubs", setup(builder) {
  builder.onResolve({ filter: /^(obsidian|i18next|.*BoardConfigs\.js|.*Icons\.js)$/ }, ({ path }) => ({ path, namespace: "mock" }));
  builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents:
   path === "obsidian" ? `
    export const menus = [];
    class Item { constructor(){ this.titleEl = { parentElement: null }; } setTitle(v){this.title=v;return this} setIcon(v){this.icon=v;return this} setChecked(v){this.checked=v;return this} setIsLabel(){return this} onClick(fn){this.action=fn;return this} setSubmenu(){return this.children=new Menu(false)} }
    export class Menu { constructor(root=true){this.items=[];if(root)menus.push(this)} addItem(fn){const i=new Item();this.items.push(i);fn(i);return this} addSeparator(){return this} showAtPosition(p,doc){this.position=p;this.doc=doc;return this} }
   ` : path === "i18next" ? `export const t = key => key;` : path.endsWith("BoardConfigs.js") ? `export const ESSENTIAL_VISIBLE_TASK_PROPERTIES = ["checkbox", "subTasks", "description"];` : `export const TASK_PROPERTIES_TO_ICON_MAPPING = {ParentFolder:"folder",FullPath:"file"};`
  }));
 } }],
});
const { showPomodoroOptions, visiblePomodoroProperties, POMODORO_PROPERTIES_CHANGED, eventEmitter, menus } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
const find = (menu, title) => { const item = menu.items.find(entry => entry.title === title); assert.ok(item, `Missing ${title}`); return item; };
const setup = () => {
 let saves = 0;
 const plugin = { settings: { data: { pomodoroTaskVisibleProperties: ["checkbox", "subTasks", "priority", "custom"], pomodoroTimerStyle: "circle", taskProperties: [{key:"priority",name:"Priority",rank:1},{key:"custom",name:"Project",rank:2},{key:"title",name:"Title",rank:0}] } }, saveSettings: async () => { saves++; } };
 const doc = {}; const button = { ownerDocument: doc, getBoundingClientRect: () => ({right:30,bottom:40}) };
 const open = () => { showPomodoroOptions(plugin, button); return menus.at(-1); };
 return { plugin, doc, open, saves: () => saves };
};

test("task-property options preserve other values, persist changes and notify the views", () => {
 const f = setup(); let updates = 0; const onUpdate = () => updates++; eventEmitter.on(POMODORO_PROPERTIES_CHANGED, onUpdate);
 try {
  let menu = f.open(); assert.deepEqual(menu.position,{x:30,y:40}); assert.equal(menu.doc,f.doc);
  let properties = find(menu,"Task properties").children;
  assert.equal(properties.items.some(i => i.title === "Title"), false);
  let checkbox = find(properties,"checkbox").children;
  assert.equal(find(checkbox,"normal").checked, true);
  find(checkbox,"icon").action();
  assert.deepEqual(f.plugin.settings.data.pomodoroTaskVisibleProperties, ["subTasks", "priority", "custom", "checkboxIcon"]);
  properties = find(f.open(),"Task properties").children;
  find(find(properties,"sub-tasks").children,"hidden").action();
  find(find(f.open(),"Task properties").children,"Priority").action();
  assert.deepEqual(f.plugin.settings.data.pomodoroTaskVisibleProperties, ["custom", "checkboxIcon"]);
  assert.equal(f.saves(), 3); assert.equal(updates, 3);
 } finally { eventEmitter.off(POMODORO_PROPERTIES_CHANGED, onUpdate); }
});

test("progress style is shared through settings and an empty property list remains empty", () => {
 const f = setup(); f.plugin.settings.data.pomodoroTaskVisibleProperties = [];
 assert.deepEqual(visiblePomodoroProperties(f.plugin), []);
 const styles = find(f.open(), "Progress style").children;
 assert.equal(find(styles, "Circular").checked, true);
 let changed = 0; const listener = () => changed++; eventEmitter.on("POMODORO_SETTINGS_CHANGED", listener);
 try { find(styles, "Rectangle").action(); assert.equal(f.plugin.settings.data.pomodoroTimerStyle, "rectangle"); assert.equal(f.saves(), 1); assert.equal(changed, 1); }
 finally { eventEmitter.off("POMODORO_SETTINGS_CHANGED", listener); }
 delete f.plugin.settings.data.pomodoroTaskVisibleProperties;
 assert.deepEqual(visiblePomodoroProperties(f.plugin), ["checkbox", "subTasks", "description"]);
});
