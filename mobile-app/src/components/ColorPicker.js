// HSV colour picker for the "Add text" sheet: a saturation/value pad plus a
// hue slider, built from plain Views (the project has no colour-picker or
// gradient dependency). The parent owns the colour as a hex string; this
// component is stateless - it derives HSV from `value` and reports hex
// back through `onChange`.
import React, { useRef, useState } from 'react';
import { PanResponder, View } from 'react-native';
import { colors, FIXED, radii, spacing, themedStyles } from '../theme';
import Slider from './Slider';

const PAD_COLS = 20;
const PAD_ROWS = 12;
const PAD_HEIGHT = 90;
const HUE_STEPS = 36;

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function toHexByte(v) {
  return Math.round(clamp01(v) * 255)
    .toString(16)
    .padStart(2, '0');
}

// #rrggbb -> { h: 0-360, s: 0-1, v: 0-1 }; unparseable input -> white.
export function hexToHsv(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
  }
  if (h < 0) {
    h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

// { h: 0-360, s: 0-1, v: 0-1 } -> #rrggbb.
export function hsvToHex(h, s, v) {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) {
    [r, g, b] = [c, x, 0];
  } else if (hh < 120) {
    [r, g, b] = [x, c, 0];
  } else if (hh < 180) {
    [r, g, b] = [0, c, x];
  } else if (hh < 240) {
    [r, g, b] = [0, x, c];
  } else if (hh < 300) {
    [r, g, b] = [x, 0, c];
  } else {
    [r, g, b] = [c, 0, x];
  }
  return `#${toHexByte(r + m)}${toHexByte(g + m)}${toHexByte(b + m)}`;
}

export default function ColorPicker({ value, onChange }) {
  const [padSize, setPadSize] = useState({ w: 0, h: PAD_HEIGHT });
  // Pan responders are created once; read the freshest props through a ref.
  const latest = useRef({ value, onChange, padSize });
  latest.current = { value, onChange, padSize };

  const padResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => pickPad(e),
      onPanResponderMove: (e) => pickPad(e),
      onPanResponderTerminationRequest: () => false,
    })
  ).current;

  function pickPad(e) {
    const { padSize: size, onChange: emit, value: hex } = latest.current;
    if (!size.w) {
      return;
    }
    const s = clamp01(e.nativeEvent.locationX / size.w);
    const v = clamp01(1 - e.nativeEvent.locationY / size.h);
    emit(hsvToHex(hexToHsv(hex).h, s, v));
  }

  const hsv = hexToHsv(value);
  // Marker position mirrors the pad's axes: x -> saturation, y -> value.
  const markerX = hsv.s * padSize.w;
  const markerY = (1 - hsv.v) * padSize.h;

  const cells = [];
  for (let r = 0; r < PAD_ROWS; r += 1) {
    const row = [];
    for (let c = 0; c < PAD_COLS; c += 1) {
      const s = c / (PAD_COLS - 1);
      const v = 1 - r / (PAD_ROWS - 1);
      row.push(
        <View
          key={`${r}-${c}`}
          style={[styles.cell, { backgroundColor: hsvToHex(hsv.h, s, v) }]}
        />
      );
    }
    cells.push(
      <View key={r} style={styles.cellRow}>
        {row}
      </View>
    );
  }

  const hueTrack = [];
  for (let i = 0; i < HUE_STEPS; i += 1) {
    hueTrack.push(
      <View
        key={i}
        style={[styles.hueStep, { backgroundColor: hsvToHex((i / HUE_STEPS) * 360, 1, 1) }]}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View
        style={styles.pad}
        onLayout={(e) =>
          setPadSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }
        {...padResponder.panHandlers}
        collapsable={false}
      >
        {/* pointerEvents="none": without it each cell is its own touch
            target and locationX/locationY arrive relative to that ~16px
            cell instead of the pad, pinning the marker to the corner. */}
        <View style={styles.cellsWrap} pointerEvents="none">
          {cells}
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.marker,
            { left: markerX - 7, top: markerY - 7, borderColor: hsv.v > 0.6 ? FIXED.ink : FIXED.paper },
          ]}
        />
      </View>
      <Slider
        value={hsv.h / 360}
        onChange={(v) => {
          // Achromatic colours (white/grey/black) have s=0, so hue changes
          // would be invisible - boost saturation so picking a hue actually
          // produces that colour. The pad can soften it afterwards.
          const s = hsv.s === 0 ? 1 : hsv.s;
          onChange(hsvToHex(v * 360, s, hsv.v));
        }}
        thumbColor={hsvToHex(hsv.h, 1, 1)}
        track={<View style={styles.hueTrack}>{hueTrack}</View>}
      />
    </View>
  );
}

const styles = themedStyles(() => ({
  root: {
    marginTop: spacing.xs,
  },
  pad: {
    height: PAD_HEIGHT,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    overflow: 'hidden',
    backgroundColor: colors.control,
  },
  cellsWrap: {
    flex: 1,
  },
  cellRow: {
    flexDirection: 'row',
    flex: 1,
  },
  cell: {
    flex: 1,
  },
  marker: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  hueTrack: {
    flex: 1,
    flexDirection: 'row',
  },
  hueStep: {
    flex: 1,
  },
}));
