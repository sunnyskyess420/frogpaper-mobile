// The FrogPaper frog, drawn the same way everywhere.
//
// Home shows the big hero version on its own. This component carries the
// frog to the other pages in two smaller sizes:
//   - "compact": centred at the top of a screen's content (Generate).
//   - "header":  a small mark that sits at the right end of a screen header,
//                so every page without a hero still has the frog on it.
//
// The artwork is tall (186 x 300), so each size is a fixed box with
// resizeMode "contain" and the same aspect ratio - the frog never distorts.
// It is decorative (the page title already says where you are), so screen
// readers skip it.
import React from 'react';
import { Image } from 'react-native';
import { spacing, themedStyles } from '../theme';

const MASCOT = require('../../assets/mascot.png');

export const MASCOT_VARIANTS = ['compact', 'header'];

export default function FrogMascot({ variant = 'compact', style }) {
  const base = styles[variant] || styles.compact;
  return (
    <Image
      source={MASCOT}
      style={[base, style]}
      resizeMode="contain"
      accessible={false}
    />
  );
}

const styles = themedStyles(() => ({
  // Top of a screen's content. Small enough that the first control on the
  // page (Generate's prompt box) stays above the fold on a phone.
  compact: {
    width: 60,
    height: 96,
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  // Header mark. The header is about 56px tall; this leaves breathing room
  // above and below so it reads as a logo and not as a button.
  header: {
    width: 26,
    height: 42,
    marginHorizontal: spacing.md,
  },
}));
