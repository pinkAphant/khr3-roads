# `@khr3/roads` API and Configuration Guide

`@khr3/roads` provides zero-dependency, deterministic spline-first road generation, road-conformed terrain heightfields with adaptive slope shoulders, and frontage lot layout for `@khr3/c12` settlements.

---

## Import Paths

```ts
import {
  growRoad,
  makeTerrain,
  sampleHeightfield,
  frontage,
  mulberry32,
  valueNoise2D,
  fbm2D,
} from "@khr3/roads";
```

---

## Core Functions

| Function | Signature | Description |
| --- | --- | --- |
| `growRoad` | `(seed: number, opts: RoadOptions) => Road` | Grows a seeded centripetal Catmull-Rom road resampled by arc length with bounded horizontal curvature (`maxTurn`) and vertical grade (`maxGrade`). |
| `makeTerrain` | `(seed: number, road: Road, opts: TerrainOptions) => Terrain` | Builds a continuous heightfield that equals exact road elevation across the carriageway and verge (`halfWidth + verge`) and blends smoothly into fractal FBM terrain with slope bounded by `maxSlope`. |
| `sampleHeightfield` | `(terrain: Terrain, origin: [number, number], size: [number, number], n: number) => Float32Array` | Samples an `n × n` grid of elevations in metres for Rapier heightfield colliders and Three.js terrain meshes. |
| `frontage` | `(road: Road, opts: FrontageOptions) => FrontageLot[]` | Emits road-facing building lots on both sides of the road outside the verge/shoulder envelope. |

---

## Frame & Units

- **SI Right-Handed Frame**: `1.0 unit === 1.0 meter`, `+Y` up, `+Z` forward (heading `0` faces `+Z`).
