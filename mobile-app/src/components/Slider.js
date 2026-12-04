// Minimal horizontal slider built on PanResponder - the project has no
// slider dependency and only needs 0..1 drags (colour hue, text size).
// `track` is a React node rendered inside the track, so callers can draw a
// hue gradient or a plain fill; the thumb is a circle that follows `value`.
import React, { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { colors, radii } from '../theme';

const THUMB = 22;
const TRACK_HEIGHT = 26;

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export default function Slider({
  value,
  onChange,
  thumbColor = colors.accent,
  track = null,
  disabled = false,
}) {
  const [width, setWidth] = useState(0);
  // The pan responder is created once, so it reads the latest props through
  // a ref instead of closing over stale values.
  const latest = useRef({ value, onChange, width, disabled });
  latest.current = { value, onChange, width, disabled };

  const responder = useRef(
    PanResponder.create({
      // Only claim clearly-horizontal drags: a vertical drag belongs to the
      // parent ScrollView, otherwise the slider would wall off its strip of
      // the sheet and the rest would be unreachable.
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (e, gs) =>
        !latest.current.disabled && Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 3,
      onPanResponderGrant: (e) => slide(e),
      onPanResponderMove: (e) => slide(e),
      onPanResponderTerminationRequest: () => false,
    })
  ).current;

  function slide(e) {
    const { width: w, onChange: emit, disabled: off } = latest.current;
    if (off || !w) {
      return;
    }
    const usable = w - THUMB;
    const x = e.nativeEvent.locationX - THUMB / 2;
    emit(clamp01(x / usable));
  }

  const usable = Math.max(0, width - THUMB);
  const thumbLeft = (latest.current.value || 0) * usable;

  return (
    <View
      style={styles.root}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      {...responder.panHandlers}
      collapsable={false}
    >
      {/* pointerEvents="none" on the chrome is load-bearing: on Android
          locationX is relative to the touched child, so if the thumb or
          track could be touch targets every drag would report ~0 and the
          slider would pin to the left edge. */}
      <View
        style={[styles.track, { left: THUMB / 2, width: usable }]}
        pointerEvents="none"
      >
        {track}
      </View>
      <View
        style={[
          styles.thumb,
          { left: thumbLeft, backgroundColor: thumbColor, opacity: disabled ? 0.4 : 1 },
        ]}
        pointerEvents="none"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    height: THUMB + 10,
    justifyContent: 'center',
  },
  track: {
    position: 'absolute',
    top: (THUMB + 10 - TRACK_HEIGHT) / 2,
    height: TRACK_HEIGHT,
    borderRadius: radii.pill,
    overflow: 'hidden',
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
  },
  thumb: {
    position: 'absolute',
    top: 5,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
});
