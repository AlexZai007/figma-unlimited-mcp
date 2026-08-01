import assert from "node:assert/strict";
import { test } from "node:test";

import { fromRgb, isColorLike, toHex, toRgb } from "../dist/palette.js";

test("resolves palette names", () => {
  assert.equal(toHex("yellow"), "#FFD966");
  assert.equal(toHex("blue"), "#80CAFF");
});

test("normalises hex input", () => {
  assert.equal(toHex("#ffd966"), "#FFD966");
  assert.equal(toHex("ffd966"), "#FFD966");
  assert.equal(toHex("#f00"), "#FF0000", "short hex expands");
});

test("rejects anything that is not a colour", () => {
  assert.equal(toHex("chartreuse"), null);
  assert.equal(toHex("#ff00"), null);
  assert.equal(toHex(""), null);
  assert.equal(isColorLike("nonsense"), false);
  assert.equal(isColorLike("green"), true);
  assert.equal(isColorLike("#ABCDEF"), true);
});

test("converts to Figma's 0..1 triplet", () => {
  assert.deepEqual(toRgb("#FF0000"), { r: 1, g: 0, b: 0 });
  assert.deepEqual(toRgb("#000000"), { r: 0, g: 0, b: 0 });
  assert.equal(toRgb("not a colour"), null);
});

test("round-trips through Figma's representation", () => {
  for (const name of ["yellow", "green", "violet", "black", "white"]) {
    const hex = toHex(name);
    assert.equal(fromRgb(toRgb(name)), hex, `${name} survives the round trip`);
  }
});

test("clamps out-of-range channels instead of producing bad hex", () => {
  assert.equal(fromRgb({ r: 2, g: -1, b: 0.5 }), "#FF0080");
});
