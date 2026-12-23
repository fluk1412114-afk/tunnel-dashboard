export const DEFAULT_SCREENSHOT_MAX_WIDTH = 1648;

export function getScreenshotGeometry(screen, maxWidth = DEFAULT_SCREENSHOT_MAX_WIDTH) {
  const width = Number(screen?.width);
  const height = Number(screen?.height);
  const left = Number(screen?.x ?? 0);
  const top = Number(screen?.y ?? 0);
  if (![width, height, left, top].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error('Invalid virtual screen geometry returned by Windows.');
  }
  if (!Number.isFinite(maxWidth) || maxWidth < 1) throw new Error('Invalid screenshot maximum width.');
  const imageWidth = Math.min(width, Math.floor(maxWidth));
  const imageHeight = Math.max(1, Math.round(height * imageWidth / width));
  return { left, top, width, height, imageWidth, imageHeight, scaleX: width / imageWidth, scaleY: height / imageHeight };
}

export function screenshotToPhysicalPoint(x, y, screen, maxWidth = DEFAULT_SCREENSHOT_MAX_WIDTH) {
  const g = getScreenshotGeometry(screen, maxWidth);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(x) || !Number.isInteger(y)
    || x < 0 || y < 0 || x >= g.imageWidth || y >= g.imageHeight) {
    throw new RangeError(`Screenshot point must be inside 0..${g.imageWidth - 1}, 0..${g.imageHeight - 1}.`);
  }
  return {
    x: g.left + Math.min(g.width - 1, Math.round(x * g.scaleX)),
    y: g.top + Math.min(g.height - 1, Math.round(y * g.scaleY))
  };
}
