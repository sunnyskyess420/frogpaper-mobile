#!/usr/bin/env node
/**
 * check-sessions.js - headless checks for named sessions (M-03).
 *
 *     node scripts/check-sessions.js
 *     npm run check:sessions
 *
 * No device, no network, no backend. Proves:
 *   1. sessionStore: sessions keep only known fields, blank names auto-name
 *      from mode + subject or the prompt, saving with an existing name
 *      overwrites, empty setups are refused, and the list is newest first.
 *   2. the restore helpers: Build fields come back complete (absent = empty),
 *      the recipe comes back as name + slot values, and Generate fields come
 *      back present-only so untouched settings stay untouched.
 *   3. the store: a round trip through AsyncStorage, a damaged value reading
 *      as empty, overwrite-by-name, and delete by id.
 *   4. both screens wire it up: Build snapshots rows + recipe + the composed
 *      prompt, Generate folds in the persisted Build selection and refuses to
 *      swap to a locked engine silently.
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

const sessions = require('../src/services/sessionStore');
const { BUILDER_FIELDS } = require('../src/services/builderMemory');

const FULL = {
  name: 'Full setup',
  mode: 'Cinematic',
  subject: 'tree frog',
  setting: 'misty pond',
  style: 'oil painting',
  lighting: 'golden hour',
  color: 'teal',
  mood: 'calm',
  atmosphere: 'soft haze',
  recipeName: 'Misty mornings',
  recipeValues: { scene: 'forest', light: 'dawn' },
  prompt: 'a tree frog in a misty pond',
  negative: 'text, watermark',
  presetId: 'phone',
  seed: '1234',
  providerId: 'pollinations',
  bogus: 'should be dropped',
};

async function checkPure() {
  console.log('\nSanitising');
  const clean = sessions.sanitiseSession(FULL);
  check('known fields survive', clean.mode === 'Cinematic' && clean.atmosphere === 'soft haze');
  check('unknown fields are dropped', !('bogus' in clean));
  check('recipe values survive', clean.recipeValues.scene === 'forest');
  check('a nameless session is rejected', sessions.sanitiseSession({ mode: 'x' }) === null);
  check('non-objects are rejected', sessions.sanitiseSession('x') === null && sessions.sanitiseSessionList('x').length === 0);

  console.log('\nRestore helpers');
  check('a full session has Build fields', sessions.sessionHasBuildFields(FULL) === true);
  check('a prompt-only session has no Build fields', sessions.sessionHasBuildFields({ name: 'x', prompt: 'hi' }) === false);

  const selection = sessions.sessionBuildSelection(FULL);
  check('Build selection covers every row', BUILDER_FIELDS.every((f) => f in selection));
  check('Build selection carries the values', selection.subject === 'tree frog' && selection.color === 'teal');
  const sparse = sessions.sessionBuildSelection({ name: 'x', subject: 'frog' });
  check('absent Build fields restore as empty', sparse.subject === 'frog' && sparse.mode === '');

  const recipe = sessions.sessionRecipe(FULL);
  check('the recipe restores name + slots', recipe.name === 'Misty mornings' && recipe.values.light === 'dawn');
  check('no recipe means null', sessions.sessionRecipe({ name: 'x', mode: 'Realistic' }) === null);

  const gen = sessions.sessionGenerateFields(FULL);
  check('Generate fields come back present-only', gen.prompt === FULL.prompt && gen.providerId === 'pollinations' && !('seed' in sessions.sessionGenerateFields({ name: 'x', prompt: 'p' })));

  console.log('\nNaming and summaries');
  check('mode + subject name a session', sessions.defaultSessionName({ mode: 'Cinematic', subject: 'tree frog' }) === 'Cinematic · tree frog');
  check('a prompt names a session by its first words', sessions.defaultSessionName({ prompt: 'a serene frog pond at dusk' }) === 'a serene frog pond at');
  check('nothing to name gives empty', sessions.defaultSessionName({}) === '');
  check('the summary prefers mode + subject', sessions.sessionSummary(FULL) === 'Cinematic · tree frog · oil painting');
  check('the summary falls back to the prompt', sessions.sessionSummary({ name: 'x', prompt: 'just a prompt here' }) === 'just a prompt here');
}

async function checkStore() {
  console.log('\nThe store');
  storage.clear();

  check('a fresh store is empty', (await sessions.listSessions()).length === 0);

  const refused = await sessions.saveSession('', {});
  check('nothing at all is refused', refused.ok === false, refused.message);
  const refusedEmpty = await sessions.saveSession('Empty setup', {});
  check('an empty setup is refused', refusedEmpty.ok === false && refusedEmpty.reason === 'empty', refusedEmpty.message);

  const auto = await sessions.saveSession('', { mode: 'Anime', subject: 'robot' });
  check('a blank name auto-names from mode + subject', auto.ok === true && auto.session.name === 'Anime · robot', auto.session && auto.session.name);

  const named = await sessions.saveSession('My setup', FULL);
  check('a named save keeps the name', named.ok === true && named.session.name === 'My setup');
  check('the session carries id and timestamp', Boolean(named.session.id) && Boolean(named.session.savedAt));

  const overwrite = await sessions.saveSession('my setup', { mode: 'Realistic', subject: 'owl' });
  check('saving an existing name overwrites it', overwrite.ok === true);
  let list = await sessions.listSessions();
  check('overwrite does not duplicate', list.filter((s) => s.name.toLowerCase() === 'my setup').length === 1, JSON.stringify(list.map((s) => s.name)));
  check('the overwrite kept the new fields', list.find((s) => s.name.toLowerCase() === 'my setup').mode === 'Realistic');
  check('newest first', list[0].name.toLowerCase() === 'my setup' && list[1].name === 'Anime · robot', JSON.stringify(list.map((s) => s.name)));

  const again = await sessions.saveSession('Later', { prompt: 'another prompt entirely' });
  list = await sessions.listSessions();
  check('a third session lands on top', list[0].name === 'Later' && list.length === 3, JSON.stringify(list.map((s) => s.name)));

  const target = list[1];
  check('deleteSession removes by id', (await sessions.deleteSession(target.id)) === true);
  list = await sessions.listSessions();
  check('the session is gone', !list.some((s) => s.id === target.id) && list.length === 2);
  check('deleting an unknown id is harmless', (await sessions.deleteSession('nope')) === false);

  storage.set(sessions.SESSIONS_KEY, '{not json');
  check('a damaged store reads as empty', (await sessions.listSessions()).length === 0);
}

function checkScreenWiring() {
  console.log('\nScreen wiring');
  const build = fs.readFileSync(path.join(ROOT, 'src/screens/PromptBuilderScreen.js'), 'utf8');
  const generate = fs.readFileSync(path.join(ROOT, 'src/screens/GenerateScreen.js'), 'utf8');
  const sheet = fs.readFileSync(path.join(ROOT, 'src/components/SessionSheet.js'), 'utf8');

  check('the sheet component exists and lists sessions', sheet.includes('Sessions') && sheet.includes('sessionSummary'));
  check('the sheet offers save, load and delete', sheet.includes('Save this setup') && sheet.includes('onLoad(session)') && sheet.includes('confirmDelete'));

  check('Build imports the session store', /from '\.\.\/services\/sessionStore'/.test(build));
  check('Build mounts the shared sheet', build.includes('<SessionSheet'));
  check('Build snapshots rows + recipe + prompt', build.includes('recipeName: recipe ? recipe.name') && build.includes('prompt: preview'));
  check('Build restores via the session helpers', build.includes('sessionBuildSelection(session)') && build.includes('sessionRecipe(session)'));
  check('Build skips sessions with no Build fields', build.includes('sessionHasBuildFields(session)'));

  check('Generate imports the session store', /from '\.\.\/services\/sessionStore'/.test(generate));
  check('Generate mounts the shared sheet', generate.includes('<SessionSheet'));
  check('Generate folds in the persisted Build selection', generate.includes('loadSelection()'));
  check('Generate saves engine + size + seed', generate.includes('providerId: providerId ||') && generate.includes('presetId') && generate.includes('seed: seedInput.trim()'));
  check('Generate applies only present fields', generate.includes('sessionGenerateFields(session)'));
  check('a locked engine is never swapped silently', generate.includes('kept your current engine') && generate.includes('isUsable(target)'));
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
