// Gallery bucket + ratio filters - the phone port of the desktop's Gallery /
// Styled / Manual views and its 16:9 / Portrait / Square ratio views.
//
// Pure and deterministic so the check script can drive it without a device.
// The desktop rules being mirrored (gallery_tab.py / gallery_manager.py):
//   - Styled  = images produced by the style filters, named "*_styled"
//   - Manual  = images the owner placed themselves (on the phone: imported
//               from the SD folder - uploads generated on-device stay in the
//               generated bucket because their meta cannot tell them apart)
//   - ratios  = width/height within a tolerance of the target, measured from
//               the real pixels, not the filename
//
// Items whose dimensions are not known yet simply do not match a ratio filter
// - the same way the desktop skips files PIL cannot open.

// Desktop tolerances, verbatim: 16:9 and 9:16 allow +-0.1 on w/h, 1:1 +-0.05.
export const RATIO_FILTERS = {
  '16:9': { target: 16 / 9, tolerance: 0.1, label: '16:9' },
  '9:16': { target: 9 / 16, tolerance: 0.1, label: 'Portrait' },
  '1:1': { target: 1, tolerance: 0.05, label: 'Square' },
};
export const RATIO_IDS = Object.keys(RATIO_FILTERS);

// The source buckets, in chip order. 'all' is the unfiltered grid.
export const BUCKETS = ['all', 'generated', 'manual', 'styled'];
export const BUCKET_LABELS = {
  all: 'All',
  generated: 'Generated',
  manual: 'Manual',
  styled: 'Styled',
};

// Styled outputs are named "*_styled" (or "*_styled_<variant>") like the
// desktop's styled folder produces.
const STYLED_NAME = /_styled(?=[._]|$)/i;

export function isStyledImage(item) {
  const name = String((item && item.filename) || '');
  return STYLED_NAME.test(name);
}

// Which bucket an item belongs to. Styled wins over source: a styled copy of
// a manual image still shows under Styled, matching the desktop's separate
// styled directory.
export function bucketOf(item) {
  if (isStyledImage(item)) {
    return 'styled';
  }
  if (item && item.source === 'imported') {
    return 'manual';
  }
  return 'generated';
}

// The ratio bucket an image's pixels fall into, or null when the dimensions
// are missing/invalid or match nothing (same skip rule as the desktop).
export function ratioOf(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const ratio = width / height;
  for (const id of RATIO_IDS) {
    const { target, tolerance } = RATIO_FILTERS[id];
    if (Math.abs(ratio - target) <= tolerance) {
      return id;
    }
  }
  return null;
}

// Centred crop rectangle that turns width x height into exactly 9:16 - the
// geometry behind the desktop's "Export Portraits". Pure so both the export
// service and the check script can use it without a device.
export const PORTRAIT_RATIO = 9 / 16;

export function portraitCrop(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  const ratio = width / height;
  let w;
  let h;
  if (ratio > PORTRAIT_RATIO) {
    // Wider than 9:16 - trim the sides.
    h = height;
    w = Math.round(height * PORTRAIT_RATIO);
  } else {
    // Taller (or already) - trim top and bottom.
    w = width;
    h = Math.round(width / PORTRAIT_RATIO);
  }
  w = Math.min(w, width);
  h = Math.min(h, height);
  if (w < 1 || h < 1) {
    return null;
  }
  return {
    originX: Math.max(0, Math.floor((width - w) / 2)),
    originY: Math.max(0, Math.floor((height - h) / 2)),
    width: w,
    height: h,
  };
}

// dimsFor(filename) -> {width, height} | null - injected so the screen can
// read its dimension cache and the check script can pass a plain object.
export function matchesFilters(item, { bucket = 'all', ratio = 'all' } = {}, dimsFor = () => null) {
  if (bucket !== 'all' && bucketOf(item) !== bucket) {
    return false;
  }
  if (ratio !== 'all') {
    const dims = dimsFor(item && item.filename);
    if (!dims || ratioOf(dims.width, dims.height) !== ratio) {
      return false;
    }
  }
  return true;
}
