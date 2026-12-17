import React, { useState, useCallback, useRef, useEffect } from 'react';
import { View, Text, Pressable, FlatList, TextInput, StyleSheet, Modal, Alert, Image, KeyboardAvoidingView, Platform, Animated, Easing, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../../components/theme';
import { useAiChat } from '../../components/aiChat';

// AI chat over iCloud — see components/aiChat.js for the transport. This screen is just the UI:
// a message list, an input bar with an attach button, and a Settings sheet for the Gemini key.

function SendIcon({ color }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path d="M3 11l18-7-7 18-3-7-8-4z" fill={color} />
    </Svg>
  );
}
function CameraIcon({ color }) {
  return (
    <Svg width={23} height={23} viewBox="0 0 24 24">
      <Path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M12 16.8a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8Z" fill="none" stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}
function ClipIcon({ color }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Path d="M8 12.5l6-6a3 3 0 1 1 4.2 4.2l-8 8a5 5 0 1 1-7-7l7-7" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
  );
}
function GearIcon({ color }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      <Path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" fill="none" stroke={color} strokeWidth={1.7} />
      <Path d="M19.4 13.9a7.6 7.6 0 0 0 0-3.8l1.9-1.4-2-3.4-2.2.9a7.6 7.6 0 0 0-3.3-1.9L13.5 2h-3l-.3 2.3a7.6 7.6 0 0 0-3.3 1.9l-2.2-.9-2 3.4 1.9 1.4a7.6 7.6 0 0 0 0 3.8l-1.9 1.4 2 3.4 2.2-.9a7.6 7.6 0 0 0 3.3 1.9l.3 2.3h3l.3-2.3a7.6 7.6 0 0 0 3.3-1.9l2.2.9 2-3.4-1.9-1.4Z" fill="none" stroke={color} strokeWidth={1.3} strokeLinejoin="round" />
    </Svg>
  );
}

// Three bouncing dots + where the question really is: uploading, sent, or picked up by the AI.
const STAGES = { sending: 'Sending…', sent: 'Sent…', thinking: 'Thinking…' };
function ThinkingAnim({ t, stage, photo }) {
  const d0 = useRef(new Animated.Value(0)).current;
  const d1 = useRef(new Animated.Value(0)).current;
  const d2 = useRef(new Animated.Value(0)).current;
  const dots = [d0, d1, d2];
  useEffect(() => {
    const loops = dots.map((d, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 160),
      Animated.timing(d, { toValue: 1, duration: 340, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(d, { toValue: 0, duration: 340, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.delay((2 - i) * 160),
    ])));
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, []);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 2 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {dots.map((d, i) => (
          <Animated.View
            key={i}
            style={{
              width: 7, height: 7, borderRadius: 4, backgroundColor: t.blue,
              opacity: d.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }),
              transform: [{ translateY: d.interpolate({ inputRange: [0, 1], outputRange: [0, -5] }) }],
            }}
          />
        ))}
      </View>
      <Text style={{ color: t.label2, fontSize: 15 }}>{stage === 'sending' && photo ? 'Sending the photo…' : STAGES[stage] || 'Thinking…'}</Text>
    </View>
  );
}

function Bubble({ m, t, onRetry }) {
  const mine = m.role === 'user';
  const s = styles(t);
  const copy = () => { if (m.text) { Clipboard.setStringAsync(m.text); Alert.alert('Copied'); } };
  return (
    <View style={[s.row, mine && s.rowMine]}>
      <Pressable onLongPress={copy} style={[s.bubble, { backgroundColor: mine ? t.bubbleUser : t.bubbleAI }]}>
        {m.imageUri ? <Image source={{ uri: m.imageUri }} style={[s.thumb, !m.text && { marginBottom: 0 }]} /> : null}
        {m.fileName ? <Text style={[s.bubbleTxt, { color: t.onBlue, fontWeight: '600' }]}>{m.fileName}</Text> : null}
        {m.pending ? (
          <ThinkingAnim t={t} stage={m.stage} photo={!!m.att} />
        ) : m.error ? (
          <>
            <Text style={[s.bubbleTxt, { color: t.red }]}>{m.error}</Text>
            <Pressable onPress={() => onRetry(m.id)} hitSlop={8} style={s.retry}><Text style={s.retryTxt}>Try again</Text></Pressable>
          </>
        ) : m.text ? (
          <Text style={[s.bubbleTxt, { color: mine ? t.onBlue : t.label }]}>{m.text}</Text>
        ) : null}
      </Pressable>
    </View>
  );
}

export default function AiChatScreen() {
  const t = useTheme();
  const s = styles(t);
  const r = useAiChat();
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState(null); // { uri, mime }
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const listRef = useRef(null);

  const openSettings = useCallback(() => { setKeyDraft(r.geminiKey || ''); setSettingsOpen(true); }, [r.geminiKey]);

  const saveKey = useCallback(async () => {
    const res = await r.saveGeminiKey(keyDraft);
    if (res.ok) setSettingsOpen(false);
    else Alert.alert('Could not save key', res.error || 'Unknown error');
  }, [keyDraft, r]);

  const fromPicker = (res) => {
    const a = !res.canceled && res.assets && res.assets[0];
    if (a) setAttachment({ uri: a.uri, mime: a.mimeType && /^image\//.test(a.mimeType) ? a.mimeType : 'image/jpeg', width: a.width, height: a.height });
  };
  const takePhoto = useCallback(async () => {
    try {
      const IP = require('expo-image-picker');
      const p = await IP.requestCameraPermissionsAsync();
      if (!p.granted) {
        Alert.alert('Camera is off', 'Turn the camera on for Slipstream in Settings.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Open Settings', onPress: () => Linking.openSettings() }]);
        return;
      }
      fromPicker(await IP.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 }));
    } catch (e) { Alert.alert('Could not open the camera', 'Try again, or pick a photo instead.'); }
  }, []);

  const pickImage = useCallback(async () => {
    try {
      const IP = require('expo-image-picker');
      fromPicker(await IP.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }));
    } catch (e) { Alert.alert('Could not open your photos', 'Try again.'); }
  }, []);

  const pickFile = useCallback(async () => {
    try {
      const DP = require('expo-document-picker');
      const res = await DP.getDocumentAsync({ type: ['application/pdf', 'text/plain', 'image/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      const a = res.assets[0];
      setAttachment({ uri: a.uri, mime: a.mimeType || 'application/octet-stream', name: a.name });
    } catch (e) { Alert.alert('Could not open that file', 'Try again.'); }
  }, []);

  const pickAttachment = useCallback(() => {
    Alert.alert('Attach', undefined, [
      { text: 'Choose a photo', onPress: pickImage },
      { text: 'File (PDF or text)', onPress: pickFile },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [pickImage, pickFile]);

  const canSend = !r.busy && !!(input.trim() || attachment);
  const send = useCallback(() => {
    const text = input.trim();
    if (r.busy || (!text && !attachment)) return;
    if (r.ask(text, attachment)) { setInput(''); setAttachment(null); }
  }, [input, attachment, r]);

  const newChat = useCallback(() => {
    Alert.alert('Start a new chat?', 'This clears the messages on this device.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: r.clearMessages }]);
  }, [r.clearMessages]);

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.top}>
        <Text style={s.title}>AI Chat</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
          {r.messages.length ? <Pressable onPress={newChat} hitSlop={10}><Text style={{ color: t.blue, fontSize: 16 }}>New chat</Text></Pressable> : null}
          <Pressable onPress={openSettings} hitSlop={10} accessibilityLabel="Settings"><GearIcon color={t.label} /></Pressable>
        </View>
      </View>

      {r.loading ? <View style={s.center} /> : !r.ready ? (
        <View style={s.center}><Text style={s.note}>Needs the installed app (not the web preview).</Text></View>
      ) : !r.messages.length ? (
        <View style={s.center}>
          <Text style={s.emptyTitle}>Ask a question or take a photo</Text>
          <Pressable onPress={takePhoto} style={s.bigCam}><CameraIcon color={t.onBlue} /><Text style={s.bigCamTxt}>Take a photo</Text></Pressable>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          data={r.messages}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <Bubble m={item} t={t} onRetry={r.retry} />}
          contentContainerStyle={{ padding: 12 }}
          onContentSizeChange={() => listRef.current && listRef.current.scrollToEnd({ animated: true })}
        />
      )}

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {attachment ? (
          <View style={s.attachRow}>
            {/^image\//.test(attachment.mime) ? <Image source={{ uri: attachment.uri }} style={s.attachThumb} /> : <Text style={{ color: t.label, flexShrink: 1 }} numberOfLines={1}>{attachment.name || 'File'}</Text>}
            <Pressable onPress={() => setAttachment(null)}><Text style={{ color: t.red }}>Remove</Text></Pressable>
          </View>
        ) : null}
        <View style={s.bar}>
          <Pressable onPress={takePhoto} hitSlop={8} style={s.clip} accessibilityLabel="Take a photo"><CameraIcon color={t.blue} /></Pressable>
          <Pressable onPress={pickAttachment} hitSlop={8} style={s.clip} accessibilityLabel="Attach a photo or file"><ClipIcon color={t.label2} /></Pressable>
          <TextInput
            style={s.input}
            placeholder={attachment ? 'Ask about it, or just send' : 'Ask anything…'}
            placeholderTextColor={t.label2}
            value={input}
            onChangeText={setInput}
            multiline
          />
          <Pressable onPress={send} disabled={!canSend} accessibilityLabel="Send" style={[s.sendBtn, { backgroundColor: t.blue, opacity: canSend ? 1 : 0.4 }]}><SendIcon color={t.onBlue} /></Pressable>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={settingsOpen} animationType="slide" transparent onRequestClose={() => setSettingsOpen(false)}>
        <View style={s.modalBackdrop}>
          <View style={s.modalCard}>
            <Text style={s.modalTitle}>Your own API key (optional)</Text>
            <Text style={s.modalNote}>AI chat already works with no key — questions are answered by a shared key on the relay. Add your own Gemini key (aistudio.google.com/apikey) only if you want this device to use it instead. It's sent once over iCloud, never resent with every message.</Text>
            <TextInput
              style={s.modalInput}
              value={keyDraft}
              onChangeText={setKeyDraft}
              placeholder="AIza…"
              placeholderTextColor={t.label2}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <View style={s.modalRow}>
              <Pressable onPress={() => setSettingsOpen(false)}><Text style={s.modalCancel}>Cancel</Text></Pressable>
              <Pressable onPress={saveKey}><Text style={[s.modalCancel, { color: t.blue, fontWeight: '700' }]}>Save</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = (t) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: t.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  title: { fontSize: 28, fontWeight: '700', color: t.label },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  note: { color: t.label2, textAlign: 'center', fontSize: 15, lineHeight: 21 },
  emptyTitle: { color: t.label2, fontSize: 17, textAlign: 'center', marginBottom: 16 },
  bigCam: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: t.blue, borderRadius: 14, paddingHorizontal: 20, paddingVertical: 13 },
  bigCamTxt: { color: t.onBlue, fontSize: 17, fontWeight: '600' },
  retry: { marginTop: 8, alignSelf: 'flex-start' },
  retryTxt: { color: t.blue, fontSize: 16, fontWeight: '600' },
  row: { flexDirection: 'row', marginBottom: 10 },
  rowMine: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleTxt: { fontSize: 16, lineHeight: 21 },
  thumb: { width: 180, height: 180, borderRadius: 10, marginBottom: 6 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  clip: { paddingBottom: 10 },
  input: { flex: 1, minWidth: 0, maxHeight: 120, backgroundColor: t.fill, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, color: t.label, fontSize: 16 },
  sendBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  attachRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 6 },
  attachThumb: { width: 48, height: 48, borderRadius: 8 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: t.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: t.label, marginBottom: 8 },
  modalNote: { color: t.label2, fontSize: 13, lineHeight: 18, marginBottom: 14 },
  modalInput: { backgroundColor: t.fill, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: t.label, fontSize: 15, marginBottom: 16 },
  modalRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 24 },
  modalCancel: { fontSize: 16, color: t.label2 },
});
