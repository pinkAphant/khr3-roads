/**
 * Playable terrain shaped around the road: flat and exactly at road height across the carriageway,
 * a shoulder that eases to the wild land no steeper than `maxSlope`, and seeded noise everywhere else.
 */
import { childSeed, fbm2, type FbmOptions } from "./random.js";
import { maxGrade, type Road, type V3 } from "./road.js";

export interface TerrainOptions {
  /** Wild-land height amplitude (metres). */
  amplitude: number;
  noise: FbmOptions;
  /** Total terrain gradient limit in radians outside the carriageway (road grade is separate). */
  maxSlope: number;
  /** Minimum shoulder width (metres) beyond the road edge. */
  minShoulder: number;
  /** Extra flat verge at road height beyond the edge (metres), e.g. for kerbs and lots. */
  verge: number;
}

export interface NearestOnRoad {
  /** Horizontal distance from the centreline (metres). */
  distance: number;
  /** Road surface height at the nearest point. */
  height: number;
  s: number;
}

export interface Terrain {
  readonly road: Road;
  /** Height of the playable ground at (x, z). */
  height(x: number, z: number): number;
  /** Wild land with no road influence. */
  wild(x: number, z: number): number;
  nearest(x: number, z: number): NearestOnRoad | null;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
/** Smoothstep peaks at 1.5x the mean slope; the gradient budget supplies the remaining slope. */
export const SHOULDER_K = 1.5;

/** Build terrain for a road. Shoulder width adapts per point so the blend stays walkable. */
export function makeTerrain(seed: number, road: Road, o: TerrainOptions): Terrain {
  if (!(o.maxSlope > 0 && o.maxSlope < Math.PI / 2)) throw new RangeError("terrain: maxSlope must be in (0, pi/2)");
  const landSeed = childSeed(seed, "terrain");
  const tanMaxSlope = Math.tan(o.maxSlope);
  const roadGrade = maxGrade(road);
  // valueNoise2's fade derivative is bounded by 9.375. With the outer *2 scale,
  // each octave's axis derivative is bounded by 75 * amplitude / wavelength.
  let octaveAmplitude = 1;
  let octaveFrequency = 1 / o.noise.wavelength;
  let normalization = 0;
  let derivativeBound = 0;
  for (let i = 0; i < o.noise.octaves; i++) {
    normalization += octaveAmplitude;
    derivativeBound += octaveAmplitude * octaveFrequency;
    octaveAmplitude *= o.noise.gain;
    octaveFrequency *= o.noise.lacunarity;
  }
  const wildGradientBound = (75 * derivativeBound) / normalization;
  const amplitude = Math.min(o.amplitude, (0.8 * tanMaxSlope) / wildGradientBound);
  const wild = (x: number, z: number) => amplitude * fbm2(landSeed, x, z, o.noise);
  let maxHeightDelta = 2 * amplitude;
  for (const sample of road.samples) {
    maxHeightDelta = Math.max(maxHeightDelta, Math.abs(wild(sample.pos[0], sample.pos[2]) - sample.pos[1]));
  }
  const reach = road.halfWidth + o.verge + o.minShoulder + (SHOULDER_K * maxHeightDelta + 1) / (0.2 * tanMaxSlope);
  const cell = Math.max(8, reach);
  const grid = new Map<string, number[]>();
  const key = (cx: number, cz: number) => `${cx},${cz}`;
  road.samples.forEach((p, i) => {
    const k = key(Math.floor(p.pos[0] / cell), Math.floor(p.pos[2] / cell));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const nearest = (x: number, z: number): NearestOnRoad | null => {
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    let best = -1, bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const i of grid.get(key(cx + dx, cz + dz)) ?? []) {
        const p = road.samples[i].pos, d = (p[0] - x) ** 2 + (p[2] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    if (best < 0) return null;

    const candidates: NearestOnRoad[] = [];
    const offer = (candidate: NearestOnRoad) => {
      if (candidates.length === 0) {
        candidates.push(candidate);
      } else if (candidate.distance < candidates[0].distance - 1e-9) {
        candidates.splice(0, 0, candidate);
        candidates.length = 2;
      } else if (candidates.length === 1 || candidate.distance < candidates[1].distance) {
        candidates[1] = candidate;
      }
    };
    offer({ distance: Math.sqrt(bestD), height: road.samples[best].pos[1], s: road.samples[best].s });
    for (const j of [best - 1, best]) {
      const a = road.samples[j], b = road.samples[j + 1];
      if (!a || !b) continue;
      const ax = b.pos[0] - a.pos[0], az = b.pos[2] - a.pos[2], len2 = ax * ax + az * az || 1;
      const t = Math.max(0, Math.min(1, ((x - a.pos[0]) * ax + (z - a.pos[2]) * az) / len2));
      const px = a.pos[0] + ax * t, pz = a.pos[2] + az * t;
      offer({
        distance: Math.hypot(x - px, z - pz),
        height: a.pos[1] + (b.pos[1] - a.pos[1]) * t,
        s: a.s + (b.s - a.s) * t,
      });
    }
    if (candidates.length === 0 || candidates[0].distance < 1e-9 || candidates.length === 1) {
      return candidates[0] ?? null;
    }
    const [nearest, alternate] = candidates;
    const transition = Math.min(1, Math.max(0, (alternate.distance - nearest.distance) / 12));
    return {
      distance: nearest.distance,
      height: nearest.height + (alternate.height - nearest.height) * transition,
      s: nearest.s,
    };
  };
  const flat = road.halfWidth + o.verge;
  const height = (x: number, z: number): number => {
    const w = wild(x, z);
    const n = nearest(x, z);
    if (!n) return w;
    if (n.distance <= flat) return n.height;
    const e = 0.25;
    const wildSlope = Math.hypot(
      (wild(x + e, z) - wild(x - e, z)) / (2 * e),
      (wild(x, z + e) - wild(x, z - e)) / (2 * e),
    );
    const slopeBudget = Math.max(tanMaxSlope * 0.01, tanMaxSlope - wildSlope - roadGrade);
    const shoulder = Math.max(o.minShoulder, SHOULDER_K * Math.abs(w - n.height) / slopeBudget);
    const t = (n.distance - flat) / shoulder;
    if (t >= 1) return w;
    return n.height + (w - n.height) * smooth(t);
  };
  return { road, height, wild, nearest };
}

/**
 * Row-major heightfield (`(n + 1) * (n + 1)` vertices: `out[i * (n + 1) + j]` where `i` steps along +Z and `j` steps along +X)
 * matching Three.js `PlaneGeometry` vertex order.
 * For Rapier `ColliderDesc.heightfield` (column-major), use `sampleRapierHeightfield`, `transposeHeightfield`,
 * or pass `layout="row-major"` to `<KhrHeightfield>` / `<KolmoTerrain>`.
 */
export function sampleHeightfield(t: Terrain, origin: V3, size: number, n: number, out?: Float32Array): Float32Array {
  if (!Number.isInteger(n) || n < 1) throw new RangeError("sampleHeightfield: n must be an integer >= 1");
  if (!(size > 0)) throw new RangeError("sampleHeightfield: size must be > 0");
  const total = (n + 1) * (n + 1);
  const dst = out && out.length === total ? out : new Float32Array(total);
  for (let i = 0; i <= n; i++) {
    const z = origin[2] + (i / n) * size;
    const rowBase = i * (n + 1);
    for (let j = 0; j <= n; j++) {
      dst[rowBase + j] = t.height(origin[0] + (j / n) * size, z);
    }
  }
  return dst;
}

/**
 * Column-major heightfield (`(n + 1) * (n + 1)` vertices: `out[j * (n + 1) + i]` where `j` steps along +X and `i` steps along +Z)
 * ready for Rapier WASM `ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size })`,
 * `@khr3/core` `<KhrHeightfield>`, and `@pinkaphant/kolmo` `<Terrain>`.
 */
export function sampleRapierHeightfield(t: Terrain, origin: V3, size: number, n: number, out?: Float32Array): Float32Array {
  if (!Number.isInteger(n) || n < 1) throw new RangeError("sampleRapierHeightfield: n must be an integer >= 1");
  if (!(size > 0)) throw new RangeError("sampleRapierHeightfield: size must be > 0");
  const strideZ = n + 1;
  const total = strideZ * strideZ;
  const dst = out && out.length === total ? out : new Float32Array(total);
  for (let j = 0; j <= n; j++) {
    const x = origin[0] + (j / n) * size;
    const colBase = j * strideZ;
    for (let i = 0; i <= n; i++) {
      dst[colBase + i] = t.height(x, origin[2] + (i / n) * size);
    }
  }
  return dst;
}

/**
 * Transposes an `(n + 1) * (n + 1)` square height grid in O(N^2) between row-major (`sampleHeightfield`)
 * and Rapier column-major (`sampleRapierHeightfield`).
 */
export function transposeHeightfield(grid: ArrayLike<number>, n: number, out?: Float32Array): Float32Array {
  if (!Number.isInteger(n) || n < 1) throw new RangeError("transposeHeightfield: n must be an integer >= 1");
  const stride = n + 1;
  const expected = stride * stride;
  if (grid.length !== expected) {
    throw new RangeError(`transposeHeightfield: expected (${n} + 1)^2 = ${expected} samples, got ${grid.length}`);
  }
  const src = out === grid ? new Float32Array(grid) : grid;
  const dst = out && out.length === expected ? out : new Float32Array(expected);
  for (let i = 0; i <= n; i++) {
    const rowBase = i * stride;
    for (let j = 0; j <= n; j++) {
      dst[j * stride + i] = src[rowBase + j];
    }
  }
  return dst;
}
