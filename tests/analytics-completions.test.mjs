import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
process.env.TZ = "America/New_York";
const result = await build({ stdin: { resolveDir: process.cwd(), contents: `export {indexCompletions} from "./src/ui/obsidian_views/AnalyticsCompletions.ts"; export {dailyCounts} from "./src/ui/obsidian_views/AnalyticsData.ts"; export {DEFAULT_SETTINGS} from "./src/interfaces/GlobalSettings.ts";` }, bundle:true, platform:"node", format:"esm", write:false, plugins:[{ name:"stubs", setup(builder) {
 builder.onResolve({filter:/^(obsidian|.*TaskNoteUtils\.js|.*BugReporter\.js)$/}, ({path}) => ({path, namespace:"stub"}));
 builder.onLoad({filter:/.*/, namespace:"stub"}, ({path}) => ({contents:path==="obsidian" ? "export const moment={}; export const Platform={};" : path.includes("TaskNoteUtils") ? "export const recurringNoteFrontmatter=(_plugin,task)=>task.fm; export const projectTaskInstance=(_plugin,task,_day,row)=>({...task,...row}); export const isTaskNotePresentInFrontmatter=()=>true;" : "export const bugReporterManagerInsatance={addToLogs(){}};"}));
}}] });
const {indexCompletions,dailyCounts,DEFAULT_SETTINGS} = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`);
test("completed task counts include missing estimates, recurring completions, and exclude cancelled tasks", () => {
 const settings=structuredClone(DEFAULT_SETTINGS.data);
 settings.customStatuses=[{symbol:"x",type:"DONE",name:"Done"},{symbol:"-",type:"CANCELLED",name:"Cancelled"}];
 const plugin={settings:{data:settings}};
 const done={title:"Done",filePath:"done.md",status:"x",completedDate:+new Date(2026,11,24,10)};
 const cancelled={title:"Cancelled",filePath:"cancel.md",status:"-",completedDate:+new Date(2026,11,24,10)};
 const recurring={title:"Repeat",filePath:"repeat.md",status:" ",recurrence:"FREQ=DAILY",fm:{modifiedInstances:[
  {instance:"2026-12-23",completedDate:"2026-12-23T15:00:00Z"},
  {instance:"2026-12-24",completedDate:"2026-12-24T15:00:00Z"},
  {instance:"2026-12-25",skippedDate:"2026-12-25"}
 ]}};
 const counts=dailyCounts(indexCompletions(plugin,[done,cancelled,recurring],new Set([done,cancelled])));
 assert.deepEqual(counts,{"2026-12-23":1,"2026-12-24":2});
});
