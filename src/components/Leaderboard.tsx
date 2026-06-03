import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Trophy, X, Loader2, Flag, Check, Pencil } from "lucide-react";
import {
  getTopScores,
  reportScore,
  submitScore,
} from "@/lib/leaderboard.functions";

export function leaderboardQueryKey() {
  return ["leaderboard", "top"] as const;
}

const NAME_KEY = "stick-bridge-player-name";
const NAME_CHANGED_AT_KEY = "stick-bridge-name-changed-at";
const NAME_CHANGE_COUNT_KEY = "stick-bridge-name-change-count";
const TOKEN_KEY = "stick-bridge-client-token";
const REPORTED_KEY = "stick-bridge-reported-ids";
const NAME_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const FREE_CHANGES_AFTER_INITIAL = 1;

function formatRemaining(ms: number): string {
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
  if (days <= 1) return "less than a day";
  return `${days} days`;
}

function getClientToken(): string {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t) {
      t =
        (globalThis.crypto?.randomUUID?.() ??
          Math.random().toString(36).slice(2) + Date.now().toString(36)) + "";
      localStorage.setItem(TOKEN_KEY, t);
    }
    return t;
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

function loadReported(): Set<string> {
  try {
    const raw = localStorage.getItem(REPORTED_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}
function saveReported(set: Set<string>) {
  try {
    localStorage.setItem(REPORTED_KEY, JSON.stringify(Array.from(set)));
  } catch {
    /* noop */
  }
}

// ---- Player name hook ---------------------------------------------------

const NAME_CHANGE_EVENT = "stick-bridge-name-change";

export function usePlayerName() {
  const [name, setNameState] = useState<string | null>(null);
  const [changedAt, setChangedAt] = useState<number | null>(null);
  const [changeCount, setChangeCount] = useState(0);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const read = () => {
      try {
        const saved = localStorage.getItem(NAME_KEY);
        setNameState(saved ?? null);
        const ts = localStorage.getItem(NAME_CHANGED_AT_KEY);
        const tn = ts ? Number(ts) : NaN;
        setChangedAt(Number.isFinite(tn) ? tn : null);
        const cc = localStorage.getItem(NAME_CHANGE_COUNT_KEY);
        const cn = cc ? Number(cc) : NaN;
        setChangeCount(Number.isFinite(cn) ? cn : 0);
      } catch {
        /* noop */
      }
    };
    read();
    setHydrated(true);
    const onChange = () => read();
    window.addEventListener(NAME_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(NAME_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const setName = useCallback(
    (n: string): { ok: true } | { ok: false; error: string } => {
      const trimmed = n.trim();
      // First-time set is free. The next change after that is also free.
      // After that, the monthly cooldown applies between changes.
      if (changedAt != null && changeCount > FREE_CHANGES_AFTER_INITIAL) {
        const elapsed = Date.now() - changedAt;
        if (elapsed < NAME_CHANGE_COOLDOWN_MS) {
          return {
            ok: false,
            error: `You can only change your name once a month. Try again in ${formatRemaining(
              NAME_CHANGE_COOLDOWN_MS - elapsed,
            )}.`,
          };
        }
      }
      const now = Date.now();
      const nextCount = changeCount + 1;
      setNameState(trimmed);
      setChangedAt(now);
      setChangeCount(nextCount);
      try {
        localStorage.setItem(NAME_KEY, trimmed);
        localStorage.setItem(NAME_CHANGED_AT_KEY, String(now));
        localStorage.setItem(NAME_CHANGE_COUNT_KEY, String(nextCount));
        window.dispatchEvent(new Event(NAME_CHANGE_EVENT));
      } catch {
        /* noop */
      }
      return { ok: true };
    },
    [changedAt, changeCount],
  );


  // Cooldown only kicks in after the initial set + one free change.
  const cooldownActive = changeCount > FREE_CHANGES_AFTER_INITIAL;
  const nextChangeAvailableAt =
    cooldownActive && changedAt != null
      ? changedAt + NAME_CHANGE_COOLDOWN_MS
      : null;
  const canChangeName =
    !cooldownActive ||
    changedAt == null ||
    Date.now() >= (nextChangeAvailableAt ?? 0);

  return { name, setName, hydrated, canChangeName, nextChangeAvailableAt };
}


// ---- Auto-submit hook ---------------------------------------------------

export function useAutoSubmitScore(opts: {
  score: number;
  gameOver: boolean;
  name: string | null;
  onSubmitted: (entry: { id: string; name: string; score: number }) => void;
}) {
  const submit = useServerFn(submitScore);
  const queryClient = useQueryClient();
  const lastKeyRef = useRef<string | null>(null);
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">(
    "idle",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opts.gameOver) {
      lastKeyRef.current = null;
      setStatus("idle");
      setError(null);
      return;
    }
    if (!opts.name || opts.score <= 0) return;
    const key = `${opts.name}:${opts.score}`;
    if (lastKeyRef.current === key) return;
    lastKeyRef.current = key;

    setStatus("submitting");
    setError(null);
    submit({
      data: { name: opts.name, score: opts.score, clientToken: getClientToken() },
    })
      .then((res) => {
        if (!res.ok) {
          setError(res.error);
          setStatus("error");
          return;
        }
        queryClient.invalidateQueries({ queryKey: leaderboardQueryKey() });
        opts.onSubmitted({ id: res.id, name: opts.name!, score: opts.score });
        setStatus("done");
      })
      .catch((err) => {
        console.error(err);
        setError("Network error");
        setStatus("error");
      });
  }, [opts, submit, queryClient]);

  return { status, error };
}

// ---- Name setup form ----------------------------------------------------

function NameForm({
  initial,
  onSave,
  onCancel,
  title,
  notice,
  externalError,
}: {
  initial: string;
  onSave: (name: string) => void;
  onCancel?: () => void;
  title: string;
  notice?: string;
  externalError?: string | null;
}) {
  const [value, setValue] = useState(initial);
  const [err, setErr] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed.length < 1 || trimmed.length > 20) {
      setErr("Name must be 1–20 characters");
      return;
    }
    if (!/^[\p{L}\p{N} _.\-!?]+$/u.test(trimmed)) {
      setErr("Letters, numbers, spaces only");
      return;
    }
    setErr(null);
    onSave(trimmed);
  };

  const shownError = err ?? externalError ?? null;

  return (
    <form onSubmit={submit} className="p-6 text-center">
      <Trophy size={28} className="mx-auto text-yellow-300" />
      <h3 className="mt-3 font-display text-base font-black uppercase tracking-[0.18em]">
        {title}
      </h3>
      <p className="mt-1 text-xs text-white/60">
        This name shows on the leaderboard for every score you set. You can only
        change it once a month.
      </p>
      {notice && (
        <p className="mt-2 text-[11px] text-yellow-300/90">{notice}</p>
      )}
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={20}
        placeholder="Your name"
        style={{ fontSize: "16px" }}
        className="mt-4 w-full rounded-lg bg-black/40 px-3 py-2.5 text-center text-white outline-none ring-1 ring-white/20 focus:ring-cyan-300"
      />
      {shownError && (
        <p className="mt-2 text-xs text-red-300">{shownError}</p>
      )}
      <button
        type="submit"
        className="mt-4 w-full rounded-lg bg-cyan-300 py-2.5 text-xs font-bold uppercase tracking-[0.2em] text-black transition active:scale-[.98]"
      >
        Save
      </button>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="mt-2 w-full text-center text-[10px] uppercase tracking-[0.25em] text-white/40 hover:text-white/70"
        >
          Cancel
        </button>
      )}
    </form>
  );
}

// ---- Leaderboard --------------------------------------------------------

interface LeaderboardProps {
  open: boolean;
  onClose: () => void;
  highlightId?: string | null;
  highlightName?: string | null;
  highlightScore?: number | null;
}

export function Leaderboard({
  open,
  onClose,
  highlightId,
  highlightName,
  highlightScore,
}: LeaderboardProps) {
  const fetchTop = useServerFn(getTopScores);
  const report = useServerFn(reportScore);
  const queryClient = useQueryClient();
  const { name, setName, hydrated, canChangeName, nextChangeAvailableAt } =
    usePlayerName();
  const [nameError, setNameError] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: leaderboardQueryKey(),
    queryFn: () => fetchTop(),
    enabled: open && hydrated && !!name,
    staleTime: 10_000,
  });

  const [reported, setReported] = useState<Set<string>>(() => new Set());
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const token = useMemo(() => (open ? getClientToken() : ""), [open]);

  useEffect(() => {
    if (open) setReported(loadReported());
  }, [open]);

  useEffect(() => {
    if (!open) {
      setEditing(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleReport = async (id: string) => {
    if (reported.has(id) || reportingId) return;
    setReportingId(id);
    try {
      const res = await report({ data: { scoreId: id, reporterToken: token } });
      if (res.ok) {
        const next = new Set(reported);
        next.add(id);
        setReported(next);
        saveReported(next);
        if (res.hidden) {
          queryClient.invalidateQueries({ queryKey: leaderboardQueryKey() });
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setReportingId(null);
    }
  };

  if (!open) return null;

  const entries = data?.entries ?? [];
  const showNameSetup = hydrated && (!name || editing);

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-md">
      <div
        className="relative mx-4 flex w-full max-w-sm flex-col rounded-2xl bg-black/70 text-white shadow-2xl"
        style={{
          maxHeight: "85dvh",
          boxShadow:
            "0 0 0 1px rgba(125,249,255,0.35), 0 18px 48px -12px rgba(0,0,0,0.7)",
          animation: "lb-in 240ms cubic-bezier(.2,.9,.25,1.05) both",
        }}
      >
        <button
          onClick={onClose}
          aria-label="Close leaderboard"
          className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
        >
          <X size={16} />
        </button>

        {showNameSetup ? (
          <NameForm
            initial={name ?? ""}
            title={name ? "Change your name" : "Pick your name"}
            notice={
              name && !canChangeName && nextChangeAvailableAt
                ? `Locked until ${new Date(
                    nextChangeAvailableAt,
                  ).toLocaleDateString()}`
                : undefined
            }
            externalError={nameError}
            onSave={(n) => {
              const res = setName(n);
              if (res.ok) {
                setNameError(null);
                setEditing(false);
              } else {
                setNameError(res.error);
              }
            }}
            onCancel={
              name
                ? () => {
                    setNameError(null);
                    setEditing(false);
                  }
                : undefined
            }
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col p-5">
            <div className="mb-4 flex items-center gap-2">
              <Trophy size={20} className="text-yellow-300" />
              <h2 className="font-display text-lg font-black uppercase tracking-[0.18em]">
                Leaderboard
              </h2>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-1">

              {isLoading && (
                <div className="flex items-center justify-center py-10 text-white/70">
                  <Loader2 size={20} className="animate-spin" />
                </div>
              )}
              {isError && (
                <div className="py-8 text-center text-sm text-red-300">
                  Couldn't load the leaderboard.
                  <button onClick={() => refetch()} className="ml-2 underline">
                    Retry
                  </button>
                </div>
              )}
              {!isLoading && !isError && entries.length === 0 && (
                <div className="py-10 text-center text-sm text-white/60">
                  No scores yet. Be the first!
                </div>
              )}
              {!isLoading && !isError && entries.length > 0 && (
                <ol className="space-y-1">
                  {entries.map((e, i) => {
                    const isMe =
                      (highlightId && e.id === highlightId) ||
                      (highlightName != null &&
                        highlightScore != null &&
                        e.name === highlightName &&
                        e.score === highlightScore) ||
                      (name != null && e.name === name);
                    const didReport = reported.has(e.id);
                    return (
                      <li
                        key={e.id}
                        className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm tabular-nums transition ${
                          isMe
                            ? "bg-cyan-300/15 ring-1 ring-cyan-300/60"
                            : "bg-white/5"
                        }`}
                      >
                        <span
                          className={`w-7 text-right font-bold ${
                            i === 0
                              ? "text-yellow-300"
                              : i === 1
                                ? "text-slate-200"
                                : i === 2
                                  ? "text-amber-500"
                                  : "text-white/50"
                          }`}
                        >
                          {i + 1}
                        </span>
                        <span className="flex-1 truncate">{e.name}</span>
                        <span className="font-bold text-white">{e.score}</span>
                        {!isMe && (
                          <button
                            onClick={() => handleReport(e.id)}
                            disabled={didReport || reportingId === e.id}
                            aria-label={didReport ? "Reported" : `Report ${e.name}`}
                            title={
                              didReport ? "Reported" : "Report inappropriate name"
                            }
                            className={`ml-1 flex h-7 w-7 items-center justify-center rounded-md transition ${
                              didReport
                                ? "text-emerald-300/80"
                                : "text-white/40 hover:bg-white/10 hover:text-red-300"
                            } disabled:cursor-default`}
                          >
                            {didReport ? <Check size={13} /> : <Flag size={13} />}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="mt-3 flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-white/40">
              <span>Tap the flag to report</span>
              <button
                onClick={() => setEditing(true)}
                title={
                  name && !canChangeName && nextChangeAvailableAt
                    ? `Name change unlocks ${new Date(
                        nextChangeAvailableAt,
                      ).toLocaleDateString()}`
                    : "Change name"
                }
                className="inline-flex items-center gap-1 text-white/60 transition hover:text-white"
              >
                <Pencil size={11} />
                {name ?? "Set name"}
                {name && !canChangeName && (
                  <span className="ml-1 normal-case tracking-normal text-white/40">
                    (locked)
                  </span>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      <style>{`
        @keyframes lb-in {
          0% { opacity: 0; transform: translateY(8px) scale(.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </div>
  );
}
