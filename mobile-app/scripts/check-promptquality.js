#!/usr/bin/env node
/**
 * check-promptquality.js - headless checks for M-14/M-15 prompt quality:
 *
 *   M-14 smart negatives  - trigger words in the prompt append the desktop's
 *                           mapped avoid terms (negativePresets.smartKeywords)
 *   M-14 subject literal  - wiring: Build screen toggle bypasses expandSubject
 *   M-15 prompt check     - auditSelection reports present/missing per row,
 *                           strengthenColor/strengthenMood rewrite weak
 *                           clauses, strengthenPrompt changes exactly those
 *
 *     node scripts/check-promptquality.js
 *     npm run check:promptquality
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

// promptPrefs touches AsyncStorage - stub it so the module loads headlessly.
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

const smart = require(path.join(ROOT, 'src/services/smartNegatives.js'));
const audit = require(path.join(ROOT, 'src/services/promptAudit.js'));
const composer = require(path.join(ROOT, 'src/services/promptComposer.js'));
const bank = require(path.join(ROOT, 'src/services/keywordBank.js'));
const presets = require(path.join(ROOT, 'src/data/negativePresets.json'));
const strengthening = require(path.join(ROOT, 'src/data/promptStrengthening.json'));

function main() {
  console.log('smart negatives data');
  check('smartKeywords map present', presets.smartKeywords && Object.keys(presets.smartKeywords).length === 19);
  check('space trigger has land/ground', (presets.smartKeywords.space || []).includes('land'));

  console.log('smartNegativeTerms');
  const space = smart.smartNegativeTerms('a frog floating in deep space, stars');
  check('space prompt triggers space negatives', space.includes('land') && space.includes('buildings'), space.join('|'));
  const forest = smart.smartNegativeTerms('A red fox in a pine forest at dusk');
  check('forest prompt triggers forest negatives', forest.includes('desert') && forest.includes('urban'), forest.join('|'));
  const night = smart.smartNegativeTerms('a lighthouse on a rocky coast at night');
  check('night prompt triggers night negatives', night.includes('daylight') && night.includes('sunny'), night.join('|'));
  check('plain prompt triggers nothing', smart.smartNegativeTerms('a ceramic mug on a wooden table').length === 0);
  check('spacecraft does not match space', !smart.smartNegativeTerms('a spacecraft flying by').includes('land'));
  check('today does not match day', smart.smartNegativeTerms('a cat today').length === 0 || !smart.smartNegativeTerms('a cat today').includes('night'));
  check('empty prompt safe', smart.smartNegativeTerms('').length === 0 && smart.smartNegativeTerms(null).length === 0);

  console.log('mergeSmartNegatives');
  const merged = smart.mergeSmartNegatives('text, watermark', 'a planet with rings');
  check('existing terms kept first', merged.text.startsWith('text, watermark'), merged.text);
  check('smart terms appended', merged.text.includes('cities') && merged.added.length > 0, merged.text);
  const dedup = smart.mergeSmartNegatives('land, text', 'deep space nebula');
  check('no duplicate smart term', dedup.text.split(',').filter((t) => t.trim().toLowerCase() === 'land').length === 1, dedup.text);
  const noHit = smart.mergeSmartNegatives('blur, grain', 'a blue cube');
  check('no triggers -> text untouched', noHit.text === 'blur, grain' && noHit.added.length === 0);
  // The backend caps negatives at 2000 chars; mode presets alone run ~1999, so
  // smart terms must be dropped to fit rather than pushing the request over.
  const fatNegative = 'x'.repeat(1999);
  const capped = smart.mergeSmartNegatives(fatNegative, 'deep space planet at night');
  check('merged text stays within backend limit', capped.text.length <= smart.MAX_NEGATIVE_LENGTH,
    `${capped.text.length} chars`);
  check('owner text wins the budget', capped.text.startsWith(fatNegative) && capped.added.length === 0);
  const roomyNegative = 'text, watermark';
  const roomy = smart.mergeSmartNegatives(roomyNegative, 'forest at night underwater calm');
  check('roomy merge stays under limit too', roomy.text.length <= smart.MAX_NEGATIVE_LENGTH,
    `${roomy.text.length} chars`);

  console.log('normalize + phrase matching');
  check('normalize strips punctuation', audit.normalizeText('Hello,  WORLD!') === 'hello world');
  check('normalize hyphens', audit.normalizeText('lo-fi_calm') === 'lo fi calm');
  check('phrase match tolerant of case', audit.phraseMatchesPrompt('Cozy', strengthening.moodStrengthening, 'A red fox, warm, intimate, cozy mood, soft light'));
  check('phrase match misses absent value', !audit.phraseMatchesPrompt('apocalyptic', strengthening.moodStrengthening, 'a cozy mood, soft light'));

  console.log('strengthenColor');
  check('pink exact key', audit.strengthenColor('pink') === 'pink-dominant palette with soft pink hues', audit.strengthenColor('pink'));
  check('pink tones already a palette phrase', audit.strengthenColor('pink tones') === 'pink tones');
  check('cobalt named variant', audit.strengthenColor('cobalt') === 'cobalt blue palette with deep royal tones', audit.strengthenColor('cobalt'));
  check('muted magenta prepends + strips antonym', audit.strengthenColor('muted magenta') === 'muted magenta palette with fuchsia tones', audit.strengthenColor('muted magenta'));
  check('unknown colour anchored', audit.strengthenColor('chartreuse') === 'chartreuse palette', audit.strengthenColor('chartreuse'));
  check('already-strengthened dedupes', !/tones tones|palette palette/.test(audit.strengthenColor('pink tones palette')));

  console.log('strengthenMood');
  check('cozy expands', audit.strengthenMood('cozy') === 'warm, intimate, cozy', audit.strengthenMood('cozy'));
  check('unmapped mood unchanged', audit.strengthenMood('xyzzy') === 'xyzzy');
  check('empty mood safe', audit.strengthenMood('') === '');

  console.log('auditSelection + strengthenPrompt');
  const selection = {
    mode: 'Dark Fantasy',
    subject: 'tree frog',
    setting: 'moonlit pond',
    style: 'oil painting',
    lighting: 'bioluminescent',
    color: 'pink',
    mood: 'cozy',
    atmosphere: 'misty',
  };
  // Compose with the alias-expanded subject, like the screen does.
  const expandedSubject = bank.expandSubject(selection.subject) || selection.subject;
  const composed = composer.composeSelection({ ...selection, subject: expandedSubject });
  check('composed prompt non-empty', composed.prompt.length > 3, composed.prompt);

  const rows = audit.auditSelection({ ...selection, subject: expandedSubject }, composed.prompt);
  const missing = Object.values(rows).filter((r) => r.present && !r.inPrompt);
  check('every set row lands in prompt', missing.length === 0, missing.map((r) => r.key).join(','));
  check('unset rows report not present', (() => {
    const sparse = audit.auditSelection({ subject: 'cat' }, 'a cat, soft light');
    return sparse.subject.inPrompt === true && sparse.mood.present === false && sparse.mood.inPrompt === false;
  })());

  const checkResult = audit.promptCheck({ ...selection, subject: expandedSubject }, composed.prompt);
  check('check reports colour + mood suggestions', !!checkResult.suggestions.color && !!checkResult.suggestions.mood);
  check('colour suggestion is the strengthened phrase', checkResult.suggestions.color.to === 'pink-dominant palette with soft pink hues', JSON.stringify(checkResult.suggestions.color));
  check('strengthened prompt differs', !!checkResult.strengthenedPrompt && checkResult.strengthenedPrompt !== composed.prompt);
  check('strengthened keeps other clauses', checkResult.strengthenedPrompt.includes('detailed tree frog on branch') && checkResult.strengthenedPrompt.includes('cozy mood') === false, checkResult.strengthenedPrompt);
  check('strengthened drops weak clauses', !checkResult.strengthenedPrompt.includes('pink tones') && checkResult.strengthenedPrompt.includes('warm, intimate, cozy'));

  const literalRows = audit.auditSelection({ ...selection, subject: 'tree frog' }, composed.prompt);
  check('raw subject still matches expanded prompt', literalRows.subject.inPrompt === true);

  console.log('data files');
  check('strengthening maps extracted', !!strengthening.colorStrengthening && !!strengthening.moodStrengthening && Object.keys(strengthening.colorStrengthening).length > 50);

  console.log('wiring');
  const genSrc = fs.readFileSync(path.join(ROOT, 'src/screens/GenerateScreen.js'), 'utf8');
  check('Generate imports smartNegatives', genSrc.includes("services/smartNegatives"));
  check('Generate merges smart negatives at send time', genSrc.includes('mergeSmartNegatives(negative, fullPrompt)'));
  check('Generate persists the toggle', genSrc.includes('saveSmartNegatives') && genSrc.includes('loadSmartNegatives'));
  check('Generate previews added terms', genSrc.includes('smartNegativeTerms(prompt)'));
  const buildSrc = fs.readFileSync(path.join(ROOT, 'src/screens/PromptBuilderScreen.js'), 'utf8');
  check('Build imports promptAudit', buildSrc.includes("services/promptAudit"));
  check('Build hosts the check sheet', buildSrc.includes('promptCheck(') && buildSrc.includes('Check prompt'));
  check('Build applies strengthened prompt', buildSrc.includes('setPromptOverride(auditResult.strengthenedPrompt)'));
  check('Build subject literal bypasses expandSubject', buildSrc.includes('subjectLiteral') && buildSrc.includes('expandSubject(selection.subject)'));
  check('Build persists subject literal', buildSrc.includes('saveSubjectLiteral') && buildSrc.includes('loadSubjectLiteral'));
  const prefsSrc = fs.readFileSync(path.join(ROOT, 'src/services/promptPrefs.js'), 'utf8');
  check('prefs has both keys', prefsSrc.includes('smartNegatives') && prefsSrc.includes('subjectLiteral'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  check('npm script registered', pkg.scripts && pkg.scripts['check:promptquality'] === 'node scripts/check-promptquality.js');

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
