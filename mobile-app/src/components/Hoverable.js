// Pressable with a small web-only hover style.
//
// react-native-web passes `hovered` in the Pressable style state; native
// Pressable does not, so the hover style never applies on a phone. Screens
// pass a hoverStyle such as { borderColor: colors.accent } for a slight
// border/colour shift under the mouse pointer.
import React from 'react';
import { Platform, Pressable } from 'react-native';

export default function Hoverable({ hoverStyle, style, ...rest }) {
  return (
    <Pressable
      {...rest}
      style={(state) => {
        const base = typeof style === 'function' ? style(state) : style;
        return [base, Platform.OS === 'web' && state.hovered && hoverStyle];
      }}
    />
  );
}
