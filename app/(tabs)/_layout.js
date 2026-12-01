import { Tabs } from 'expo-router';
import { useColorScheme } from 'react-native';
import Svg, { Rect, Path, Circle } from 'react-native-svg';
import { tabBarBase } from '../../components/tabBarStyle';

// A personal remote-desktop tool: control the home PC from any network (even a locked Apple-only
// Wi-Fi) over iCloud, plus a web-over-iCloud browser, a signal detector, and the reachability lab.
// Remote desktop is the hero — it's the landing tab. AI chat (2026-12-01) lives here, not in Aria —
// Aria stays strictly offline/private as marketed; this app isn't, so a cloud AI mode fits here.
export const unstable_settings = { initialRouteName: 'icloudremote' };

function ScoutIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 26 26">
      <Rect x="3" y="15" width="3.6" height="7" rx="1.2" fill={color} />
      <Rect x="9" y="11" width="3.6" height="11" rx="1.2" fill={color} />
      <Rect x="15" y="7" width="3.6" height="15" rx="1.2" fill={color} />
      <Rect x="21" y="3" width="3.6" height="19" rx="1.2" fill={color} />
    </Svg>
  );
}
function RemoteIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Rect x="3" y="4" width="18" height="12" rx="1.6" fill="none" stroke={color} strokeWidth={1.8} />
      <Path d="M9 20h6M12 16v4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
      <Path d="M8.5 10.2a5 5 0 0 1 7 0M10.6 8.2a2 2 0 0 1 2.8 0" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}
function BrowserIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" fill="none" stroke={color} strokeWidth={1.8} />
      <Path d="M3 12h18M12 3c2.5 2.3 2.5 15.7 0 18M12 3c-2.5 2.3-2.5 15.7 0 18" fill="none" stroke={color} strokeWidth={1.6} />
    </Svg>
  );
}
function LabIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Circle cx="12" cy="12" r="2.2" fill={color} />
      <Path d="M12 5.5a6.5 6.5 0 0 1 6.5 6.5M12 2.5A9.5 9.5 0 0 1 21.5 12" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
      <Path d="M12 18.5A6.5 6.5 0 0 1 5.5 12M12 21.5A9.5 9.5 0 0 1 2.5 12" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
    </Svg>
  );
}
function DocsIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Path d="M7 3h7l4 4v14H7z" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M14 3v4h4" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M9.5 12h6M9.5 15h6M9.5 18h3.5" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}

function AiIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Path d="M12 2.5 14 8l5.5 2-5.5 2-2 5.5-2-5.5L4.5 10 10 8l2-5.5Z" fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
      <Circle cx="18.5" cy="18.5" r="1.6" fill={color} />
    </Svg>
  );
}

function GamesIcon({ color }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 24 24">
      <Path d="M7.5 7h9a4.5 4.5 0 0 1 4.4 3.6l.8 4.3a2.6 2.6 0 0 1-4.5 2.1L15 15.5H9l-2.2 1.5a2.6 2.6 0 0 1-4.5-2.1l.8-4.3A4.5 4.5 0 0 1 7.5 7Z" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M8 10v3M6.5 11.5h3" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Circle cx="15.5" cy="10.6" r="1" fill={color} />
      <Circle cx="17.8" cy="12.6" r="1" fill={color} />
    </Svg>
  );
}

export default function TabsLayout() {
  const dark = useColorScheme() === 'dark';
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: dark ? '#0A84FF' : '#007AFF',
        tabBarInactiveTintColor: dark ? '#98989F' : '#8E8E93',
        tabBarStyle: tabBarBase(dark),
        tabBarLabelStyle: { fontSize: 11, fontWeight: '500' },
      }}
    >
      <Tabs.Screen name="icloudremote" options={{ title: 'Remote', tabBarIcon: ({ color }) => <RemoteIcon color={color} /> }} />
      <Tabs.Screen name="docs" options={{ title: 'Docs', tabBarIcon: ({ color }) => <DocsIcon color={color} /> }} />
      <Tabs.Screen name="index" options={{ title: 'Scout', tabBarIcon: ({ color }) => <ScoutIcon color={color} /> }} />
      <Tabs.Screen name="browser" options={{ title: 'Web', tabBarIcon: ({ color }) => <BrowserIcon color={color} /> }} />
      <Tabs.Screen name="probe" options={{ title: 'Lab', tabBarIcon: ({ color }) => <LabIcon color={color} /> }} />
      <Tabs.Screen name="aichat" options={{ title: 'AI', tabBarIcon: ({ color }) => <AiIcon color={color} /> }} />
      <Tabs.Screen name="games" options={{ title: 'Games', tabBarIcon: ({ color }) => <GamesIcon color={color} /> }} />
      {/* Live Remote (normal-Wi-Fi backup) — reached from the Remote tab's ••• menu, hidden from the bar */}
      <Tabs.Screen name="remote" options={{ href: null, title: 'Live Remote' }} />
    </Tabs>
  );
}
