import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import VideoViewer, { ViewerOwner, ViewerVideo } from '@/components/video-viewer';
import { formatCount } from '@/lib/format';
import { supabase } from '@/lib/supabase';

type Mode = 'accounts' | 'videos';
type Account = { id: string; username: string; bio: string; avatar_url: string | null };
type VideoResult = { video: ViewerVideo; owner: ViewerOwner; thumbnail_url: string | null };
type RawVideo = {
  id: string; user_id: string; url: string; caption: string; title: string; description: string;
  hashtags: string[]; views: number; shares: number; keep_original: boolean; thumbnail_url: string | null;
  sound_start: number; sound_length: number;
  sounds: { title: string; url: string } | { title: string; url: string }[] | null;
};

function toResult(row: RawVideo, profiles: Map<string, { username: string; avatar_url: string | null }>): VideoResult {
  const sound = Array.isArray(row.sounds) ? row.sounds[0] : row.sounds;
  const profile = profiles.get(row.user_id);
  return {
    video: {
      id: row.id, url: row.url, caption: row.caption ?? '', title: row.title ?? '',
      description: row.description ?? '', hashtags: row.hashtags ?? [], views: row.views ?? 0,
      shares: row.shares ?? 0, keep_original: row.keep_original,
      sound: sound ? { title: sound.title, url: sound.url, start: row.sound_start, length: row.sound_length } : null,
    },
    owner: { id: row.user_id, username: profile?.username ?? 'user', avatar_url: profile?.avatar_url ?? null },
    thumbnail_url: row.thumbnail_url,
  };
}

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<Mode>('accounts');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<VideoResult[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<VideoResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const safeQuery = query.trim().replace(/[^a-zA-Z0-9 #@_-]/g, '');
    if (!safeQuery) {
      setAccounts([]);
      setVideos([]);
      setSearched(false);
      setFailed(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setFailed(false);
      try {
        if (mode === 'accounts') {
          const { data, error } = await supabase
            .from('profiles')
            .select('id,username,bio,avatar_url')
            .ilike('username', `%${safeQuery.replace(/^@/, '')}%`)
            .order('username')
            .limit(40);
          if (error) throw error;
          if (!cancelled) setAccounts((data ?? []) as Account[]);
        } else {
          const base = supabase
            .from('videos')
            .select('id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,thumbnail_url,sound_start,sound_length,sounds(title,url)')
            .order('created_at', { ascending: false })
            .limit(50);
          const tag = safeQuery.startsWith('#') ? safeQuery.slice(1).replace(/[^a-zA-Z0-9_]/g, '') : '';
          const request = tag
            ? base.contains('hashtags', [tag])
            : base.or(`caption.ilike.%${safeQuery}%,title.ilike.%${safeQuery}%,description.ilike.%${safeQuery}%`);
          const { data, error } = await request;
          if (error) throw error;
          const rawRows = (data ?? []) as unknown as RawVideo[];
          const ownerIds = [...new Set(rawRows.map((row) => row.user_id))];
          const { data: profiles, error: profileError } = ownerIds.length
            ? await supabase.from('profiles').select('id,username,avatar_url').in('id', ownerIds)
            : { data: [], error: null };
          if (profileError) throw profileError;
          const profileMap = new Map<string, { username: string; avatar_url: string | null }>();
          (profiles ?? []).forEach((profile: { id: string; username: string; avatar_url: string | null }) => profileMap.set(profile.id, profile));
          if (!cancelled) setVideos(rawRows.map((row) => toResult(row, profileMap)));
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
          if (mode === 'accounts') setAccounts([]); else setVideos([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
          setSearched(true);
        }
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, mode]);

  const empty = () => {
    if (loading) return null;
    const title = failed ? 'Search is unavailable' : searched ? 'No results found' : 'Search MyTok';
    const sub = failed ? 'Check your connection and Supabase permissions.' : searched ? 'Try another username, phrase or hashtag.' : 'Find creators, videos and hashtags.';
    return (
      <View style={styles.emptyWrap}>
        <MaterialCommunityIcons name={failed ? 'alert-circle-outline' : 'magnify'} size={54} color="#666" />
        <Text style={styles.emptyTitle}>{title}</Text>
        <Text style={styles.emptySub}>{sub}</Text>
      </View>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <View style={styles.searchBox}>
        <MaterialCommunityIcons name="magnify" size={22} color="#888" />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search creators, videos or #hashtags"
          placeholderTextColor="#777"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />
        {query.length > 0 ? <Pressable onPress={() => setQuery('')} hitSlop={10}><MaterialCommunityIcons name="close-circle" size={20} color="#888" /></Pressable> : null}
      </View>
      <View style={styles.modeRow}>
        {(['accounts', 'videos'] as const).map((key) => (
          <Pressable key={key} style={[styles.modeBtn, mode === key && styles.modeBtnActive]} onPress={() => setMode(key)}>
            <Text style={[styles.modeText, mode === key && styles.modeTextActive]}>{key === 'accounts' ? 'Accounts' : 'Videos & hashtags'}</Text>
          </Pressable>
        ))}
      </View>
      {loading ? <ActivityIndicator color="white" style={styles.loadingWrap} /> : null}
      {mode === 'accounts' ? (
        <FlatList
          data={accounts}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={empty}
          renderItem={({ item }) => (
            <Pressable style={styles.row} onPress={() => router.push({ pathname: '/user/[id]', params: { id: item.id } })}>
              {item.avatar_url ? <Image source={{ uri: item.avatar_url }} style={styles.avatar} /> : <View style={[styles.avatar, styles.avatarEmpty]}><Text style={styles.avatarLetter}>{item.username.charAt(0).toUpperCase()}</Text></View>}
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>@{item.username}</Text>
                {item.bio ? <Text style={styles.rowSub} numberOfLines={1}>{item.bio}</Text> : null}
              </View>
              <MaterialCommunityIcons name="chevron-right" size={22} color="#777" />
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={videos}
          keyExtractor={(item) => item.video.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={empty}
          renderItem={({ item }) => (
            <Pressable style={styles.row} onPress={() => setSelectedVideo(item)}>
              {item.thumbnail_url ? <Image source={{ uri: item.thumbnail_url }} style={styles.thumb} /> : <View style={[styles.thumb, styles.thumbFallback]}><MaterialCommunityIcons name="play" size={27} color="white" /></View>}
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle} numberOfLines={2}>{item.video.title || item.video.caption || 'Untitled video'}</Text>
                <Text style={styles.rowSub}>@{item.owner.username} · {formatCount(item.video.views)} views</Text>
                {item.video.hashtags.length ? <Text style={styles.tagLine} numberOfLines={1}>{item.video.hashtags.map((tag) => `#${tag}`).join(' ')}</Text> : null}
              </View>
              <MaterialCommunityIcons name="play-circle-outline" size={24} color="#aaa" />
            </Pressable>
          )}
        />
      )}
      <Modal visible={selectedVideo !== null} animationType="slide" statusBarTranslucent onRequestClose={() => setSelectedVideo(null)}>
        {selectedVideo ? <VideoViewer video={selectedVideo.video} owner={selectedVideo.owner} onClose={() => setSelectedVideo(null)} /> : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'black' },
  searchBox: { flexDirection: 'row', alignItems: 'center', height: 44, marginHorizontal: 16, paddingHorizontal: 12, borderRadius: 22, backgroundColor: '#1c1c1e', gap: 8 },
  input: { flex: 1, color: 'white', fontSize: 16, height: 44 },
  modeRow: { flexDirection: 'row', marginTop: 12, paddingHorizontal: 16, gap: 10 },
  modeBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, backgroundColor: '#1c1c1e' },
  modeBtnActive: { backgroundColor: 'white' },
  modeText: { color: '#aaa', fontSize: 13, fontWeight: '600' },
  modeTextActive: { color: 'black' },
  loadingWrap: { paddingVertical: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  avatar: { width: 50, height: 50, borderRadius: 25 },
  avatarEmpty: { backgroundColor: '#ff2d55', alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: 'white', fontSize: 20, fontWeight: 'bold' },
  thumb: { width: 52, height: 72, borderRadius: 6, backgroundColor: '#29292d' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1 },
  rowTitle: { color: 'white', fontSize: 15, fontWeight: '600' },
  rowSub: { color: '#999', fontSize: 12, marginTop: 3 },
  tagLine: { color: '#78b8ff', fontSize: 11, marginTop: 3 },
  emptyWrap: { alignItems: 'center', paddingTop: 80, paddingHorizontal: 32 },
  emptyTitle: { color: 'white', fontSize: 18, fontWeight: 'bold', marginTop: 10, textAlign: 'center' },
  emptySub: { color: '#888', fontSize: 14, marginTop: 6, textAlign: 'center', lineHeight: 21 },
});
