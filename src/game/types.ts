export interface PlatformMotion {
  axis: "x" | "y" | "xy";
  ampX: number;
  ampY: number;
  speed: number; // rad/frame
  phase: number;
  originX: number;
  originY: number;
  perfectOffset: number; // perfect.x - x at spawn
}

export interface Platform {
  x: number;
  y: number; // top surface in world coords
  w: number;
  perfect: { x: number; w: number };
  motion?: PlatformMotion;
  frozen?: boolean;
}

export interface Stick {
  baseX: number;
  baseY: number;
  len: number;
  angle: number; // radians; 0 = horizontal forward, +PI/2 = straight up, -PI/2 = straight down
  growing: boolean;
}

export interface Hero {
  w: number;
  h: number;
  x: number;
  y: number;
  bobPhase: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  age: number;
  size: number;
  col: string;
}

export interface Cloud {
  x: number;
  y: number;
  s: number;
  drift: number;
  layer: number;
  alpha: number;
}

export type Phase =
  | "aiming"
  | "extending"
  | "walkingToTip"
  | "rotating"
  | "walking"
  | "shifting"
  | "falling"
  | "gameover";

export interface Aim {
  angle: number;
  dir: 1 | -1;
  speed: number; // rad/frame
}

export interface GameState {
  W: number;
  H: number;
  horizonY: number;
  hero: Hero;
  platforms: Platform[];
  stick: Stick;
  aim: Aim;
  camera: number;
  phase: Phase;
  difficulty: number;
  particles: Particle[];
  clouds: Cloud[];
  sun: { x: number; y: number; r: number };
  score: number;
  lastPerfect: boolean;
  perfectFlash: number;
  shake: number;
}
