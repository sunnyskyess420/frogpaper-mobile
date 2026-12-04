// The sessions sheet, shared by Build and Generate.
//
// One flat list of named setups saved on this phone. "Save this setup" swaps
// the list for a name field (optional - the store names it from the mode and
// subject, or the prompt, when left blank); each row loads or deletes its
// session. The screens own what a session contains and what loading applies -
// this component only lists, names and confirms.
import React, { useEffect, useState } from 'react';
import {
  Alert,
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
import { defaultSessionName, sessionSummary } from '../services/sessionStore';
import { colors, radii, spacing, themedStyles, useTheme } from '../theme';

export default function SessionSheet({
  visible,
  onClose,
  sessions,
  // What a blank name would become, shown as the field's placeholder.
  nameHint = '',
  onSave,
  onLoad,
  onDelete,
}) {
  useTheme();
  const insets = useSafeAreaInsets();
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Every open starts on the list with an empty name field.
  useEffect(() => {
    if (visible) {
      setSaveOpen(false);
      setName('');
      setNote('');
    }
  }, [visible]);

  const close = () => {
    setSaveOpen(false);
    onClose();
  };

  const save = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setNote('');
    try {
      const result = await onSave(name);
      if (result && result.ok) {
        setSaveOpen(false);
        setName('');
      } else {
        setNote((result && result.message) || 'Could not save that session on this phone.');
      }
    } catch (err) {
      setNote('Could not save that session on this phone.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (session) => {
    Alert.alert(
      `Delete "${session.name}"?`,
      'This removes the saved setup from this phone. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => onDelete(session),
        },
      ]
    );
  };

  const list = Array.isArray(sessions) ? sessions : [];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.modalRoot}
        // A Modal is its own window, so the activity's adjustResize never
        // reaches it - on Android the keyboard would cover the name field.
        // 'height' shrinks this view by the keyboard height instead.
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={styles.backdrop} onPress={close}>
          <Pressable
            style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}
            onPress={() => {}}
          >
            <Text style={styles.sheetTitle}>Sessions</Text>
            {saveOpen ? (
              <View style={styles.savePanel}>
                <Text style={styles.saveLabel}>Name (optional)</Text>
                <TextInput
                  style={styles.saveInput}
                  value={name}
                  onChangeText={setName}
                  placeholder={nameHint || 'e.g. Cinematic · tree frog'}
                  placeholderTextColor={colors.muted}
                  maxLength={60}
                  autoFocus
                />
                <Text style={styles.saveHint}>
                  Leave it blank and the session names itself from what is set.
                </Text>
                {note ? <Text style={styles.saveNote}>{note}</Text> : null}
                <View style={styles.buttonRow}>
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={() => {
                      setSaveOpen(false);
                      setNote('');
                    }}
                  >
                    <Text style={styles.secondaryButtonText}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.primaryButton, styles.saveButton, busy && styles.primaryButtonDisabled]}
                    onPress={save}
                    disabled={busy}
                  >
                    <Text style={styles.primaryButtonText}>Save session</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                <Text style={styles.intro}>
                  A session remembers the whole setup - every picker choice, the recipe
                  slots, the prompt, size, seed and engine - so it can be picked up again
                  exactly. Saved on this phone only.
                </Text>
                <Pressable style={styles.saveRow} onPress={() => setSaveOpen(true)}>
                  <Text style={styles.saveRowText}>＋ Save this setup</Text>
                </Pressable>
                <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                  {list.length === 0 ? (
                    <Text style={styles.empty}>
                      No sessions yet - save one from what you have set up.
                    </Text>
                  ) : (
                    list.map((session) => {
                      const summary = sessionSummary(session);
                      const when = session.savedAt
                        ? new Date(session.savedAt).toLocaleDateString()
                        : '';
                      return (
                        <View key={session.id || session.name} style={styles.sessionRow}>
                          <View style={styles.sessionMain}>
                            <Text style={styles.sessionName} numberOfLines={1}>
                              {session.name}
                            </Text>
                            <Text style={styles.sessionMeta} numberOfLines={1}>
                              {[summary, when].filter(Boolean).join('  ·  ')}
                            </Text>
                          </View>
                          <Pressable
                            style={styles.sessionLoad}
                            onPress={() => onLoad(session)}
                            accessibilityRole="button"
                            accessibilityLabel={`Load session ${session.name}`}
                          >
                            <Text style={styles.sessionLoadText}>Load</Text>
                          </Pressable>
                          <Pressable
                            style={styles.sessionDelete}
                            onPress={() => confirmDelete(session)}
                            hitSlop={8}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete session ${session.name}`}
                          >
                            <Text style={styles.sessionDeleteText}>×</Text>
                          </Pressable>
                        </View>
                      );
                    })
                  )}
                </ScrollView>
              </>
            )}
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
    maxHeight: '70%',
    paddingTop: spacing.md,
  },
  sheetTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  intro: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  saveRow: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveRowText: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: '800',
  },
  list: {
    flexGrow: 0,
  },
  empty: {
    color: colors.muted,
    fontSize: 14,
    fontStyle: 'italic',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  sessionMain: {
    flex: 1,
    marginRight: spacing.sm,
  },
  sessionName: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  sessionMeta: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
  },
  sessionLoad: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    marginRight: spacing.sm,
  },
  sessionLoadText: {
    color: colors.onControl,
    fontSize: 13,
    fontWeight: '700',
  },
  sessionDelete: {
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
  },
  sessionDeleteText: {
    color: colors.danger,
    fontSize: 18,
    fontWeight: '700',
  },
  savePanel: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderTopColor: colors.border,
    borderTopWidth: 1,
  },
  saveLabel: {
    color: colors.muted,
    fontSize: 12,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  saveHint: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.xs,
  },
  saveInput: {
    backgroundColor: colors.control,
    borderColor: colors.controlBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  saveNote: {
    color: colors.warn,
    fontSize: 12,
    lineHeight: 17,
    marginTop: spacing.sm,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  saveButton: {
    flex: 1,
    paddingVertical: 13,
  },
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: 15,
    alignItems: 'center',
  },
  primaryButtonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    color: colors.bg,
    fontSize: 16,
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
