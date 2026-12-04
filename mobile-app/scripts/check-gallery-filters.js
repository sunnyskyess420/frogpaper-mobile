#!/usr/bin/env node
/**
 * check-gallery-filters.js - headless checks for the gallery bucket + ratio
 * filters (the phone port of the desktop's Gallery/Styled/Manual views and
 * its 16:9 / Portrait / Square ratio views).
 *
 *     node scripts/check-gallery-filters.js
 *     npm run check:galleryfilters
 *
 * No device, no network, no backend. Proves:
 *   1. galleryFilters: bucket classification matches the desktop's rules
 *      (styled by filename, manual = SD import, generated = the rest) and the
 *      ratio tolerances are the desktop's verbatim (16:9 +-0.1, 9:16 +-0.1,
 *      1:1 +-0.05 on w/h).
 *   2. matchesFilters composes bucket + ratio with an injected dims lookup,
 *      and unknown dimensions never match a ratio.
 *   3. galleryPrefs persists the two new filters and drops bad values.
 *   4. GalleryScreen wires it up: imports the modules, filters the visible
 *      list, renders both chip rows, and probes dimensions after load.
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('@babel/core');

const ROOT = path.resolve(__dirname, '..');
const PASS = '\x1b[32m[PASS]\x1b[0m';
const FAIL = '\x1b[31m[FAIL]\x1b[0m';

const storage = new Map();
const asyncStorageMock = {
  getItem: async (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: async (key, value) => storage.set(key, String(value)),
  removeItem: async (key) => storage.delete(key),
  clear: async () => storage.clear(),
};

const mocks = {
  '@react-native-async-storage/async-storage': { __esModule: true, default: asyncStorageMock },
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
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  mod._compile(code, filename);
};

let failures = 0;
let passes = 0;
function check(name, condition, detail) {
  if (condition) {
    passes += 1;
    console.log(`${PASS} ${name}`);
  } else {
    failures += 1;
    console.log(`${FAIL} ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

const filters = require('../src/services/galleryFilters');
const prefs = require('../src/services/galleryPrefs');
const {
  BUCKETS,
  BUCKET_LABELS,
  PORTRAIT_RATIO,
  RATIO_FILTERS,
  RATIO_IDS,
  bucketOf,
  isStyledImage,
  matchesFilters,
  portraitCrop,
  ratioOf,
} = filters;

// ---- Buckets ---------------------------------------------------------------
console.log('\nBuckets');
check('bucket list matches the desktop views', JSON.stringify(BUCKETS) === JSON.stringify(['all', 'generated', 'manual', 'styled']));
check('labels read like the desktop', BUCKET_LABELS.styled === 'Styled' && BUCKET_LABELS.manual === 'Manual' && BUCKET_LABELS.generated === 'Generated');
check('plain generated image is generated', bucketOf({ filename: 'wallpaper_1.png', source: 'phone' }) === 'generated');
check('SD import is manual', bucketOf({ filename: 'photo.jpg', source: 'imported' }) === 'manual');
check('styled output names land in styled', ['a_styled.png', 'b_styled_v2.jpg', 'C_STYLED.webp'].every((f) => bucketOf({ filename: f, source: 'phone' }) === 'styled'));
check('styled wins over imported source', bucketOf({ filename: 'x_styled.png', source: 'imported' }) === 'styled');
check('near-miss names are not styled', ['my_styledlook.png', 'styled.png', 'a_style.png'].every((f) => bucketOf({ filename: f, source: 'phone' }) !== 'styled'));
check('missing fields fall back to generated', bucketOf(null) === 'generated' && bucketOf({}) === 'generated' && isStyledImage({ filename: null }) === false);

// ---- Ratios ----------------------------------------------------------------
console.log('\nRatios');
check('desktop tolerances are ported verbatim', RATIO_FILTERS['16:9'].tolerance === 0.1 && RATIO_FILTERS['9:16'].tolerance === 0.1 && RATIO_FILTERS['1:1'].tolerance === 0.05);
check('targets are the desktop ratios', Math.abs(RATIO_FILTERS['16:9'].target - 16 / 9) < 1e-9 && Math.abs(RATIO_FILTERS['9:16'].target - 9 / 16) < 1e-9 && RATIO_FILTERS['1:1'].target === 1);
check('exact ratios classify', ratioOf(1600, 900) === '16:9' && ratioOf(900, 1600) === '9:16' && ratioOf(1080, 1080) === '1:1');
check('tolerance edges match desktop math', ratioOf(1700, 1000) === '16:9' && ratioOf(1900, 1000) === null && ratioOf(1000, 1050) === '1:1' && ratioOf(1000, 1100) === null);
check('unknown or degenerate dims never match', ratioOf(null, 100) === null && ratioOf(100, 0) === null && ratioOf(-5, 100) === null && ratioOf(100, undefined) === null);
check('ratio ids are the three desktop views', JSON.stringify(RATIO_IDS) === JSON.stringify(['16:9', '9:16', '1:1']));

// ---- matchesFilters ---------------------------------------------------------
console.log('\nmatchesFilters');
const dimsMap = {
  'wide.png': { width: 1920, height: 1080 },
  'tall.png': { width: 1080, height: 1920 },
  'sq.png': { width: 1000, height: 1000 },
};
const dimsFor = (name) => dimsMap[name] || null;
const gen = { filename: 'wide.png', source: 'phone' };
const man = { filename: 'man.jpg', source: 'imported' };
const sty = { filename: 'art_styled.png', source: 'phone' };
check('all/all passes everything', [gen, man, sty].every((item) => matchesFilters(item, {}, dimsFor)));
check('bucket generated excludes manual and styled', matchesFilters(gen, { bucket: 'generated' }, dimsFor) && !matchesFilters(man, { bucket: 'generated' }, dimsFor) && !matchesFilters(sty, { bucket: 'generated' }, dimsFor));
check('bucket manual and styled select their own', matchesFilters(man, { bucket: 'manual' }, dimsFor) && matchesFilters(sty, { bucket: 'styled' }, dimsFor) && !matchesFilters(sty, { bucket: 'manual' }, dimsFor));
check('ratio filter needs known dims', matchesFilters(gen, { ratio: '16:9' }, dimsFor) && !matchesFilters({ filename: 'unprobed.png', source: 'phone' }, { ratio: '16:9' }, dimsFor));
check('bucket and ratio compose', matchesFilters({ filename: 'wide.png', source: 'imported' }, { bucket: 'manual', ratio: '16:9' }, dimsFor) && !matchesFilters({ filename: 'wide.png', source: 'imported' }, { bucket: 'generated', ratio: '16:9' }, dimsFor));
check('non-matching ratio is excluded', !matchesFilters(gen, { ratio: '1:1' }, dimsFor));

// ---- Portrait crop (M-16 export geometry) ------------------------------------
console.log('\nPortrait crop');
check('ratio constant is 9:16', Math.abs(PORTRAIT_RATIO - 9 / 16) < 1e-9);
{
  // Landscape 1920x1080 -> trim sides to 607x1080-ish centred.
  const crop = portraitCrop(1920, 1080);
  check(
    'landscape trims the sides, centred',
    crop && crop.height === 1080 && Math.abs(crop.width / crop.height - 9 / 16) < 0.01 &&
      crop.originX === Math.floor((1920 - crop.width) / 2) && crop.originY === 0,
    JSON.stringify(crop)
  );
  // Tall phone shot 1080x2400 (ratio 0.45 < 0.5625) -> trim top/bottom.
  const tall = portraitCrop(1080, 2400);
  check(
    'tall image trims top and bottom',
    tall && tall.width === 1080 && tall.originX === 0 && tall.originY > 0 &&
      Math.abs(tall.width / tall.height - 9 / 16) < 0.01,
    JSON.stringify(tall)
  );
  // Already 9:16 stays whole.
  const exact = portraitCrop(900, 1600);
  check('exact 9:16 is not cropped', exact && exact.width === 900 && exact.height === 1600 && exact.originX === 0 && exact.originY === 0, JSON.stringify(exact));
  check('degenerate dims return null', portraitCrop(0, 100) === null && portraitCrop(null, 100) === null && portraitCrop(100, -5) === null);
}

// ---- Preferences ------------------------------------------------------------
async function checkPrefs() {
  console.log('\nPreferences');
  const defaults = await prefs.loadGalleryPrefs();
  check('new filters default to all', defaults.bucket === 'all' && defaults.ratio === 'all');
  await prefs.saveGalleryPrefs({ sortBy: 'name', favoritesOnly: true, captionMode: 'prompt', bucket: 'styled', ratio: '9:16' });
  const loaded = await prefs.loadGalleryPrefs();
  check('bucket and ratio persist', loaded.bucket === 'styled' && loaded.ratio === '9:16');
  await prefs.saveGalleryPrefs({ bucket: 'bogus', ratio: 'bogus' });
  const clean = await prefs.loadGalleryPrefs();
  check('bad values fall back to all', clean.bucket === 'all' && clean.ratio === 'all');
  check('tag defaults to empty', defaults.tag === '');
  await prefs.saveGalleryPrefs({ tag: 'christmas' });
  const tagged = await prefs.loadGalleryPrefs();
  check('the active tag pill persists', tagged.tag === 'christmas');
  await prefs.saveGalleryPrefs({ tag: 42 });
  const badTag = await prefs.loadGalleryPrefs();
  check('a non-string tag is dropped', badTag.tag === '');

  // ---- Screen wiring ---------------------------------------------------------
  console.log('\nGalleryScreen wiring');
  const screen = fs.readFileSync(path.join(ROOT, 'src/screens/GalleryScreen.js'), 'utf8');
  check('imports the filter module', screen.includes("from '../services/galleryFilters'"));
  check('imports the dimension cache', screen.includes("from '../services/galleryDimensions'"));
  check('visible list applies matchesFilters', screen.includes('matchesFilters(img, { bucket, ratio }'));
  check('bucket chips render with counts', screen.includes('BUCKETS.map') && screen.includes('bucketCounts[id]'));
  check('ratio chips render with counts', screen.includes('RATIO_IDS.map') && screen.includes('ratioCounts[option.id]'));
  check('dimensions are probed after the list loads', screen.includes('ensureDimensions(images, sourceUri)'));
  check('prefs save the new filters', screen.includes('bucket, ratio') && screen.includes('setBucket(prefs.bucket)'));
  check('select mode offers Export', screen.includes('bulkExport') && screen.includes('>Export<'));
  check('export asks original vs 9:16 crop', screen.includes("runExport('original')") && screen.includes("runExport('portrait')"));
  check('export uses the SAF folder picker on Android', screen.includes('pickExportFolder') && screen.includes("Platform.OS === 'android'"));

  // ---- Pick scope: the visible gallery / active tag pill ---------------------
  console.log('\nPick scope');
  const shuffleSrc = fs.readFileSync(path.join(ROOT, 'src/services/shuffle.js'), 'utf8');
  check('shuffle accepts an explicit filename scope', shuffleSrc.includes('onlyFilenames'));
  check('shuffle accepts a tag scope', shuffleSrc.includes('onlyTag') && shuffleSrc.includes('imagesWithTag'));
  check('an empty scope reports instead of widening', shuffleSrc.includes('match the current gallery filters') && shuffleSrc.includes('tagged "'));
  check('gallery Shuffle passes the visible tiles', screen.includes('onlyFilenames: visible.map'));
  check('the tag pill is persisted', screen.includes('tag: tagFilter') && screen.includes("prefs.tag === 'string'"));
  const rotationSrc = fs.readFileSync(path.join(ROOT, 'src/services/wallpaperRotation.js'), 'utf8');
  check('rotation honours the persisted tag pill', rotationSrc.includes('loadGalleryPrefs') && rotationSrc.includes('onlyTag:'));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

checkPrefs().catch((err) => {
  console.error(err);
  process.exit(1);
});
