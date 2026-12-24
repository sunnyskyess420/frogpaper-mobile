#!/usr/bin/env node
/**
 * check-textoverlay.js - headless checks for the "Add text" wallpaper overlay.
 *
 *     node scripts/check-textoverlay.js
 *     npm run check:textoverlay
 *
 * No device, no network, no backend. Proves:
 *   1. naming: styled copies get "*_styled_text" names (Styled bucket) and
 *      dedupe against names already in the gallery
 *   2. request shaping: server images go as { filename } JSON, phone images
 *      as a file upload
 *   3. orchestration: applyTextOverlay calls the API, then saves the returned
 *      base64 into the phone gallery with the source meta carried over
 *   4. wiring: api.js posts to /api/text, DetailScreen hosts the sheet, and
 *      the gallery long-press sheet can deep-link into it
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('@babel/core');

const ROOT = path.resolve(__dirname, '..');
const PASS = '\x1b[32m[PASS]\x1b[0m';
const FAIL = '\x1b[31m[FAIL]\x1b[0m';

let passes = 0;
let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    passes += 1;
    console.log(`${PASS} ${name}`);
  } else {
    failures += 1;
    console.log(`${FAIL} ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

// --- stubs for the service's imports ----------------------------------------
const apiCalls = [];
let apiResponse = { image: { mime_type: 'image/jpeg', data_base64: 'aGk=' } };
let apiError = null;
const apiStub = {
  addText: async (args) => {
    apiCalls.push(args);
    if (apiError) {
      throw apiError;
    }
    return apiResponse;
  },
};

const savedImages = [];
let saveResult = { ok: true, filename: 'x', uri: 'file://x', size: 1 };
const localGalleryStub = {
  SOURCE_PHONE: 'phone',
  saveLocalImage: async (opts) => {
    savedImages.push(opts);
    return saveResult;
  },
};

const mocks = {
  './api': apiStub,
  './localGallery': localGalleryStub,
  './errorLog': { recordError: () => {} },
  // ColourPicker/Slider pull in RN + theme at import time; stub them so the
  // HSV math can be checked headlessly.
  'react-native': {
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Platform: { OS: 'android' },
    StyleSheet: { create: (s) => s },
    View: function View() {
      return null;
    },
  },
  '../theme': {
    colors: { control: '#333', controlBorder: '#444', accent: '#fff' },
    FIXED: { shadow: '#000000', ink: '#111111', paper: '#FFFFFF' },
    radii: { md: 8, pill: 999 },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
    themedStyles: (factory) => factory(),
  },
  './Slider': function Slider() {
    return null;
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(mocks, request)) {
    return mocks[request];
  }
  return originalLoad.call(this, request, parent, isMain);
};

const originalJs = Module._extensions['.js'];
Module._extensions['.js'] = function (mod, filename) {
  if (filename.includes('node_modules')) {
    return originalJs(mod, filename);
  }
  const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    plugins: [
      require.resolve('@babel/plugin-transform-modules-commonjs'),
      require.resolve('@babel/plugin-transform-react-jsx'),
    ],
  });
  mod._compile(code, filename);
};

const svcPath = path.join(ROOT, 'src/services/textOverlay.js');
const svc = require(svcPath);
const cp = require(path.join(ROOT, 'src/components/ColorPicker.js'));

async function main() {
  console.log('naming');
  check('default credit text', svc.OVERLAY_DEFAULT_TEXT === 'Made With FrogPaper');
  check('styled_text suffix', svc.overlayBaseName('pollinations_1.png', 'image/jpeg') === 'pollinations_1_styled_text.jpg');
  check('png mime keeps png ext', svc.overlayBaseName('a.png', 'image/png') === 'a_styled_text.png');
  check('no ext gets jpg', svc.overlayBaseName('weird', 'image/jpeg') === 'weird_styled_text.jpg');
  check(
    'first free name wins',
    svc.uniqueOverlayName(['x_styled_text.jpg'], 'x.png', 'image/jpeg') === 'x_styled_text-2.jpg'
  );
  check(
    'skips taken -2',
    svc.uniqueOverlayName(['x_styled_text.jpg', 'x_styled_text-2.jpg'], 'x.png', 'image/jpeg') === 'x_styled_text-3.jpg'
  );
  check('no collision -> base name', svc.uniqueOverlayName([], 'x.png', 'image/jpeg') === 'x_styled_text.jpg');

  console.log('request shaping');
  const serverReq = svc.overlayRequest({ source: 'server', filename: 'a.png' });
  check('server source sends filename only', serverReq && serverReq.filename === 'a.png' && !serverReq.localUri);
  const localReq = svc.overlayRequest({ source: 'local', filename: 'b.jpg', localUri: 'file://b.jpg' });
  check('local source sends uri + name', localReq && localReq.localUri === 'file://b.jpg' && localReq.fileName === 'b.jpg');
  check('no source -> null', svc.overlayRequest({ source: 'local' }) === null);
  check('seven position choices', svc.OVERLAY_POSITIONS.length === 7);
  check('default position is bottom-right', svc.OVERLAY_DEFAULT_POSITION === 'bottom-right');
  check('top-center is offered', svc.OVERLAY_POSITIONS.some((p) => p.id === 'top-center'));
  check('default placement is bottom-right-ish', svc.OVERLAY_DEFAULT_PLACEMENT.x === 0.82 && svc.OVERLAY_DEFAULT_PLACEMENT.y === 0.9);
  check('orientations offered', svc.OVERLAY_ORIENTATIONS.map((o) => o.id).join(',') === 'horizontal,vertical-up,vertical-down');
  check('default orientation is horizontal', svc.OVERLAY_DEFAULT_ORIENTATION === 'horizontal');
  check('default colour is white', svc.OVERLAY_DEFAULT_COLOR === '#ffffff');
  check('five font choices', svc.OVERLAY_FONTS.length === 5);
  check('default font is default', svc.OVERLAY_DEFAULT_FONT === 'default');
  check('font ids are slug-safe', svc.OVERLAY_FONTS.every((f) => /^[a-z]+$/.test(f.id)));
  check('font slider maps 0 -> min', svc.fontSizeFromSlider(0) === svc.OVERLAY_FONT_MIN);
  check('font slider maps 1 -> max', svc.fontSizeFromSlider(1) === svc.OVERLAY_FONT_MAX);
  check('font slider midpoint is midrange', svc.fontSizeFromSlider(0.5) === Math.round((svc.OVERLAY_FONT_MIN + svc.OVERLAY_FONT_MAX) / 2));
  check('font slider clamps', svc.fontSizeFromSlider(9) === svc.OVERLAY_FONT_MAX && svc.fontSizeFromSlider(-2) === svc.OVERLAY_FONT_MIN);
  check('font size -> slider round-trips', Math.abs(svc.sliderFromFontSize(80) - (80 - svc.OVERLAY_FONT_MIN) / (svc.OVERLAY_FONT_MAX - svc.OVERLAY_FONT_MIN)) < 0.001);

  console.log('colour math');
  check('red parses to hue 0', Math.abs(cp.hexToHsv('#ff0000').h) < 0.001);
  check('white is zero saturation', cp.hexToHsv('#ffffff').s === 0 && cp.hexToHsv('#ffffff').v === 1);
  check('black is zero value', cp.hexToHsv('#000000').v === 0);
  check('hsv->hex->hsv round-trips red', cp.hsvToHex(0, 1, 1) === '#ff0000');
  check('hsv->hex->hsv round-trips green', cp.hsvToHex(120, 1, 1) === '#00ff00');
  check('mid grey round-trips', cp.hexToHsv(cp.hsvToHex(200, 0.5, 0.5)).h > 199 && cp.hexToHsv(cp.hsvToHex(200, 0.5, 0.5)).h < 201);
  check('bad hex falls back to white', cp.hexToHsv('junk').v === 1 && cp.hexToHsv('junk').s === 0);

  console.log('orchestration');
  apiCalls.length = 0;
  savedImages.length = 0;
  apiError = null;
  const ok = await svc.applyTextOverlay({
    source: 'server',
    filename: 'gen_1.jpg',
    text: '  Made   With\nFrogPaper  ',
    position: 'bottom-left',
    color: '#ffd54a',
    font: 'anton',
    fontSize: 72,
    orientation: 'vertical-up',
    placement: { x: 0.25, y: 0.75 },
    existingNames: ['gen_1.jpg', 'gen_1_styled_text.jpg'],
    meta: { prompt: 'a frog', provider: 'pollinations' },
  });
  check('apply succeeds', ok.ok === true, JSON.stringify(ok));
  check('api got cleaned text + position + colour + font + size + orientation + placement', apiCalls[0] && apiCalls[0].text === 'Made With FrogPaper' && apiCalls[0].position === 'bottom-left' && apiCalls[0].color === '#ffd54a' && apiCalls[0].font === 'anton' && apiCalls[0].fontSize === 72 && apiCalls[0].orientation === 'vertical-up' && apiCalls[0].x === 0.25 && apiCalls[0].y === 0.75 && apiCalls[0].filename === 'gen_1.jpg');
  check('saved with deduped styled name', savedImages[0] && savedImages[0].filename === 'gen_1_styled_text-2.jpg', savedImages[0] && savedImages[0].filename);
  check('saved base64 bytes', savedImages[0] && savedImages[0].bytes === 'aGk=');
  check('meta carried over + overlay noted', savedImages[0] && savedImages[0].meta.prompt === 'a frog' && savedImages[0].meta.overlayText === 'Made With FrogPaper' && savedImages[0].meta.source === 'phone');

  apiCalls.length = 0;
  savedImages.length = 0;
  apiResponse = { image: { mime_type: 'image/png', data_base64: 'aGk=' } };
  const png = await svc.applyTextOverlay({ source: 'local', filename: 'x.jpg', localUri: 'file://x.jpg', text: 'hi', existingNames: [] });
  check('png output -> .png name', savedImages[0] && savedImages[0].filename === 'x_styled_text.png', savedImages[0] && savedImages[0].filename);
  check('local request used uri', apiCalls[0] && apiCalls[0].localUri === 'file://x.jpg' && !apiCalls[0].filename);
  apiResponse = { image: { mime_type: 'image/jpeg', data_base64: 'aGk=' } };

  apiCalls.length = 0;
  const empty = await svc.applyTextOverlay({ source: 'server', filename: 'a.png', text: '   ' });
  check('blank text refused before any call', empty.ok === false && apiCalls.length === 0);

  apiError = new Error('backend offline');
  const failed = await svc.applyTextOverlay({ source: 'server', filename: 'a.png', text: 'hi' });
  check('api failure -> readable message', failed.ok === false && /offline/.test(failed.message), failed.message);
  apiError = null;

  saveResult = { ok: false, message: 'no room' };
  const unsaved = await svc.applyTextOverlay({ source: 'server', filename: 'a.png', text: 'hi' });
  check('save failure surfaces its message', unsaved.ok === false && unsaved.message === 'no room');
  saveResult = { ok: true, filename: 'x', uri: 'file://x', size: 1 };

  console.log('wiring');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/services/api.js'), 'utf8');
  check('api posts to /api/text', apiSrc.includes("/api/text"));
  check('api sends filename for server images', apiSrc.includes('filename') && apiSrc.includes('JSON.stringify'));
  const detailSrc = fs.readFileSync(path.join(ROOT, 'src/screens/DetailScreen.js'), 'utf8');
  check('Detail imports the sheet', detailSrc.includes('TextOverlaySheet'));
  check('Detail imports the service', detailSrc.includes('applyTextOverlay'));
  check('Detail has an Add text button', detailSrc.includes('Add text'));
  const gallerySrc = fs.readFileSync(path.join(ROOT, 'src/screens/GalleryScreen.js'), 'utf8');
  check('gallery sheet offers Add text', gallerySrc.includes("runSheetAction('text')"));
  check('gallery deep-links with openOverlay', gallerySrc.includes('openOverlay: true'));
  const sheetSrc = fs.readFileSync(path.join(ROOT, 'src/components/TextOverlaySheet.js'), 'utf8');
  check('sheet prefills the credit text', sheetSrc.includes('OVERLAY_DEFAULT_TEXT'));
  check('sheet dropped the quick swatches', !sheetSrc.includes('colorSwatch') && !sheetSrc.includes('OVERLAY_COLORS'));
  check('sheet passes colour to onApply', sheetSrc.includes('onApply({') && sheetSrc.includes('color,'));
  check('api sends colour in JSON body', apiSrc.includes('color'));
  check('api sends font_size', apiSrc.includes('font_size'));
  check('api sends orientation', apiSrc.includes('orientation'));
  check('api sends placement fractions', apiSrc.includes('{ x }') && apiSrc.includes('{ y }'));
  check('api sends font family', apiSrc.includes('{ font }') && apiSrc.includes("append('font'"));
  check('sheet offers font chips', sheetSrc.includes('OVERLAY_FONTS') && sheetSrc.includes('fontChip'));
  check('sheet hosts the HSV picker', sheetSrc.includes('ColorPicker'));
  check('sheet hosts the size slider', sheetSrc.includes('Slider') && sheetSrc.includes('fontSizeFromSlider'));
  check('sheet passes size to onApply', sheetSrc.includes('fontSizeFromSlider(sizeSlider)'));
  check('sheet shows a wallpaper preview', sheetSrc.includes('previewUri') && sheetSrc.includes('Image.getSize'));
  check('sheet places text by touch', sheetSrc.includes('PanResponder') && sheetSrc.includes('setPlacement'));
  check('sheet presets are gone', !sheetSrc.includes('OVERLAY_POSITIONS'));
  check('sheet offers direction chips', sheetSrc.includes('OVERLAY_ORIENTATIONS') && sheetSrc.includes('Direction'));
  check('sheet passes orientation to onApply', sheetSrc.includes('orientation,'));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('check crashed:', error);
  process.exit(1);
});
