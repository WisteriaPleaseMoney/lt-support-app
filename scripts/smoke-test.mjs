import { readFileSync } from "node:fs";

const config = readFileSync(new URL("./js/config.js", `file://${process.cwd()}/`), "utf8");
const url = config.match(/SUPABASE_URL:\s*"([^"]+)"/)?.[1];
const key = config.match(/SUPABASE_ANON_KEY:\s*"([^"]+)"/)?.[1];
if (!url || !key || url.includes("YOUR_") || key.includes("YOUR_")) {
  console.error("config.js に Supabase の URL / キーが設定されていません");
  process.exit(1);
}

const tables = ["profiles", "events", "talks", "attendances"];
let failed = false;
for (const t of tables) {
  const res = await fetch(`${url}/rest/v1/${t}?select=*&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const body = await res.text();
  if (res.status === 200) {
    console.log(`OK   ${t}: 200`);
  } else {
    console.error(`FAIL ${t}: ${res.status} ${body.slice(0, 200)}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
