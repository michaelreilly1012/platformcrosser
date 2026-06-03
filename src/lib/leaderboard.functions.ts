import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

import {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
  pattern,
  DataSet,
} from "obscenity";

export type LeaderboardEntry = {
  id: string;
  name: string;
  score: number;
  created_at: string;
};


// Extend the recommended English dataset with extra slurs / variants.
const extendedDataset = new DataSet<{ originalWord: string }>()
  .addAll(englishDataset)
  .addPhrase((phrase) =>
    phrase
      .setMetadata({ originalWord: "nazi" })
      .addPattern(pattern`nazi`)
      .addPattern(pattern`hitler`),
  )
  .addPhrase((phrase) =>
    phrase
      .setMetadata({ originalWord: "kys" })
      .addPattern(pattern`kys`)
      .addPattern(pattern`killyourself`),
  )
  .addPhrase((phrase) =>
    phrase.setMetadata({ originalWord: "pedo" }).addPattern(pattern`pedo`),
  );

const profanityMatcher = new RegExpMatcher({
  ...extendedDataset.build(),
  ...englishRecommendedTransformers,
});

function containsProfanity(name: string): boolean {
  return profanityMatcher.hasMatch(name);
}


export const getTopScores = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ entries: LeaderboardEntry[] }> => {
    const { data, error } = await supabaseAdmin
      .from("leaderboard_scores")
      .select("id, name, score, created_at")
      .eq("hidden", false)
      .order("score", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(100);

    if (error) {
      console.error("getTopScores error:", error);
      return { entries: [] };
    }
    return { entries: (data ?? []) as LeaderboardEntry[] };
  },
);

const submitSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name required")
    .max(20, "Max 20 characters")
    .regex(/^[\p{L}\p{N} _.\-!?]+$/u, "Invalid characters"),
  score: z.number().int().min(1).max(100000),
  clientToken: z.string().min(8).max(64),
});

export const submitScore = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => submitSchema.parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
      if (containsProfanity(data.name)) {
        return { ok: false, error: "Please choose a different name." };
      }

      // Enforce unique name ownership (case-insensitive) per client token.
      const nameLower = data.name.toLowerCase();
      const { data: owner, error: ownerErr } = await supabaseAdmin
        .from("leaderboard_name_owners")
        .select("client_token")
        .eq("name_lower", nameLower)
        .maybeSingle();

      if (ownerErr) {
        console.error("name owner lookup error:", ownerErr);
        return { ok: false, error: "Failed to submit score" };
      }

      if (owner) {
        if (owner.client_token !== data.clientToken) {
          return {
            ok: false,
            error: "That name is already taken. Pick a different one.",
          };
        }
      } else {
        // Claim the name for this client token. If two requests race, the
        // unique constraint on name_lower will make one of them fail; we
        // re-check ownership in that case.
        const { error: claimErr } = await supabaseAdmin
          .from("leaderboard_name_owners")
          .insert({
            name_lower: nameLower,
            name: data.name,
            client_token: data.clientToken,
          });
        if (claimErr) {
          const { data: raceOwner } = await supabaseAdmin
            .from("leaderboard_name_owners")
            .select("client_token")
            .eq("name_lower", nameLower)
            .maybeSingle();
          if (!raceOwner || raceOwner.client_token !== data.clientToken) {
            return {
              ok: false,
              error: "That name is already taken. Pick a different one.",
            };
          }
        }
      }

      // Ad-hoc throttle: at most 3 submissions per clientToken per 60s.
      const sinceIso = new Date(Date.now() - 60_000).toISOString();
      const { count, error: countErr } = await supabaseAdmin
        .from("leaderboard_scores")
        .select("id", { count: "exact", head: true })
        .eq("name", data.name)
        .gte("created_at", sinceIso);
      if (countErr) {
        console.error("throttle check error:", countErr);
      } else if ((count ?? 0) >= 3) {
        return { ok: false, error: "Too many submissions — slow down." };
      }

      const { error, data: row } = await supabaseAdmin
        .from("leaderboard_scores")
        .insert({ name: data.name, score: data.score })
        .select("id")
        .single();

      if (error || !row) {
        console.error("submitScore error:", error);
        return { ok: false, error: "Failed to submit score" };
      }
      return { ok: true, id: row.id };
    },
  );

const reportSchema = z.object({
  scoreId: z.string().uuid(),
  reporterToken: z.string().min(8).max(64),
});

const REPORT_HIDE_THRESHOLD = 3;

export const reportScore = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => reportSchema.parse(input))
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; hidden: boolean } | { ok: false; error: string }> => {
      const { error: insertErr } = await supabaseAdmin
        .from("leaderboard_reports")
        .insert({ score_id: data.scoreId, reporter_token: data.reporterToken });

      // Unique-violation = already reported by this token. Treat as success.
      if (insertErr && !insertErr.message.includes("duplicate")) {
        console.error("reportScore insert error:", insertErr);
        return { ok: false, error: "Failed to submit report" };
      }

      const { count } = await supabaseAdmin
        .from("leaderboard_reports")
        .select("id", { count: "exact", head: true })
        .eq("score_id", data.scoreId);

      const reportCount = count ?? 0;

      // Only auto-hide if reports cross the threshold AND the name itself
      // actually trips the profanity filter. This prevents brigading of
      // clean names — innocuous entries stay visible no matter how many
      // reports they accumulate (reports are still recorded for review).
      let shouldHide = false;
      if (reportCount >= REPORT_HIDE_THRESHOLD) {
        const { data: row } = await supabaseAdmin
          .from("leaderboard_scores")
          .select("name")
          .eq("id", data.scoreId)
          .single();
        if (row?.name && containsProfanity(row.name)) {
          shouldHide = true;
        }
      }

      const { error: updateErr } = await supabaseAdmin
        .from("leaderboard_scores")
        .update({
          report_count: reportCount,
          ...(shouldHide ? { hidden: true } : {}),
        })
        .eq("id", data.scoreId);

      if (updateErr) {
        console.error("reportScore update error:", updateErr);
      }

      return { ok: true, hidden: shouldHide };
    },
  );
