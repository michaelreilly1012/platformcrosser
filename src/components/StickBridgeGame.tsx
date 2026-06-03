import { useCallback, useEffect, useRef, useState } from "react";
import { GameHUD } from "./GameHUD";

import {
  clamp,
  createInitialState,
  easeOutCubic,
  nextPlatform,
  PLATFORM_THICKNESS,
  updatePlatformMotion,
} from "@/game/engine";
import type { GameState } from "@/game/types";
import {
  beep,
  getAudio,
  setMusicVolume,
  setSfxVolume,
  startMusic,
  stopMusic,
  sweep,
} from "@/game/audio";

const LOGICAL_W = 480;
const LOGICAL_H = 800;
const GROW_SPEED = 4.6; // px per frame
const WALK_SPEED = 3.2; // px per frame along bridge

export function StickBridgeGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<GameState>(createInitialState(LOGICAL_W, LOGICAL_H));
  const rafRef = useRef<number | null>(null);
  const pressingRef = useRef(false);
  const soundRef = useRef(true);

  const [score, setScore] = useState(0);
  const [best, setBest] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [gameOver, setGameOver] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [musicVol, setMusicVol] = useState(0.6);
  const [sfxVol, setSfxVol] = useState(1);

  useEffect(() => {
    try {
      const m =
        localStorage.getItem("stick-bridge-music-vol") ??
        localStorage.getItem("stick-bridge-rain-vol");
      const s = localStorage.getItem("stick-bridge-sfx-vol");
      if (m != null) setMusicVol(parseFloat(m));
      if (s != null) setSfxVol(parseFloat(s));
    } catch {
      /* noop */
    }
  }, []);

  useEffect(() => {
    setMusicVolume(musicVol);
    try {
      localStorage.setItem("stick-bridge-music-vol", String(musicVol));
    } catch {
      /* noop */
    }
  }, [musicVol]);

  useEffect(() => {
    setSfxVolume(sfxVol);
    try {
      localStorage.setItem("stick-bridge-sfx-vol", String(sfxVol));
    } catch {
      /* noop */
    }
  }, [sfxVol]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("stick-bridge-best");
      if (saved) setBest(parseInt(saved, 10) || 0);
    } catch {
      /* noop */
    }
  }, []);

  const saveBest = useCallback((v: number) => {
    try {
      localStorage.setItem("stick-bridge-best", String(v));
    } catch {
      /* noop */
    }
  }, []);

  const continueUsedRef = useRef(false);
  const respawnPendingRef = useRef(false);
  const [continueUsed, setContinueUsed] = useState(false);

  const restart = useCallback(() => {
    stateRef.current = createInitialState(LOGICAL_W, LOGICAL_H);
    setScore(0);
    setGameOver(false);
    continueUsedRef.current = false;
    respawnPendingRef.current = false;
    setContinueUsed(false);
  }, []);

  const continueRun = useCallback(() => {
    if (continueUsedRef.current) return;
    continueUsedRef.current = true;
    setContinueUsed(true);
    respawnPendingRef.current = true;
    setGameOver(false);
  }, []);


  // ------------------ INPUT ------------------
  const handleDown = useCallback(() => {
    if (!hasInteracted) setHasInteracted(true);
    getAudio();
    if (soundRef.current) startMusic();
    const g = stateRef.current;
    if (g.phase !== "aiming") return;
    // target platform keeps moving until the bridge actually hits it
    // lock angle from current aim
    g.stick.angle = g.aim.angle;
    g.stick.len = 0;
    g.stick.growing = true;
    g.phase = "extending";
    pressingRef.current = true;
    if (soundRef.current) sweep(280, 720, 1.5, 0.04);
  }, [hasInteracted]);

  const handleUp = useCallback(() => {
    const g = stateRef.current;
    if (g.phase !== "extending") return;
    g.stick.growing = false;
    pressingRef.current = false;
    if (soundRef.current) beep(620, 0.06, "triangle", 0.06);
    // start walking to the tip; rotation evaluation happens after
    walkToTipPendingRef.current = true;
  }, []);

  // pending walk-to-tip handoff from input → tick
  const walkToTipPendingRef = useRef(false);

  // Keyboard fallback
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        handleDown();
      }
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        e.preventDefault();
        handleUp();
      }
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    return () => {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, [handleDown, handleUp]);

  // ------------------ GAME LOOP ------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    type WalkAnim = {
      active: boolean;
      t: number;
      target: number;
      // mode: walking out to tip (after release), or walking inward onto landed platform
      mode: "toTip" | "toLanding";
      perfect: boolean;
      // angle to use during walking (locked at start, snapped on land)
      angle: number;
      onDone: (() => void) | null;
    };
    let walkAnim: WalkAnim = {
      active: false,
      t: 0,
      target: 0,
      mode: "toTip",
      perfect: false,
      angle: 0,
      onDone: null,
    };

    type RotAnim = {
      active: boolean;
      vel: number; // angular velocity (rad/frame), starts ~0, becomes more negative
    };
    let rotAnim: RotAnim = { active: false, vel: 0 };

    let fallAnim:
      | { active: false }
      | { active: true; vy: number; t: number } = { active: false };

    let shiftAnim:
      | { active: false }
      | {
          active: true;
          t: number;
          dur: number;
          from: number;
          to: number;
          perfect: boolean;
        } = { active: false };

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const beginShift = (perfect: boolean) => {
      const g = stateRef.current;
      const next = g.platforms[1];
      const targetCam =
        next.x + next.w - 4 - (g.platforms[0].x + g.platforms[0].w - 4);
      shiftAnim = {
        active: true,
        t: 0,
        dur: 30,
        from: g.camera,
        to: g.camera + targetCam,
        perfect,
      };
      g.phase = "shifting";
    };

    const beginFall = () => {
      const g = stateRef.current;
      g.phase = "falling";
      fallAnim = { active: true, vy: 1.5, t: 0 };
      if (soundRef.current) beep(120, 0.5, "sawtooth", 0.07);
    };

    const spawnParticles = (x: number, y: number, count = 18) => {
      const g = stateRef.current;
      for (let i = 0; i < count; i++) {
        g.particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 4,
          vy: -Math.random() * 4 - 0.5,
          life: 40 + Math.random() * 30,
          age: 0,
          size: 2 + Math.random() * 4,
          col: `hsl(${30 + Math.random() * 25},95%,${55 + Math.random() * 15}%)`,
        });
      }
    };

    const onLanded = (perfect: boolean) => {
      const g = stateRef.current;
      g.lastPerfect = perfect;
      if (perfect) {
        g.perfectFlash = 30;
        const p = g.platforms[1];
        spawnParticles(p.perfect.x + p.perfect.w / 2, p.y - 2, 22);
        if (soundRef.current) {
          beep(880, 0.08, "triangle", 0.06);
          setTimeout(() => beep(1320, 0.1, "triangle", 0.05), 70);
        }
      } else if (soundRef.current) {
        beep(540, 0.07, "sine", 0.05);
      }
      beginShift(perfect);
    };

    const finishShift = () => {
      const g = stateRef.current;
      g.platforms.shift();
      const last = g.platforms[g.platforms.length - 1];
      g.platforms.push(nextPlatform(last, g.difficulty, g.H, g.W, g.score));
      const gain = g.lastPerfect ? 2 : 1;
      g.score += gain;
      setScore(g.score);
      setBest((b) => {
        if (g.score > b) {
          saveBest(g.score);
          return g.score;
        }
        return b;
      });
      const first = g.platforms[0];
      first.frozen = true; // stand-on platform stays still
      g.stick = {
        baseX: first.x + first.w - 4,
        baseY: first.y,
        len: 0,
        angle: 0,
        growing: false,
      };
      g.hero.x = first.x + first.w - g.hero.w - 8;
      g.hero.y = first.y - g.hero.h;
      g.aim = {
        angle: -Math.PI / 2,
        dir: 1,
        speed: clamp(0.04 + g.score * 0.001, 0.04, 0.07),
      };
      g.difficulty = clamp(0.04 + g.score * 0.03, 0, 1);
      g.phase = "aiming";
    };

    // ---------- VISUAL CONSTANTS ----------
    const PAL = {
      glassFill1: "rgba(180,220,255,0.18)",
      glassFill2: "rgba(120,160,220,0.30)",
      glassEdge: "rgba(140,220,255,0.9)",
      glassTop: "rgba(255,255,255,0.55)",
      glassBot: "rgba(120,200,255,0.6)",
      cyanGlow: "rgba(120,220,255,0.55)",
      flameOuter: "rgba(255,140,60,0.9)",
      flameInner: "rgba(220,250,255,0.95)",
      perfectBar: "#7df9ff",
      suitBody: "#0a1330",
      suitTrim: "#5fe6ff",
      visor: "#7df9ff",
      reactor: "#ff3aa0",
      beamCore: "#ffffff",
      beamGlow: "#5fe6ff",
      nozzle: "#1a2238",
    };

    // seeded starfield
    const stars: { x: number; y: number; a: number; r: number }[] = [];
    {
      let seed = 1337;
      const rng = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0xffffffff;
      };
      for (let i = 0; i < 80; i++) {
        stars.push({
          x: rng() * LOGICAL_W,
          y: rng() * LOGICAL_H * 0.7,
          a: 0.25 + rng() * 0.7,
          r: rng() < 0.85 ? 0.8 : 1.4,
        });
      }
    }

    let frame = 0;

    // ---------- DRAW ----------
    const draw = (cssW: number, cssH: number) => {
      const g = stateRef.current;
      const dpr = window.devicePixelRatio || 1;
      frame++;

      const scale = Math.min(cssW / LOGICAL_W, cssH / LOGICAL_H);
      const offX = (cssW - LOGICAL_W * scale) / 2;
      const offY = (cssH - LOGICAL_H * scale) / 2;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const sky = ctx.createLinearGradient(0, 0, 0, cssH);
      sky.addColorStop(0, "#0a1d3a");
      sky.addColorStop(0.4, "#0b1140");
      sky.addColorStop(0.8, "#06081f");
      sky.addColorStop(1, "#02030c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, cssW, cssH);

      const shakeX = g.shake > 0 ? (Math.random() - 0.5) * g.shake : 0;
      const shakeY = g.shake > 0 ? (Math.random() - 0.5) * g.shake : 0;

      ctx.setTransform(
        dpr * scale,
        0,
        0,
        dpr * scale,
        dpr * (offX + shakeX),
        dpr * (offY + shakeY),
      );

      // STARS
      stars.forEach((st) => {
        const tw = 0.6 + 0.4 * Math.sin(frame * 0.04 + st.x);
        ctx.fillStyle = `rgba(200,230,255,${st.a * tw})`;
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fill();
      });

      // (moon removed)

      // MIST STREAKS
      g.clouds.forEach((c) => {
        c.x -= c.drift * 0.6;
        if (c.x < -260) c.x = LOGICAL_W + 120;
        const alpha = c.alpha * (0.18 + c.layer * 0.06);
        const w = c.s * 90;
        const h = c.s * 4;
        const grd = ctx.createLinearGradient(c.x - w, c.y, c.x + w, c.y);
        grd.addColorStop(0, "rgba(120,200,255,0)");
        grd.addColorStop(0.5, `rgba(160,220,255,${alpha})`);
        grd.addColorStop(1, "rgba(120,200,255,0)");
        ctx.fillStyle = grd;
        ctx.fillRect(c.x - w, c.y - h / 2, w * 2, h);
      });

      // CRYSTALLINE SPIRES (back layer)
      const mountainShift = -g.camera * 0.15;
      ctx.fillStyle = "rgba(30,60,110,0.55)";
      ctx.beginPath();
      ctx.moveTo(0, g.horizonY);
      for (let i = -1; i <= 6; i++) {
        const bx = i * 120 + (mountainShift % 240);
        ctx.lineTo(bx + 30, g.horizonY - 60);
        ctx.lineTo(bx + 60, g.horizonY - 110);
        ctx.lineTo(bx + 90, g.horizonY - 50);
        ctx.lineTo(bx + 120, g.horizonY);
      }
      ctx.lineTo(LOGICAL_W, g.horizonY);
      ctx.lineTo(LOGICAL_W, LOGICAL_H);
      ctx.lineTo(0, LOGICAL_H);
      ctx.fill();
      // rim light
      ctx.strokeStyle = "rgba(120,220,255,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = -1; i <= 6; i++) {
        const bx = i * 120 + (mountainShift % 240);
        ctx.moveTo(bx + 30, g.horizonY - 60);
        ctx.lineTo(bx + 60, g.horizonY - 110);
        ctx.lineTo(bx + 90, g.horizonY - 50);
      }
      ctx.stroke();

      // closer spires
      ctx.fillStyle = "rgba(8,18,40,0.85)";
      ctx.beginPath();
      ctx.moveTo(0, g.horizonY);
      for (let i = -1; i <= 8; i++) {
        const bx = i * 90 + ((mountainShift * 1.6) % 180);
        ctx.lineTo(bx + 22, g.horizonY - 35);
        ctx.lineTo(bx + 45, g.horizonY - 70);
        ctx.lineTo(bx + 68, g.horizonY - 30);
        ctx.lineTo(bx + 90, g.horizonY);
      }
      ctx.lineTo(LOGICAL_W, g.horizonY);
      ctx.lineTo(LOGICAL_W, LOGICAL_H);
      ctx.lineTo(0, LOGICAL_H);
      ctx.fill();

      // World layer (camera applied)
      ctx.save();
      ctx.translate(-g.camera, 0);

      // floating glass platforms with boosters
      g.platforms.forEach((p, idx) => {
        // cyan glow shadow below
        const shGrad = ctx.createRadialGradient(
          p.x + p.w / 2,
          p.y + PLATFORM_THICKNESS + 28,
          0,
          p.x + p.w / 2,
          p.y + PLATFORM_THICKNESS + 28,
          p.w * 0.7,
        );
        shGrad.addColorStop(0, "rgba(95,230,255,0.35)");
        shGrad.addColorStop(1, "rgba(95,230,255,0)");
        ctx.fillStyle = shGrad;
        ctx.beginPath();
        ctx.ellipse(
          p.x + p.w / 2,
          p.y + PLATFORM_THICKNESS + 28,
          p.w * 0.7,
          18,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();

        // BOOSTERS — two nozzles + flames hanging below platform
        // Each motion axis gets its own signature flame color:
        //   horizontal (x) → cyan, vertical (y) → magenta, diagonal (xy) → lime
        const flameHue = p.motion
          ? p.motion.axis === "x"
            ? 190
            : p.motion.axis === "y"
              ? 300
              : 95
          : null;
        const flameOuterCol =
          flameHue !== null
            ? `hsla(${flameHue}, 95%, 60%, 0.9)`
            : PAL.flameOuter;
        const flameInnerCol =
          flameHue !== null
            ? `hsla(${flameHue}, 100%, 88%, 0.95)`
            : PAL.flameInner;
        const flameGlowCol =
          flameHue !== null
            ? `hsla(${flameHue}, 95%, 65%, 0.55)`
            : "rgba(255,170,80,0.55)";
        const flameGlowEdge =
          flameHue !== null
            ? `hsla(${flameHue}, 95%, 65%, 0)`
            : "rgba(255,170,80,0)";
        // Intensity scales with motion amplitude; flicker speed scales with motion speed
        const motionAmp = p.motion
          ? Math.hypot(p.motion.ampX, p.motion.ampY)
          : 0;
        // amp ranges roughly 20–70 → intensity 0..1
        const intensity = p.motion ? Math.min(1, motionAmp / 70) : 0;
        // speed ranges roughly 0.018–0.035 → flicker multiplier ~1..3
        const flickerMul = p.motion ? 1 + (p.motion.speed / 0.035) * 2 : 1;
        const sizeBoost = 1 + intensity * 0.9; // up to ~1.9x flame height
        const widthBoost = 1 + intensity * 0.5;
        const glowBoost = 1 + intensity * 0.7;

        const noz = [p.x + p.w * 0.2, p.x + p.w * 0.8];
        noz.forEach((nx, ni) => {
          const nyTop = p.y + PLATFORM_THICKNESS;
          // nozzle housing
          ctx.fillStyle = PAL.nozzle;
          ctx.fillRect(nx - 4, nyTop, 8, 6);
          ctx.fillStyle = "rgba(95,230,255,0.5)";
          ctx.fillRect(nx - 4, nyTop + 5, 8, 1);
          // flame oscillation (flicker speed scales with platform speed)
          const osc = Math.sin(frame * 0.35 * flickerMul + idx * 1.3 + ni * 1.7);
          const flameH = (14 + osc * 4) * sizeBoost;
          const flameW = 4 * widthBoost;
          const innerW = 1.6 * widthBoost;
          const glowR = 22 * glowBoost;
          // glow
          const fg = ctx.createRadialGradient(nx, nyTop + 8, 0, nx, nyTop + 8, glowR);
          fg.addColorStop(0, flameGlowCol);
          fg.addColorStop(1, flameGlowEdge);
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(nx, nyTop + 8, glowR, 0, Math.PI * 2);
          ctx.fill();
          // outer flame
          ctx.fillStyle = flameOuterCol;
          ctx.beginPath();
          ctx.ellipse(nx, nyTop + 6 + flameH / 2, flameW, flameH / 2, 0, 0, Math.PI * 2);
          ctx.fill();
          // inner core
          ctx.fillStyle = flameInnerCol;
          ctx.beginPath();
          ctx.ellipse(nx, nyTop + 6 + flameH / 2, innerW, flameH / 2.4, 0, 0, Math.PI * 2);
          ctx.fill();
        });

        // GLASS BODY (rounded rect)
        const r = 6;
        ctx.beginPath();
        ctx.moveTo(p.x + r, p.y);
        ctx.lineTo(p.x + p.w - r, p.y);
        ctx.quadraticCurveTo(p.x + p.w, p.y, p.x + p.w, p.y + r);
        ctx.lineTo(p.x + p.w, p.y + PLATFORM_THICKNESS - r);
        ctx.quadraticCurveTo(
          p.x + p.w,
          p.y + PLATFORM_THICKNESS,
          p.x + p.w - r,
          p.y + PLATFORM_THICKNESS,
        );
        ctx.lineTo(p.x + r, p.y + PLATFORM_THICKNESS);
        ctx.quadraticCurveTo(
          p.x,
          p.y + PLATFORM_THICKNESS,
          p.x,
          p.y + PLATFORM_THICKNESS - r,
        );
        ctx.lineTo(p.x, p.y + r);
        ctx.quadraticCurveTo(p.x, p.y, p.x + r, p.y);
        ctx.closePath();
        const gGrad = ctx.createLinearGradient(0, p.y, 0, p.y + PLATFORM_THICKNESS);
        gGrad.addColorStop(0, PAL.glassFill1);
        gGrad.addColorStop(1, PAL.glassFill2);
        ctx.fillStyle = gGrad;
        ctx.fill();
        ctx.strokeStyle = PAL.glassEdge;
        ctx.lineWidth = 1;
        ctx.stroke();

        // segmented panel lines
        ctx.strokeStyle = "rgba(140,220,255,0.35)";
        ctx.lineWidth = 1;
        for (let k = 1; k < 3; k++) {
          const px = p.x + (p.w * k) / 3;
          ctx.beginPath();
          ctx.moveTo(px, p.y + 2);
          ctx.lineTo(px, p.y + PLATFORM_THICKNESS - 2);
          ctx.stroke();
        }

        // top highlight + bottom edge
        ctx.fillStyle = PAL.glassTop;
        ctx.fillRect(p.x + r, p.y, p.w - r * 2, 1);
        ctx.fillStyle = PAL.glassBot;
        ctx.fillRect(p.x + r, p.y + PLATFORM_THICKNESS - 1, p.w - r * 2, 1);

        // perfect zone — glowing cyan bar
        ctx.shadowColor = PAL.perfectBar;
        ctx.shadowBlur = 10;
        ctx.fillStyle = PAL.perfectBar;
        ctx.fillRect(p.perfect.x, p.y - 1, p.perfect.w, 3);
        ctx.shadowBlur = 0;

        // moving-platform direction indicator
        if (p.motion) {
          const m = p.motion;
          ctx.strokeStyle = "rgba(125,249,255,0.7)";
          ctx.lineWidth = 1.2;
          const cx = p.x + p.w / 2;
          const cy = p.y - 8;
          const drawArrow = (dx: number, dy: number) => {
            const len = 6;
            ctx.beginPath();
            ctx.moveTo(cx - dx * len, cy - dy * len);
            ctx.lineTo(cx + dx * len, cy + dy * len);
            // arrowhead at + end
            const px1 = cx + dx * len;
            const py1 = cy + dy * len;
            const ang = Math.atan2(dy, dx);
            ctx.moveTo(px1, py1);
            ctx.lineTo(px1 - 3 * Math.cos(ang - 0.5), py1 - 3 * Math.sin(ang - 0.5));
            ctx.moveTo(px1, py1);
            ctx.lineTo(px1 - 3 * Math.cos(ang + 0.5), py1 - 3 * Math.sin(ang + 0.5));
            // arrowhead at - end
            ctx.moveTo(cx - dx * len, cy - dy * len);
            ctx.lineTo(
              cx - dx * len + 3 * Math.cos(ang - 0.5),
              cy - dy * len + 3 * Math.sin(ang - 0.5),
            );
            ctx.moveTo(cx - dx * len, cy - dy * len);
            ctx.lineTo(
              cx - dx * len + 3 * Math.cos(ang + 0.5),
              cy - dy * len + 3 * Math.sin(ang + 0.5),
            );
            ctx.stroke();
          };
          if (m.axis === "x") drawArrow(1, 0);
          else if (m.axis === "y") drawArrow(0, 1);
          else {
            const norm = Math.hypot(m.ampX, m.ampY) || 1;
            drawArrow(m.ampX / norm, m.ampY / norm);
          }
        }
      });

      // Stick — energy beam at locked angle
      const s = g.stick;
      if (s.len > 0) {
        const dx = Math.cos(s.angle);
        const dy = -Math.sin(s.angle);
        const tipX = s.baseX + s.len * dx;
        const tipY = s.baseY + s.len * dy;
        ctx.shadowColor = PAL.beamGlow;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = PAL.beamGlow;
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(s.baseX, s.baseY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = PAL.beamCore;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(s.baseX, s.baseY);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
      }

      // Aim arrow indicator
      if (g.phase === "aiming") {
        const ax = s.baseX;
        const ay = s.baseY;
        const len = 70;
        const dx = Math.cos(g.aim.angle);
        const dy = -Math.sin(g.aim.angle);
        const tx = ax + len * dx;
        const ty = ay + len * dy;
        ctx.shadowColor = PAL.beamGlow;
        ctx.shadowBlur = 12;
        ctx.strokeStyle = "rgba(95,230,255,0.55)";
        ctx.lineWidth = 8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = "#eafdff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        const ah = 10;
        const left = g.aim.angle + Math.PI - 0.5;
        const right = g.aim.angle + Math.PI + 0.5;
        ctx.fillStyle = "#eafdff";
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx + ah * Math.cos(left), ty - ah * Math.sin(left));
        ctx.lineTo(tx + ah * Math.cos(right), ty - ah * Math.sin(right));
        ctx.closePath();
        ctx.fill();
      }

      // Hero — neon exosuit runner
      const h = g.hero;
      const bob =
        g.phase === "walkingToTip" || g.phase === "walking"
          ? Math.sin(h.bobPhase) * 1.5
          : 0;
      const hx = h.x;
      const hy = h.y + bob;
      // backpack thruster nubs
      ctx.fillStyle = PAL.nozzle;
      ctx.fillRect(hx - 2, hy + 8, 3, 8);
      // body
      ctx.fillStyle = PAL.suitBody;
      ctx.fillRect(hx, hy, h.w, h.h - 6);
      // trim piping
      ctx.strokeStyle = PAL.suitTrim;
      ctx.lineWidth = 1;
      ctx.strokeRect(hx + 0.5, hy + 0.5, h.w - 1, h.h - 7);
      ctx.beginPath();
      ctx.moveTo(hx + h.w / 2, hy + 2);
      ctx.lineTo(hx + h.w / 2, hy + h.h - 8);
      ctx.stroke();
      // reactor (pulse)
      const pulse = 0.6 + 0.4 * Math.sin(frame * 0.18);
      ctx.shadowColor = PAL.reactor;
      ctx.shadowBlur = 8 * pulse;
      ctx.fillStyle = PAL.reactor;
      ctx.fillRect(hx + h.w / 2 - 2, hy + h.h / 2 - 2, 4, 4);
      ctx.shadowBlur = 0;
      // legs
      ctx.fillStyle = PAL.suitBody;
      ctx.fillRect(hx + 4, hy + h.h - 6, 4, 6);
      ctx.fillRect(hx + h.w - 8, hy + h.h - 6, 4, 6);
      ctx.fillStyle = PAL.suitTrim;
      ctx.fillRect(hx + 4, hy + h.h - 6, 4, 1);
      ctx.fillRect(hx + h.w - 8, hy + h.h - 6, 4, 1);
      // helmet
      ctx.fillStyle = PAL.suitBody;
      ctx.beginPath();
      ctx.arc(hx + h.w / 2, hy - 4, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PAL.suitTrim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(hx + h.w / 2, hy - 4, 8, 0, Math.PI * 2);
      ctx.stroke();
      // visor band
      ctx.shadowColor = PAL.visor;
      ctx.shadowBlur = 6;
      ctx.fillStyle = PAL.visor;
      ctx.fillRect(hx + h.w / 2 - 6, hy - 5, 12, 2.5);
      ctx.shadowBlur = 0;

      // particles
      g.particles.forEach((p) => {
        const a = 1 - p.age / p.life;
        ctx.fillStyle = p.col.replace("hsl", "hsla").replace(")", `,${a})`);
        ctx.fillRect(p.x, p.y, p.size, p.size);
      });

      ctx.restore();

      if (g.perfectFlash > 0) {
        ctx.fillStyle = `rgba(125,249,255,${(g.perfectFlash / 30) * 0.18})`;
        ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);
      }
    };

    // ---------- TICK ----------
    let lastTickTs = 0;
    const tick = (ts?: number) => {
      const g = stateRef.current;
      // dt scale: 1.0 at 60fps, 2.0 at 30fps (Low Power Mode), etc.
      // Clamped so a hidden tab / huge stutter can't catapult physics.
      const now = ts ?? performance.now();
      const rawDt = lastTickTs ? (now - lastTickTs) / (1000 / 60) : 1;
      lastTickTs = now;
      const dt = Math.max(0.5, Math.min(4, rawDt));
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;

      // Respawn requested via "watch ad to continue" — reset hero onto the
      // last safe platform and clear all in-flight animations. Score, best,
      // difficulty, camera and the upcoming platforms stay intact.
      if (respawnPendingRef.current) {
        respawnPendingRef.current = false;
        const first = g.platforms[0];
        if (first) {
          first.frozen = true;
          g.stick = {
            baseX: first.x + first.w - 4,
            baseY: first.y,
            len: 0,
            angle: 0,
            growing: false,
          };
          g.hero.x = first.x + first.w - g.hero.w - 8;
          g.hero.y = first.y - g.hero.h;
          g.aim = {
            angle: -Math.PI / 2,
            dir: 1,
            speed: clamp(0.04 + g.score * 0.001, 0.04, 0.07),
          };
        }
        g.shake = 0;
        g.phase = "aiming";
        walkAnim = {
          active: false,
          t: 0,
          target: 0,
          mode: "toTip",
          perfect: false,
          angle: 0,
          onDone: null,
        };
        rotAnim = { active: false, vel: 0 };
        fallAnim = { active: false };
        shiftAnim = { active: false };
        pressingRef.current = false;
        walkToTipPendingRef.current = false;
      }

      g.hero.bobPhase += 0.4 * dt;


      // animate moving platforms (skips frozen ones)
      const motionFrame = (g as unknown as { _mf?: number })._mf ?? 0;
      (g as unknown as { _mf: number })._mf = motionFrame + dt;
      g.platforms.forEach((pl) => updatePlatformMotion(pl, motionFrame));

      // moving-platform collision with the bridge while hero is climbing/rotating
      if (g.phase === "walkingToTip" || g.phase === "rotating") {
        const a = g.stick.angle;
        const x1 = g.stick.baseX;
        const y1 = g.stick.baseY;
        const x2 = x1 + g.stick.len * Math.cos(a);
        const y2 = y1 - g.stick.len * Math.sin(a);
        const segHitsRect = (
          rx1: number,
          ry1: number,
          rx2: number,
          ry2: number,
        ) => {
          let t0 = 0;
          let t1 = 1;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const ps = [-dx, dx, -dy, dy];
          const qs = [x1 - rx1, rx2 - x1, y1 - ry1, ry2 - y1];
          for (let i = 0; i < 4; i++) {
            if (ps[i] === 0) {
              if (qs[i] < 0) return false;
            } else {
              const r = qs[i] / ps[i];
              if (ps[i] < 0) {
                if (r > t1) return false;
                if (r > t0) t0 = r;
              } else {
                if (r < t0) return false;
                if (r < t1) t1 = r;
              }
            }
          }
          return t0 <= t1;
        };
        for (let i = 1; i < g.platforms.length; i++) {
          const p = g.platforms[i];
          if (!p.motion || p.frozen) continue;
          if (
            segHitsRect(p.x, p.y, p.x + p.w, p.y + PLATFORM_THICKNESS)
          ) {
            // Moving platform made contact with the bridge — freeze in place.
            // The bridge intersects the platform rect, so the rotation/landing
            // check will find a valid landing angle on its own.
            p.frozen = true;
          }
        }
      }

      g.particles.forEach((p) => {
        p.age += dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 0.18 * dt;
      });
      g.particles = g.particles.filter((p) => p.age < p.life);

      if (g.perfectFlash > 0) g.perfectFlash = Math.max(0, g.perfectFlash - dt);
      if (g.shake > 0) g.shake *= Math.pow(0.85, dt);

      // aiming sweep
      if (g.phase === "aiming") {
        g.aim.angle += g.aim.dir * g.aim.speed * dt;
        if (g.aim.angle >= Math.PI / 2) {
          g.aim.angle = Math.PI / 2;
          g.aim.dir = -1;
        } else if (g.aim.angle <= -Math.PI / 2) {
          g.aim.angle = -Math.PI / 2;
          g.aim.dir = 1;
        }
      }

      // extending
      if (g.phase === "extending" && g.stick.growing) {
        const prevLen = g.stick.len;
        g.stick.len += GROW_SPEED * dt;
        if (g.stick.len > 900) g.stick.len = 900;

        // Swept tip check: test the segment from prev-tip → current-tip
        // against every forward platform so a fast-growing or steeply-angled
        // stick can't tunnel through a thin platform top in one frame.
        const dxE = Math.cos(g.stick.angle);
        const dyE = -Math.sin(g.stick.angle);
        const ax = g.stick.baseX + prevLen * dxE;
        const ay = g.stick.baseY + prevLen * dyE;
        const bx = g.stick.baseX + g.stick.len * dxE;
        const by = g.stick.baseY + g.stick.len * dyE;
        const sweepHits = (
          rx1: number,
          ry1: number,
          rx2: number,
          ry2: number,
        ) => {
          let t0 = 0;
          let t1 = 1;
          const sdx = bx - ax;
          const sdy = by - ay;
          const ps = [-sdx, sdx, -sdy, sdy];
          const qs = [ax - rx1, rx2 - ax, ay - ry1, ry2 - ay];
          for (let i = 0; i < 4; i++) {
            if (ps[i] === 0) {
              if (qs[i] < 0) return false;
            } else {
              const r = qs[i] / ps[i];
              if (ps[i] < 0) {
                if (r > t1) return false;
                if (r > t0) t0 = r;
              } else {
                if (r < t0) return false;
                if (r < t1) t1 = r;
              }
            }
          }
          return t0 <= t1;
        };

        for (let i = 1; i < g.platforms.length; i++) {
          const pl = g.platforms[i];
          if (pl.frozen && i !== 1) continue;
          if (!sweepHits(pl.x, pl.y, pl.x + pl.w, pl.y + PLATFORM_THICKNESS))
            continue;
          if (i === 1) {
            // shatter glass burst (existing behavior for the next platform)
            const cx = pl.x + pl.w / 2;
            const cy = pl.y + PLATFORM_THICKNESS / 2;
            for (let k = 0; k < 36; k++) {
              g.particles.push({
                x: cx + (Math.random() - 0.5) * pl.w * 0.8,
                y: cy + (Math.random() - 0.5) * PLATFORM_THICKNESS,
                vx: (Math.random() - 0.5) * 6,
                vy: -Math.random() * 3 - 0.5,
                life: 50 + Math.random() * 30,
                age: 0,
                size: 2 + Math.random() * 3,
                col: `hsl(${190 + Math.random() * 30},95%,${70 + Math.random() * 15}%)`,
              });
            }
            g.platforms.splice(1, 1);
            const last = g.platforms[g.platforms.length - 1];
            g.platforms.push(
              nextPlatform(last, g.difficulty, g.H, g.W, g.score),
            );
            g.shake = 8;
            if (soundRef.current) {
              beep(180, 0.18, "sawtooth", 0.08);
              setTimeout(() => beep(90, 0.25, "sawtooth", 0.07), 60);
            }
            break;
          } else {
            // freeze a further moving platform that the bridge has touched,
            // so the walk-to-tip handler can land on a stationary target.
            pl.frozen = true;
          }
        }
      }

      // begin walking to tip after release
      if (walkToTipPendingRef.current && g.phase === "extending") {
        walkToTipPendingRef.current = false;
        walkAnim = {
          active: true,
          t: 0,
          target: g.stick.len,
          mode: "toTip",
          perfect: false,
          angle: g.stick.angle,
          onDone: null,
        };
        g.phase = "walkingToTip";
      }

      // walk along stick (toTip or toLanding)
      if (walkAnim.active) {
        const prevT = walkAnim.t;
        walkAnim.t += WALK_SPEED * dt;
        const dist = Math.min(walkAnim.t, walkAnim.target);
        const dx = Math.cos(walkAnim.angle);
        const dy = -Math.sin(walkAnim.angle);
        const px = g.stick.baseX + dist * dx;
        const py = g.stick.baseY + dist * dy;
        g.hero.x = px - g.hero.w / 2;
        g.hero.y = py - g.hero.h;

        // Mid-walk landing: when walking outward along a downward-aimed stick,
        // any platform top the hero's path crosses counts as a landing so the
        // hero can never slip through a platform while heading for the tip.
        let midLanded = false;
        if (walkAnim.mode === "toTip" && dy > 0.001) {
          const prevDist = Math.min(prevT, walkAnim.target);
          let bestT = Infinity;
          let bestIdx = -1;
          for (let i = 1; i < g.platforms.length; i++) {
            const pl = g.platforms[i];
            if (pl.y <= g.stick.baseY + 0.5) continue;
            const tCross = (pl.y - g.stick.baseY) / dy;
            if (tCross < prevDist - 0.001 || tCross > dist + 0.001) continue;
            const xCross = g.stick.baseX + tCross * dx;
            if (xCross < pl.x || xCross > pl.x + pl.w) continue;
            if (tCross < bestT) {
              bestT = tCross;
              bestIdx = i;
            }
          }
          if (bestIdx === 1) {
            const pl = g.platforms[1];
            pl.frozen = true;
            const xCross = g.stick.baseX + bestT * dx;
            const perfect =
              xCross >= pl.perfect.x &&
              xCross <= pl.perfect.x + pl.perfect.w;
            g.stick.len = bestT;
            g.hero.x = xCross - g.hero.w / 2;
            g.hero.y = pl.y - g.hero.h;
            walkAnim = {
              active: false,
              t: 0,
              target: 0,
              mode: "toTip",
              perfect: false,
              angle: 0,
              onDone: null,
            };
            onLanded(perfect);
            midLanded = true;
          }
        }

        if (!midLanded && walkAnim.t >= walkAnim.target) {
          const cb = walkAnim.onDone;
          const wasMode = walkAnim.mode;
          const wasPerfect = walkAnim.perfect;
          walkAnim = {
            active: false,
            t: 0,
            target: 0,
            mode: "toTip",
            perfect: false,
            angle: 0,
            onDone: null,
          };
          if (wasMode === "toTip") {
            // start rotating bridge downward around base
            rotAnim = { active: true, vel: 0 };
            g.phase = "rotating";
          } else {
            // landed
            if (cb) cb();
            else onLanded(wasPerfect);
          }
        }
      }

      // rotating bridge with gravity until it lands or passes -90°
      if (rotAnim.active && g.phase === "rotating") {
        // angular acceleration (gravity-like)
        rotAnim.vel -= 0.0035 * dt; // becomes more negative each frame
        // clamp velocity for sanity
        if (rotAnim.vel < -0.16) rotAnim.vel = -0.16;
        const prevAngle = g.stick.angle;
        let newAngle = prevAngle + rotAnim.vel * dt;

        // Swept tip-segment vs platform-top intersection. Robust against
        // moving platforms because we use each platform's current rect rather
        // than its position at some analytically-derived angle.
        const len = g.stick.len;
        const baseX = g.stick.baseX;
        const baseY = g.stick.baseY;
        const prevTipX = baseX + len * Math.cos(prevAngle);
        const prevTipY = baseY - len * Math.sin(prevAngle);
        const newTipX = baseX + len * Math.cos(newAngle);
        const newTipY = baseY - len * Math.sin(newAngle);

        let landed = false;
        let landedPerfect = false;
        let snapAngle = newAngle;
        let bestU = Infinity;
        const next = g.platforms[1];
        if (next) {
          const dyT = newTipY - prevTipY;
          if (dyT > 1e-6 && prevTipY <= next.y + 0.5 && newTipY >= next.y - 0.001) {
            const u = (next.y - prevTipY) / dyT;
            if (u >= 0 && u <= 1) {
              const xAt = prevTipX + (newTipX - prevTipX) * u;
              if (xAt >= next.x && xAt <= next.x + next.w) {
                landed = true;
                bestU = u;
                snapAngle = prevAngle + (newAngle - prevAngle) * u;
                landedPerfect =
                  xAt >= next.perfect.x &&
                  xAt <= next.perfect.x + next.perfect.w;
              }
            }
          }
        }
        void bestU;

        if (landed) {
          // freeze platform now that the bridge has connected
          if (g.platforms[1]) g.platforms[1].frozen = true;
          g.stick.angle = snapAngle;
          // snap hero to landing point on next platform
          const dx2 = Math.cos(snapAngle);
          const tipX = g.stick.baseX + g.stick.len * dx2;
          g.hero.x = tipX - g.hero.w / 2;
          g.hero.y = (g.platforms[1]?.y ?? g.hero.y) - g.hero.h;
          rotAnim = { active: false, vel: 0 };
          onLanded(landedPerfect);
        } else if (newAngle <= -Math.PI / 2) {
          // bridge fully vertical — hero falls
          g.stick.angle = -Math.PI / 2;
          rotAnim = { active: false, vel: 0 };
          // hero detaches from tip and falls straight down
          const dx2 = Math.cos(g.stick.angle);
          const dy2 = -Math.sin(g.stick.angle);
          const tipX = g.stick.baseX + g.stick.len * dx2;
          const tipY = g.stick.baseY + g.stick.len * dy2;
          g.hero.x = tipX - g.hero.w / 2;
          g.hero.y = tipY - g.hero.h;
          g.shake = 6;
          beginFall();
        } else {
          g.stick.angle = newAngle;
          // hero rides at the tip
          const dx2 = Math.cos(newAngle);
          const dy2 = -Math.sin(newAngle);
          const tipX = g.stick.baseX + g.stick.len * dx2;
          const tipY = g.stick.baseY + g.stick.len * dy2;
          g.hero.x = tipX - g.hero.w / 2;
          g.hero.y = tipY - g.hero.h;
        }
      }

      // fall
      if (fallAnim.active) {
        fallAnim.t += dt;
        fallAnim.vy += 0.6 * dt;
        g.hero.y += fallAnim.vy * dt;
        if (g.hero.y > LOGICAL_H + 40) {
          fallAnim = { active: false };
          g.phase = "gameover";
          setGameOver(true);
        }
      }

      // shift
      if (shiftAnim.active) {
        shiftAnim.t += dt;
        const p = shiftAnim.t / shiftAnim.dur;
        const e = easeOutCubic(Math.min(1, p));
        g.camera = shiftAnim.from + (shiftAnim.to - shiftAnim.from) * e;
        if (shiftAnim.t >= shiftAnim.dur) {
          shiftAnim = { active: false };
          finishShift();
        }
      }

      draw(cssW, cssH);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      ro.disconnect();
    };
  }, [saveBest]);

  useEffect(() => {
    soundRef.current = soundOn;
    if (soundOn) startMusic();
    else stopMusic();
  }, [soundOn]);

  useEffect(() => () => stopMusic(), []);

  return (
    <div className="relative h-full w-full overflow-hidden bg-black select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.preventDefault();
          handleDown();
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          handleUp();
        }}
        onPointerCancel={handleUp}
        onPointerLeave={() => {
          if (pressingRef.current) handleUp();
        }}
        className="absolute inset-0 h-full w-full touch-none"
        style={{ touchAction: "none" }}
      />
      <GameHUD
        score={score}
        best={best}
        soundOn={soundOn}
        onToggleSound={() => setSoundOn((v) => !v)}
        showHint={!hasInteracted}
        gameOver={gameOver}
        onRestart={restart}
        musicVolume={musicVol}
        sfxVolume={sfxVol}
        onMusicVolumeChange={setMusicVol}
        onSfxVolumeChange={setSfxVol}
        canContinue={!continueUsed && score > 0}
        onContinue={continueRun}

      />
    </div>
  );
}
