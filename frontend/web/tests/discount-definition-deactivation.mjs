import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const route = readFileSync(new URL("../src/app/api/fees/discounts/[discountId]/route.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/components/fees/discounts-workspace.tsx", import.meta.url), "utf8");

test("discount deactivation is permission-gated by the backend and proxied through authenticated BFF", () => {
  assert.match(route, /export async function POST/);
  assert.match(route, /authenticatedBackendFetch\(`\/api\/fees\/discounts\/\$\{discountId\}\/deactivate`, \{ method: "POST" \}\)/);
  assert.match(route, /Invalid discount id/);
  assert.match(route, /Not authenticated/);
  assert.match(workspace, /window\.confirm\(`Deactivate \$\{item\.name\}\?/);
  assert.match(workspace, /Existing applications and their history will remain unchanged/);
  assert.match(workspace, /method: "POST"/);
  assert.match(workspace, /Discount definition deactivated/);
});
