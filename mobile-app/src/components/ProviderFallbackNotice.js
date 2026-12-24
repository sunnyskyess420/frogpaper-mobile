// "The engine you asked for was unavailable, so the free Pollinations engine
// answered" - shown on the Generate result card and again on the full-screen
// Detail view the result opens into. The wording lives here once so the copy
// the owner would have seen on the card cannot drift from the Detail copy.
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';
import { PROVIDER_LABELS } from '../services/providerInfo';

// The fallback notice echoes the provider id the user actually picked. The
// display names live in providerInfo so DetailScreen's "Made with" row and
// Settings' last-change row use the same labels - this module no longer
// keeps its own copy that could drift.
export function providerFallbackText(providerId, reason) {
  const label = PROVIDER_LABELS[providerId] || providerId;
  const base = `${label} was unavailable — used the free Pollinations engine.`;
  // The backend sends the provider's own plain-language reason; showing it
  // answers "why did my engine not work" instead of leaving a mystery.
  return reason ? `${base}\n${reason}` : base;
}

export default function ProviderFallbackNotice({ providerId, reason, style }) {
  // Colours live in the themed styles below; this re-renders on a switch.
  useTheme();
  if (!providerId) {
    return null;
  }
  return (
    <View style={[styles.card, style]}>
      <Text style={styles.text}>{providerFallbackText(providerId, reason)}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  card: {
    backgroundColor: colors.cardAlt,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  text: {
    color: colors.warn,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
}));
