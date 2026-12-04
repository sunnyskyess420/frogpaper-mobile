// The "Add text" sheet, opened from Detail (and via the gallery long-press
// sheet). One text field pre-filled with the FrogPaper credit, a full HSV
// colour picker, a size slider with an Auto mode, position chips, and
// Apply / Cancel. The parent owns the busy state and the actual work - this
// component only collects the choices.
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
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
  OVERLAY_DEFAULT_POSITION,
  OVERLAY_DEFAULT_TEXT,
  OVERLAY_FONTS,
  OVERLAY_MAX_TEXT,
  OVERLAY_POSITIONS,
  fontSizeFromSlider,
  sliderFromFontSize,
} from '../services/textOverlay';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';

export default function TextOverlaySheet({
  visible,
  busy = false,
  // Called with (text, position, color, font, fontSize) when Apply is
  // tapped. fontSize is null in Auto mode - the backend then scales to the
  // image. The sheet closes itself only via onClose - the parent decides
  // when work is done.
  onApply,
  onClose,
}) {
  useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(OVERLAY_DEFAULT_TEXT);
  const [position, setPosition] = useState(OVERLAY_DEFAULT_POSITION);
  const [color, setColor] = useState(OVERLAY_DEFAULT_COLOR);
  const [font, setFont] = useState(OVERLAY_DEFAULT_FONT);
  const [sizeAuto, setSizeAuto] = useState(true);
  const [sizeSlider, setSizeSlider] = useState(sliderFromFontSize(64));

  // Every open starts fresh: default credit text, default corner, white,
  // auto size.
  useEffect(() => {
    if (visible) {
      setText(OVERLAY_DEFAULT_TEXT);
      setPosition(OVERLAY_DEFAULT_POSITION);
      setColor(OVERLAY_DEFAULT_COLOR);
      setFont(OVERLAY_DEFAULT_FONT);
      setSizeAuto(true);
      setSizeSlider(sliderFromFontSize(64));
    }
  }, [visible]);

  const apply = () => {
    if (busy) {
      return;
    }
    onApply(text, position, color, font, sizeAuto ? null : fontSizeFromSlider(sizeSlider));
  };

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
              Drawn onto a copy of this wallpaper and saved on this phone - the
              original is not changed.
            </Text>
            <ScrollView
              style={styles.scroll}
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
              <Text style={styles.sectionLabel}>Position</Text>
              <View style={styles.positionRow}>
                {OVERLAY_POSITIONS.map((option) => {
                  const active = position === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[styles.positionChip, active && styles.positionChipActive]}
                      onPress={() => setPosition(option.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.positionChipText, active && styles.positionChipTextActive]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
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
    maxHeight: '88%',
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
    marginTop: spacing.md,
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
  positionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  positionChip: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
  },
  positionChipActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  positionChipText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  positionChipTextActive: {
    color: colors.accent,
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
