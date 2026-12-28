const NAMED_KEYS = Object.freeze({
  ENTER: 0x0d, TAB: 0x09, ESC: 0x1b, ESCAPE: 0x1b, BACKSPACE: 0x08,
  DELETE: 0x2e, SPACE: 0x20, F5: 0x74, HOME: 0x24, END: 0x23,
  UP: 0x26, DOWN: 0x28, LEFT: 0x25, RIGHT: 0x27, PGUP: 0x21, PGDN: 0x22
});

export function parseSendKeysSequence(sequence) {
  if (typeof sequence !== 'string' || !sequence.length) throw new TypeError('key sequence must be a non-empty string');
  const chord = sequence.match(/^([\^%+])(?:\((\{[A-Za-z0-9]+\}|[A-Za-z0-9])\)|([A-Za-z0-9]))$/);
  if (chord) {
    const modifier = { '^': 0x11, '%': 0x12, '+': 0x10 }[chord[1]];
    const token = chord[2] || chord[3];
    const named = token.match(/^\{([A-Za-z0-9]+)\}$/);
    const key = named ? NAMED_KEYS[named[1].toUpperCase()] : /^[A-Za-z]$/.test(token) ? token.toUpperCase().charCodeAt(0) : token.charCodeAt(0);
    if (!key) throw new Error(`Unsupported Blood key sequence: ${sequence}`);
    return [modifier, key];
  }
  const named = sequence.match(/^\{([A-Za-z0-9]+)\}$/);
  if (named && NAMED_KEYS[named[1].toUpperCase()]) return [NAMED_KEYS[named[1].toUpperCase()]];
  if (/^[A-Za-z0-9]$/.test(sequence)) return [sequence.toUpperCase().charCodeAt(0)];
  throw new Error(`Unsupported Blood key sequence: ${sequence}`);
}

// guard is optional; it is checked before each new key-down so a user takeover
// stops further keystrokes. Already-pressed keys are always released (no stuck modifiers).
export async function dispatchSendKeys(worker, sequence, guard = null) {
  const keys = parseSendKeysSequence(sequence);
  const pressed = [];
  let failure = null;
  try {
    for (const key of keys) {
      if (guard) guard();
      await worker.key(key, true);
      pressed.push(key);
    }
  } catch (error) {
    failure = error;
  }
  let releaseError = null;
  for (const key of pressed.reverse()) {
    try { await worker.key(key, false); } catch (error) { releaseError = releaseError || error; }
  }
  if (failure) throw failure;
  if (releaseError) throw releaseError;
  return 'KEY_OK';
}
