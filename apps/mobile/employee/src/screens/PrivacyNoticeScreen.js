import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../lib/api';

const Sections = ({ notice }) => (
  <>
    <Text style={styles.title} accessibilityRole="header">{notice.title}</Text>
    <Text style={styles.summary}>{notice.summary}</Text>
    {notice.sections.map((s) => (
      <View key={s.title} style={styles.section}>
        <Text style={styles.heading} accessibilityRole="header">{s.title}</Text>
        {s.points.map((p) => <Text key={p} style={styles.point}>{'\u2022'} {p}</Text>)}
      </View>
    ))}
  </>
);

/**
 * Shows the privacy notice before anything else until the person has read the current version, so it
 * comes before the phone asks for the location. If it can't be loaded, the person can still work.
 */
export function PrivacyGate({ children, onSignOut }) {
  const [state, setState] = useState({ checked: false, notice: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    api
      .get('/privacy/notice')
      .then((res) => !gone && setState({ checked: true, notice: res.data.data.readAt ? null : res.data.data.notice }))
      .catch(() => !gone && setState({ checked: true, notice: null }));
    return () => {
      gone = true;
    };
  }, []);

  if (!state.checked) return <View style={styles.center}><ActivityIndicator size="large" color="#6366f1" /></View>;
  if (!state.notice) return children;

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post('/privacy/acknowledge', { version: state.notice.version });
      setState({ checked: true, notice: null });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save this. Check your connection and try again.');
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}><Sections notice={state.notice} /></ScrollView>
      <View style={styles.footer}>
        {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
        <TouchableOpacity style={styles.primary} onPress={confirm} disabled={busy} accessibilityRole="button">
          <Text style={styles.primaryText}>I have read this</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={onSignOut} disabled={busy} accessibilityRole="button">
          <Text style={styles.secondaryText}>Sign out</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

/** The same notice, to read again later. */
export default function PrivacyNoticeScreen({ onBack }) {
  const [notice, setNotice] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.get('/privacy/notice').then((res) => setNotice(res.data.data.notice)).catch(() => setFailed(true));
  }, []);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <TouchableOpacity onPress={onBack} style={styles.back} accessibilityRole="button"><Text style={styles.secondaryText}>Back</Text></TouchableOpacity>
      {failed && <Text style={styles.error}>The notice could not be loaded. Check your connection.</Text>}
      {!notice && !failed && <ActivityIndicator size="large" color="#6366f1" />}
      {notice && (
        <>
          <Sections notice={notice} />
          <Text style={styles.summary}>To download your data or ask HR something, open Privacy in the employee website.</Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ffffff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  content: { padding: 20, paddingBottom: 32 },
  title: { fontSize: 24, fontWeight: '800', color: '#0f172a', marginBottom: 12 },
  summary: { fontSize: 16, lineHeight: 24, color: '#1e293b' },
  section: { marginTop: 20 },
  heading: { fontSize: 16, fontWeight: '700', color: '#0f172a', marginBottom: 4 },
  point: { fontSize: 15, lineHeight: 22, color: '#334155', marginTop: 4 },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: '#e2e8f0' },
  error: { color: '#b91c1c', fontSize: 14, marginBottom: 10 },
  primary: { minHeight: 48, borderRadius: 12, backgroundColor: '#4f46e5', alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  secondary: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: '#334155', fontSize: 16, fontWeight: '600' },
  back: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
});
