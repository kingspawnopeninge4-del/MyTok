
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View, StyleSheet } from 'react-native';
import ProfileHost from '@/components/profile-host';
import { AuthProvider } from '@/lib/auth';

const COLORS = {
  background: '#000000',
  border: '#222222',
  active: '#FFFFFF',
  inactive: '#888888',
  accent: '#ff2d55',
};

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />

      <Tabs
        screenOptions={{
          headerShown: false,

          tabBarStyle: styles.tabBar,
          tabBarItemStyle: styles.tabBarItem,
          tabBarLabelStyle: styles.tabBarLabel,

          tabBarActiveTintColor: COLORS.active,
          tabBarInactiveTintColor: COLORS.inactive,

          tabBarShowLabel: true,
          tabBarHideOnKeyboard: true,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ focused, size }) => (
              <MaterialCommunityIcons
                name="home"
                size={size}
                color={focused ? COLORS.active : COLORS.inactive}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="explore"
          options={{
            title: 'Search',
            tabBarIcon: ({ focused, size }) => (
              <MaterialCommunityIcons
                name="magnify"
                size={size}
                color={focused ? COLORS.active : COLORS.inactive}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="upload"
          options={{
            title: '',
            tabBarLabel: '',
            tabBarStyle: { display: 'none' },
            tabBarIcon: () => (
              <View style={styles.uploadButton}>
                <MaterialCommunityIcons
                  name="plus"
                  size={26}
                  color="white"
                />
              </View>
            ),
          }}
        />

        <Tabs.Screen
          name="messages"
          options={{
            title: 'Inbox',
            tabBarIcon: ({ focused, size }) => (
              <MaterialCommunityIcons
                name={focused ? 'message' : 'message-outline'}
                size={size}
                color={focused ? COLORS.active : COLORS.inactive}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ focused, size }) => (
              <MaterialCommunityIcons
                name="account"
                size={size}
                color={focused ? COLORS.active : COLORS.inactive}
              />
            ),
          }}
        />

        <Tabs.Screen
          name="notifications"
          options={{
            title: 'Notifications',
            href: null,
          }}
        />

        <Tabs.Screen
          name="user/[id]"
          options={{
            title: 'Creator',
            href: null,
          }}
        />

        <Tabs.Screen
          name="watch/[id]"
          options={{
            title: 'Video',
            href: null,
          }}
        />
            </Tabs>
      <ProfileHost />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    width: '100%',
    height: 64,
    backgroundColor: COLORS.background,
    borderTopColor: COLORS.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 0,
    paddingTop: 5,
    paddingBottom: 5,
    elevation: 0,
  },

  tabBarItem: {
    flex: 1,
    width: '20%',
    maxWidth: '20%',
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 0,
    marginHorizontal: 0,
  },

  tabBarLabel: {
    fontSize: 10,
    marginTop: 2,
    textAlign: 'center',
  },

  uploadButton: {
    width: 44,
    height: 32,
    borderRadius: 9,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
