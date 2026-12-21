/**
 * Shared client-side coordination bus for real-time two-way Firestore settings sync
 * between the mobile app and web platform (and across open browser tabs).
 * Prevents echo-write loops whenever remote cloud settings are applied locally.
 */

const DEVICE_ID_KEY = 'almoharif_device_id_v1';
export const SETTINGS_DIRTY_EVENT = 'almoharif:settings-dirty';
export const CLOUD_CONFIG_APPLIED_EVENT = 'almoharif:cloud-config-applied';

let applyingCloudDepth = 0;
let applyingCloudUntilTs = 0;
let clearTimer: ReturnType<typeof setTimeout> | null = null;
let cachedDeviceId: string | null = null;

export function getDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;
  if (typeof window === 'undefined') {
    cachedDeviceId = `dev_srv_${Date.now().toString(36)}`;
    return cachedDeviceId;
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing) {
      cachedDeviceId = existing;
      return existing;
    }
    const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    cachedDeviceId = generated;
    return generated;
  } catch {
    cachedDeviceId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    return cachedDeviceId;
  }
}

export function isApplyingCloudConfig(): boolean {
  return applyingCloudDepth > 0 || Date.now() < applyingCloudUntilTs;
}

export function beginApplyingCloudConfig(holdMs = 2000): void {
  applyingCloudDepth += 1;
  applyingCloudUntilTs = Math.max(applyingCloudUntilTs, Date.now() + holdMs);
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    applyingCloudDepth = 0;
    applyingCloudUntilTs = 0;
    clearTimer = null;
  }, holdMs);
}

export function emitSettingsDirty(): void {
  if (typeof window === 'undefined') return;
  if (isApplyingCloudConfig()) return;
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_DIRTY_EVENT));
  } catch {
    // ignore
  }
}

export function emitCloudConfigApplied(cfg: unknown, advisorTargetEventName?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(CLOUD_CONFIG_APPLIED_EVENT, { detail: cfg }));
    if (advisorTargetEventName) {
      window.dispatchEvent(new CustomEvent(advisorTargetEventName, { detail: { fromCloud: true } }));
    }
  } catch {
    // ignore
  }
}
