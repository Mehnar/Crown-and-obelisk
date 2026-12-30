/**
 * Master switch for the New Year holiday event (HD-2D).
 * Can be overridden at runtime via URL query param: `?ny=0` (normal) or `?ny=1` (winter).
 */
function resolveNewYearEnabled(): boolean {
  const defaultEnabled = true;
  if (typeof window === 'undefined') return defaultEnabled;
  const param = new URLSearchParams(window.location.search).get('ny');
  if (param === '0' || param === 'false') return false;
  if (param === '1' || param === 'true') return true;
  return defaultEnabled;
}

export const NEW_YEAR_EVENT_ENABLED = resolveNewYearEnabled();
