import { readFileSync } from 'node:fs';
const previous = readFileSync('screen-frame-a.bin');
const current = readFileSync('screen-frame-b.bin');
const width = 1920;
const pixelCount = current.length / 4;
let lumaSum = 0;
let edgeCount = 0;
let changedPixels = 0;
let deltaSum = 0;
let previousLuma = 0;
for (let i = 0; i < pixelCount; i++) {
  const offset = i * 4;
  const blue = current[offset];
  const green = current[offset + 1];
  const red = current[offset + 2];
  const oldBlue = previous[offset];
  const oldGreen = previous[offset + 1];
  const oldRed = previous[offset + 2];
  const luma = (red * 77 + green * 150 + blue * 29) >>> 8;
  const oldLuma = (oldRed * 77 + oldGreen * 150 + oldBlue * 29) >>> 8;
  lumaSum += luma;
  if (i % width !== 0 && Math.abs(luma - previousLuma) >= 24) edgeCount++;
  const frameDelta = Math.abs(luma - oldLuma);
  if (frameDelta >= 16) changedPixels++;
  deltaSum += frameDelta;
  previousLuma = luma;
}
process.stdout.write(`${lumaSum},${edgeCount},${changedPixels},${deltaSum}\n`);
