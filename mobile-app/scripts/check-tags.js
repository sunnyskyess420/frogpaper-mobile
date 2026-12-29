#!/usr/bin/env node
/**
 * check-tags.js - headless checks for wallpaper tags.
 *
 *     node scripts/check-tags.js
 *     npm run check:tags
 *
 * No device, no network, no backend. Proves:
 *   1. imageTags: tags are normalised, de-duplicated and capped; adding,
 *      removing, bulk tagging, pruning and forgetting a deleted picture all
 *      produce the expected map without mutating the caller's.
 *   2. the store: a round trip through AsyncStorage, a damaged value reading as
 *      empty, and a bulk edit writing once.
 *   3. the gallery wires it up: the screen imports the module, renders the
 *      filter chips and the tag sheet, and passes the current selection to it.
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
let writes = 0;
const asyncStorageMock = {
  getItem: async (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: async (key, value) => {
    writes += 1;
    storage.set(key, String(value));
  },
  removeItem: async (key) => {
    writes += 1;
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

const tags = require('../src/services/imageTags');

function sorted(map) {
  return JSON.stringify(map);
}

async function checkPure() {
  console.log('\nNormalising tags');
  check('empty and non-string values clean to empty', tags.cleanTag('') === '' && tags.cleanTag(null) === '' && tags.cleanTag(42) === '');
  check('case and stray spaces fold together', tags.cleanTag('  Night   Sky ') === 'night sky');
  check('a leading # is stripped', tags.cleanTag('#Cozy') === 'cozy');
  check('length is capped', tags.cleanTag('x'.repeat(80)).length === tags.MAX_TAG_LENGTH);

  const list = tags.sanitiseTags(['Night', 'night', ' night ', '', 'cozy']);
  check('lists de-duplicate after cleaning', list.length === 2 && list[0] === 'night' && list[1] === 'cozy', JSON.stringify(list));

  const many = tags.sanitiseTags(Array.from({ length: 20 }, (_, i) => `tag${i}`));
  check('one picture cannot hold more than the cap', many.length === tags.MAX_TAGS_PER_IMAGE, `${many.length}`);

  console.log('\nAdding and removing');
  let map = {};
  map = tags.addTag(map, 'a.png', 'Night');
  check('add stores the cleaned tag', sorted(map) === JSON.stringify({ 'a.png': ['night'] }), sorted(map));
  const before = sorted(map);
  map = tags.addTag(map, 'a.png', 'NIGHT');
  check('a duplicate add is a no-op', sorted(map) === before);
  check('the caller\'s map was not mutated', before === JSON.stringify({ 'a.png': ['night'] }));

  map = tags.addTag(map, 'a.png', 'cozy');
  map = tags.addTag(map, 'b.png', 'cozy');
  check('tags attach per picture', tags.tagsFor(map, 'a.png').length === 2 && tags.tagsFor(map, 'b.png').length === 1);
  check('an unknown picture has no tags', tags.tagsFor(map, 'zzz.png').length === 0);

  map = tags.removeTag(map, 'a.png', 'night');
  check('remove keeps the other tags', JSON.stringify(tags.tagsFor(map, 'a.png')) === JSON.stringify(['cozy']));
  map = tags.removeTag(map, 'a.png', 'cozy');
  check('removing the last tag drops the key', !Object.prototype.hasOwnProperty.call(map, 'a.png'), sorted(map));

  console.log('\nBulk edits');
  let bulk = tags.tagImages({}, ['a.png', 'b.png'], 'night sky', 'add');
  check('one call tags every name', tags.imagesWithTag(bulk, 'night sky').length === 2, sorted(bulk));
  bulk = tags.tagImages(bulk, ['a.png'], 'night sky', 'remove');
  check('bulk remove touches only the named picture', JSON.stringify(tags.imagesWithTag(bulk, 'night sky')) === JSON.stringify(['b.png']), sorted(bulk));
  check('bulk add ignores a missing list', Object.keys(tags.tagImages(bulk, null, 'x', 'add')).length === Object.keys(bulk).length);

  console.log('\nSummaries and pruning');
  const summary = tags.tagSummary(bulk).map((row) => `${row.tag}:${row.count}`).join(',');
  check('summary counts each tag', summary === 'night sky:1', summary);
  const ordered = tags.tagSummary({ a: ['b', 'a'], b: ['b'], c: ['a'] });
  check('most used first, then alphabetical', ordered.map((r) => r.tag).join(',') === 'a,b', JSON.stringify(ordered));
  check('imagesWithTag is empty for an unknown tag', tags.imagesWithTag(bulk, 'nope').length === 0);

  const pruned = tags.pruneTagMap({ a: ['x'], b: ['y'] }, ['a', 'c']);
  check('prune drops pictures that are gone', sorted(pruned) === JSON.stringify({ a: ['x'] }), sorted(pruned));

  console.log('\nBad input');
  check('a non-object map reads as empty', sorted(tags.sanitiseTagMap(null)) === '{}' && sorted(tags.sanitiseTagMap(['a'])) === '{}');
  check('malformed entries are dropped', sorted(tags.sanitiseTagMap({ a: 'x', b: [] })) === '{}');
  check('tags survive a hand-edited store', sorted(tags.sanitiseTagMap({ a: [' one ', 'ONE', 5] })) === JSON.stringify({ a: ['one'] }));

  console.log('\nThe tag sheet');
  let sheet = tags.makeTagSheet(['a.png', 'a.png', '', null], ['night']);
  check('the sheet de-duplicates its pictures', sheet.names.length === 1 && sheet.names[0] === 'a.png');
  check('the sheet starts from the shared tags', JSON.stringify(sheet.tags) === JSON.stringify(['night']));
  check('nothing is pending yet', sheet.added.length === 0 && sheet.removed.length === 0);

  sheet = tags.sheetAddTag({ ...sheet, draft: '  City  ' }, undefined);
  check('a typed tag is cleaned and added', JSON.stringify(sheet.tags) === JSON.stringify(['night', 'city']), JSON.stringify(sheet.tags));
  check('the draft is cleared', sheet.draft === '');
  check('the add is recorded for save', JSON.stringify(sheet.added) === JSON.stringify(['city']));

  const beforeAdd = sheet;
  sheet = tags.sheetAddTag({ ...sheet, draft: 'night' }, undefined);
  check('adding an existing tag changes nothing', JSON.stringify(sheet.tags) === JSON.stringify(beforeAdd.tags));

  sheet = tags.sheetRemoveTag(sheet, 'night');
  check('removing an original tag records a removal', JSON.stringify(sheet.removed) === JSON.stringify(['night']), JSON.stringify(sheet.removed));

  sheet = tags.sheetRemoveTag(sheet, 'city');
  check('removing a pending tag drops it from the add list', !sheet.added.includes('city') && !sheet.removed.includes('city'), JSON.stringify(sheet));

  sheet = tags.sheetAddTag(tags.sheetRemoveTag(tags.makeTagSheet(['a.png'], ['night']), 'night'), 'night');
  check('removing then re-adding a tag cancels out', JSON.stringify(sheet.removed) === '[]' && JSON.stringify(sheet.added) === '[]', JSON.stringify(sheet));

  const full = tags.makeTagSheet(['a.png'], Array.from({ length: tags.MAX_TAGS_PER_IMAGE }, (_, i) => `t${i}`));
  check('a full picture refuses another tag', tags.sheetAddTag({ ...full, draft: 'extra' }, undefined).tags.length === tags.MAX_TAGS_PER_IMAGE);

  console.log('\nReplacing tags');
  const merged = tags.mergeTags({ a: ['x'] }, 'a', ['y']);
  check('merge appends new tags', JSON.stringify(tags.tagsFor(merged.map, 'a')) === JSON.stringify(['x', 'y']));
  check('merge reports no change for a duplicate', tags.mergeTags({ a: ['x'] }, 'a', ['X']).changed === false);
  const replaced = tags.setTags({ a: ['x'] }, 'a', ['y', 'z']);
  check('setTags replaces the whole list', JSON.stringify(tags.tagsFor(replaced, 'a')) === JSON.stringify(['y', 'z']));
}

async function checkStore() {
  console.log('\nThe store');
  storage.clear();
  writes = 0;

  check('a fresh store is empty', Object.keys(await tags.loadTagMap()).length === 0);

  const added = await tags.tagImage('a.png', 'Night');
  check('tagImage reports the change', added.changed === true && JSON.stringify(added.map['a.png']) === JSON.stringify(['night']));
  check('the tag is on the phone', JSON.stringify((await tags.loadTagMap())['a.png']) === JSON.stringify(['night']));
  check('adding it again writes nothing', (await tags.tagImage('a.png', 'night')).changed === false);

  const bulk = await tags.tagImageList(['a.png', 'b.png', 'c.png'], 'trip', 'add');
  check('bulk tagging reports the change', bulk.changed === true);
  check('one write for the whole selection', writes === 2, `writes=${writes}`);

  const removed = await tags.tagImageList(['b.png', 'c.png'], 'trip', 'remove');
  check('bulk remove clears just those', JSON.stringify(tags.imagesWithTag(removed.map, 'trip')) === JSON.stringify(['a.png']), sorted(removed.map));

  const replaced = await tags.saveImageTags('a.png', ['night', 'city']);
  check('saveImageTags replaces the list', JSON.stringify(tags.tagsFor(replaced.map, 'a.png')) === JSON.stringify(['night', 'city']));

  const forgot = await tags.forgetImages(['a.png']);
  check('forgetImages drops a deleted picture', !Object.prototype.hasOwnProperty.call(forgot.map, 'a.png') && forgot.changed === true, sorted(forgot.map));

  const pruned = await tags.pruneTags(['b.png']);
  check('pruneTags keeps only pictures still on the phone', !Object.prototype.hasOwnProperty.call(pruned, 'a.png'), sorted(pruned));

  // forgetTag: delete a tag from every picture that carries it.
  storage.clear();
  await tags.tagImageList(['a.png', 'b.png', 'c.png'], 'frog', 'add');
  await tags.tagImageList(['b.png'], 'night', 'add');
  const forgotten = await tags.forgetTag('frog');
  check('forgetTag removes the tag everywhere', forgotten.changed === true && forgotten.count === 3, JSON.stringify(forgotten.count));
  check('other tags survive the delete', JSON.stringify(tags.tagsFor(forgotten.map, 'b.png')) === JSON.stringify(['night']), sorted(forgotten.map));
  check('pictures left untagged drop their keys', Object.keys(forgotten.map).length === 1, sorted(forgotten.map));
  check('forgetTag on a missing tag is a quiet no-op', (await tags.forgetTag('nope')).changed === false);

  storage.set(tags.IMAGE_TAGS_KEY, '{not json');
  check('a damaged store reads as empty, not a crash', Object.keys(await tags.loadTagMap()).length === 0);

  storage.set(tags.IMAGE_TAGS_KEY, JSON.stringify({}));
  const cleared = await tags.untagImage('missing.png', 'x');
  check('untagging an unknown picture is harmless', cleared.changed === false);
}

function checkScreenWiring() {
  console.log('\nGallery wiring');
  const source = fs.readFileSync(path.join(ROOT, 'src/screens/GalleryScreen.js'), 'utf8');
  check('the screen imports the tag store', /from '\.\.\/services\/imageTags'/.test(source));
  check('it loads the tag map with the list', source.includes('loadTagMap()'));
  check('it prunes tags for images that are gone', source.includes('pruneTags('));
  check('it filters the grid by the active tag', source.includes('imagesWithTag(tagMap, tagFilter)'));
  check('the filter chips render a count', source.includes('{tag} {count}'));
  check('the long-press sheet offers tagging', source.includes("runSheetAction('tag')"));
  check('bulk actions can tag a selection', source.includes('openTagSheet([...selected])'));
  // The long-press entry was reworded to "🏷 Tags" (23710fc) and the sheet title
  // to "Tags for this wallpaper"; pin the labels the screen shows today.
  check(
    'the tag sheet has an input and a Done button',
    source.includes("🏷 Tags") &&
      source.includes('Tags for this wallpaper') &&
      source.includes('Add a tag, e.g. night') &&
      source.includes('tagSaveButton') &&
      source.includes('tagSaveText}>Done</Text>')
  );
  check('deletes forget their tags', source.includes('forgetImages('));
  check('Done commits a tag still in the field', source.includes('sheetAddTag(sheet)'));
  check('the tag row offers a Manage sheet', source.includes('setTagManageOpen(true)') && source.includes('tagManageOpen'));
  check('the manager deletes a tag everywhere', source.includes('forgetTag(') && source.includes('deleteTagEverywhere'));
  check('the manager lists every tag, not just the top 8', source.includes('tagChips.map'));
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
