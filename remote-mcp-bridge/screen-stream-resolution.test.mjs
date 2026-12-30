import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import { encodeBgraFrameToJpeg } from './screen-stream.mjs';

const cases = [[640,360],[640,800],[1024,1280],[1920,1080],[1080,1920],[2560,1080]];
for (const [w,h] of cases) {
  const buf = Buffer.alloc(w*h*4, 7);
  const out = encodeBgraFrameToJpeg({ width: w, height: h, format: 'BGRA32', pixels: buf }, { quality: 90, maxWidth: w });
  const dec = jpeg.decode(out);
  assert.equal(dec.width, w, `${w}x${h} width`);
  assert.equal(dec.height, h, `${w}x${h} height`);
}

// Ultrawide downscale preserves aspect.
const wideBuf = Buffer.alloc(2560*1080*4, 9);
const wideOut = encodeBgraFrameToJpeg({ width: 2560, height: 1080, format: 'BGRA32', pixels: wideBuf }, { quality: 90, maxWidth: 640 });
const wideDec = jpeg.decode(wideOut);
assert.equal(wideDec.width, 640);
assert.equal(wideDec.height, 270);
assert.ok(Math.abs(2560/1080 - wideDec.width/wideDec.height) < 0.02);

// Resolution change sequence.
for (const [w,h] of [[1920,1080],[1080,1920],[640,800]]) {
  const buf = Buffer.alloc(w*h*4);
  const out = encodeBgraFrameToJpeg({ width: w, height: h, format: 'BGRA32', pixels: buf }, { quality: 95, maxWidth: w });
  const dec = jpeg.decode(out);
  assert.equal(dec.width, w);
  assert.equal(dec.height, h);
}

// Invalid inputs rejected.
assert.throws(() => encodeBgraFrameToJpeg({ width: 0, height: 4, format: 'BGRA32', pixels: Buffer.alloc(16) }, { quality: 90, maxWidth: 4 }), /Invalid native frame/);
assert.throws(() => encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: Buffer.alloc(8) }, { quality: 90, maxWidth: 2 }), /Invalid native frame/);
assert.throws(() => encodeBgraFrameToJpeg({ width: 2, height: 2, format: 'BGRA32', pixels: Buffer.alloc(32) }, { quality: 90, maxWidth: 2 }), /Invalid native frame/);

// Portrait/landscape.
const pBuf = Buffer.alloc(1080*1920*4, 5);
const lBuf = Buffer.alloc(1920*1080*4, 5);
const pDec = jpeg.decode(encodeBgraFrameToJpeg({ width: 1080, height: 1920, format: 'BGRA32', pixels: pBuf }, { quality: 90, maxWidth: 540 }));
const lDec = jpeg.decode(encodeBgraFrameToJpeg({ width: 1920, height: 1080, format: 'BGRA32', pixels: lBuf }, { quality: 90, maxWidth: 540 }));
assert.equal(pDec.width, 540); assert.equal(pDec.height, 960);
assert.equal(lDec.width, 540); assert.equal(lDec.height, 304);

console.log(JSON.stringify({ pass: true, resolutions: cases.length }));
