import assert from "node:assert/strict";
import { test } from "node:test";
import { collapseWhitespace, fillMarkers, markerFor, markerWindows } from "../src/echo/window.ts";

test("markerFor and collapseWhitespace", () => {
  assert.equal(markerFor("name"), "ZQX_name_ZQX");
  assert.equal(collapseWhitespace(" a\n\t b "), " a b ");
});

test("fillMarkers inserts values literally", () => {
  assert.equal(fillMarkers("ZQX_a_ZQX-ZQX_a_ZQX", { a: "$&" }), "$&-$&");
});

test("markerWindows fills other markers and limits each side", () => {
  const text = "A long opening, ZQX_sender_ZQX sent ZQX_doc_ZQX to you today";
  assert.deepEqual(markerWindows(text, "doc", { sender: "Asha", doc: "x" }), [
    { before: ", Asha sent ", after: " to you toda" },
  ]);
  assert.deepEqual(markerWindows("no marker", "doc", {}), []);
});
