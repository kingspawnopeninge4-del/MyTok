import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ComponentProps, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import VideoViewer, {
  ViewerOwner,
  ViewerVideo,
} from '@/components/video-viewer';
import { useAuth } from '@/lib/auth';
import { openProfile } from '@/lib/profile-modal';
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

type RawVideo = {
  id: string;
  user_id: string;
  url: string;
  caption: string;
  title: string;
  description: string;
  hashtags: string[];
  views: number;
  shares: number;
  keep_original: boolean;
  sound_start: number;
  sound_length: number;
  sounds:
    | { title: string; url: string }
    | { title: string; url: string }[]
    | null;
};

type OpenedVideo = {
  video: ViewerVideo;
  owner: ViewerOwner;
  showComments: boolean;
  commentId: string | null;
};

function timeAgo(iso: string): string {
  const seconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  );
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h ago';
  const days = Math.floor(hours / 24);
  if (days < 7) return days + 'd ago';
  return new Date(iso).toLocaleDateString();
}

function actionText(item: NotificationItem): string {
  switch (item.type) {
    case 'like':
      return ' liked your video';
    case 'comment':
      return ' commented on your video';
    case 'follow':
      return ' started following you';
    case 'repost':
      return ' reposted your video';
    case 'message':
      return ' sent you a message';
    default:
      return ' sent you a notification';
  }
}

function iconFor(type: NotificationType): IconName {
  switch (type) {
    case 'like':
      return 'thumb-up';
    case 'comment':
      return 'comment-text-outline';
    case 'follow':
      return 'account-plus-outline';
    case 'repost':
      return 'repeat';
    case 'message':
      return 'message-text-outline';
    default:
      return 'bell-outline';
  }
}

export default function NotificationsPanel({ onClose }: { onClose: () => void }) {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const myId = session ? session.user.id : null;

  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [markingAll, setMarkingAll] = useState(false);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState<OpenedVideo | null>(null);

  const load = useCallback(async () => {
    if (!myId) {
      setItems([]);
      setLoading(false);
      return;
    }
    try {
      const { data, error: queryError } = await supabase
        .from('notifications')
        .select(
          'id,actor_id,type,video_id,comment_id,message_id,details,is_read,created_at'
        )
        .eq('recipient_id', myId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (queryError) throw queryError;
      const rows = (data ?? []) as NotificationRow[];
      const actorIds = [
        ...new Set(rows.map((row) => row.actor_id).filter(Boolean)),
      ];
      const profileMap = new Map<string, Profile>();
      if (actorIds.length) {
        const { data: people, error: peopleError } = await supabase
          .from('profiles')
          .select('id,username,avatar_url')
          .in('id', actorIds);
        if (peopleError) throw peopleError;
        ((people ?? []) as Profile[]).forEach((p) => profileMap.set(p.id, p));
      }
      setItems(
        rows.map((row) => ({ ...row, actor: profileMap.get(row.actor_id) ?? null }))
      );
      setError('');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  }, [myId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!myId) return;
    const channel = supabase
      .channel(`notifications-panel-${myId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${myId}`,
        },
        () => void load()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [myId, load]);

  const markRead = async (item: NotificationItem) => {
    if (!myId || item.is_read) return;
    setItems((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
    );
    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', item.id)
      .eq('recipient_id', myId);
    if (updateError) {
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: false } : n))
      );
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

  // Opens the video inside this panel, with the comments already showing
  const openVideo = async (item: NotificationItem) => {
    if (!item.video_id || opening) return;
    setOpening(true);
    try {
      const { data, error: videoError } = await supabase
        .from('videos')
        .select(
          'id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,sound_start,sound_length,sounds(title,url)'
        )
        .eq('id', item.video_id)
        .maybeSingle();
      if (videoError) throw videoError;
      if (!data) {
        Alert.alert('Video unavailable', 'This video is no longer available.');
        return;
      }
      const row = data as unknown as RawVideo;
      const { data: profile } = await supabase
        .from('profiles')
        .select('id,username,avatar_url')
        .eq('id', row.user_id)
        .maybeSingle();
      const sound = Array.isArray(row.sounds) ? row.sounds[0] : row.sounds;
      setOpened({
        video: {
          id: row.id,
          url: row.url,
          caption: row.caption ?? '',
          title: row.title ?? '',
          description: row.description ?? '',
          hashtags: row.hashtags ?? [],
          views: row.views ?? 0,
          shares: row.shares ?? 0,
          keep_original: row.keep_original,
          sound: sound
            ? {
                title: sound.title,
                url: sound.url,
                start: row.sound_start,
                length: row.sound_length,
              }
            : null,
        },
        owner: {
          id: row.user_id,
          username: profile ? profile.username : 'user',
          avatar_url: profile ? profile.avatar_url : null,
        },
        showComments: item.type === 'comment',
        commentId: item.type === 'comment' ? item.comment_id : null,
      });
    } catch {
      Alert.alert('Could not open the video', 'Check your internet and try again.');
    } finally {
      setOpening(false);
    }
  };

  const openItem = async (item: NotificationItem) => {
    void markRead(item);
        if (item.type === 'follow') {
      onClose();
      setTimeout(() => openProfile(item.actor_id), 350);
      return;
    }
    if (item.type === 'message') {
      onClose();
      router.navigate({ pathname: '/messages', params: { userId: item.actor_id } });
      return;
    }
    if (item.video_id) {
      await openVideo(item);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const unread = items.filter((item) => !item.is_read).length;

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onClose} hitSlop={12} style={styles.back}>
          <MaterialCommunityIcons name="arrow-left" size={25} color="white" />
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        <Pressable
          onPress={markAllRead}
          disabled={unread === 0 || markingAll}
          style={styles.markButton}
        >
          <Text style={[styles.markText, unread === 0 && styles.dim]}>
            Read all
          </Text>
        </Pressable>
      </View>

      {!myId ? (
        <View style={styles.empty}>
          <MaterialCommunityIcons name="bell-off-outline" size={50} color="#666" />
          <Text style={styles.emptyTitle}>Log in to view notifications</Text>
        </View>
      ) : loading && items.length === 0 ? (
        <ActivityIndicator color="white" style={styles.loader} />
      ) : error && items.length === 0 ? (
        <View style={styles.empty}>
          <MaterialCommunityIcons name="bell-alert-outline" size={50} color="#666" />
          <Text style={styles.emptyTitle}>Could not load notifications</Text>
          <Text style={styles.emptySub}>{error}</Text>
          <Pressable style={styles.retry} onPress={() => void load()}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="white"
            />
          }
          contentContainerStyle={items.length === 0 ? styles.emptyList : undefined}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialCommunityIcons name="bell-outline" size={54} color="#666" />
              <Text style={styles.emptyTitle}>You're all caught up</Text>
              <Text style={styles.emptySub}>
                Likes, comments, follows, reposts and messages will appear here.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              style={[styles.row, !item.is_read && styles.unreadRow]}
              onPress={() => void openItem(item)}
            >
              <View>
                {item.actor && item.actor.avatar_url ? (
                  <Image source={{ uri: item.actor.avatar_url }} style={styles.avatar} />
                ) : (
                  <View style={styles.avatarFallback}>
                    <MaterialCommunityIcons name="account" size={24} color="white" />
                  </View>
                )}
                <View style={styles.typeBadge}>
                  <MaterialCommunityIcons
                    name={iconFor(item.type)}
                    size={12}
                    color="white"
                  />
                </View>
              </View>
              <View style={styles.rowContent}>
                <Text style={styles.rowText}>
                  <Text style={styles.name}>
                    {item.actor ? item.actor.username : 'Someone'}
                  </Text>
                  {actionText(item)}
                </Text>
                {item.type === 'comment' && item.details ? (
                  <Text style={styles.snippet} numberOfLines={2}>
                    {item.details}
                  </Text>
                ) : null}
                <Text style={styles.when}>{timeAgo(item.created_at)}</Text>
              </View>
              {!item.is_read ? <View style={styles.dot} /> : null}
            </Pressable>
          )}
        />
      )}

      {opening ? (
        <View style={styles.openingOverlay}>
          <ActivityIndicator color="white" />
        </View>
      ) : null}

      {opened ? (
        <View style={StyleSheet.absoluteFill}>
          <VideoViewer
            key={opened.video.id}
            video={opened.video}
            owner={opened.owner}
            onClose={() => setOpened(null)}
            openCommentsOnStart={opened.showComments}
            highlightCommentId={opened.commentId}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'black' },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 10,
  },
  back: { position: 'absolute', left: 14, bottom: 10 },
  title: { color: 'white', fontSize: 19, fontWeight: 'bold' },
  markButton: { position: 'absolute', right: 16, bottom: 10 },
  markText: { color: '#ff5a7b', fontSize: 13, fontWeight: '700' },
  dim: { opacity: 0.35 },
  loader: { marginTop: 36 },
  row: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#252525',
  },
  unreadRow: { backgroundColor: '#131014' },
  avatar: { width: 48, height: 48, borderRadius: 24 },
  avatarFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#343438',
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeBadge: {
    position: 'absolute',
    right: -4,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#ff2d55',
    borderWidth: 2,
    borderColor: 'black',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowContent: { flex: 1 },
  rowText: { color: '#d8d8d8', fontSize: 14, lineHeight: 19 },
  name: { color: 'white', fontWeight: '700' },
  snippet: { color: '#9a9a9a', fontSize: 13, marginTop: 3, lineHeight: 18 },
  when: { color: '#858585', fontSize: 11, marginTop: 5 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#ff2d55' },
  emptyList: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  emptyTitle: {
    color: 'white',
    fontSize: 18,
    fontWeight: 'bold',
    marginTop: 14,
    textAlign: 'center',
  },
  emptySub: {
    color: '#888',
    fontSize: 13,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
  retry: {
    marginTop: 18,
    backgroundColor: '#ff2d55',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 20,
  },
  retryText: { color: 'white', fontWeight: '700' },
  openingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});