// The "Add text" sheet, opened from Detail (and via the gallery long-press
// sheet). One text field pre-filled with the FrogPaper credit, a Font row,
// a full HSV colour picker, a size slider with an Auto mode, and a preview
// of the wallpaper where you tap or drag to place the text. Apply / Cancel.
// The parent owns the busy state and the actual work - this component only
// collects the choices.
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ColorPicker from './ColorPicker';
import Slider from './Slider';
import {
  OVERLAY_DEFAULT_COLOR,
  OVERLAY_DEFAULT_FONT,
  OVERLAY_DEFAULT_ORIENTATION,
  OVERLAY_DEFAULT_PLACEMENT,
  OVERLAY_DEFAULT_TEXT,
  OVERLAY_FONTS,
  OVERLAY_ORIENTATIONS,
  OVERLAY_MAX_TEXT,
  fontSizeFromSlider,
  sliderFromFontSize,
} from '../services/textOverlay';
import { colors, FIXED, radii, spacing, themedStyles, useTheme } from '../theme';

const PREVIEW_HEIGHT = 140;

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

// Marker 'T' needs to contrast with whatever colour was picked - light
// colours get a dark glyph, dark colours keep white.
function markerGlyphColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) {
    return FIXED.paper;
  }
  const n = parseInt(m[1], 16);
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150 ? FIXED.ink : FIXED.paper;
}

export default function TextOverlaySheet({
  visible,
  busy = false,
  // uri of the wallpaper being captioned - shown in the placement preview.
  previewUri = null,
  // Called with { text, color, font, fontSize, x, y } when Apply is tapped.
  // fontSize is null in Auto mode - the backend then scales to the image.
  // x/y are 0..1 fractions of the image; the text centres on the point.
  // The sheet closes itself only via onClose - the parent decides when work
  // is done.
  onApply,
  onClose,
}) {
  useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(OVERLAY_DEFAULT_TEXT);
  const [color, setColor] = useState(OVERLAY_DEFAULT_COLOR);
  const [font, setFont] = useState(OVERLAY_DEFAULT_FONT);
  const [sizeAuto, setSizeAuto] = useState(true);
  const [sizeSlider, setSizeSlider] = useState(sliderFromFontSize(64));
  const [placement, setPlacement] = useState(OVERLAY_DEFAULT_PLACEMENT);
  const [orientation, setOrientation] = useState(OVERLAY_DEFAULT_ORIENTATION);
  const [boxSize, setBoxSize] = useState({ w: 0, h: PREVIEW_HEIGHT });
  const [imgSize, setImgSize] = useState(null);

  // Every open starts fresh: default credit text, white, default font, auto
  // size, bottom-right-ish placement.
  useEffect(() => {
    if (visible) {
      setText(OVERLAY_DEFAULT_TEXT);
      setColor(OVERLAY_DEFAULT_COLOR);
      setFont(OVERLAY_DEFAULT_FONT);
      setSizeAuto(true);
      setSizeSlider(sliderFromFontSize(64));
      setPlacement(OVERLAY_DEFAULT_PLACEMENT);
      setOrientation(OVERLAY_DEFAULT_ORIENTATION);
      setImgSize(null);
    }
  }, [visible]);

  // The preview shows the real wallpaper letterboxed (contain) inside a
  // fixed-height box; we need its pixel size to map touches back to 0..1
  // fractions of the image itself.
  useEffect(() => {
    if (!visible || !previewUri) {
      return undefined;
    }
    let cancelled = false;
    Image.getSize(
      previewUri,
      (w, h) => {
        if (!cancelled && w > 0 && h > 0) {
          setImgSize({ w, h });
        }
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [visible, previewUri]);

  // Where the image actually lands inside the preview box (letterboxed).
  const fit = (() => {
    if (!imgSize || !boxSize.w) {
      return null;
    }
    const scale = Math.min(boxSize.w / imgSize.w, boxSize.h / imgSize.h);
    const w = imgSize.w * scale;
    const h = imgSize.h * scale;
    return { x: (boxSize.w - w) / 2, y: (boxSize.h - h) / 2, w, h };
  })();

  // Pan responder reads the freshest layout through a ref (created once).
  const latest = useRef({ fit, placement });
  latest.current = { fit, placement };
  const placeResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => place(e),
      onPanResponderMove: (e) => place(e),
      onPanResponderTerminationRequest: () => false,
    })
  ).current;

  function place(e) {
    // First tap also drops the keyboard so the whole sheet is visible.
    Keyboard.dismiss();
    const { fit: f } = latest.current;
    if (!f || !f.w || !f.h) {
      return;
    }
    const x = clamp01((e.nativeEvent.locationX - f.x) / f.w);
    const y = clamp01((e.nativeEvent.locationY - f.y) / f.h);
    setPlacement((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
  }

  const apply = () => {
    if (busy) {
      return;
    }
    onApply({
      text,
      color,
      font,
      fontSize: sizeAuto ? null : fontSizeFromSlider(sizeSlider),
      orientation,
      x: placement.x,
      y: placement.y,
    });
  };

  const markerLeft = fit ? fit.x + placement.x * fit.w : 0;
  const markerTop = fit ? fit.y + placement.y * fit.h : 0;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.backdrop} onPress={onClose}>
          <Pressable
            style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}
            onPress={() => {}}
          >
            <Text style={styles.sheetTitle}>Add text</Text>
            <Text style={styles.intro}>
              Drawn on a copy - the original stays untouched.
            </Text>
            <ScrollView
              style={styles.scroll}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={setText}
                placeholder={OVERLAY_DEFAULT_TEXT}
                placeholderTextColor={colors.muted}
                maxLength={OVERLAY_MAX_TEXT}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={apply}
              />
              <Text style={styles.sectionLabel}>Position</Text>
              <View
                style={styles.previewBox}
                onLayout={(e) =>
                  setBoxSize({
                    w: e.nativeEvent.layout.width,
                    h: e.nativeEvent.layout.height,
                  })
                }
                {...placeResponder.panHandlers}
                collapsable={false}
              >
                {previewUri && fit ? (
                  <>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.previewImage,
                        { left: fit.x, top: fit.y, width: fit.w, height: fit.h },
                      ]}
                    >
                      <Image source={{ uri: previewUri }} style={styles.previewImg} resizeMode="cover" />
                    </View>
                    <View
                      pointerEvents="none"
                      style={[styles.marker, { left: markerLeft - 11, top: markerTop - 11, backgroundColor: color }]}
                    >
                      <Text
                        style={[
                          styles.markerText,
                          { color: markerGlyphColor(color) },
                          orientation !== 'horizontal' && { transform: [{ rotate: '90deg' }] },
                        ]}
                      >
                        T
                      </Text>
                    </View>
                  </>
                ) : (
                  <Text style={styles.previewHint}>
                    {previewUri ? 'Loading preview…' : 'No preview available'}
                  </Text>
                )}
              </View>
              <Text style={styles.previewNote}>Tap or drag on the preview to place the text.</Text>
              <Text style={styles.sectionLabel}>Direction</Text>
              <View style={styles.fontRow}>
                {OVERLAY_ORIENTATIONS.map((option) => {
                  const active = orientation === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[styles.fontChip, active && styles.fontChipActive]}
                      onPress={() => setOrientation(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.fontChipText, active && styles.fontChipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.sectionLabel}>Font</Text>
              <View style={styles.fontRow}>
                {OVERLAY_FONTS.map((option) => {
                  const active = font === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[styles.fontChip, active && styles.fontChipActive]}
                      onPress={() => setFont(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.fontChipText, active && styles.fontChipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.sectionLabel}>Colour</Text>
              <ColorPicker value={color} onChange={setColor} />
              <Text style={styles.sectionLabel}>Size</Text>
              <View style={styles.sizeRow}>
                <Pressable
                  style={[styles.autoChip, sizeAuto && styles.autoChipActive]}
                  onPress={() => setSizeAuto((v) => !v)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: sizeAuto }}
                >
                  <Text style={[styles.autoChipText, sizeAuto && styles.autoChipTextActive]}>
                    Auto
                  </Text>
                </Pressable>
                <View style={styles.sizeSliderWrap}>
                  <Slider
                    value={sizeSlider}
                    onChange={setSizeSlider}
                    disabled={sizeAuto}
                    thumbColor={color}
                    track={<View style={[styles.sizeTrack, { backgroundColor: color }]} />}
                  />
                </View>
                <Text style={styles.sizeValue}>
                  {sizeAuto ? 'Auto' : `${fontSizeFromSlider(sizeSlider)}px`}
                </Text>
              </View>
            </ScrollView>
            <View style={styles.buttonRow}>
              <Pressable style={styles.secondaryButton} onPress={onClose} disabled={busy}>
                <Text style={styles.secondaryButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryButton, busy && styles.primaryButtonDisabled]}
                onPress={apply}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={colors.bg} />
                ) : (
                  <Text style={styles.primaryButtonText}>Add text</Text>
                )}
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    borderColor: colors.border,
    borderWidth: 1,
    paddingTop: spacing.md,
    maxHeight: '92%',
  },
  sheetTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  intro: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  scroll: {
    flexGrow: 0,
  },
  input: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    marginHorizontal: spacing.lg,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
    marginBottom: -spacing.xs,
  },
  fontRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xs,
  },
  fontChip: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  fontChipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  fontChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  fontChipTextActive: {
    color: colors.accent,
    fontWeight: '800',
  },
  sizeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xs,
  },
  autoChip: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  autoChipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  autoChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  autoChipTextActive: {
    color: colors.accent,
    fontWeight: '800',
  },
  sizeSliderWrap: {
    flex: 1,
  },
  sizeTrack: {
    flex: 1,
  },
  sizeValue: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
    minWidth: 38,
    textAlign: 'right',
  },
  previewBox: {
    height: PREVIEW_HEIGHT,
    marginHorizontal: spacing.lg,
    marginTop: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    backgroundColor: colors.control,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  previewImage: {
    position: 'absolute',
  },
  previewImg: {
    width: '100%',
    height: '100%',
  },
  previewHint: {
    color: colors.muted,
    fontSize: 13,
  },
  previewNote: {
    color: colors.muted,
    fontSize: 11,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  marker: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: FIXED.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markerText: {
    fontSize: 12,
    fontWeight: '800',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
  },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: colors.bg,
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  secondaryButton: {
    flex: 1,
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: colors.onControl,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
}));
