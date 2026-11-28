# @khr3/roads

Spline-first roads and playable terrain for `@khr3/core` and `@pinkaphant/kolmo` worlds. Zero dependencies, deterministic from a seed.

- **`growRoad(seed, opts)`**: a seeded centripetal Catmull-Rom road resampled by arc length with bounded curvature (`maxTurn`) and grade (`maxGrade`).
- **`makeTerrain(seed, road, opts)`**: continuous terrain that equals **exact** road elevation across the carriageway and verge (`halfWidth + verge`) and blends smoothly into fractal FBM wild land with slope bounded by `maxSlope`.
- **`sampleRapierHeightfield(terrain, origin, size, n)`**: `(n + 1) × (n + 1)` **column-major** `Float32Array` (`out[xCol * (n + 1) + zRow]`) ready for Rapier WASM `ColliderDesc.heightfield`, `@khr3/core` `<KhrHeightfield>`, and `@pinkaphant/kolmo` `<Terrain>`.
- **`sampleHeightfield(terrain, origin, size, n)`**: `(n + 1) × (n + 1)` **row-major** `Float32Array` (`out[zRow * (n + 1) + xCol]`) matching Three.js `PlaneGeometry` vertex order (use `transposeHeightfield(grid, n)` to convert).
- **`frontage(road, { spacing, setback })`**: road-facing building lots on both sides of the road for `@khr3/c12` settlements.

Full API reference: [`docs/api-reference.md`](./docs/api-reference.md)

```ts
import { growRoad, makeTerrain, sampleRapierHeightfield, frontage } from "@khr3/roads";

const road = growRoad(42, {
  length: 2000,
  halfWidth: 4,
  controlSpacing: 40,
  maxTurn: 0.3,
  maxGrade: 0.08,
  hilliness: 30,
});
const land = makeTerrain(42, road, {
  amplitude: 18,
  noise: { wavelength: 160, octaves: 4, gain: 0.5, lacunarity: 2 },
  maxSlope: 0.6,
  minShoulder: 6,
  verge: 1.5,
});

const heights = sampleRapierHeightfield(land, [-200, 0, -200], 400, 128);
const lots = frontage(road, { spacing: 15, setback: 2 });
```

Frame: SI metres, `+Y` up, `+Z` forward. Heading `0` faces `+Z`.
