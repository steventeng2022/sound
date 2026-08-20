import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("build emits the RouteBoard application shell", async () => {
  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  assert.match(html, /<title>RouteBoard — Browser Audio Router<\/title>/i);
  assert.match(html, /id="root"/);
});

test("source includes routing, microphone, persistence, and portable boards", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /setSinkId/);
  assert.match(page, /getUserMedia/);
  assert.match(page, /indexedDB\.open/);
  assert.match(page, /routeboard-sounds\.json/);
  assert.match(page, /Files stay in your browser/);
});
