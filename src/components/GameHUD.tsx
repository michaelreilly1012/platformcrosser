import { useEffect, useRef, useState } from "react";
import {
  Volume2,
  VolumeX,
  RotateCcw,
  Music2,
  Zap,
  Trophy,
  Play,
  Loader2,
} from "lucide-react";
import {
  Leaderboard,
  useAutoSubmitScore,
  usePlayerName,
} from "./Leaderboard";
import {
  isRewardedAdAvailable,
  showRewardedAd,
} from "@/lib/rewarded-ad";


interface Props {
  score: number;
  best: number;
  soundOn: boolean;
  onToggleSound: () => void;
  showHint: boolean;
  gameOver: boolean;
  onRestart: () => void;
  musicVolume: number;
  sfxVolume: number;
  onMusicVolumeChange: (v: number) => void;
  onSfxVolumeChange: (v: number) => void;
  canContinue: boolean;
  onContinue: () => void;
}


export function GameHUD({
  score,
  best,
  soundOn,
  onToggleSound,
  showHint,
  gameOver,
  onRestart,
  musicVolume,
  sfxVolume,
  onMusicVolumeChange,
  onSfxVolumeChange,
  canContinue,
  onContinue,
}: Props) {

  const [open, setOpen] = useState(false);
  const [lbOpen, setLbOpen] = useState(false);
  const [submitted, setSubmitted] = useState<{
    id: string;
    name: string;
    score: number;
  } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { name: playerName } = usePlayerName();

  const autoSubmit = useAutoSubmitScore({
    score,
    gameOver,
    name: playerName,
    onSubmitted: setSubmitted,
  });

  // Reset submission highlight when a new game starts
  useEffect(() => {
    if (!gameOver) setSubmitted(null);
  }, [gameOver]);


  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current && !panelRef.current.contains(t)) {
        const trigger = panelRef.current.parentElement?.querySelector("button");
        if (trigger && trigger.contains(t)) return;
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);

  return (
    <>
      {/* Top bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between p-4">
        <div className="pointer-events-auto relative">
          <button
            onClick={() => setOpen((v) => !v)}
            onDoubleClick={onToggleSound}
            aria-label="Audio settings"
            aria-expanded={open}
            className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
              open
                ? "bg-white text-black"
                : "bg-black/25 text-white hover:bg-black/40"
            }`}
          >
            {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>

          {open && (
            <div
              ref={panelRef}
              className="absolute left-0 top-12 w-60 rounded-2xl bg-black/55 p-4 text-white shadow-xl backdrop-blur-md"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.2em] text-white/70">
                  Audio Mix
                </span>
                <button
                  onClick={onToggleSound}
                  className="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] text-white/80 ring-1 ring-white/20 transition hover:bg-white/10"
                >
                  {soundOn ? "On" : "Muted"}
                </button>
              </div>

              <div className="space-y-4">
                <VolumeSlider
                  icon={<Music2 size={14} />}
                  label="Music"
                  value={musicVolume}
                  onChange={onMusicVolumeChange}
                />
                <VolumeSlider
                  icon={<Zap size={14} />}
                  label="Game SFX"
                  value={sfxVolume}
                  onChange={onSfxVolumeChange}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col items-center text-white drop-shadow-lg">
          <div className="font-display text-5xl font-black leading-none tabular-nums">
            {score}
          </div>
          <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-white/80">
            Best {best}
          </div>
        </div>

        <div className="pointer-events-auto">
          <button
            onClick={() => setLbOpen(true)}
            aria-label="Open leaderboard"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/25 text-white backdrop-blur-md transition hover:bg-black/40"
          >
            <Trophy size={18} />
          </button>
        </div>
      </div>

      {/* Hint */}
      {showHint && !gameOver && (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 flex justify-center">
          <div className="rounded-full bg-black/35 px-5 py-2 text-sm font-medium text-white backdrop-blur-md animate-pulse">
            Tap to lock the angle, hold for length
          </div>
        </div>
      )}

      {/* Game over */}
      {gameOver && (
        <GameOverPanel
          score={score}
          best={best}
          onRestart={onRestart}
          submitted={submitted}
          playerName={playerName}
          submitStatus={autoSubmit.status}
          submitError={autoSubmit.error}
          onShowLeaderboard={() => setLbOpen(true)}
          canContinue={canContinue}
          onContinue={onContinue}
        />

      )}


      <Leaderboard
        open={lbOpen}
        onClose={() => setLbOpen(false)}
        highlightId={submitted?.id ?? null}
        highlightName={submitted?.name ?? null}
        highlightScore={submitted?.score ?? null}
      />
    </>
  );
}

function useCountUp(target: number, duration = 600) {
  const [val, setVal] = useState(0);
  useEffect(() => {
    let raf = 0;
    const start = performance.now();
    const from = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setVal(Math.round(from + (target - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return val;
}

function GameOverPanel({
  score,
  best,
  onRestart,
  submitted,
  playerName,
  submitStatus,
  submitError,
  onShowLeaderboard,
  canContinue,
  onContinue,
}: {
  score: number;
  best: number;
  onRestart: () => void;
  submitted: { id: string; name: string; score: number } | null;
  playerName: string | null;
  submitStatus: "idle" | "submitting" | "done" | "error";
  submitError: string | null;
  onShowLeaderboard: () => void;
  canContinue: boolean;
  onContinue: () => void;
}) {
  const animScore = useCountUp(score, 550);
  const animBest = useCountUp(best, 700);
  const adAvailable = isRewardedAdAvailable();
  const [adState, setAdState] = useState<"idle" | "loading" | "error">("idle");

  const handleWatchAd = async () => {
    if (!adAvailable || adState === "loading") return;
    setAdState("loading");
    try {
      const result = await showRewardedAd();
      if (result === "rewarded") {
        // Component will unmount as gameOver flips false; no further state.
        onContinue();
      } else {
        setAdState("error");
      }
    } catch {
      setAdState("error");
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
      <div
        className="pointer-events-auto mx-6 w-full max-w-sm text-center"
        style={{ animation: "go-in 380ms cubic-bezier(.2,.9,.25,1.05) both" }}
      >
        <h2
          className="font-display text-3xl font-black uppercase tracking-[0.18em]"
          style={{
            color: "#eafcff",
            textShadow:
              "0 0 12px rgba(125,249,255,0.65), 0 0 28px rgba(125,249,255,0.35)",
          }}
        >
          Game Over
        </h2>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <StatTile label="Score" value={animScore} accent />
          <StatTile label="Best" value={animBest} />
        </div>

        {score > 0 && (
          <div className="mt-4 min-h-[1.25rem] text-xs uppercase tracking-[0.2em]">
            {!playerName && (
              <button
                onClick={onShowLeaderboard}
                className="inline-flex items-center gap-1.5 text-cyan-200/90 underline-offset-4 hover:underline"
              >
                <Trophy size={13} /> Set a name to join the leaderboard
              </button>
            )}
            {playerName && submitStatus === "submitting" && (
              <span className="text-white/60">Submitting…</span>
            )}
            {playerName && submitStatus === "done" && submitted && (
              <button
                onClick={onShowLeaderboard}
                className="inline-flex items-center gap-1.5 text-cyan-200/90 underline-offset-4 hover:underline"
              >
                <Trophy size={13} /> Submitted as {submitted.name}
              </button>
            )}
            {playerName && submitStatus === "error" && (
              <span className="text-red-300/90">
                {submitError ?? "Submit failed"}
              </span>
            )}
          </div>
        )}

        {canContinue && (
          <div className="mt-4">
            <button
              onClick={handleWatchAd}
              disabled={!adAvailable || adState === "loading"}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-300/60 bg-cyan-300/10 px-6 py-3 text-xs font-bold uppercase tracking-[0.22em] text-cyan-100 transition hover:bg-cyan-300/15 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                boxShadow: adAvailable
                  ? "0 0 0 1px rgba(125,249,255,0.35), 0 8px 24px -10px rgba(95,230,255,0.45)"
                  : undefined,
              }}
            >
              {adState === "loading" ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Loading ad…
                </>
              ) : (
                <>
                  <Play size={14} strokeWidth={2.5} />
                  {adAvailable
                    ? "Watch ad to continue"
                    : "Continue — available in app"}
                </>
              )}
            </button>
            {adState === "error" && (
              <p className="mt-2 text-[10px] uppercase tracking-[0.2em] text-red-300/90">
                Ad unavailable — try again or restart
              </p>
            )}
          </div>
        )}

        <button
          onClick={onRestart}
          className="group relative mt-3 inline-flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl px-6 py-3.5 text-sm font-bold uppercase tracking-[0.25em] transition active:scale-[.98]"
          style={{
            color: "#001821",
            background:
              "linear-gradient(180deg, #b8f6ff 0%, #5fe6ff 50%, #2ec4e6 100%)",
            boxShadow:
              "0 0 0 1px rgba(125,249,255,0.7), 0 10px 30px -8px rgba(95,230,255,0.6), inset 0 1px 0 rgba(255,255,255,0.7)",
          }}
        >
          <RotateCcw size={16} strokeWidth={2.75} />
          RESTART
        </button>
      </div>


      <style>{`
        @keyframes go-in {
          0% { opacity: 0; transform: translateY(8px) scale(.94); filter: blur(6px); }
          60% { filter: blur(0); }
          100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
        }
      `}</style>
    </div>
  );
}

function StatTile({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <div
      className="rounded-xl px-3 py-3"
      style={{
        background: accent
          ? "linear-gradient(180deg, rgba(125,249,255,0.10), rgba(125,249,255,0.03))"
          : "rgba(255,255,255,0.03)",
        boxShadow: `inset 0 0 0 1px ${accent ? "rgba(125,249,255,0.45)" : "rgba(125,249,255,0.18)"}`,
      }}
    >
      <div
        className="text-[9px] uppercase tracking-[0.3em]"
        style={{ color: "rgba(125,249,255,0.75)" }}
      >
        {label}
      </div>
      <div
        className="mt-1 font-display text-3xl font-black tabular-nums"
        style={{
          color: "#f4ffff",
          textShadow: accent
            ? "0 0 14px rgba(125,249,255,0.7)"
            : "0 0 8px rgba(125,249,255,0.35)",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function VolumeSlider({
  icon,
  label,
  value,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 text-white/85">
          {icon}
          {label}
        </span>
        <span className="tabular-nums text-white/60">
          {Math.round(value * 100)}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-white"
      />
    </div>
  );
}
