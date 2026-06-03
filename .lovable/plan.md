# Goal

Wrap Platform Crosser with Capacitor instead of Median, plug in real AdMob rewarded ads for the "Watch ad to continue" button, and produce an Xcode project you can submit to the App Store.

## High-level steps

1. Add Capacitor to the project.
2. Add the iOS platform and generate the Xcode project.
3. Install and configure the AdMob plugin.
4. Swap our Median ad bridge for a Capacitor AdMob bridge (same function signatures, so game code is untouched).
5. Replace the `isMedianApp` gate with a Capacitor native-platform check.
6. Build, test on a real device, then archive and submit.

---

## 1. Install Capacitor

In the project root:

```bash
bun add @capacitor/core @capacitor/ios
bun add -d @capacitor/cli
bunx cap init "Platform Crosser" "app.lovable.platformcrosser" --web-dir=dist
```

That creates `capacitor.config.ts`. Set:

```ts
const config: CapacitorConfig = {
  appId: "app.lovable.platformcrosser",
  appName: "Platform Crosser",
  webDir: "dist",
  ios: { contentInset: "always" },
};
```

The `webDir` must match the Vite build output. Our build already emits to `dist/`.

## 2. Add iOS

```bash
bun run build         # produce dist/
bunx cap add ios      # creates the ios/ Xcode project
bunx cap sync ios     # copies web assets + installs pods
```

After this you can open Xcode any time with:

```bash
bunx cap open ios
```

You'll need Xcode + CocoaPods installed on a Mac.

## 3. Install the AdMob plugin

```bash
bun add @capacitor-community/admob
bunx cap sync ios
```

In Xcode, open `ios/App/App/Info.plist` and add:

- `GADApplicationIdentifier` → your AdMob **App ID** (the long `ca-app-pub-…~…` value, not the ad-unit ID).
- `SKAdNetworkItems` → the SKAdNetwork IDs Google publishes (copy the block from the plugin README).
- `NSUserTrackingUsageDescription` → short sentence shown in the ATT prompt, e.g. "Used to show you more relevant ads."

In your AdMob console, create one **Rewarded** ad unit for iOS. Keep the ID handy — it goes in code (see step 4), not in Info.plist.

## 4. Rewrite `src/lib/rewarded-ad.ts` for Capacitor

Same exported shape — `isRewardedAdAvailable()` and `showRewardedAd(): Promise<"rewarded" | "dismissed" | "error">` — so `GameHUD.tsx` and `StickBridgeGame.tsx` don't need to change.

New behavior:

- `isRewardedAdAvailable()` returns `Capacitor.isNativePlatform()`.
- On first call, initialize AdMob (`AdMob.initialize({ ... })`) and request ATT (`AdMob.trackingAuthorizationStatus()` → `requestTrackingAuthorization()` if needed).
- `showRewardedAd()`:
  1. `AdMob.prepareRewardVideoAd({ adId, isTesting: __DEV__ })`
  2. Listen once for `rewardedVideoAdReward` → resolve `"rewarded"`.
  3. Listen once for `rewardedVideoAdDismissed` → resolve `"dismissed"` (only if reward didn't fire first).
  4. Listen once for `rewardedVideoAdFailedToLoad` / `…FailedToShow` → resolve `"error"`.
  5. `AdMob.showRewardVideoAd()`.
  6. Keep the 45s safety timeout and the `inFlight` guard from the current file.

Keep two ad-unit IDs in the file: a real one and `ca-app-pub-3940256099942544/1712485313` (Google's official iOS rewarded test ID). Pick based on `import.meta.env.DEV`.

## 5. Update the platform check

`src/lib/is-median.ts` is only consumed by the ad bridge and `src/routes/__root.tsx` (which writes `window.isMedianApp`). Replace both references:

- In `rewarded-ad.ts`, import `Capacitor` from `@capacitor/core` instead of `isMedianApp`.
- In `__root.tsx`, either delete the `window.isMedianApp` assignment or rename it to `window.isNativeApp = Capacitor.isNativePlatform()`. Nothing else in the app reads it today.

The "Continue — available in app" disabled label in `GameHUD.tsx` keeps working automatically because it just reads `isRewardedAdAvailable()`.

## 6. Build, test, submit

Every time web code changes:

```bash
bun run build && bunx cap sync ios
```

Then in Xcode:

- Select a real device (rewarded ads do not render in the simulator).
- Run once with the **test** ad unit and confirm: button enables in-app, ad plays, reward fires, game respawns on platform 0 with score preserved, button hides for the rest of that attempt.
- Switch to the **real** ad unit, set version + build number, Product → Archive → Distribute App → App Store Connect.

## What you need before starting

- Apple Developer account ($99/yr) and a Bundle ID matching `appId` above.
- AdMob account with an iOS app + one Rewarded ad unit.
- Mac with current Xcode and CocoaPods (`sudo gem install cocoapods` if missing).

## What I'll do when you're ready

Say the word and I'll:

1. Run the Capacitor install + `cap init` + `cap add ios`.
2. Install `@capacitor-community/admob`.
3. Rewrite `src/lib/rewarded-ad.ts` against the Capacitor AdMob API and remove the Median branch.
4. Strip the `isMedianApp` references from `__root.tsx`.

After that the only manual work left for you is Xcode-side: Info.plist keys, signing, and pasting your real ad-unit ID.

## Out of scope

- Android build (same flow with `@capacitor/android` + a separate AdMob Android unit ID — easy to add later).
- Server-side reward verification (not needed for a cosmetic continue).
- IAP, push notifications, deep links — none are wired today.
