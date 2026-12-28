export function shouldYieldControlToUser(inputKind) {
  return inputKind === 'keyboard';
}

const OBSERVATION_ACTIONS = new Set([
  'Screenshot', 'ScreenInfo', 'AccessibilityTree', 'GetWindows', 'GetForegroundWindow', 'OverlayClear'
]);

export function isObservationAction(action) {
  return OBSERVATION_ACTIONS.has(action);
}

export function isDesktopActionAllowed(owner, action) {
  // Observation must continue while the user owns interactive control.
  return isObservationAction(action) || owner !== 'USER';
}
