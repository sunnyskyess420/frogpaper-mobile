#!/usr/bin/env node
/**
 * check-recipe-transfer.js - headless verification of recipe import/export.
 *
 * Run from the mobile-app directory:
 *     node scripts/check-recipe-transfer.js
 * or via the npm script:
 *     npm run check:recipetransfer
 *
 * Proves, with no device and no network:
 *   1. recipeToJson() writes the single-object shape the desktop's
 *      import_recipe() reads (recipe_type/template_text/variables/negative_prompt)
 *   2. parseRecipeFile() accepts that shape, a {"recipes":[...]} dump, a bare
 *      array, and the older "template" spelling
 *   3. malformed files are refused with a readable reason, never a throw
 *   4. variables are sanitised: blanks, repeats and non-arrays dropped, caps held
 *   5. importUserRecipe() stores the template AND its variables, so an imported
 *      desktop recipe keeps its slots; toComposerRecipe() hands them to the
 *      composer and renderRecipe() expands them like a built-in
 *   6. export -> parse -> import -> render round-trips byte-for-byte
 *
 * Transpiles the app's ESM the same way the other check scripts do.
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require('@babel/core');

const ROOT = path.resolve(__dirname, '..');
const PASS = '\x1b[32m[PASS]\x1b[0m';
const FAIL = '\x1b[31m[FAIL]\x1b[0m';

// --- in-memory AsyncStorage ------------------------------------------------
const store = new Map();

const asyncStorageStub = {
  __esModule: true,
  default: {
    async getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async removeItem(key) {
      store.delete(key);
    },
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@react-native-async-storage/async-storage') {
    return asyncStorageStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

// --- transpile the app's ESM on the fly ------------------------------------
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

const transfer = require(path.join(ROOT, 'src/services/recipeTransfer.js'));
const lib = require(path.join(ROOT, 'src/services/recipeStore.js'));
const composer = require(path.join(ROOT, 'src/services/recipeComposer.js'));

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

const DESKTOP_RECIPE = {
  name: 'Desktop Landscape',
  description: 'From the Windows app',
  recipe_type: 'template',
  template_text: 'a {mood} {place} scene in {style} style, {lighting} light',
  variables: {
    mood: ['serene', 'dramatic'],
    place: ['forest', 'ocean'],
    style: ['watercolor', 'cinematic'],
    lighting: ['golden hour', 'moonlight'],
  },
  negative_prompt: 'text, watermark',
  is_builtin: false,
  quick_fields: { subject: '' },
};

async function main() {
  console.log('recipe export shape');

  const exported = transfer.recipeToJson({
    name: 'My Recipe',
    description: 'desc',
    template: 'a {mood} frog in {style} style',
    variables: { mood: ['cozy', 'dark'], style: ['pixel art'] },
    negative: 'blurry',
  });
  check('export uses the desktop template_text key', exported.template_text === 'a {mood} frog in {style} style', exported.template_text);
  check('export carries recipe_type template', exported.recipe_type === 'template');
  check('export carries variables through', exported.variables.mood.join(',') === 'cozy,dark', JSON.stringify(exported.variables));
  check('export carries negative_prompt', exported.negative_prompt === 'blurry');
  check('export marks its origin', exported.exported_from === 'frogpaper-mobile' && typeof exported.exported_at === 'string');

  console.log('\nparsing');

  const single = transfer.parseRecipeFile(JSON.stringify(DESKTOP_RECIPE));
  check('a desktop single recipe parses', single.ok === true && single.recipes.length === 1, JSON.stringify(single).slice(0, 120));
  check('the desktop template survives', single.ok && single.recipes[0].template === DESKTOP_RECIPE.template_text);
  check('the desktop variables survive', single.ok && single.recipes[0].variables.mood.join(',') === 'serene,dramatic');
  check('the desktop negative survives', single.ok && single.recipes[0].negative === 'text, watermark');

  const wrapped = transfer.parseRecipeFile(JSON.stringify({ recipes: [DESKTOP_RECIPE, { name: 'Second', template_text: 'plain prompt, no slots' }] }));
  check('a {"recipes":[...]} dump parses both entries', wrapped.ok === true && wrapped.recipes.length === 2, `${wrapped.recipes && wrapped.recipes.length}`);

  const bareArray = transfer.parseRecipeFile(JSON.stringify([DESKTOP_RECIPE]));
  check('a bare array parses', bareArray.ok === true && bareArray.recipes.length === 1);

  const oldSpelling = transfer.parseRecipeFile(JSON.stringify({ name: 'Old', template: 'a {x} thing', variables: { x: ['one'] } }));
  check('the older "template" spelling parses', oldSpelling.ok === true && oldSpelling.recipes[0].template === 'a {x} thing');

  const phonePrompt = transfer.parseRecipeFile(JSON.stringify({ name: 'Snap', prompt: 'a finished prompt, with commas' }));
  check('a prompt-only entry parses as its template', phonePrompt.ok === true && phonePrompt.recipes[0].template === 'a finished prompt, with commas');

  const bad = [
    ['empty file', '   ', 'empty'],
    ['not json', 'hello {', 'not-json'],
    ['a number', '42', 'shape'],
    ['no name', JSON.stringify({ template_text: 'a {x}' }), 'name'],
    ['no template', JSON.stringify({ name: 'Empty' }), 'template'],
    ['quick-type desktop recipe', JSON.stringify({ name: 'Q', recipe_type: 'quick', quick_fields: { subject: 'frog' } }), 'template'],
  ];
  bad.forEach(([label, text, reason]) => {
    const result = transfer.parseRecipeFile(text);
    check(`refuses ${label} with "${reason}"`, result.ok === false && result.reason === reason, JSON.stringify(result));
  });

  console.log('\nvariable sanitising');

  const messy = transfer.sanitizeVariables({
    good: ['a', 'b', 'a', '  ', 42, 'B'],
    blank: 'not-an-array',
    '': ['x'],
    numbers: [1, 2, 3],
  });
  check('keeps real options', messy.good.join('|') === 'a|b', JSON.stringify(messy.good));
  check('drops case-insensitive repeats and non-strings', messy.good.length === 2, `${messy.good.length}`);
  check('drops non-array slots', messy.blank === undefined);
  check('drops non-array and all-non-string slots', Object.keys(messy).length === 1, Object.keys(messy).join(','));
  check('non-object variables give {}', JSON.stringify(transfer.sanitizeVariables('junk')) === '{}' && JSON.stringify(transfer.sanitizeVariables(null)) === '{}');

  const huge = transfer.sanitizeVariables({ big: Array.from({ length: 200 }, (_, i) => `opt ${i}`) });
  check('options per slot are capped', huge.big.length === 60, `${huge.big.length}`);

  console.log('\nimport -> composer round-trip');

  store.clear();
  const parsed = transfer.parseRecipeFile(JSON.stringify(DESKTOP_RECIPE));
  const imported = await lib.importUserRecipe(parsed.recipes[0]);
  check('importUserRecipe stores it', imported.ok === true, JSON.stringify(imported));

  const stored = JSON.parse(store.get(lib.RECIPES_KEY));
  check('the stored record keeps template + variables', stored[0].template === DESKTOP_RECIPE.template_text && stored[0].variables.mood.length === 2, JSON.stringify(stored[0]).slice(0, 160));
  check('the stored record is marked imported', stored[0].imported === true);

  const composerRecipes = await lib.listComposerRecipes();
  check('listComposerRecipes returns it', composerRecipes.length === 1 && composerRecipes[0].name === 'Desktop Landscape');
  check('the composer recipe keeps its slots', composer.recipeSlots(composerRecipes[0]).join(',') === 'mood,place,style,lighting', composer.recipeSlots(composerRecipes[0]).join(','));

  const values = { mood: 'serene', place: 'forest', style: 'watercolor', lighting: 'golden hour' };
  const rendered = composer.renderRecipe(composerRecipes[0], values);
  check('renderRecipe expands the imported template', rendered === 'A serene forest scene in watercolor style, golden hour light', rendered);

  // export -> parse -> import -> render must be identical
  const roundTripJson = JSON.stringify(transfer.recipeToJson(composerRecipes[0]));
  const roundTripParsed = transfer.parseRecipeFile(roundTripJson);
  check('an export re-parses', roundTripParsed.ok === true && roundTripParsed.recipes.length === 1);
  store.clear();
  await lib.importUserRecipe(roundTripParsed.recipes[0]);
  const roundTripRecipes = await lib.listComposerRecipes();
  const roundTripRendered = composer.renderRecipe(roundTripRecipes[0], values);
  check('the round-trip renders identically', roundTripRendered === rendered, roundTripRendered);

  console.log('\nimportUserRecipe guards');

  const noName = await lib.importUserRecipe({ name: '  ', template: 'x' });
  check('a nameless import is refused', noName.ok === false && noName.reason === 'name');
  const noTemplate = await lib.importUserRecipe({ name: 'X', template: '' });
  check('a template-less import is refused', noTemplate.ok === false && noTemplate.reason === 'template');

  // same-name import replaces, like saveUserRecipe
  await lib.importUserRecipe({ name: 'Desktop Landscape', template: 'first version {a}', variables: { a: ['1'] } });
  await lib.importUserRecipe({ name: 'desktop landscape', template: 'second version {b}', variables: { b: ['2'] } });
  const afterDupe = await lib.listComposerRecipes();
  check('a same-name import replaces instead of duplicating', afterDupe.length === 1 && afterDupe[0].template === 'second version {b}', JSON.stringify(afterDupe.map((r) => r.template)));

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('check-recipe-transfer could not finish:', err);
  process.exit(2);
});
