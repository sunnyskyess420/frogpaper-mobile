// Post-process dist/index.html after `expo export --platform web` to add the
// PWA bits Expo doesn't emit: web manifest link, iOS "Add to Home Screen"
// meta tags, and theme colour. Run after every web export:
//   npx expo export --platform web && node scripts/prepare-web-dist.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIST = join(process.cwd(), 'dist');
const indexPath = join(DIST, 'index.html');
let html = readFileSync(indexPath, 'utf8');

// Replace "FrogPaper Mobile" with "FrogPaper Web App" in the title tag
html = html.replace('<title>FrogPaper Mobile</title>', '<title>FrogPaper Web App</title>');

const BASE = '/frogpaper-web';
const inject = `    <link rel="manifest" href="${BASE}/manifest.webmanifest" />
    <meta name="theme-color" content="#140D1C" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="FrogPaper" />
    <link rel="apple-touch-icon" href="${BASE}/icons/apple-touch-icon.png" />
`;

if (html.includes('rel="manifest"')) {
  console.log('manifest link already present - skipping');
} else {
  html = html.replace('</head>', `${inject}  </head>`);
  writeFileSync(indexPath, html);
  console.log('injected PWA meta into dist/index.html');
}
