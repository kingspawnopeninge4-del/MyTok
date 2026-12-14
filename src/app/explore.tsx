import { MaterialCommunityIcons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ComponentRef, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PostViewer, { PostRow } from '@/components/post-viewer';
import VideoViewer, {
  ViewerOwner,
  ViewerVideo,
} from '@/components/video-viewer';
import { formatCount } from '@/lib/format';
import { openProfile } from '@/lib/profile-modal';
import { supabase } from '@/lib/supabase';

type Chip = 'all' | 'videos' | 'accounts' | 'posts';
type Account = {
  id: string;
  username: string;
  bio: string;
  avatar_url: string | null;
};
type VideoResult = {
  video: ViewerVideo;
  owner: ViewerOwner;
  thumbnail_url: string | null;
  created_at: string;
};
type PostResult = { post: PostRow; owner: ViewerOwner };
type Suggestion = {
  key: string;
  kind: 'account' | 'video' | 'tag';
  label: string;
  query: string;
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
type RawPost = {
  id: string;
  user_id: string;
  title: string;
  description: string;
  hashtags: string[];
  image_urls: string[];
  created_at: string;
};
type Row =
  | { type: 'title'; key: string; text: string }
  | { type: 'account'; key: string; account: Account }
  | { type: 'video'; key: string; result: VideoResult }
  | { type: 'post'; key: string; result: PostResult };

const HISTORY_KEY = 'mytok_search_history';
const VIDEO_FIELDS =
  'id,user_id,url,caption,title,description,hashtags,views,shares,keep_original,thumbnail_url,created_at,sound_start,sound_length,sounds(title,url)';
const CHIPS: { key: Chip; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'videos', label: 'Videos' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'posts', label: 'Posts' },
];

// Removes characters that would break the search request
function clean(text: string): string {
  return text.replace(/[,()%*"'\\:;&|]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tagOf(text: string): string {
  return text.replace(/^#+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '');
}

function timeAgo(iso: string): string {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  );
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
  const months = Math.floor(days / 30);
  if (months < 12) return months + (months === 1 ? ' month ago' : ' months ago');
  const years = Math.floor(months / 12);
  return years + (years === 1 ? ' year ago' : ' years ago');
}

async function loadSuggestions(raw: string): Promise<Suggestion[]> {
  const isTag = raw.trim().startsWith('#');
  const q = clean(raw.replace(/^[@#]+/, ''));
  if (!q) return [];
  const tag = tagOf(q);
  const name = q.replace(/\s+/g, '');
  const out: Suggestion[] = [];
  try {
    if (!isTag && name) {
      const { data } = await supabase
        .from('profiles')
        .select('username')
        .ilike('username', `${name}%`)
        .order('username')
        .limit(3);
      ((data ?? []) as { username: string }[]).forEach((r) =>
        out.push({
          key: 'a-' + r.username,
          kind: 'account',
          label: '@' + r.username,
          query: r.username,
        })
      );
    }
    const base = supabase
      .from('videos')
      .select('title,hashtags')
      .order('views', { ascending: false })
      .limit(8);
    const { data: vids } = isTag
      ? await base.contains('hashtags', [tag])
      : await base.or(
          `title.ilike.*${q}*` + (tag ? `,hashtags.cs.{${tag}}` : '')
        );
    const rows = (vids ?? []) as { title: string; hashtags: string[] }[];
    const seen = new Set<string>();
    rows.forEach((r) => {
      const title = (r.title ?? '').trim();
      if (title && !seen.has(title.toLowerCase())) {
        seen.add(title.toLowerCase());
        out.push({ key: 'v-' + title, kind: 'video', label: title, query: title });
      }
    });
    if (tag && rows.some((r) => (r.hashtags ?? []).includes(tag))) {
      out.unshift({ key: 't-' + tag, kind: 'tag', label: '#' + tag, query: '#' + tag });
    }
  } catch {
    // suggestions are optional
  }
  return out.slice(0, 8);
}

async function runSearch(raw: string): Promise<{
  accounts: Account[];
  videos: VideoResult[];
  posts: PostResult[];
}> {
  const isTag = raw.trim().startsWith('#');
  const q = clean(raw.replace(/^[@#]+/, ''));
  if (!q) return { accounts: [], videos: [], posts: [] };
  const tag = tagOf(q);
  const name = q.replace(/\s+/g, '');

  const accountsQuery =
    !isTag && name
      ? supabase
          .from('profiles')
          .select('id,username,bio,avatar_url')
          .ilike('username', `%${name}%`)
          .order('username')
          .limit(20)
      : null;

  const videoBase = supabase
    .from('videos')
    .select(VIDEO_FIELDS)
    .order('views', { ascending: false })
    .limit(30);
  const videosQuery = isTag
    ? videoBase.contains('hashtags', [tag])
    : videoBase.or(
        `title.ilike.*${q}*,caption.ilike.*${q}*,description.ilike.*${q}*` +
          (tag ? `,hashtags.cs.{${tag}}` : '')
      );

  const postBase = supabase
    .from('posts')
    .select('id,user_id,title,description,hashtags,image_urls,created_at')
    .order('created_at', { ascending: false })
    .limit(20);
  const postsQuery = isTag
    ? postBase.contains('hashtags', [tag])
    : postBase.or(
        `title.ilike.*${q}*,description.ilike.*${q}*` +
          (tag ? `,hashtags.cs.{${tag}}` : '')
      );

  const [a, v, p] = await Promise.all([
    accountsQuery ?? Promise.resolve({ data: [], error: null }),
    videosQuery,
    postsQuery,
  ]);
  if (a.error) throw new Error(a.error.message);
  if (v.error) throw new Error(v.error.message);
  if (p.error) throw new Error(p.error.message);

  const rawVideos = (v.data ?? []) as unknown as RawVideo[];
  const rawPosts = (p.data ?? []) as unknown as RawPost[];
  const ownerIds = [
    ...new Set([
      ...rawVideos.map((r) => r.user_id),
      ...rawPosts.map((r) => r.user_id),
    ]),
  ];
  const owners = new Map<string, { username: string; avatar_url: string | null }>();
  if (ownerIds.length > 0) {
    const { data: people } = await supabase
      .from('profiles')
      .select('id,username,avatar_url')
      .in('id', ownerIds);
    (
      (people ?? []) as {
        id: string;
        username: string;
        avatar_url: string | null;
      }[]
    ).forEach((person) => owners.set(person.id, person));
  }
  const ownerOf = (id: string): ViewerOwner => {
    const person = owners.get(id);
    return {
      id,
      username: person ? person.username : 'user',
      avatar_url: person ? person.avatar_url : null,
    };
  };

  return {
    accounts: (a.data ?? []) as Account[],
    videos: rawVideos.map((row) => {
      const sound = Array.isArray(row.sounds) ? row.sounds[0] : row.sounds;
      return {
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
        owner: ownerOf(row.user_id),
        thumbnail_url: row.thumbnail_url,
        created_at: row.created_at,
      };
    }),
    posts: rawPosts.map((row) => ({
      post: {
        id: row.id,
        title: row.title ?? '',
        description: row.description ?? '',
        hashtags: row.hashtags ?? [],
        image_urls: row.image_urls ?? [],
        created_at: row.created_at,
      },
      owner: ownerOf(row.user_id),
    })),
  };
}

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [chip, setChip] = useState<Chip>('all');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [videos, setVideos] = useState<VideoResult[]>([]);
  const [posts, setPosts] = useState<PostResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [openVideo, setOpenVideo] = useState<VideoResult | null>(null);
  const [openPost, setOpenPost] = useState<PostResult | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(HISTORY_KEY)
      .then((value) => {
        if (value) {
          const parsed: unknown = JSON.parse(value);
          if (Array.isArray(parsed)) {
            setHistory(parsed.filter((x): x is string => typeof x === 'string'));
          }
        }
      })
      .catch(() => {});
  }, []);

  const saveHistory = (next: string[]) => {
    setHistory(next);
    AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(next)).catch(() => {});
  };

  const submit = (term: string) => {
    const text = term.trim();
    if (!text) return;
    Keyboard.dismiss();
    setQuery(text);
    setChip('all');
    setSubmitted(text);
    saveHistory(
      [text, ...history.filter((h) => h.toLowerCase() !== text.toLowerCase())].slice(
        0,
        10
      )
    );
  };

  const goHome = () => {
    Keyboard.dismiss();
    inputRef.current?.blur();
    setQuery('');
    setSubmitted(null);
    setSuggestions([]);
  };

  // Suggestions while typing
  useEffect(() => {
    if (submitted !== null || !query.trim()) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      loadSuggestions(query).then((list) => {
        if (!cancelled) setSuggestions(list);
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, submitted]);

  // Results after pressing search
  useEffect(() => {
    if (submitted === null) return;
    let cancelled = false;
    setLoading(true);
    setErrorText('');
    runSearch(submitted)
      .then((res) => {
        if (cancelled) return;
        setAccounts(res.accounts);
        setVideos(res.videos);
        setPosts(res.posts);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setErrorText(e instanceof Error ? e.message : 'Search failed.');
        setAccounts([]);
        setVideos([]);
        setPosts([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [submitted]);

  const rows: Row[] = [];
  if (submitted !== null) {
    const all = chip === 'all';
    if ((all || chip === 'accounts') && accounts.length > 0) {
      if (all) rows.push({ type: 'title', key: 'title-accounts', text: 'Accounts' });
      (all ? accounts.slice(0, 3) : accounts).forEach((account) =>
        rows.push({ type: 'account', key: 'a-' + account.id, account })
      );
    }
    if ((all || chip === 'videos') && videos.length > 0) {
      if (all) rows.push({ type: 'title', key: 'title-videos', text: 'Videos' });
      (all ? videos.slice(0, 10) : videos).forEach((result) =>
        rows.push({ type: 'video', key: 'v-' + result.video.id, result })
      );
    }
    if ((all || chip === 'posts') && posts.length > 0) {
      if (all) rows.push({ type: 'title', key: 'title-posts', text: 'Posts' });
      (all ? posts.slice(0, 5) : posts).forEach((result) =>
        rows.push({ type: 'post', key: 'p-' + result.post.id, result })
      );
    }
  }

  const renderRow = ({ item }: { item: Row }) => {
    if (item.type === 'title') {
      return <Text style={styles.sectionTitle}>{item.text}</Text>;
    }
    if (item.type === 'account') {
      const a = item.account;
      return (
        <Pressable style={styles.accountRow} onPress={() => openProfile(a.id)}>
          {a.avatar_url ? (
            <Image source={{ uri: a.avatar_url }} style={styles.accountAvatar} />
          ) : (
            <View style={[styles.accountAvatar, styles.avatarEmpty]}>
              <Text style={styles.avatarLetter}>
                {a.username.charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
          <View style={styles.flex}>
            <Text style={styles.accountName}>@{a.username}</Text>
            {a.bio ? (
              <Text style={styles.meta} numberOfLines={1}>
                {a.bio}
              </Text>
            ) : null}
          </View>
        </Pressable>
      );
    }
    if (item.type === 'video') {
      const r = item.result;
      return (
        <Pressable style={styles.videoRow} onPress={() => setOpenVideo(r)}>
          {r.thumbnail_url ? (
            <Image source={{ uri: r.thumbnail_url }} style={styles.videoThumb} />
          ) : (
            <View style={[styles.videoThumb, styles.thumbEmpty]}>
              <MaterialCommunityIcons name="play" size={30} color="white" />
            </View>
          )}
          <View style={styles.flex}>
            <Text style={styles.videoTitle} numberOfLines={2}>
              {r.video.title || r.video.caption || 'Untitled video'}
            </Text>
            <Text style={styles.meta}>
              {formatCount(r.video.views)} views · {timeAgo(r.created_at)}
            </Text>
            <Pressable onPress={() => openProfile(r.owner.id)} hitSlop={6}>
              <Text style={styles.owner}>@{r.owner.username}</Text>
            </Pressable>
            {r.video.hashtags.length > 0 ? (
              <Text style={styles.tags} numberOfLines={1}>
                {r.video.hashtags.map((t) => '#' + t).join(' ')}
              </Text>
            ) : null}
          </View>
        </Pressable>
      );
    }
    const pr = item.result;
    return (
      <Pressable style={styles.videoRow} onPress={() => setOpenPost(pr)}>
        {pr.post.image_urls[0] ? (
          <Image source={{ uri: pr.post.image_urls[0] }} style={styles.videoThumb} />
        ) : (
          <View style={[styles.videoThumb, styles.thumbEmpty]}>
            <MaterialCommunityIcons name="image" size={30} color="white" />
          </View>
        )}
        <View style={styles.flex}>
          <Text style={styles.videoTitle} numberOfLines={2}>
            {pr.post.title || 'Untitled post'}
          </Text>
          <Text style={styles.meta}>
            {pr.post.image_urls.length} photo
            {pr.post.image_urls.length === 1 ? '' : 's'} · {timeAgo(pr.post.created_at)}
          </Text>
          <Pressable onPress={() => openProfile(pr.owner.id)} hitSlop={6}>
            <Text style={styles.owner}>@{pr.owner.username}</Text>
          </Pressable>
        </View>
      </Pressable>
    );
  };

  const showBack = focused || submitted !== null;

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        {showBack ? (
          <Pressable onPress={goHome} hitSlop={10} style={styles.backBtn}>
            <MaterialCommunityIcons name="arrow-left" size={26} color="white" />
          </Pressable>
        ) : null}
        <View style={styles.searchBox}>
          <MaterialCommunityIcons name="magnify" size={22} color="#9a9a9f" />
          <TextInput
            ref={inputRef}
            style={styles.input}
            value={query}
            onChangeText={(text) => {
              setQuery(text);
              setSubmitted(null);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => submit(query)}
            placeholder="Search MyTok"
            placeholderTextColor="#85858a"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => {
                setQuery('');
                setSubmitted(null);
                inputRef.current?.focus();
              }}
              hitSlop={10}
            >
              <MaterialCommunityIcons name="close-circle" size={20} color="#9a9a9f" />
            </Pressable>
          ) : null}
        </View>
      </View>

      {submitted !== null ? (
        <>
          <View style={styles.chipsWrap}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
            >
              {CHIPS.map((c) => (
                <Pressable
                  key={c.key}
                  onPress={() => setChip(c.key)}
                  style={[styles.chip, chip === c.key && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, chip === c.key && styles.chipTextActive]}
                  >
                    {c.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          {loading ? (
            <ActivityIndicator color="white" style={styles.loader} />
          ) : (
            <FlatList
              data={rows}
              keyExtractor={(row) => row.key}
              renderItem={renderRow}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={rows.length === 0 ? styles.emptyList : undefined}
              ListEmptyComponent={
                <View style={styles.empty}>
                  <MaterialCommunityIcons
                    name={errorText ? 'alert-circle-outline' : 'magnify'}
                    size={54}
                    color="#666"
                  />
                  <Text style={styles.emptyTitle}>
                    {errorText ? 'Search failed' : `No results for "${submitted}"`}
                  </Text>
                  <Text style={styles.emptySub}>
                    {errorText
                      ? errorText
                      : 'Try different words, a username or a #hashtag.'}
                  </Text>
                </View>
              }
            />
          )}
        </>
      ) : query.trim() ? (
        <FlatList
          data={suggestions}
          keyExtractor={(s) => s.key}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <Pressable style={styles.suggestionRow} onPress={() => submit(query)}>
              <MaterialCommunityIcons name="magnify" size={22} color="#9a9a9f" />
              <Text style={styles.suggestionText} numberOfLines={1}>
                Search for "{query.trim()}"
              </Text>
            </Pressable>
          }
          renderItem={({ item }) => (
            <Pressable style={styles.suggestionRow} onPress={() => submit(item.query)}>
              <MaterialCommunityIcons
                name={
                  item.kind === 'account'
                    ? 'account-outline'
                    : item.kind === 'tag'
                      ? 'pound'
                      : 'magnify'
                }
                size={22}
                color="#9a9a9f"
              />
              <Text style={styles.suggestionText} numberOfLines={1}>
                {item.label}
              </Text>
              <Pressable
                onPress={() => setQuery(item.query)}
                hitSlop={10}
                style={styles.fillBtn}
              >
                <MaterialCommunityIcons
                  name="arrow-top-left"
                  size={22}
                  color="#9a9a9f"
                />
              </Pressable>
            </Pressable>
          )}
        />
      ) : history.length > 0 ? (
        <FlatList
          data={history}
          keyExtractor={(h) => h}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <View style={styles.historyHeader}>
              <Text style={styles.historyTitle}>Recent searches</Text>
              <Pressable onPress={() => saveHistory([])} hitSlop={10}>
                <Text style={styles.clearText}>Clear all</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable style={styles.suggestionRow} onPress={() => submit(item)}>
              <MaterialCommunityIcons name="history" size={22} color="#9a9a9f" />
              <Text style={styles.suggestionText} numberOfLines={1}>
                {item}
              </Text>
              <Pressable
                onPress={() => saveHistory(history.filter((h) => h !== item))}
                hitSlop={10}
                style={styles.fillBtn}
              >
                <MaterialCommunityIcons name="close" size={20} color="#9a9a9f" />
              </Pressable>
            </Pressable>
          )}
        />
      ) : (
        <View style={styles.empty}>
          <MaterialCommunityIcons name="magnify" size={56} color="#666" />
          <Text style={styles.emptyTitle}>Search MyTok</Text>
          <Text style={styles.emptySub}>
            Find videos, creators, photo posts and #hashtags.
          </Text>
        </View>
      )}

      <Modal
        visible={openVideo !== null}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setOpenVideo(null)}
      >
        {openVideo ? (
          <VideoViewer
            video={openVideo.video}
            owner={openVideo.owner}
            onClose={() => setOpenVideo(null)}
          />
        ) : null}
      </Modal>

      <Modal
        visible={openPost !== null}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setOpenPost(null)}
      >
        {openPost ? (
          <PostViewer
            post={openPost.post}
            username={openPost.owner.username}
            onClose={() => setOpenPost(null)}
          />
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: 'black' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  backBtn: { padding: 4 },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    backgroundColor: '#1c1c1e',
    gap: 8,
  },
  input: { flex: 1, color: 'white', fontSize: 16, height: 44 },
  chipsWrap: { height: 52, justifyContent: 'center' },
  chips: { paddingHorizontal: 12, gap: 8, alignItems: 'center' },
  chip: {
    paddingHorizontal: 16,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#272729',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: 'white' },
  chipText: { color: '#e5e5e7', fontSize: 14, fontWeight: '600' },
  chipTextActive: { color: 'black' },
  loader: { marginTop: 40 },
  sectionTitle: {
    color: 'white',
    fontSize: 17,
    fontWeight: 'bold',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 14,
  },
  accountAvatar: { width: 56, height: 56, borderRadius: 28 },
  avatarEmpty: {
    backgroundColor: '#ff2d55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { color: 'white', fontSize: 22, fontWeight: 'bold' },
  accountName: { color: 'white', fontSize: 16, fontWeight: '700' },
  videoRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  videoThumb: {
    width: 96,
    height: 128,
    borderRadius: 10,
    backgroundColor: '#29292d',
  },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  videoTitle: { color: 'white', fontSize: 15, fontWeight: '600', lineHeight: 20 },
  meta: { color: '#a0a0a6', fontSize: 12, marginTop: 4 },
  owner: { color: '#c9c9ce', fontSize: 12, marginTop: 4, fontWeight: '600' },
  tags: { color: '#78b8ff', fontSize: 12, marginTop: 4 },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 16,
  },
  suggestionText: { flex: 1, color: 'white', fontSize: 16 },
  fillBtn: { paddingLeft: 8 },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
  },
  historyTitle: { color: 'white', fontSize: 16, fontWeight: 'bold' },
  clearText: { color: '#3ea6ff', fontSize: 14, fontWeight: '600' },
  emptyList: { flexGrow: 1 },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingBottom: 80,
  },
  emptyTitle: {
    color: 'white',
    fontSize: 18,
    fontWeight: 'bold',
    marginTop: 12,
    textAlign: 'center',
  },
  emptySub: {
    color: '#888',
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 21,
  },
});