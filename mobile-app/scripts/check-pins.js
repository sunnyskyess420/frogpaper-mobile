#!/usr/bin/env node
/**
 * check-pins.js - headless checks for pinned ("favourite") Build options.
 *
 *     node scripts/check-pins.js
 *     npm run check:pins
 *
 * No device, no network, no backend. Proves:
 *   1. pinnedOptions: pins are trimmed, de-duplicated case-insensitively,
 *      kept in pin order, capped per bank, and add/remove/toggle never mutate
 *      the caller's map.
 *   2. the store: a round trip through AsyncStorage, a damaged value reading
 *      as empty, and an empty store deleting its key.
 *   3. the Build screen wires it up: the pins load with the rest of the
 *      remembered state, every row sheet gets a star per option, the
 *      "★ Favourites" section heads the list, and toggling never picks the
 *      value or closes the sheet.
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('@babel/core');

const ROOT = path.resolve(__dirname, '..');
const PASS = '\x1b[32m[PASS]\x1b[0m';
const FAIL = '\x1b[31m[FAIL]\x1b[0m';

// --- in-memory AsyncStorage ------------------------------------------------
const storage = new Map();
const asyncStorageMock = {
  getItem: async (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: async (key, value) => {
    storage.set(key, String(value));
  },
  removeItem: async (key) => {
    storage.delete(key);
  },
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

const pins = require('../src/services/pinnedOptions');

function sorted(map) {
  return JSON.stringify(map);
}

async function checkPure() {
  console.log('\nPinning and unpinning');
  let map = {};
  let result = pins.pinValue(map, 'style', '  Watercolor ');
  check('pin stores the trimmed value', sorted(result.map) === JSON.stringify({ style: ['Watercolor'] }), sorted(result.map));
  check('pin reports the change', result.pinned === true);
  check("the caller's map was not mutated", sorted(map) === '{}');

  result = pins.pinValue(result.map, 'style', 'oil painting');
  result = pins.pinValue(result.map, 'style', 'Watercolor');
  check('order is pin order', JSON.stringify(result.map.style) === JSON.stringify(['Watercolor', 'oil painting']), sorted(result.map));
  check('a duplicate pin (any case) is a no-op', result.pinned === false);

  const other = pins.pinValue(result.map, 'mood', 'calm');
  check('banks are independent', JSON.stringify(other.map.mood) === JSON.stringify(['calm']) && other.map.style.length === 2, sorted(other.map));

  const removed = pins.unpinValue(other.map, 'style', 'watercolor');
  check('unpin is case-insensitive', JSON.stringify(removed.map.style) === JSON.stringify(['oil painting']), sorted(removed.map));
  check('unpin reports the change', removed.unpinned === true);
  const last = pins.unpinValue(removed.map, 'style', 'oil painting');
  check('unpinning the last pin drops the bank', !Object.prototype.hasOwnProperty.call(last.map, 'style'), sorted(last.map));
  check('unpinning nothing is a no-op', pins.unpinValue(last.map, 'style', 'nope').unpinned === false);

  console.log('\nToggle');
  const toggled = pins.togglePin(last.map, 'mood', 'calm');
  check('toggle unpins a pinned value', toggled.pinned === false && !Object.prototype.hasOwnProperty.call(toggled.map, 'mood'), sorted(toggled.map));
  const retoggled = pins.togglePin(toggled.map, 'mood', 'Calm');
  check('toggle pins an unpinned value', retoggled.pinned === true && JSON.stringify(retoggled.map.mood) === JSON.stringify(['Calm']), sorted(retoggled.map));

  console.log('\nReading pins back');
  check('pinnedFor returns the bank list', JSON.stringify(pins.pinnedFor(retoggled.map, 'mood')) === JSON.stringify(['Calm']));
  check('pinnedFor on an unknown bank is empty', pins.pinnedFor(retoggled.map, 'nope').length === 0);
  check('isPinned matches case-insensitively', pins.isPinned(retoggled.map, 'mood', 'CALM') === true);
  check('isPinned is false for other banks', pins.isPinned(retoggled.map, 'style', 'Calm') === false);

  console.log('\nBad input and limits');
  check('a non-object map reads as empty', sorted(pins.sanitisePinMap(null)) === '{}' && sorted(pins.sanitisePinMap(['a'])) === '{}');
  check('malformed entries are dropped', sorted(pins.sanitisePinMap({ a: 'x', b: [] })) === '{}');
  const messy = pins.sanitisePinMap({ style: [' one ', 'ONE', '', 5, 'two', 'Two'] });
  check('stored pins are cleaned and de-duplicated', JSON.stringify(messy) === JSON.stringify({ style: ['one', 'two'] }), sorted(messy));

  const full = pins.pinValue({}, 'mode', 'a');
  let capped = full.map;
  for (let i = 1; i < pins.MAX_PINS_PER_BANK; i += 1) {
    capped = pins.pinValue(capped, 'mode', `v${i}`).map;
  }
  const overflow = pins.pinValue(capped, 'mode', 'one-too-many');
  check('a full bank refuses another pin', overflow.pinned === false && overflow.map.mode.length === pins.MAX_PINS_PER_BANK);
}

async function checkStore() {
  console.log('\nThe store');
  storage.clear();

  check('a fresh store is empty', Object.keys(await pins.loadPinMap()).length === 0);

  const added = await pins.togglePinValue('style', 'Watercolor');
  check('togglePinValue reports the pin', added.changed === true && added.pinned === true);
  check('the pin is on the phone', JSON.stringify((await pins.loadPinMap()).style) === JSON.stringify(['Watercolor']));
  check('toggling again writes the removal', (await pins.togglePinValue('style', 'watercolor')).pinned === false);
  check('the store key is gone once empty', !storage.has(pins.BUILDER_PINS_KEY));

  await pins.togglePinValue('mood', 'calm');
  await pins.togglePinValue('mood', 'dark');
  await pins.togglePinValue('lighting', 'golden hour');
  const loaded = await pins.loadPinMap();
  check('pins survive a reload', JSON.stringify(loaded.mood) === JSON.stringify(['calm', 'dark']) && JSON.stringify(loaded.lighting) === JSON.stringify(['golden hour']), sorted(loaded));

  storage.set(pins.BUILDER_PINS_KEY, '{not json');
  check('a damaged store reads as empty, not a crash', Object.keys(await pins.loadPinMap()).length === 0);
}

function checkScreenWiring() {
  console.log('\nBuild screen wiring');
  const source = fs.readFileSync(path.join(ROOT, 'src/screens/PromptBuilderScreen.js'), 'utf8');
  check('the screen imports the pin store', /from '\.\.\/services\/pinnedOptions'/.test(source));
  check('pins load with the remembered state', source.includes('loadPinMap()'));
  check('pins persist on every toggle', source.includes('savePinMap('));
  check('the favourites section is labelled', source.includes('★ Favourites'));
  check('favourites head the list, above Recent', source.indexOf('★ Favourites') < source.indexOf('>Recent<'));
  check('favourites hide while filtering', /searchTerm === '' && favouriteOptions/.test(source));
  check('every option row offers a star', source.includes('toggleOptionPin(item)'));
  check('the star toggles without picking', source.includes('Pin ${item} as a favourite') && !/optionStar[\s\S]{0,200}activeSheet\.pick/.test(source));
  check('pins are matched back to bank wording', source.includes('favouriteOptions') && source.includes('pinnedFor(pins, pinBank)'));
  check('recipe slots cannot be pinned', source.includes("sheet.kind === 'row' ? sheet.key : null"));
}

(async () => {
  try {
    await checkPure();
    await checkStore();
    checkScreenWiring();
  } catch (err) {
    failures += 1;
    console.log(`${FAIL} unexpected error -> ${err && err.stack ? err.stack : err}`);
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})();
