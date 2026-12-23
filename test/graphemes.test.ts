import assert from "node:assert/strict";
import { test } from "node:test";
import { endsOnGraphemeBoundary, splitGraphemes } from "../src/echo/graphemes.ts";

test("splits plain ASCII into letters", () => {
  assert.deepEqual(splitGraphemes("Asha"), ["A", "s", "h", "a"]);
  assert.deepEqual(splitGraphemes(""), []);
  assert.equal(endsOnGraphemeBoundary("Asha", "As"), true);
  assert.equal(endsOnGraphemeBoundary("Asha", "Asha"), true);
  assert.equal(endsOnGraphemeBoundary("Asha", "sh"), false);
});

test("keeps Hindi conjuncts and vowel signs together", () => {
  assert.deepEqual(splitGraphemes("क्षि"), ["क्षि"]);
  assert.equal(endsOnGraphemeBoundary("हरीश", "ह"), true);
  assert.equal(endsOnGraphemeBoundary("हरीश", "हर"), false);
});

test("keeps Tamil vowel signs together", () => {
  assert.deepEqual(splitGraphemes("மிழ்"), ["மி", "ழ்"]);
  assert.equal(endsOnGraphemeBoundary("தமிழ்", "தம"), false);
  assert.equal(endsOnGraphemeBoundary("தமிழ்", "தமி"), true);
});

test("keeps skin tones and joined emoji whole", () => {
  const thumb = "👍🏽";
  const family = "👩‍👩‍👧";
  assert.deepEqual(splitGraphemes(thumb + family), [thumb, family]);
  assert.equal(endsOnGraphemeBoundary(family, "👩"), false);
  assert.equal(endsOnGraphemeBoundary(thumb, "👍"), false);
  assert.equal(endsOnGraphemeBoundary(thumb, thumb.slice(0, 1)), false);
});
