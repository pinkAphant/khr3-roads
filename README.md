# @khr3/roads

Spline-first roads and playable terrain for khr3 worlds. Zero dependencies, deterministic from a seed.

- **`growRoad(seed, opts)`**: a seeded road with bounded curvature and a grade limit. Its height follows the land. It's a centripetal Catmull-Rom spline, resampled by arc length.
- **`makeTerrain(seed, road, opts)`**: the ground is **exactly** road height across the carriageway and verge, right up to the edge. The shoulder width adapts so it is never steeper than `maxSlope`. Seeded fractal land everywhere else.
- **`sampleHeightfield(terrain, origin, size, n)`**: a `Float32Array` for a Rapier heightfield and a terrain mesh.
- **`frontage(road, { spacing, setback })`**: lots on both sides of the road, facing it. `@khr3/c12` settlements build on these.

```ts
import { growRoad, makeTerrain, sampleHeightfield } from "@khr3/roads";

const road = growRoad(42, { length: 2000, halfWidth: 4, controlSpacing: 40, maxTurn: 0.3, maxGrade: 0.08, hilliness: 30 });
const land = makeTerrain(42, road, {
  amplitude: 18, noise: { wavelength: 160, octaves: 4, gain: 0.5, lacunarity: 2 },
  maxSlope: 0.6, minShoulder: 6, verge: 1.5,
});
land.height(10, 250); // metres
```

Frame: SI metres, +Y up, +Z forward. Heading 0 faces +Z.
