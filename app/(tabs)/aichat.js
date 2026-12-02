import React, { useState, useCallback, useRef, useEffect } from 'react';
import { View, Text, Pressable, FlatList, TextInput, StyleSheet, Modal, Alert, Image, KeyboardAvoidingView, Platform, Animated, Easing } from 'react-native';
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

// Answer-in-progress animation: three bouncing dots + a label that walks through the stages of
// getting an answer back over iCloud (send → relay picks it up → model thinks → writes). Pure
// client-side timing (the relay is poll-based, no live progress signal), so it just shows motion
// while we wait for the AIResp to land.
const THINK_STAGES = ['Sending…', 'Reaching the AI…', 'Thinking…', 'Writing the answer…', 'Still working…'];
function ThinkingAnim({ t }) {
  const [stage, setStage] = useState(0);
  const d0 = useRef(new Animated.Value(0)).current;
  const d1 = useRef(new Animated.Value(0)).current;
  const d2 = useRef(new Animated.Value(0)).current;
  const dots = [d0, d1, d2];
  useEffect(() => {
    const timers = [
      setTimeout(() => setStage(1), 2200),
      setTimeout(() => setStage(2), 6000),
      setTimeout(() => setStage(3), 14000),
      setTimeout(() => setStage(4), 30000),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);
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
      <Text style={{ color: t.label2, fontSize: 15 }}>{THINK_STAGES[stage]}</Text>
    </View>
  );
}

function Bubble({ m, t }) {
  const mine = m.role === 'user';
  return (
    <View style={[styles(t).row, mine && styles(t).rowMine]}>
      <View style={[styles(t).bubble, { backgroundColor: mine ? t.bubbleUser : t.bubbleAI }]}>
        {m.imageUri ? <Image source={{ uri: m.imageUri }} style={styles(t).thumb} /> : null}
        {m.pending ? (
          <ThinkingAnim t={t} />
        ) : m.error ? (
          <Text style={[styles(t).bubbleTxt, { color: t.red }]}>{m.error}</Text>
        ) : (
          <Text style={[styles(t).bubbleTxt, { color: mine ? t.onBlue : t.label }]}>{m.text}</Text>
        )}
      </View>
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

  const pickImage = useCallback(async () => {
    const IP = require('expo-image-picker');
    const p = await IP.requestMediaLibraryPermissionsAsync();
    if (!p.granted) return;
    const res = await IP.launchImageLibraryAsync({ mediaTypes: (IP.MediaTypeOptions && IP.MediaTypeOptions.Images) || 'images', quality: 0.8 });
    if (res.canceled || !res.assets || !res.assets[0]) return;
    const a = res.assets[0];
    setAttachment({ uri: a.uri, mime: a.mimeType || 'image/jpeg' });
  }, []);

  const pickFile = useCallback(async () => {
    const DP = require('expo-document-picker');
    const res = await DP.getDocumentAsync({ type: ['application/pdf', 'text/plain', 'image/*'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets || !res.assets[0]) return;
    const a = res.assets[0];
    setAttachment({ uri: a.uri, mime: a.mimeType || 'application/octet-stream' });
  }, []);

  const pickAttachment = useCallback(() => {
    Alert.alert('Attach', undefined, [
      { text: 'Photo', onPress: pickImage },
      { text: 'File (PDF / text)', onPress: pickFile },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [pickImage, pickFile]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text && !attachment) return;
    setInput(''); const att = attachment; setAttachment(null);
    const res = await r.ask(text, att);
    if (!res.ok) Alert.alert('Could not send', res.error || 'Unknown error');
    setTimeout(() => listRef.current && listRef.current.scrollToEnd({ animated: true }), 100);
  }, [input, attachment, r]);

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.top}>
        <Text style={s.title}>AI Chat</Text>
        <Pressable onPress={openSettings} hitSlop={10}><GearIcon color={t.label} /></Pressable>
      </View>

      {!r.ready ? (
        <View style={s.center}><Text style={s.note}>Needs the installed app (not the web preview).</Text></View>
      ) : (
        <FlatList
          ref={listRef}
          data={r.messages}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <Bubble m={item} t={t} />}
          contentContainerStyle={{ padding: 12 }}
          onContentSizeChange={() => listRef.current && listRef.current.scrollToEnd({ animated: true })}
        />
      )}

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {attachment ? (
          <View style={s.attachRow}>
            <Image source={{ uri: attachment.uri }} style={s.attachThumb} />
            <Pressable onPress={() => setAttachment(null)}><Text style={{ color: t.red }}>Remove</Text></Pressable>
          </View>
        ) : null}
        <View style={s.bar}>
          <Pressable onPress={pickAttachment} hitSlop={8} style={s.clip}><ClipIcon color={t.label2} /></Pressable>
          <TextInput
            style={s.input}
            placeholder="Ask anything…"
            placeholderTextColor={t.label2}
            value={input}
            onChangeText={setInput}
            multiline
          />
          <Pressable onPress={send} style={[s.sendBtn, { backgroundColor: t.blue }]}><SendIcon color={t.onBlue} /></Pressable>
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
  row: { flexDirection: 'row', marginBottom: 10 },
  rowMine: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '82%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleTxt: { fontSize: 16, lineHeight: 21 },
  thumb: { width: 180, height: 180, borderRadius: 10, marginBottom: 6 },
  bar: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  clip: { paddingBottom: 10 },
  input: { flex: 1, maxHeight: 120, backgroundColor: t.fill, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, color: t.label, fontSize: 16 },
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
