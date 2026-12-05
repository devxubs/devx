/**
 * Security alert configuration (Phase C4).
 *
 * The repeated-failed-sign-in alert is tuned by two values stored
 * in the settings customConfig blob under `securityAlerts` and
 * edited in Settings → Security:
 *   - failedLoginThreshold: how many LOGIN_FAILED audit events
 *     for ONE account inside the window trigger an alert to the
 *     administrators.
 *   - failedLoginWindowMinutes: the counting window. It is also
 *     the minimum spacing between two alerts for the same
 *     account, so an ongoing attack produces one alert per
 *     window, never one per attempt.
 *
 * The resolver is the single reader: anything missing, mistyped
 * or out of range falls back to the defaults / clamps, so a
 * hand-edited blob can never disable the alert entirely or turn
 * it into a spam source.
 */
export interface SecurityAlertConfig {
   failedLoginThreshold: number;
   failedLoginWindowMinutes: number;
}

export const SECURITY_ALERT_DEFAULTS: SecurityAlertConfig = {
   failedLoginThreshold: 5,
   failedLoginWindowMinutes: 15,
};

const THRESHOLD_MIN = 2;
const THRESHOLD_MAX = 50;
const WINDOW_MIN = 5;
const WINDOW_MAX = 240;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
   const n = typeof value === "number" ? value : Number(value);
   if (!Number.isFinite(n)) return fallback;
   return Math.min(max, Math.max(min, Math.floor(n)));
}

export function resolveSecurityAlertConfig(
   customConfig: unknown,
): SecurityAlertConfig {
   const root =
      customConfig && typeof customConfig === "object" && !Array.isArray(customConfig)
         ? (customConfig as Record<string, unknown>)
         : {};
   const raw =
      root.securityAlerts &&
      typeof root.securityAlerts === "object" &&
      !Array.isArray(root.securityAlerts)
         ? (root.securityAlerts as Record<string, unknown>)
         : {};
   return {
      failedLoginThreshold: clampInt(
         raw.failedLoginThreshold,
         THRESHOLD_MIN,
         THRESHOLD_MAX,
         SECURITY_ALERT_DEFAULTS.failedLoginThreshold,
      ),
      failedLoginWindowMinutes: clampInt(
         raw.failedLoginWindowMinutes,
         WINDOW_MIN,
         WINDOW_MAX,
         SECURITY_ALERT_DEFAULTS.failedLoginWindowMinutes,
      ),
   };
}
