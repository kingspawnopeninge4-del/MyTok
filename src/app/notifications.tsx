import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ComponentProps, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';

type NotificationType = 'like' | 'comment' | 'follow' | 'repost' | 'message';
type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];
type NotificationRow = {
  id: string;
  actor_id: string;
  type: NotificationType;
  video_id: string | null;
  comment_id: string | null;
  message_id: string | null;
  details: string | null;
  is_read: boolean;
  created_at: string;
};
type Profile = { id: string; username: string; avatar_url: string | null };
type NotificationItem = NotificationRow & { actor: Profile | null };

function labelFor(item: NotificationItem): string {
  const name = item.actor?.username ? `@${item.actor.username}` : 'Someone';
  switch (item.type) {
    case 'like': return `${name} liked your video`;
    case 'comment': return `${name} commented on your video${item.details ? `: “${item.details}”` : ''}`;
    case 'follow': return `${name} started following you`;
    case 'repost': return `${name} reposted your video`;
    case 'message': return `${name} sent you a message${item.details ? `: “${item.details}”` : ''}`;
    default: return `${name} interacted with your account`;
  }
}

function iconFor(type: NotificationType): IconName {
  switch (type) {
    case 'like': return 'heart';
    case 'comment': return 'comment-text-outline';
    case 'follow': return 'account-plus-outline';
    case 'repost': return 'repeat';
    case 'message': return 'message-text-outline';
  }
}

export default function NotificationsScreen() {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const myId = session?.user.id ?? null;
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [markingAll, setMarkingAll] = useState(false);

  const load = useCallback(async () => {
    if (!myId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data, error: queryError } = await supabase
        .from('notifications')
        .select('id,actor_id,type,video_id,comment_id,message_id,details,is_read,created_at')
        .eq('recipient_id', myId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (queryError) throw queryError;
      const rows = (data ?? []) as NotificationRow[];
      const actorIds = [...new Set(rows.map((row) => row.actor_id).filter(Boolean))];
      let profiles: Profile[] = [];
      if (actorIds.length) {
        const { data: people, error: peopleError } = await supabase
          .from('profiles')
          .select('id,username,avatar_url')
          .in('id', actorIds);
        if (peopleError) throw peopleError;
        profiles = (people ?? []) as Profile[];
      }
      const profileMap = new Map<string, Profile>();
      profiles.forEach((profile) => profileMap.set(profile.id, profile));
      setItems(rows.map((row) => ({ ...row, actor: profileMap.get(row.actor_id) ?? null })));
      setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load notifications. Apply the included Supabase migration first.');
    } finally {
      setLoading(false);
    }
  }, [myId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!myId) return;
    const channel = supabase
      .channel(`notifications-${myId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_id=eq.${myId}` }, () => load())
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [myId, load]);

  const markRead = async (item: NotificationItem) => {
    if (!myId || item.is_read) return;
    setItems((prev) => prev.map((n) => n.id === item.id ? { ...n, is_read: true } : n));
    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', item.id)
      .eq('recipient_id', myId);
    if (updateError) {
      setItems((prev) => prev.map((n) => n.id === item.id ? { ...n, is_read: false } : n));
    }
  };

  const markAllRead = async () => {
    if (!myId || markingAll) return;
    setMarkingAll(true);
    const previous = items;
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('recipient_id', myId)
      .eq('is_read', false);
    if (updateError) setItems(previous);
    setMarkingAll(false);
  };

  const openItem = async (item: NotificationItem) => {
    await markRead(item);
    if (item.type === 'message') {
      router.push({ pathname: '/messages', params: { userId: item.actor_id } });
      return;
    }
    if (item.video_id) {
      router.push({ pathname: '/watch/[id]', params: { id: item.video_id } });
      return;
    }
    if (item.actor_id) router.push({ pathname: '/user/[id]', params: { id: item.actor_id } });
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const unread = items.filter((item) => !item.is_read).length;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back}>
          <MaterialCommunityIcons name="arrow-left" size={25} color="white" />
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        <Pressable onPress={markAllRead} disabled={unread === 0 || markingAll} style={styles.markButton}>
          <Text style={[styles.markText, unread === 0 && styles.dim]}>Read all</Text>
        </Pressable>
      </View>

      {!myId ? (
        <View style={styles.empty}>
          <MaterialCommunityIcons name="bell-off-outline" size={50} color="#666" />
          <Text style={styles.emptyTitle}>Log in to view notifications</Text>
        </View>
      ) : loading && items.length === 0 ? (
        <ActivityIndicator color="white" style={{ marginTop: 36 }} />
      ) : error && items.length === 0 ? (
        <View style={styles.empty}>
          <MaterialCommunityIcons name="bell-alert-outline" size={50} color="#666" />
          <Text style={styles.emptyTitle}>Notifications aren't ready yet</Text>
          <Text style={styles.emptySub}>Apply supabase/migrations/202611260001_social_features.sql in your Supabase SQL Editor, then refresh.</Text>
          <Pressable style={styles.retry} onPress={load}><Text style={styles.retryText}>Try again</Text></Pressable>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="white" />}
          contentContainerStyle={items.length === 0 ? styles.emptyList : undefined}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialCommunityIcons name="bell-outline" size={54} color="#666" />
              <Text style={styles.emptyTitle}>You're all caught up</Text>
              <Text style={styles.emptySub}>Likes, comments, follows, reposts and messages will appear here.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable style={[styles.row, !item.is_read && styles.unreadRow]} onPress={() => openItem(item)}>
              {item.actor?.avatar_url ? (
                <Image source={{ uri: item.actor.avatar_url }} style={styles.avatar} />
              ) : (
                <View style={styles.avatarFallback}><MaterialCommunityIcons name="account" size={23} color="white" /></View>
              )}
              <View style={styles.rowContent}>
                <Text style={styles.rowText}>{labelFor(item)}</Text>
                <Text style={styles.when}>{new Date(item.created_at).toLocaleString()}</Text>
              </View>
              <View style={styles.typeIcon}>
                <MaterialCommunityIcons name={iconFor(item.type)} size={19} color={item.type === 'like' ? '#ff4b70' : '#9b9bff'} />
              </View>
              {!item.is_read ? <View style={styles.dot} /> : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'black' },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  back: { position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center' },
  title: { color: 'white', fontSize: 19, fontWeight: 'bold' },
  markButton: { position: 'absolute', right: 16, top: 0, bottom: 0, justifyContent: 'center' },
  markText: { color: '#ff5a7b', fontSize: 13, fontWeight: '700' },
  dim: { opacity: 0.35 },
  row: { minHeight: 78, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#252525' },
  unreadRow: { backgroundColor: '#131014' },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarFallback: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#343438', alignItems: 'center', justifyContent: 'center' },
  rowContent: { flex: 1 },
  rowText: { color: 'white', fontSize: 14, lineHeight: 19 },
  when: { color: '#858585', fontSize: 11, marginTop: 5 },
  typeIcon: { width: 28, alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#ff2d55' },
  emptyList: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  emptyTitle: { color: 'white', fontSize: 18, fontWeight: 'bold', marginTop: 14, textAlign: 'center' },
  emptySub: { color: '#888', fontSize: 13, marginTop: 8, textAlign: 'center', lineHeight: 20 },
  retry: { marginTop: 18, backgroundColor: '#ff2d55', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 20 },
  retryText: { color: 'white', fontWeight: '700' },
  errorText: { color: '#777', fontSize: 11, marginTop: 12, textAlign: 'center' },
});
