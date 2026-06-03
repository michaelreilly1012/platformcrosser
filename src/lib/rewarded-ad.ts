/**
 * Rewarded-ad bridge for the Capacitor native wrapper (AdMob).
 *
 * Same public shape as before — `isRewardedAdAvailable()` and
 * `showRewardedAd()` — so the game UI code (`GameHUD.tsx`,
 * `StickBridgeGame.tsx`) does not need to change. On the web,
 * `isRewardedAdAvailable()` returns false and `showRewardedAd()`
 * resolves to `"error"`, which makes the HUD render the disabled
 * "Available in app" state.
 *
 * Configure ad unit IDs in the AdMob console and paste your real
 * iOS rewarded ID into `REWARDED_AD_UNIT_ID_IOS` below. Android
 * support: add a unit ID and a Capacitor android platform later.
 */
import { Capacitor } from "@capacitor/core";
import {
  AdMob,
  AdMobRewardItem,
  RewardAdPluginEvents,
  RewardAdOptions,
  AdLoadInfo,
  AdMobError,
} from "@capacitor-community/admob";

type RewardedResult = "rewarded" | "dismissed" | "error";

// Google's official test rewarded ad unit IDs.
// https://developers.google.com/admob/ios/test-ads
const TEST_REWARDED_IOS = "ca-app-pub-3940256099942544/1712485313";
const TEST_REWARDED_ANDROID = "ca-app-pub-3940256099942544/5224354917";

// TODO: replace with your real rewarded ad unit IDs from AdMob.
const REWARDED_AD_UNIT_ID_IOS = "ca-app-pub-3258624574726151/4571586819";
const REWARDED_AD_UNIT_ID_ANDROID = "";

const useTestAds = import.meta.env.DEV;

function getAdUnitId(): string {
  const platform = Capacitor.getPlatform();
  if (useTestAds) {
    return platform === "android" ? TEST_REWARDED_ANDROID : TEST_REWARDED_IOS;
  }
  if (platform === "android") {
    return REWARDED_AD_UNIT_ID_ANDROID || TEST_REWARDED_ANDROID;
  }
  return REWARDED_AD_UNIT_ID_IOS || TEST_REWARDED_IOS;
}

export function isRewardedAdAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

let initialized = false;
let initPromise: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    await AdMob.initialize({
      // Test devices auto-recognized in DEV; pass real device IDs here if needed.
      initializeForTesting: useTestAds,
    });
    try {
      const status = await AdMob.trackingAuthorizationStatus();
      if (status.status === "notDetermined") {
        await AdMob.requestTrackingAuthorization();
      }
    } catch {
      // ATT only exists on iOS 14+; ignore on other platforms.
    }
    initialized = true;
  })();
  return initPromise;
}

let inFlight: Promise<RewardedResult> | null = null;

/**
 * Show a rewarded ad and resolve with the outcome.
 *
 * - "rewarded": user completed the ad and earned the reward → grant continue.
 * - "dismissed": user closed the ad before completion → no reward.
 * - "error": ad failed to load/show or not running on a native platform.
 */
export function showRewardedAd(): Promise<RewardedResult> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve("error");
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<RewardedResult> => {
    let settled = false;
    return new Promise<RewardedResult>((resolve) => {
      const listeners: Array<{ remove: () => Promise<void> | void }> = [];
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let rewarded = false;

      const cleanup = () => {
        if (timeoutId != null) clearTimeout(timeoutId);
        for (const l of listeners) {
          try {
            void l.remove();
          } catch {
            // ignore
          }
        }
        setTimeout(() => {
          inFlight = null;
        }, 0);
      };

      const finish = (r: RewardedResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(r);
      };

      const attach = async () => {
        try {
          await ensureInitialized();

          listeners.push(
            await AdMob.addListener(
              RewardAdPluginEvents.Rewarded,
              (_reward: AdMobRewardItem) => {
                rewarded = true;
                finish("rewarded");
              },
            ),
          );
          listeners.push(
            await AdMob.addListener(
              RewardAdPluginEvents.Dismissed,
              () => {
                // If reward already fired, keep that outcome.
                if (!rewarded) finish("dismissed");
              },
            ),
          );
          listeners.push(
            await AdMob.addListener(
              RewardAdPluginEvents.FailedToLoad,
              (_e: AdMobError) => finish("error"),
            ),
          );
          listeners.push(
            await AdMob.addListener(
              RewardAdPluginEvents.FailedToShow,
              (_e: AdMobError) => finish("error"),
            ),
          );
          listeners.push(
            await AdMob.addListener(
              RewardAdPluginEvents.Loaded,
              (_info: AdLoadInfo) => {
                // Loaded; show() call below will trigger presentation.
              },
            ),
          );

          // Safety net: if neither reward, dismiss, nor error fires.
          timeoutId = setTimeout(() => finish("error"), 45_000);

          const options: RewardAdOptions = {
            adId: getAdUnitId(),
            isTesting: useTestAds,
          };
          await AdMob.prepareRewardVideoAd(options);
          await AdMob.showRewardVideoAd();
        } catch {
          finish("error");
        }
      };

      void attach();
    });
  })();

  return inFlight;
}
