import assert from "node:assert/strict";
import { test } from "node:test";
import { frontage, makeTerrain, roadFromPoints, sampleRapierHeightfield } from "../dist/index.js";

test("roadFromPoints, makeTerrain, frontage, and sampleRapierHeightfield produce deterministic finite geometry meeting road edges", () => {
  const road = roadFromPoints(
    [
      [0, 0, -40],
      [6, 1.5, 0],
      [0, 0, 40],
    ],
    4.5,
    2.0,
  );
  assert.ok(road.length > 75, `expected road length > 75 m, got ${road.length}`);

  const terrain = makeTerrain(42, road, {
    amplitude: 8,
    noise: { wavelength: 120, octaves: 4, gain: 0.5, lacunarity: 2 },
    maxSlope: 0.5,
    minShoulder: 4,
    verge: 3,
  });

  for (const s of [10, road.length * 0.5, road.length - 10]) {
    const sample = road.at(s);
    const h = terrain.height(sample.pos[0], sample.pos[2]);
    assert.ok(Math.abs(h - sample.pos[1]) < 0.05, `terrain height ${h} diverges from road y=${sample.pos[1]}`);
  }

  const lots = frontage(road, { spacing: 18, setback: 5 });
  assert.ok(lots.length >= 2, "expected frontage lots along road");

  const hf = sampleRapierHeightfield(terrain, [-64, 0, -64], 128, 32);
  assert.equal(hf.length, 33 * 33);
  assert.ok(hf.every(Number.isFinite));
});
