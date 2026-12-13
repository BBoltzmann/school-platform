import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const route = fs.readFileSync(new URL("../src/app/api/fees/overview/route.ts", import.meta.url), "utf8");

test("overview BFF keeps term-only clients compatible while forwarding selected sessions", () => {
  assert.match(route, /if \(!academicTermId\)/);
  assert.match(route, /academicSessionId \? `academicSessionId=/);
  assert.match(route, /academicTermId=\$\{encodeURIComponent\(academicTermId\)\}/);
  assert.match(route, /Academic term is required/);
});
