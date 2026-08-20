import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("build emits the RouteBoard application shell", async () => {
  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  assert.match(html, /<title>RouteBoard — Browser Audio Router<\/title>/i);
  assert.match(html, /id="root"/);
});

test("source includes routing, microphone, links, persistence, and portable boards", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /setSinkId/);
  assert.match(page, /audio\.sinkId !== deviceId/);
  assert.match(page, /switched to/);
  assert.match(page, /getUserMedia/);
  assert.match(page, /indexedDB\.open/);
  assert.match(page, /routeboard-sounds\.json/);
  assert.match(page, /extractYouTubeId/);
  assert.match(page, /youtube\.com\/embed/);
  assert.match(page, /Add link/);
  assert.match(page, /Local files stay in your browser/);
});
