import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import VideoViewer, { ViewerOwner, ViewerVideo } from '@/components/video-viewer';
import { useAuth } from '@/lib/auth';
import { formatCount } from '@/lib/format';
import { supabase } from '@/lib/supabase';

type Creator = {
  id: string;
  username: string;
  bio: string;
  avatar_url: string | null;
};

type ProfileVideo = ViewerVideo & {
  thumbnail_url: string | null;
  created_at: string;
  owner: ViewerOwner;
};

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
  thumbnail_url: string | null;
  created_at: string;
  sound_start: number;
  sound_length: number;
  sounds:
    | { title: string; url: string }
    | { title: string; url: string }[]
    | null;
};

type CollectionTab = 'videos' | 'reposts';
type VideoSort = 'latest' | 'popular';

function mapVideo(
  row: RawVideo,
  profiles: Map<string, { username: string; avatar_url: string | null }>
): ProfileVideo {
  const sound = Array.isArray(row.sounds)
    ? row.sounds[0]
    : row.sounds;

  const profile = profiles.get(row.user_id);

  return {
    id: row.id,
    url: row.url,
    caption: row.caption ?? '',
    title: row.title ?? '',
    description: row.description ?? '',
    hashtags: row.hashtags ?? [],
    views: row.views ?? 0,
    shares: row.shares ?? 0,
    keep_original: row.keep_original,
    thumbnail_url: row.thumbnail_url,
    created_at: row.created_at,
    sound: sound
      ? {
          title: sound.title,
          url: sound.url,
          start: row.sound_start,
          length: row.sound_length,
        }
      : null,
    owner: {
      id: row.user_id,
      username: profile?.username ?? 'user',
      avatar_url: profile?.avatar_url ?? null,
    },
  };
}

export function UserProfile({
  userId: id,
  onBack,
}: {
  userId: string;
  onBack: () => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  // Close this profile first, then open the chat
  const openChatThen = (target: {
    pathname: '/messages';
    params: { userId: string };
  }) => {
    onBack();
    router.navigate(target);
  };
  const { height, width } = useWindowDimensions();
  const { session } = useAuth();

  const myId = session?.user.id ?? null;

  const [creator, setCreator] = useState<Creator | null>(null);
  const [videos, setVideos] = useState<ProfileVideo[]>([]);
  const [reposts, setReposts] = useState<ProfileVideo[]>([]);

  const [tab, setTab] = useState<CollectionTab>('videos');
  const [sort, setSort] = useState<VideoSort>('latest');

  const [followers, setFollowers] = useState(0);
  const [following, setFollowing] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);

  const [opened, setOpened] = useState(false);
  const [openedIndex, setOpenedIndex] = useState(0);
  const [activeVideoIndex, setActiveVideoIndex] = useState(0);

  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!id) return;

    setLoading(true);

    try {
      const [p, f, own, repostRows] = await Promise.all([
        supabase
          .from('profiles')
          .select('id,username,bio,avatar_url')
          .eq('id', id)
          .maybeSingle(),

        supabase
          .from('follows')
          .select('*', { count: 'exact', head: true })
          .eq('following_id', id),

        supabase
          .from('videos')
          .select(
            'id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,thumbnail_url,created_at,sound_start,sound_length,sounds(title,url)'
          )
          .eq('user_id', id)
          .order('created_at', { ascending: false })
          .limit(100),

        supabase
          .from('video_reposts')
          .select('video_id')
          .eq('user_id', id)
          .limit(100),
      ]);

      if (p.error) throw p.error;
      if (!p.data) throw new Error('This account could not be found.');
      if (own.error) throw own.error;
      if (repostRows.error) throw repostRows.error;

      const creatorData = p.data as Creator;

      setCreator(creatorData);
      setFollowers(f.count ?? 0);

      const ownRows = (own.data ?? []) as unknown as RawVideo[];

      const repostIds = (repostRows.data ?? []).map(
        (row: { video_id: string }) => row.video_id
      );

      let repostRawRows: RawVideo[] = [];

      if (repostIds.length) {
        const { data: repostVideos, error: repostError } =
          await supabase
            .from('videos')
            .select(
              'id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,thumbnail_url,created_at,sound_start,sound_length,sounds(title,url)'
            )
            .in('id', repostIds);

        if (repostError) throw repostError;

        repostRawRows = (repostVideos ?? []) as unknown as RawVideo[];
      }

      const allRows = [...ownRows, ...repostRawRows];

      const ownerIds = [
        ...new Set(allRows.map((row) => row.user_id)),
      ];

      const { data: ownerProfiles, error: ownerError } =
        ownerIds.length
          ? await supabase
              .from('profiles')
              .select('id,username,avatar_url')
              .in('id', ownerIds)
          : { data: [], error: null };

      if (ownerError) throw ownerError;

      const profilesById = new Map<
        string,
        { username: string; avatar_url: string | null }
      >();

      (ownerProfiles ?? []).forEach(
        (profile: {
          id: string;
          username: string;
          avatar_url: string | null;
        }) => {
          profilesById.set(profile.id, profile);
        }
      );

      profilesById.set(creatorData.id, creatorData);

      setVideos(
        ownRows.map((row) => mapVideo(row, profilesById))
      );

      const byId = new Map<string, ProfileVideo>();

      repostRawRows.forEach((row) => {
        byId.set(row.id, mapVideo(row, profilesById));
      });

      setReposts(
        repostIds
          .map((videoId) => byId.get(videoId))
          .filter(Boolean) as ProfileVideo[]
      );

      if (myId && myId !== id) {
        const follow = await supabase
          .from('follows')
          .select('follower_id')
          .eq('follower_id', myId)
          .eq('following_id', id)
          .maybeSingle();

        setFollowing(Boolean(follow.data));
      } else {
        setFollowing(false);
      }

      setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load this profile.');
    } finally {
      setLoading(false);
    }
  }, [id, myId]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleFollow = async () => {
    if (!myId) {
      Alert.alert(
        'Log in to follow',
        'Create an account or log in first.'
      );
      return;
    }

    if (myId === id || busy) return;

    const next = !following;

    setFollowing(next);
    setFollowers((count) => count + (next ? 1 : -1));
    setBusy(true);

    const result = next
      ? await supabase.from('follows').insert({
          follower_id: myId,
          following_id: id,
        })
      : await supabase
          .from('follows')
          .delete()
          .eq('follower_id', myId)
          .eq('following_id', id);

    setBusy(false);

    if (result.error) {
      setFollowing(!next);
      setFollowers((count) => count + (next ? -1 : 1));

      Alert.alert(
        'Could not update follow',
        result.error.message
      );
    }
  };

  const activeList = useMemo(() => {
    if (tab === 'reposts') return reposts;

    const sorted = [...videos];

    if (sort === 'popular') {
      sorted.sort((a, b) => {
        const viewDifference = (b.views ?? 0) - (a.views ?? 0);

        if (viewDifference !== 0) return viewDifference;

        return (
          new Date(b.created_at).getTime() -
          new Date(a.created_at).getTime()
        );
      });
    } else {
      sorted.sort(
        (a, b) =>
          new Date(b.created_at).getTime() -
          new Date(a.created_at).getTime()
      );
    }

    return sorted;
  }, [tab, videos, reposts, sort]);

  const openVideo = (video: ProfileVideo) => {
    const index = activeList.findIndex(
      (item) => item.id === video.id
    );

    setOpenedIndex(Math.max(0, index));
    setActiveVideoIndex(Math.max(0, index));
    setOpened(true);
  };

  const closeVideo = () => {
    setOpened(false);
    setActiveVideoIndex(openedIndex);
  };

  const onViewerChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { index?: number | null }[];
    }) => {
      const first = viewableItems[0];

      if (
        first?.index !== null &&
        first?.index !== undefined
      ) {
        setActiveVideoIndex(first.index);
      }
    },
    []
  );

  const viewerConfig = useMemo(
    () => ({
      itemVisiblePercentThreshold: 70,
    }),
    []
  );

  const viewerLayout = useCallback(
    (_: unknown, index: number) => ({
      length: height,
      offset: height * index,
      index,
    }),
    [height]
  );

  if (loading && !creator) {
    return (
      <View
        style={[
          styles.root,
          styles.center,
          { paddingTop: insets.top },
        ]}
      >
        <ActivityIndicator color="white" />
      </View>
    );
  }

  if (!creator) {
    return (
      <View
        style={[
          styles.root,
          styles.center,
          { paddingTop: insets.top },
        ]}
      >
        <Text style={styles.error}>
          {error || 'Account not found.'}
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.root,
        { paddingTop: insets.top },
      ]}
    >
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          style={styles.back}
          hitSlop={10}
        >
          <MaterialCommunityIcons
            name="arrow-left"
            size={26}
            color="white"
          />
        </Pressable>

        <Text style={styles.headerTitle}>
          @{creator.username}
        </Text>

        <Pressable
          onPress={() =>
            router.push({
              pathname: '/messages',
              params: { userId: creator.id },
            })
          }
          style={styles.messageIcon}
          hitSlop={10}
        >
          <MaterialCommunityIcons
            name="message-outline"
            size={23}
            color="white"
          />
        </Pressable>
      </View>

      <FlatList
        data={activeList}
        keyExtractor={(item) => item.id}
        numColumns={3}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor="white"
          />
        }
        ListHeaderComponent={
          <View style={styles.profileHeader}>
            {creator.avatar_url ? (
              <Image
                source={{ uri: creator.avatar_url }}
                style={styles.avatar}
              />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarLetter}>
                  {creator.username.charAt(0).toUpperCase()}
                </Text>
              </View>
            )}

            <Text style={styles.username}>
              @{creator.username}
            </Text>

            <Text style={styles.bio}>
              {creator.bio || 'No bio yet.'}
            </Text>

            <View style={styles.stats}>
              <View style={styles.stat}>
                <Text style={styles.statValue}>
                  {formatCount(followers)}
                </Text>
                <Text style={styles.statLabel}>Followers</Text>
              </View>

              <View style={styles.stat}>
                <Text style={styles.statValue}>
                  {videos.length}
                </Text>
                <Text style={styles.statLabel}>Videos</Text>
              </View>

              <View style={styles.stat}>
                <Text style={styles.statValue}>
                  {reposts.length}
                </Text>
                <Text style={styles.statLabel}>Reposts</Text>
              </View>
            </View>

            {myId !== id ? (
              <View style={styles.actions}>
                <Pressable
                  style={[
                    styles.followButton,
                    following && styles.followingButton,
                  ]}
                  onPress={toggleFollow}
                  disabled={busy}
                >
                  <Text style={styles.followText}>
                    {following ? 'Following' : 'Follow'}
                  </Text>
                </Pressable>

                <Pressable
                  style={styles.dmButton}
                  onPress={() =>
                    router.push({
                      pathname: '/messages',
                      params: { userId: creator.id },
                    })
                  }
                >
                  <MaterialCommunityIcons
                    name="message-outline"
                    color="white"
                    size={18}
                  />
                  <Text style={styles.followText}>Message</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.tabs}>
              <Pressable
                onPress={() => setTab('videos')}
                style={[
                  styles.tab,
                  tab === 'videos' && styles.tabActive,
                ]}
              >
                <MaterialCommunityIcons
                  name="video-outline"
                  size={20}
                  color={tab === 'videos' ? 'white' : '#777'}
                />
                <Text
                  style={[
                    styles.tabText,
                    tab === 'videos' && styles.tabTextActive,
                  ]}
                >
                  Videos
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setTab('reposts')}
                style={[
                  styles.tab,
                  tab === 'reposts' && styles.tabActive,
                ]}
              >
                <MaterialCommunityIcons
                  name="repeat"
                  size={20}
                  color={tab === 'reposts' ? 'white' : '#777'}
                />
                <Text
                  style={[
                    styles.tabText,
                    tab === 'reposts' && styles.tabTextActive,
                  ]}
                >
                  Reposts
                </Text>
              </Pressable>
            </View>

            {tab === 'videos' ? (
              <View style={styles.sortRow}>
                <Pressable
                  onPress={() => setSort('latest')}
                  style={[
                    styles.sortButton,
                    sort === 'latest' && styles.sortButtonActive,
                  ]}
                >
                  <MaterialCommunityIcons
                    name="clock-outline"
                    size={16}
                    color={sort === 'latest' ? 'white' : '#888'}
                  />
                  <Text
                    style={[
                      styles.sortText,
                      sort === 'latest' && styles.sortTextActive,
                    ]}
                  >
                    Latest
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => setSort('popular')}
                  style={[
                    styles.sortButton,
                    sort === 'popular' && styles.sortButtonActive,
                  ]}
                >
                  <MaterialCommunityIcons
                    name="trending-up"
                    size={16}
                    color={sort === 'popular' ? 'white' : '#888'}
                  />
                  <Text
                    style={[
                      styles.sortText,
                      sort === 'popular' && styles.sortTextActive,
                    ]}
                  >
                    Most popular
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <MaterialCommunityIcons
              name={tab === 'videos' ? 'video-outline' : 'repeat'}
              size={40}
              color="#666"
            />
            <Text style={styles.emptyTitle}>
              {tab === 'videos'
                ? 'No public videos yet'
                : 'No reposts yet'}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            style={styles.tile}
            onPress={() => openVideo(item)}
          >
            {item.thumbnail_url ? (
              <Image
                source={{ uri: item.thumbnail_url }}
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <View style={styles.tileFallback}>
                <MaterialCommunityIcons
                  name="play"
                  size={28}
                  color="white"
                />
                <Text
                  numberOfLines={2}
                  style={styles.tileCaption}
                >
                  {item.title || item.caption || 'MyTok video'}
                </Text>
              </View>
            )}

            <View style={styles.views}>
              <MaterialCommunityIcons
                name="play"
                size={13}
                color="white"
              />
              <Text style={styles.viewsText}>
                {formatCount(item.views)}
              </Text>
            </View>
          </Pressable>
        )}
      />

      <Modal
        visible={opened}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeVideo}
      >
        <View style={styles.viewerRoot}>
          <FlatList
            key={`${tab}-${sort}`}
            data={activeList}
            keyExtractor={(item) => item.id}
            pagingEnabled
            snapToInterval={height}
            snapToAlignment="start"
            decelerationRate="fast"
            disableIntervalMomentum
            showsVerticalScrollIndicator={false}
            bounces={false}
            initialScrollIndex={openedIndex}
            getItemLayout={viewerLayout}
            onViewableItemsChanged={onViewerChanged}
            viewabilityConfig={viewerConfig}
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
            removeClippedSubviews={false}
            renderItem={({ item, index }) => (
              <View style={{ height, width }}>
                <VideoViewer
                  video={item}
                  owner={item.owner}
                  isActive={index === activeVideoIndex}
                  onClose={closeVideo}
                />
              </View>
            )}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'black',
  },

  viewerRoot: {
    flex: 1,
    backgroundColor: 'black',
  },

  center: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },

  header: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },

  back: {
    position: 'absolute',
    left: 14,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },

  messageIcon: {
    position: 'absolute',
    right: 16,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },

  headerTitle: {
    color: 'white',
    fontSize: 17,
    fontWeight: 'bold',
  },

  profileHeader: {
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 18,
  },

  avatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
  },

  avatarFallback: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ff2d55',
  },

  avatarLetter: {
    color: 'white',
    fontSize: 34,
    fontWeight: 'bold',
  },

  username: {
    color: 'white',
    fontSize: 18,
    fontWeight: 'bold',
    marginTop: 10,
  },

  bio: {
    color: '#aaa',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 7,
    maxWidth: 300,
    lineHeight: 19,
  },

  stats: {
    flexDirection: 'row',
    gap: 36,
    marginTop: 18,
  },

  stat: {
    alignItems: 'center',
  },

  statValue: {
    color: 'white',
    fontSize: 17,
    fontWeight: 'bold',
  },

  statLabel: {
    color: '#888',
    fontSize: 12,
    marginTop: 3,
  },

  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },

  followButton: {
    minWidth: 124,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ff2d55',
    paddingHorizontal: 18,
  },

  followingButton: {
    backgroundColor: '#333',
  },

  dmButton: {
    minWidth: 116,
    height: 40,
    borderRadius: 8,
    backgroundColor: '#29292d',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },

  followText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '700',
  },

  tabs: {
    flexDirection: 'row',
    width: '100%',
    marginTop: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: '#333',
  },

  tab: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 13,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },

  tabActive: {
    borderBottomColor: '#ff2d55',
  },

  tabText: {
    color: '#777',
    fontSize: 13,
    fontWeight: '600',
  },

  tabTextActive: {
    color: 'white',
  },

  sortRow: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    gap: 9,
    marginTop: 12,
    marginBottom: 12,
  },

  sortButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#202020',
    borderWidth: 1,
    borderColor: '#333',
  },

  sortButtonActive: {
    backgroundColor: '#303030',
    borderColor: '#ff2d55',
  },

  sortText: {
    color: '#888',
    fontSize: 12,
    fontWeight: '600',
  },

  sortTextActive: {
    color: 'white',
  },

  tile: {
    width: '33.3333%',
    aspectRatio: 9 / 16,
    backgroundColor: '#222',
    borderWidth: 1,
    borderColor: 'black',
    overflow: 'hidden',
  },

  tileFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },

  tileCaption: {
    color: '#ddd',
    fontSize: 10,
    textAlign: 'center',
    marginTop: 5,
  },

  views: {
    position: 'absolute',
    bottom: 5,
    left: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },

  viewsText: {
    color: 'white',
    fontSize: 11,
    fontWeight: 'bold',
    textShadowColor: 'black',
    textShadowRadius: 3,
  },

  empty: {
    width: '100%',
    alignItems: 'center',
    paddingTop: 36,
  },

  emptyTitle: {
    color: '#888',
    fontSize: 14,
    marginTop: 9,
  },

  error: {
    color: '#ff8585',
    textAlign: 'center',
  },
});
export default function UserRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const userId = Array.isArray(id) ? id[0] : id;
  return <UserProfile userId={userId ?? ''} onBack={() => router.back()} />;
}