import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("../src/", import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), "utf8");

test("discount preview is served by an authenticated BFF route matching the workspace call", () => {
  const route = read("app/api/fees/discounts/preview/route.ts");
  assert.match(route, /authenticatedBackendFetch/);
  assert.match(route, /export async function POST/);
  assert.match(route, /"\/api\/fees\/discounts\/preview"/);
  assert.match(route, /method: "POST"/);
  assert.match(route, /body: await request\.text\(\)/);
  assert.match(route, /if \(!response\) return NextResponse\.json\(\{ error: "Not authenticated\." \}, \{ status: 401 \}\)/);
  assert.match(route, /NextResponse\.json\(await response\.json\(\), \{ status: response\.status \}\)/);

  const workspace = read("components/fees/discounts-workspace.tsx");
  assert.match(workspace, /fetch\("\/api\/fees\/discounts\/preview", \{ method: "POST"/);
  assert.match(workspace, /studentIds/);
  assert.match(workspace, /isActive/);
});

test("discount preview route shares the canonical error-handling conventions with the apply route", () => {
  const preview = read("app/api/fees/discounts/preview/route.ts");
  const apply = read("app/api/fees/discounts/apply/route.ts");
  const previewLines = preview.split("\n").filter((line) => line.trim()).map((line) => line.replaceAll("discounts/preview", "discounts/apply"));
  const applyLines = apply.split("\n").filter((line) => line.trim());
  assert.deepEqual(previewLines, applyLines);
});
