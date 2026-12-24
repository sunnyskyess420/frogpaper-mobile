// "Add text" overlay - sends one wallpaper to the backend's /api/text
// endpoint, which draws the caption with Pillow and returns the rendered
// image. The result is saved into the phone's own gallery (never the server
// gallery) under a "*_styled_text" name so it lands in the Styled bucket,
// matching the desktop's styled-output convention.
//
// The sheet itself is components/TextOverlaySheet.js; this module holds the
// pure helpers (naming, position list, request shaping) plus the orchestration
// so the check script can drive it without a device.
import { Platform } from 'react-native';
import api from './api';
import { saveLocalImage, SOURCE_PHONE } from './localGallery';
import { downloadBase64Image } from './webDownload';
import { recordError } from './errorLog';

export const OVERLAY_DEFAULT_TEXT = 'Made With FrogPaper';
export const OVERLAY_MAX_TEXT = 120;

export const OVERLAY_POSITIONS = [
  { id: 'bottom-right', label: 'Bottom right' },
  { id: 'bottom-center', label: 'Bottom centre' },
  { id: 'bottom-left', label: 'Bottom left' },
  { id: 'top-right', label: 'Top right' },
  { id: 'top-center', label: 'Top centre' },
  { id: 'top-left', label: 'Top left' },
  { id: 'center', label: 'Centre' },
];

export const OVERLAY_DEFAULT_POSITION = 'bottom-right';

export const OVERLAY_DEFAULT_COLOR = '#ffffff';

// Font families offered in the sheet. Ids match FONT_FAMILIES in
// backend/services/text_overlay.py - the TTFs are bundled in backend/fonts.
export const OVERLAY_FONTS = [
  { id: 'default', label: 'Default' },
  { id: 'anton', label: 'Anton' },
  { id: 'bebas', label: 'Bebas' },
  { id: 'pacifico', label: 'Pacifico' },
  { id: 'russo', label: 'Russo' },
];
export const OVERLAY_DEFAULT_FONT = 'default';

// Tap-to-place default: bottom-right-ish, matching the old preset default.
// x/y are 0..1 fractions of the image; the text centres on the point.
export const OVERLAY_DEFAULT_PLACEMENT = { x: 0.82, y: 0.9 };

// Text direction. Ids match ORIENTATIONS in backend/services/text_overlay.py:
// horizontal, or vertical text reading bottom-to-top / top-to-bottom.
export const OVERLAY_ORIENTATIONS = [
  { id: 'horizontal', label: 'Across' },
  { id: 'vertical-up', label: 'Reads up' },
  { id: 'vertical-down', label: 'Reads down' },
];
export const OVERLAY_DEFAULT_ORIENTATION = 'horizontal';

// Text size slider mapping: 0..1 -> font_size pixels sent to the backend
// (clamped server-side to 10..160 anyway). Auto mode sends nothing and the
// backend picks a size scaled to the image.
export const OVERLAY_FONT_MIN = 16;
export const OVERLAY_FONT_MAX = 120;
export function fontSizeFromSlider(v) {
  const t = Math.max(0, Math.min(1, Number(v) || 0));
  return Math.round(OVERLAY_FONT_MIN + t * (OVERLAY_FONT_MAX - OVERLAY_FONT_MIN));
}
export function sliderFromFontSize(px) {
  const p = Math.max(OVERLAY_FONT_MIN, Math.min(OVERLAY_FONT_MAX, Number(px) || OVERLAY_FONT_MIN));
  return (p - OVERLAY_FONT_MIN) / (OVERLAY_FONT_MAX - OVERLAY_FONT_MIN);
}

// Filename for the styled copy: "<stem>_styled_text<ext>". The "_styled" tag
// is what galleryFilters.bucketOf() keys on, so the copy files itself under
// Styled without any extra bookkeeping.
export function overlayBaseName(filename, mimeType) {
  const name = String(filename || 'wallpaper');
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = mimeType === 'image/png' ? '.png' : '.jpg';
  return `${stem}_styled_text${ext}`;
}

// First free name from a candidate list - mirrors the import path's
// name-1/name-2 dedupe so two overlays of the same picture never collide.
export function uniqueOverlayName(existingNames, filename, mimeType) {
  const wanted = overlayBaseName(filename, mimeType);
  const taken = new Set((existingNames || []).map((n) => String(n)));
  if (!taken.has(wanted)) {
    return wanted;
  }
  const dot = wanted.lastIndexOf('.');
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted;
  const ext = dot > 0 ? wanted.slice(dot) : '';
  let counter = 2;
  let candidate = `${stem}-${counter}${ext}`;
  while (taken.has(candidate)) {
    counter += 1;
    candidate = `${stem}-${counter}${ext}`;
  }
  return candidate;
}

// Shape the api.addText call for whichever source the image lives in:
//   - server gallery image  -> { filename } JSON (backend checks ownership)
//   - phone gallery image   -> multipart upload of the local file
// Returns the argument object api.addText expects, or null when there is no
// usable source.
export function overlayRequest({ source, filename, localUri }) {
  if (source === 'server') {
    if (!filename) {
      return null;
    }
    return { filename };
  }
  if (!localUri) {
    return null;
  }
  return { localUri, fileName: filename || 'wallpaper.jpg' };
}

// Full flow: render on the backend, save the result on the phone.
// `meta` is the source image's sidecar info (prompt/seed/provider) carried
// over so the styled copy keeps its provenance in search and Detail.
export async function applyTextOverlay({
  source,
  filename,
  localUri,
  text,
  position = OVERLAY_DEFAULT_POSITION,
  color = OVERLAY_DEFAULT_COLOR,
  font = OVERLAY_DEFAULT_FONT,
  fontSize = null,
  placement = null,
  orientation = OVERLAY_DEFAULT_ORIENTATION,
  existingNames = [],
  meta = null,
}) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { ok: false, message: 'Type the text to draw first.' };
  }
  const request = overlayRequest({ source, filename, localUri });
  if (!request) {
    return { ok: false, message: 'There is no image to work on.' };
  }
  try {
    const response = await api.addText({
      ...request,
      text: cleaned,
      position,
      color,
      font,
      fontSize,
      orientation,
      ...(placement ? { x: placement.x, y: placement.y } : {}),
    });
    const image = response && response.image;
    const data = image && image.data_base64;
    if (!data) {
      return { ok: false, message: 'The server returned no image.' };
    }
    // We do not know the final name until the mime type arrives, because a
    // PNG source stays PNG while a photo becomes JPEG.
    const mime = image.mime_type || 'image/jpeg';
    const name = uniqueOverlayName(existingNames, filename, mime);
    const carried = meta && typeof meta === 'object' ? { ...meta } : {};
    carried.overlayText = cleaned;
    // Web has no local gallery - the styled copy goes straight to the
    // browser's downloads folder instead.
    if (Platform.OS === 'web') {
      const downloaded = downloadBase64Image({
        data,
        mime,
        filename: name,
      });
      if (!downloaded) {
        return { ok: false, message: 'Could not start the download on this browser.' };
      }
      return { ok: true, filename: name, message: `Downloaded as ${name}.` };
    }
    const saved = await saveLocalImage({
      bytes: data,
      filename: name,
      meta: { ...carried, source: SOURCE_PHONE },
    });
    if (!saved || !saved.ok) {
      return {
        ok: false,
        message: (saved && saved.message) || 'Could not keep the styled copy on this phone.',
      };
    }
    return { ok: true, filename: saved.filename, message: `Saved as ${saved.filename}.` };
  } catch (err) {
    recordError(err, 'text overlay');
    return {
      ok: false,
      message:
        (err && err.message) || 'Could not add the text. Check the connection and try again.',
    };
  }
}

export default {
  OVERLAY_DEFAULT_TEXT,
  OVERLAY_MAX_TEXT,
  OVERLAY_POSITIONS,
  OVERLAY_DEFAULT_COLOR,
  OVERLAY_FONTS,
  OVERLAY_DEFAULT_FONT,
  OVERLAY_DEFAULT_PLACEMENT,
  OVERLAY_ORIENTATIONS,
  OVERLAY_DEFAULT_ORIENTATION,
  OVERLAY_FONT_MIN,
  OVERLAY_FONT_MAX,
  fontSizeFromSlider,
  sliderFromFontSize,
  OVERLAY_DEFAULT_POSITION,
  overlayBaseName,
  uniqueOverlayName,
  overlayRequest,
  applyTextOverlay,
};
