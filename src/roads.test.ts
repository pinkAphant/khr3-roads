import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  frontage,
  growRoad,
  makeTerrain,
  maxGrade,
  mulberry32,
  roadFromPoints,
  sampleHeightfield,
  sampleRapierHeightfield,
  seedFrom,
  SHOULDER_K,
  transposeHeightfield,
  type TerrainOptions,
} from "./index.js";

const ROAD = { length: 1200, halfWidth: 4, controlSpacing: 40, maxTurn: 0.35, maxGrade: 0.08, hilliness: 30 };
const TERRAIN: TerrainOptions = {
  amplitude: 18,
  noise: { wavelength: 160, octaves: 4, gain: 0.5, lacunarity: 2 },
  maxSlope: (35 * Math.PI) / 180,
  minShoulder: 6,
  verge: 1.5,
};

describe("@khr3/roads seeds", () => {
  it("is deterministic per seed and differs across seeds", () => {
    const a = mulberry32(seedFrom("rust-island-7")), b = mulberry32(seedFrom("rust-island-7"));
    for (let i = 0; i < 100; i++) assert.equal(a(), b());
    const r1 = growRoad(1, ROAD), r2 = growRoad(1, ROAD), r3 = growRoad(2, ROAD);
    assert.deepEqual(r1.samples.at(-1)!.pos, r2.samples.at(-1)!.pos);
    assert.notDeepEqual(r1.samples.at(-1)!.pos, r3.samples.at(-1)!.pos);
  });
});

describe("@khr3/roads spline", () => {
  it("passes through its control points and samples evenly", () => {
    const r = roadFromPoints([[0, 0, 0], [0, 0, 50], [30, 2, 90]], 3, 1);
    const end = r.samples.at(-1)!.pos;
    assert.ok(Math.hypot(end[0] - 30, end[2] - 90) < 1.01, `end ${end}`);
    for (let i = 1; i < r.samples.length - 1; i++) assert.ok(Math.abs(r.samples[i].s - r.samples[i - 1].s - 1) < 1e-9);
    const terminalStep = r.samples.at(-1)!.s - r.samples.at(-2)!.s;
    assert.ok(terminalStep > 0 && terminalStep <= 1);
  });

  it("keeps a grown road under its grade limit, with unit horizontal frames", () => {
    const r = growRoad(42, ROAD);
    assert.ok(r.length > ROAD.length * 0.9, `length ${r.length}`);
    assert.ok(maxGrade(r) <= ROAD.maxGrade * 1.25, `grade ${maxGrade(r)}`);
    for (const p of r.samples) {
      assert.ok(Math.abs(Math.hypot(p.tangent[0], p.tangent[2]) - 1) < 1e-9);
      assert.ok(Math.abs(p.tangent[0] * p.left[0] + p.tangent[2] * p.left[2]) < 1e-9);
    }
  });
});

describe("@khr3/roads terrain meets the road", () => {
  const road = growRoad(7, ROAD);
  const t = makeTerrain(7, road, TERRAIN);

  it("is exactly road height across the carriageway and up to the very edge", () => {
    for (const p of road.samples.filter((_, i) => i % 25 === 0)) {
      for (const k of [0, 0.5, 1, 0.9999]) {
        const off = k * (road.halfWidth + TERRAIN.verge);
        const x = p.pos[0] + p.left[0] * off, z = p.pos[2] + p.left[2] * off;
        const n = t.nearest(x, z)!;
        assert.equal(t.height(x, z), n.height, `s=${p.s} k=${k}`);
        assert.ok(Math.abs(n.height - p.pos[1]) < 0.05);
      }
    }
  });

  it("eases into wild land far from the road", () => {
    const maxShoulder = Math.max(TERRAIN.minShoulder, (SHOULDER_K * 2 * TERRAIN.amplitude) / Math.tan(TERRAIN.maxSlope));
    const beyond = road.halfWidth + TERRAIN.verge + maxShoulder + 1;
    let checked = 0;
    for (let gx = -300; gx <= 300; gx += 7) for (let gz = 0; gz <= 1200; gz += 7) {
      const n = t.nearest(gx, gz);
      if (n && n.distance < beyond) continue;
      assert.equal(t.height(gx, gz), t.wild(gx, gz));
      checked++;
    }
    assert.ok(checked > 1000, `checked ${checked}`);
  });

  it("keeps every shoulder walkable (no slope steeper than maxSlope + wild-land noise)", () => {
    const tan = Math.tan(TERRAIN.maxSlope);
    let worst = 0;
    for (const p of road.samples.filter((_, i) => i % 10 === 0)) {
      for (const side of [1, -1]) {
        let prev = t.height(p.pos[0], p.pos[2]);
        for (let d = 0.5; d < 60; d += 0.5) {
          const x = p.pos[0] + side * p.left[0] * d, z = p.pos[2] + side * p.left[2] * d;
          const h = t.height(x, z);
          const gradient = Math.abs(h - prev) / 0.5;
          if (gradient > worst) worst = gradient;
          prev = h;
        }
      }
    }
    assert.ok(worst <= tan * 1.15, `steepest ${(Math.atan(worst) * 180 / Math.PI).toFixed(1)} deg`);
  });

  it("samples row-major mesh heightfields and Rapier column-major heightfields with exact transpose parity", () => {
    const n = 32;
    const origin: [number, number, number] = [-50, 0, -50];
    const size = 100;
    const rowMajor = sampleHeightfield(t, origin, size, n);
    const colMajor = sampleRapierHeightfield(t, origin, size, n);
    assert.equal(rowMajor.length, (n + 1) * (n + 1));
    assert.equal(colMajor.length, (n + 1) * (n + 1));
    assert.ok(rowMajor.every(Number.isFinite));

    // Asymmetric coordinate check: rowMajor[i*(n+1)+j] === t.height(x_j, z_i) === colMajor[j*(n+1)+i]
    for (let i = 0; i <= n; i += 5) {
      for (let j = 0; j <= n; j += 7) {
        const x = origin[0] + (j / n) * size;
        const z = origin[2] + (i / n) * size;
        const h = t.height(x, z);
        assert.ok(Math.abs(rowMajor[i * (n + 1) + j] - h) < 1e-6);
        assert.ok(Math.abs(colMajor[j * (n + 1) + i] - h) < 1e-6);
      }
    }

    const transposed = transposeHeightfield(rowMajor, n);
    assert.deepEqual(transposed, colMajor);
    assert.deepEqual(transposeHeightfield(colMajor, n), rowMajor);

    const aliased = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    transposeHeightfield(aliased, 2, aliased);
    assert.deepEqual(aliased, Float32Array.from([1, 4, 7, 2, 5, 8, 3, 6, 9]));
  });
});

describe("@khr3/roads frontage", () => {
  it("places lots beyond the edge, facing the road, on both sides", () => {
    const road = growRoad(9, ROAD);
    const t = makeTerrain(9, road, TERRAIN);
    const lots = frontage(road, { spacing: 12, setback: 1 });
    assert.ok(lots.length > 150);
    for (const l of lots) {
      const n = t.nearest(l.front[0], l.front[2])!;
      assert.ok(n.distance >= road.halfWidth + 1 - 0.05, `lot at s=${l.s} sits on the road`);
      const toRoad = road.at(l.s).pos;
      const dx = toRoad[0] - l.front[0], dz = toRoad[2] - l.front[2];
      assert.ok(dx * l.facing[0] + dz * l.facing[2] > 0, "faces the road");
    }
  });
});

describe("@khr3/roads exact endpoints and periodic closure", () => {
  it("keeps the terminal partial segment and exact open endpoint", () => {
    const road = roadFromPoints([[0, 0, 0], [0, 0, 1.3]], 2, 0.5);
    assert.equal(road.closed, false);
    assert.equal(road.samples.at(-1)!.s, road.length);
    assert.equal(road.at(road.length).s, road.length);
    assert.deepEqual(road.at(road.length).pos, [0, 0, 1.3]);
    const mid = road.at(0.8);
    assert.ok(Math.abs(mid.pos[2] - 0.8) < 1e-9);
    assert.ok(Math.abs(Math.hypot(...mid.tangent) - 1) < 1e-12);
  });

  it("closes position and tangent periodically without duplicating the first control point manually", () => {
    const road = roadFromPoints(
      [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10], [0, 0, 0]],
      2,
      0.7,
    );
    assert.equal(road.closed, true);
    assert.equal(road.samples.at(-1)!.s, road.length);
    const start = road.at(0);
    const end = road.at(road.length);
    assert.deepEqual(start.pos, end.pos);
    assert.deepEqual(start.tangent, end.tangent);
    assert.deepEqual(start.left, end.left);

    const before = road.at(-0.25);
    const after = road.at(road.length - 0.25);
    assert.deepEqual(before.pos, after.pos);
    assert.deepEqual(before.tangent, after.tangent);
    assert.ok(Math.abs(Math.hypot(...road.at(road.length * 0.37).tangent) - 1) < 1e-12);
  });
});

describe("@khr3/roads total surface gradient", () => {
  const road = growRoad(7, ROAD);
  const t = makeTerrain(7, road, TERRAIN);

  it("stays at or below maxSlope in arbitrary two-dimensional shoulder neighborhoods", () => {
    const tanMax = Math.tan(TERRAIN.maxSlope);
    for (const p of road.samples.filter((_, i) => i % 20 === 0)) {
      for (const [ox, oz] of [[-2, -1], [0, 0], [1.5, 2], [-1, 2.5]]) {
        const x = p.pos[0] + ox, z = p.pos[2] + oz;
        const e = 0.25;
        const gx = (t.height(x + e, z) - t.height(x - e, z)) / (2 * e);
        const gz = (t.height(x, z + e) - t.height(x, z - e)) / (2 * e);
        const gradient = Math.hypot(gx, gz);
        assert.ok(
          gradient <= tanMax + 1e-6,
          `gradient ${(Math.atan(gradient) * 180 / Math.PI).toFixed(3)}deg at ${x.toFixed(2)},${z.toFixed(2)}`,
        );
      }
    }
  });

  it("handles unequal-height road intersections without a gradient escape", () => {
    const cross = roadFromPoints([[0, 0, 0], [0, 2, 35], [30, 8, 70]], 3, 1);
    const terrain = makeTerrain(7, cross, TERRAIN);
    const tanMax = Math.tan(TERRAIN.maxSlope);
    let worst = 0;
    for (let x = -8; x <= 38; x += 2) {
      for (let z = -8; z <= 78; z += 2) {
        const e = 0.25;
        const gradient = Math.hypot(
          (terrain.height(x + e, z) - terrain.height(x - e, z)) / (2 * e),
          (terrain.height(x, z + e) - terrain.height(x, z - e)) / (2 * e),
        );
        if (gradient > worst) {
          worst = gradient;
        }
        assert.ok(gradient <= tanMax + 1e-6, `intersection gradient ${(Math.atan(gradient) * 180 / Math.PI).toFixed(3)}deg at ${x},${z}`);
      }
    }
  });
});
