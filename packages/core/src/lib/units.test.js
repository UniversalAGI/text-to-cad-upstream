import assert from "node:assert/strict";
import test from "node:test";

import { IN, MM, decimals, sizeText, unitOf } from "./units.js";

test("each unit a project is in says its millimetres, places and system, as cadgen's table does", () => {
  assert.deepEqual(["mm", "cm", "in", "m", "km", "ft"].map(name => {
    const { mmPer, places, customary } = unitOf(name);
    return [name, mmPer, places, customary];
  }), [["mm", 1, 2, false], ["cm", 10, 3, false], ["in", 25.4, 3, true], ["m", 1000, 4, false], ["km", 1e6, 7, false], ["ft", 304.8, 4, true]]);
  assert.equal(unitOf("in"), IN);
  assert.equal(unitOf("ft").word, "Feet");
  assert.equal(unitOf("cm").word, "Centimeters");
  // A part whose units are not known yet reads in millimetres.
  assert.equal(unitOf(""), MM);
  assert.equal(unitOf(undefined), MM);
});

test("a size is written to its places with no trailing zeros and never an exponent", () => {
  assert.equal(decimals(12.3456, 2), "12.35");
  assert.equal(decimals(12, 2), "12");
  assert.equal(decimals(1e-7, 7), "0.0000001");
  assert.equal(decimals(-0.0001, 2), "0");
  assert.equal(decimals(1500, 0), "1500");
});

test("a customary size drops the zero before the point; a metric one keeps it", () => {
  assert.equal(sizeText(0.25, IN), ".25");
  assert.equal(sizeText(-0.5, unitOf("ft")), "-.5");
  assert.equal(sizeText(0.25, unitOf("m")), "0.25");
  assert.equal(sizeText(0.12345, IN, 4), ".1235");
  assert.equal(sizeText(2.5, unitOf("ft")), "2.5");
});
