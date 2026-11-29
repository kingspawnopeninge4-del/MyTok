import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import VideoViewer, { ViewerOwner, ViewerVideo } from '@/components/video-viewer';
import { supabase } from '@/lib/supabase';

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
  sounds: { title: string; url: string } | { title: string; url: string }[] | null;
};

export default function WatchRoute() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [video, setVideo] = useState<ViewerVideo | null>(null);
  const [owner, setOwner] = useState<ViewerOwner | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!id) {
        setError('This video link is invalid.');
        return;
      }
      try {
        const { data, error: videoError } = await supabase
          .from('videos')
          .select('id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,sound_start,sound_length,sounds(title,url)')
          .eq('id', id)
          .maybeSingle();
        if (videoError) throw videoError;
        if (!data) throw new Error('This video is no longer available.');
        const row = data as unknown as RawVideo;
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id,username,avatar_url')
          .eq('id', row.user_id)
          .maybeSingle();
        if (profileError) throw profileError;
        const sound = Array.isArray(row.sounds) ? row.sounds[0] : row.sounds;
        if (cancelled) return;
        setVideo({
          id: row.id,
          url: row.url,
          caption: row.caption ?? '',
          title: row.title ?? '',
          description: row.description ?? '',
          hashtags: row.hashtags ?? [],
          views: row.views ?? 0,
          shares: row.shares ?? 0,
          keep_original: row.keep_original,
          sound: sound ? { title: sound.title, url: sound.url, start: row.sound_start, length: row.sound_length } : null,
        });
        setOwner({ id: row.user_id, username: profile?.username ?? 'user', avatar_url: profile?.avatar_url ?? null });
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Could not open this video.');
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [id]);

  if (video && owner) {
    return <VideoViewer video={video} owner={owner} onClose={() => router.back()} />;
  }
  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {!error ? <ActivityIndicator color="white" /> : <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'black', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  error: { color: 'white', fontSize: 15, textAlign: 'center' },
});
