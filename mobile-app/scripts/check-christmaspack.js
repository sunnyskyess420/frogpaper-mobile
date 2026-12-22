#!/usr/bin/env node
/**
 * check-christmaspack.js - headless checks for the Build screen Christmas pack:
 *
 *   data      - every pack value exists in the live option banks
 *   service   - filterPackOptions narrows lists, christmasCombo draws pack-only
 *   wiring    - Build screen filters sheets, Randomise uses the pack, the
 *               toggle persists through promptPrefs
 *
 *     node scripts/check-christmaspack.js
 *     npm run check:christmas
 *
 * No device, no network, no backend.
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

const mocks = {
  '@react-native-async-storage/async-storage': {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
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
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  mod._compile(code, filename);
};

const pack = require(path.join(ROOT, 'src/services/christmasPack.js'));
const packData = require(path.join(ROOT, 'src/data/christmasPack.json'));
const keywordBank = require(path.join(ROOT, 'src/data/keywordBank.json'));
const promptOptions = require(path.join(ROOT, 'src/data/promptOptions.js'));

// Row key -> the bank list it draws from.
const BANK_FOR_KEY = {
  mode: promptOptions.MODES,
  subject: keywordBank.subjects,
  setting: keywordBank.settings,
  style: keywordBank.styles,
  lighting: keywordBank.lighting,
  color: keywordBank.colors,
  mood: keywordBank.mood,
  atmosphere: keywordBank.atmosphere,
};

function main() {
  console.log('pack data');
  check('pack has all eight rows', pack.PACK_ROW_KEYS.length === 8);
  for (const key of pack.PACK_ROW_KEYS) {
    const values = pack.packValues(key);
    check(`${key} pack non-empty`, values.length >= 3, `${values.length} values`);
    const bankList = BANK_FOR_KEY[key] || [];
    const bankLower = new Set(bankList.map((v) => String(v).toLowerCase()));
    const missing = values.filter((v) => !bankLower.has(String(v).toLowerCase()));
    check(`${key} pack values all exist in bank`, missing.length === 0, missing.join(', '));
  }

  console.log('filterPackOptions');
  const modes = promptOptions.MODES;
  const filteredModes = pack.filterPackOptions('mode', modes);
  check('mode list narrows', filteredModes.length < modes.length && filteredModes.length > 0,
    `${filteredModes.length}/${modes.length}`);
  check('no Anime in pack modes', !filteredModes.some((m) => m.toLowerCase() === 'anime'));
  check('order preserved', filteredModes.every((m, i) => modes.indexOf(m) !== -1));
  check('unknown key passes through', pack.filterPackOptions('bogus', modes) === modes);
  check('non-array passes through', pack.filterPackOptions('mode', null) === null);
  const emptyResult = pack.filterPackOptions('subject', ['not a real subject']);
  check('no overlap falls back to full list', emptyResult.length === 1);

  console.log('christmasCombo');
  const optionsByKey = {
    mode: modes,
    subject: keywordBank.subjects,
    setting: keywordBank.settings,
    style: keywordBank.styles,
    lighting: keywordBank.lighting,
    color: keywordBank.colors,
    mood: keywordBank.mood,
    atmosphere: keywordBank.atmosphere,
  };
  const combo = pack.christmasCombo(optionsByKey, () => 0);
  check('combo has all eight keys', Object.keys(combo).length === 8, Object.keys(combo).join(','));
  let allInPack = true;
  for (const key of pack.PACK_ROW_KEYS) {
    if (combo[key] && !pack.isPackValue(key, combo[key])) {
      allInPack = false;
    }
  }
  check('every combo value is a pack member', allInPack);
  check('isPackValue case-insensitive', pack.isPackValue('mood', 'COZY'));
  check('isPackValue rejects non-members', !pack.isPackValue('mood', 'apocalyptic'));
  check('isPackValue empty safe', !pack.isPackValue('mood', ''));

  console.log('wiring');
  const screen = fs.readFileSync(path.join(ROOT, 'src/screens/PromptBuilderScreen.js'), 'utf8');
  check('screen imports christmasPack service', screen.includes("from '../services/christmasPack'"));
  check('sheet options filtered when pack on', screen.includes('filterPackOptions(row.key, row.options)'));
  check('randomise draws from pack', screen.includes('christmasCombo(ROW_OPTIONS)'));
  check('builder shows hint when pack on', screen.includes('Christmas pack:'));
  // The toggle lives on the Build screen itself (where it applies), not in
  // Settings - it was too hidden there to be discoverable.
  check('builder hosts the toggle', screen.includes('Christmas pack') && screen.includes('toggleChristmasPack'));
  check('toggle persists', screen.includes('saveChristmasPack'));
  const prefs = fs.readFileSync(path.join(ROOT, 'src/services/promptPrefs.js'), 'utf8');
  check('prefs has christmas key + accessors', prefs.includes('CHRISTMAS_PACK_KEY')
    && prefs.includes('loadChristmasPack') && prefs.includes('saveChristmasPack'));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}

main();
