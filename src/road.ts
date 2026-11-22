/**
 * Spline-first roads. The road is authored (or grown from a seed) first; terrain and towns conform to it.
 * Frame: SI metres, +Y up, +Z forward. Heading 0 faces +Z; positive heading turns +Z toward +X.
 */
import { childSeed, fbm2, mulberry32 } from "./random.js";

export type V3 = [number, number, number];

export interface RoadSample {
  /** Arc length from the start (metres). */
  s: number;
  pos: V3;
  /** Unit horizontal tangent [x, 0, z]. */
  tangent: V3;
  /** Unit horizontal vector pointing to the road's left. */
  left: V3;
}

export interface Road {
  readonly halfWidth: number;
  readonly length: number;
  /** Dense samples every `step` metres (centripetal Catmull-Rom through the control points). */
  readonly samples: readonly RoadSample[];
  readonly step: number;
  /** Interpolated frame at arc length `s` (clamped to the road). */
  at(s: number): RoadSample;
}

function catmull(p0: V3, p1: V3, p2: V3, p3: V3, t: number): V3 {
  // Centripetal parameterisation (alpha = 0.5): no cusps or self-loops on sharp control polygons.
  const d = (a: V3, b: V3) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const lerp = (a: V3, b: V3, ta: number, tb: number): V3 => {
    const w = (u - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };
  const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Build a road through control points. */
export function roadFromPoints(points: readonly V3[], halfWidth: number, step = 1): Road {
  if (points.length < 2) throw new RangeError("road: need at least 2 control points");
  if (!(halfWidth > 0) || !(step > 0)) throw new RangeError("road: halfWidth and step must be > 0");
  const n = points.length;
  const ext = (i: number): V3 => {
    if (i < 0) return [2 * points[0][0] - points[1][0], 2 * points[0][1] - points[1][1], 2 * points[0][2] - points[1][2]];
    if (i >= n) return [2 * points[n - 1][0] - points[n - 2][0], 2 * points[n - 1][1] - points[n - 2][1], 2 * points[n - 1][2] - points[n - 2][2]];
    return points[i];
  };
  const dense: V3[] = [];
  for (let i = 0; i < n - 1; i++) {
    const segLen = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][2] - points[i][2]);
    const k = Math.max(2, Math.ceil(segLen / (step * 0.25)));
    for (let j = 0; j < k; j++) dense.push(catmull(ext(i - 1), ext(i), ext(i + 1), ext(i + 2), j / k));
  }
  dense.push(points[n - 1]);
  // Resample by arc length so samples are evenly spaced.
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][2] - dense[i - 1][2]));
  const length = cum[cum.length - 1];
  const samples: RoadSample[] = [];
  let j = 0;
  for (let s = 0; s <= length + 1e-9; s += step) {
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const w = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    const a = dense[j], b = dense[j + 1];
    const pos: V3 = [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
    const tx = b[0] - a[0], tz = b[2] - a[2], tl = Math.hypot(tx, tz) || 1;
    samples.push({ s, pos, tangent: [tx / tl, 0, tz / tl], left: [tz / tl, 0, -tx / tl] });
  }
  const at = (s: number): RoadSample => {
    const c = Math.min(Math.max(s, 0), samples[samples.length - 1].s);
    const i = Math.min(samples.length - 2, Math.floor(c / step));
    const a = samples[i], b = samples[i + 1] ?? a, w = (c - a.s) / step;
    const pos: V3 = [a.pos[0] + (b.pos[0] - a.pos[0]) * w, a.pos[1] + (b.pos[1] - a.pos[1]) * w, a.pos[2] + (b.pos[2] - a.pos[2]) * w];
    return { s: c, pos, tangent: a.tangent, left: a.left };
  };
  return { halfWidth, length, samples, step, at };
}

export interface GrowRoadOptions {
  length: number;
  halfWidth: number;
  /** Distance between control points (metres). */
  controlSpacing: number;
  /** Maximum heading change between control points (radians). */
  maxTurn: number;
  /** Maximum road grade (rise / run), e.g. 0.08 = 8 %. */
  maxGrade: number;
  /** Height scale of the land the road climbs over (metres). */
  hilliness: number;
  start?: V3;
  heading?: number;
}

/** Grow a road from a seed: a curvature-bounded random walk whose height follows the land, grade-clamped. */
export function growRoad(seed: number, o: GrowRoadOptions): Road {
  const rng = mulberry32(childSeed(seed, "road"));
  const landSeed = childSeed(seed, "road-land");
  const pts: V3[] = [o.start ?? [0, 0, 0]];
  let heading = o.heading ?? 0;
  let turnRate = 0;
  const count = Math.max(2, Math.ceil(o.length / o.controlSpacing));
  for (let i = 1; i <= count; i++) {
    turnRate = 0.6 * turnRate + 0.4 * (rng() * 2 - 1) * o.maxTurn; // smooth, sweeping bends
    heading += Math.max(-o.maxTurn, Math.min(o.maxTurn, turnRate));
    const [px, py, pz] = pts[i - 1];
    const x = px + Math.sin(heading) * o.controlSpacing;
    const z = pz + Math.cos(heading) * o.controlSpacing;
    const want = o.hilliness * fbm2(landSeed, x, z, { wavelength: 400, octaves: 3, gain: 0.5, lacunarity: 2 });
    const maxDy = o.maxGrade * o.controlSpacing;
    pts.push([x, py + Math.max(-maxDy, Math.min(maxDy, want - py)), z]);
  }
  return roadFromPoints(pts, o.halfWidth);
}

/** Maximum grade between consecutive samples. */
export function maxGrade(road: Road): number {
  let g = 0;
  for (let i = 1; i < road.samples.length; i++) {
    const a = road.samples[i - 1], b = road.samples[i];
    g = Math.max(g, Math.abs(b.pos[1] - a.pos[1]) / Math.max(1e-9, b.s - a.s));
  }
  return g;
}
