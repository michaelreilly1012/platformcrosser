/**
 * Detects whether the app is running inside the Median.co native wrapper.
 * SSR-safe: returns false when `navigator` is not defined.
 */
export const isMedianApp: boolean =
  typeof navigator !== "undefined" &&
  navigator.userAgent.toLowerCase().indexOf("median") > -1;

/** Runtime form of the same check. */
export function checkIsMedianApp(): boolean {
  return (
    typeof navigator !== "undefined" &&
    navigator.userAgent.toLowerCase().indexOf("median") > -1
  );
}
