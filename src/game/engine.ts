import type { Cloud, GameState, Platform, PlatformMotion } from "./types";

export const rand = (a: number, b: number) => Math.random() * (b - a) + a;
export const clamp = (v: number, a: number, b: number) =>
  Math.max(a, Math.min(b, v));
export const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);

const PLAT_THICK = 16;

// Moving-platform tunables
export const MOVING_UNLOCK_SCORE = 5;
const MOVING_PROB_AT_UNLOCK = 0.2;
const MOVING_PROB_MAX = 0.8;
const MOVING_PROB_MAX_SCORE = 80;

export function makePlatform(x: number, y: number, w: number): Platform {
  const pw = Math.max(8, Math.floor(w * 0.18));
  return {
    x,
    y,
    w,
    perfect: { x: x + (w - pw) / 2, w: pw },
  };
}

function maybeAttachMotion(p: Platform, score: number): void {
  if (score < MOVING_UNLOCK_SCORE) return;
  const t = clamp(
    (score - MOVING_UNLOCK_SCORE) /
      (MOVING_PROB_MAX_SCORE - MOVING_UNLOCK_SCORE),
    0,
    1,
  );
  const prob = MOVING_PROB_AT_UNLOCK + (MOVING_PROB_MAX - MOVING_PROB_AT_UNLOCK) * t;
  if (Math.random() > prob) return;

  const r = Math.random();
  const axis: PlatformMotion["axis"] = r < 0.34 ? "y" : r < 0.68 ? "x" : "xy";
  const ampX = axis === "y" ? 0 : rand(25, 55);
  const ampY = axis === "x" ? 0 : rand(20, 40);
  const speed = rand(0.018, 0.035);
  p.motion = {
    axis,
    ampX,
    ampY,
    speed,
    phase: Math.random() * Math.PI * 2,
    originX: p.x,
    originY: p.y,
    perfectOffset: p.perfect.x - p.x,
  };
}

export function updatePlatformMotion(p: Platform, frame: number): void {
  if (!p.motion || p.frozen) return;
  const m = p.motion;
  const t = frame * m.speed + m.phase;
  const nx = m.originX + Math.sin(t) * m.ampX;
  const ny = m.originY + Math.cos(t) * m.ampY;
  p.x = nx;
  p.y = ny;
  p.perfect.x = nx + m.perfectOffset;
}

export const PLATFORM_THICKNESS = PLAT_THICK;

export function nextPlatform(
  prev: Platform,
  difficulty: number,
  H: number,
  W?: number,
  score: number = 0,
): Platform {
  let gapMin = 80 + difficulty * 120;
  let gapMax = 160 + difficulty * 200;

  if (typeof W === "number" && W > 0) {
    const visibleCap = Math.max(60, W - 220);
    gapMax = Math.min(gapMax, visibleCap);
    gapMin = Math.min(gapMin, gapMax - 20);
  }
  const gap = rand(gapMin, gapMax);

  const wMin = Math.max(40, 110 - difficulty * 60);
  const wMax = Math.max(60, 150 - difficulty * 70);
  const w = rand(wMin, wMax);

  const dyRange = 80 + difficulty * 140;
  const minY = H * 0.28;
  const maxY = H * 0.7;
  let y = prev.y + rand(-dyRange, dyRange);
  y = clamp(y, minY, maxY);

  const p = makePlatform(prev.x + prev.w + gap, y, w);
  maybeAttachMotion(p, score);
  return p;
}

export function initClouds(W: number, H: number): Cloud[] {
  const clouds: Cloud[] = [];
  const baseCount = 12;
  for (let i = 0; i < baseCount; i++) {
    const layer = (i % 3) + 1;
    clouds.push({
      x: Math.random() * (W * 1.8),
      y: 30 + Math.random() * (H * 0.55),
      s: 0.6 + Math.random() * 1.4,
      drift: 0.15 + Math.random() * 0.6,
      layer,
      alpha: 0.35 + Math.random() * 0.45,
    });
  }
  return clouds;
}

export function createInitialState(W: number, H: number): GameState {
  const horizonY = Math.floor(H * 0.82);
  const startY = Math.floor(H * 0.55);
  const platforms: Platform[] = [];
  platforms.push(makePlatform(40, startY, 120));

  let last = platforms[0];
  for (let i = 0; i < 4; i++) {
    last = nextPlatform(last, 0.04, H, W);
    platforms.push(last);
  }

  const heroW = 22;
  const heroH = 28;
  const heroX = platforms[0].x + platforms[0].w - heroW - 8;
  const heroY = platforms[0].y - heroH;

  return {
    W,
    H,
    horizonY,
    platforms,
    hero: { w: heroW, h: heroH, x: heroX, y: heroY, bobPhase: 0 },
    stick: {
      baseX: platforms[0].x + platforms[0].w - 4,
      baseY: platforms[0].y,
      len: 0,
      angle: 0,
      growing: false,
    },
    aim: { angle: -Math.PI / 2, dir: 1, speed: 0.04 },
    camera: 0,
    phase: "aiming",
    difficulty: 0.04,
    particles: [],
    clouds: initClouds(W, H),
    sun: { x: W * 0.78, y: horizonY - 120, r: 56 },
    score: 0,
    lastPerfect: false,
    perfectFlash: 0,
    shake: 0,
  };
}

export interface LandingResult {
  outcome: "perfect" | "ok" | "miss";
  // distance along the stick where hero stops walking
  walkDist: number;
  // world point where hero stops
  endX: number;
  endY: number;
  landedOnPlatform: boolean;
}

/**
 * Determine if the bridge (segment from base at angle `angle` length `len`)
 * intersects the top edge of the next platform, and where.
 */
export function evaluateLanding(game: GameState): LandingResult {
  const s = game.stick;
  const dx = Math.cos(s.angle);
  const dy = -Math.sin(s.angle); // canvas y grows down
  const tipX = s.baseX + s.len * dx;
  const tipY = s.baseY + s.len * dy;

  const next = game.platforms[1];
  const fallback = (): LandingResult => ({
    outcome: "miss",
    walkDist: s.len,
    endX: tipX,
    endY: tipY,
    landedOnPlatform: false,
  });
  if (!next) return fallback();

  // Solve y(t) = next.y for t in [0, len]
  // baseY + t*dy = next.y  =>  t = (next.y - baseY) / dy
  if (Math.abs(dy) < 1e-6) {
    // horizontal — only lands if base & platform same height
    if (Math.abs(s.baseY - next.y) < 2) {
      // land at tipX if within range
      if (tipX >= next.x && tipX <= next.x + next.w) {
        const perfect =
          tipX >= next.perfect.x && tipX <= next.perfect.x + next.perfect.w;
        return {
          outcome: perfect ? "perfect" : "ok",
          walkDist: s.len,
          endX: tipX,
          endY: tipY,
          landedOnPlatform: true,
        };
      }
    }
    return fallback();
  }

  const t = (next.y - s.baseY) / dy;
  if (t < 0 || t > s.len) return fallback();

  const hitX = s.baseX + t * dx;
  if (hitX < next.x || hitX > next.x + next.w) return fallback();

  const perfect =
    hitX >= next.perfect.x && hitX <= next.perfect.x + next.perfect.w;
  return {
    outcome: perfect ? "perfect" : "ok",
    walkDist: t,
    endX: hitX,
    endY: next.y,
    landedOnPlatform: true,
  };
}
