import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");

test("csp: the inline script's hash is in the policy (edit one, update the other)", () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1, "exactly one inline script");
  const hash = "sha256-" + createHash("sha256").update(scripts[0]).digest("base64");
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csp, "policy present");
  assert.ok(csp.includes(`'${hash}'`), `policy must list ${hash}`);
  assert.ok(!/script-src[^;]*'unsafe-(inline|eval)'/.test(csp), "no unsafe script sources");
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-src 'none'/);
});
