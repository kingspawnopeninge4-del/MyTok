import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/lib/auth';
import { formatCount } from '@/lib/format';
import { supabase } from '@/lib/supabase';

type Account = {
  id: string;
  username: string;
  bio: string;
  avatar_url: string | null;
};
type DirectMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
};
type Conversation = {
  account: Account;
  latest: DirectMessage;
  unread: number;
};
type ViewMode = 'list' | 'picker' | 'chat';

function Avatar({ account, size = 52 }: { account: Account; size?: number }) {
  const box = { width: size, height: size, borderRadius: size / 2 } as const;
  if (account.avatar_url) {
    return <Image source={{ uri: account.avatar_url }} style={box} />;
  }
  return (
    <View style={[styles.avatar, box]}>
      <Text style={[styles.avatarLetter, { fontSize: size * 0.42 }]}>
        {account.username.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

function UserPicker({
  myId,
  onPick,
}: {
  myId: string;
  onPick: (account: Account) => void;
}) {
  const [query, setQuery] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const safeQuery = query.trim().replace(/[%_,()\\]/g, '');
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        let request = supabase
          .from('profiles')
          .select('id,username,bio,avatar_url')
          .neq('id', myId)
          .order('username')
          .limit(30);
        if (safeQuery) request = request.ilike('username', `%${safeQuery}%`);
        const { data, error } = await request;
        if (cancelled) return;
        setFailed(Boolean(error));
        setAccounts((data ?? []) as Account[]);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, myId]);

  return (
    <View style={styles.flex}>
      <View style={styles.searchBox}>
        <MaterialCommunityIcons name="magnify" size={21} color="#888" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search MyTok users"
          placeholderTextColor="#777"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.searchInput}
        />
      </View>
      {loading ? <ActivityIndicator color="white" style={styles.loader} /> : null}
      <FlatList
        data={accounts}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          !loading ? (
            <Text style={styles.emptyText}>
              {failed ? 'Could not search users. Try again.' : 'No users found.'}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <Pressable style={styles.conversationRow} onPress={() => onPick(item)}>
            <Avatar account={item} />
            <View style={styles.conversationText}>
              <Text style={styles.username}>@{item.username}</Text>
              <Text numberOfLines={1} style={styles.preview}>{item.bio || 'Start a conversation'}</Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={22} color="#666" />
          </Pressable>
        )}
      />
    </View>
  );
}

export default function MessagesScreen() {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ userId?: string }>();
  const myId = session?.user.id ?? null;
  const [view, setView] = useState<ViewMode>('list');
  const [target, setTarget] = useState<Account | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef<FlatList<DirectMessage>>(null);

  const loadConversations = useCallback(async () => {
    if (!myId) return;
    setLoading(true);
    try {
      const { data, error: queryError } = await supabase
        .from('direct_messages')
        .select('id,sender_id,recipient_id,body,created_at,read_at')
        .or(`sender_id.eq.${myId},recipient_id.eq.${myId}`)
        .order('created_at', { ascending: false })
        .limit(300);
      if (queryError) throw queryError;
      const latestByUser = new Map<string, { latest: DirectMessage; unread: number }>();
      for (const message of (data ?? []) as DirectMessage[]) {
        const otherId = message.sender_id === myId ? message.recipient_id : message.sender_id;
        const current = latestByUser.get(otherId);
        if (!current) {
          latestByUser.set(otherId, {
            latest: message,
            unread: message.recipient_id === myId && !message.read_at ? 1 : 0,
          });
        } else if (message.recipient_id === myId && !message.read_at) {
          current.unread += 1;
        }
      }
      const ids = [...latestByUser.keys()];
      if (ids.length === 0) {
        setConversations([]);
        setError('');
        return;
      }
      const { data: profiles, error: profileError } = await supabase
        .from('profiles')
        .select('id,username,bio,avatar_url')
        .in('id', ids);
      if (profileError) throw profileError;
      const byId = new Map<string, Account>();
      ((profiles ?? []) as Account[]).forEach((profile) => byId.set(profile.id, profile));
      const result: Conversation[] = [];
      latestByUser.forEach((entry, id) => {
        const account = byId.get(id);
        if (account) result.push({ account, ...entry });
      });
      result.sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
      setConversations(result);
      setError('');
    } catch (e: any) {
      setError(e?.message ?? 'Could not load messages. Apply the MyTok database migration first.');
    } finally {
      setLoading(false);
    }
  }, [myId]);

  const loadThread = useCallback(async () => {
    if (!myId || !target) return;
    setLoading(true);
    try {
      const [sent, received] = await Promise.all([
        supabase
          .from('direct_messages')
          .select('id,sender_id,recipient_id,body,created_at,read_at')
          .eq('sender_id', myId)
          .eq('recipient_id', target.id)
          .order('created_at', { ascending: true })
          .limit(500),
        supabase
          .from('direct_messages')
          .select('id,sender_id,recipient_id,body,created_at,read_at')
          .eq('sender_id', target.id)
          .eq('recipient_id', myId)
          .order('created_at', { ascending: true })
          .limit(500),
      ]);
      if (sent.error) throw sent.error;
      if (received.error) throw received.error;
      const merged = [...((sent.data ?? []) as DirectMessage[]), ...((received.data ?? []) as DirectMessage[])].sort(
        (a, b) => a.created_at.localeCompare(b.created_at),
      );
      setMessages(merged);
      setError('');
      await supabase
        .from('direct_messages')
        .update({ read_at: new Date().toISOString() })
        .eq('sender_id', target.id)
        .eq('recipient_id', myId)
        .is('read_at', null);
      setConversations((prev) => prev.map((c) => c.account.id === target.id ? { ...c, unread: 0 } : c));
    } catch (e: any) {
      setError(e?.message ?? 'Could not load this conversation. Apply the MyTok database migration.');
    } finally {
      setLoading(false);
    }
  }, [myId, target]);

  useEffect(() => {
    if (view === 'list' && myId) loadConversations();
  }, [view, myId, loadConversations]);

  useEffect(() => {
    if (!myId) return;
    const channel = supabase
      .channel(`dm-inbox-${myId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${myId}` }, () => {
        loadConversations();
        if (view === 'chat') loadThread();
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [myId, view, loadConversations, loadThread]);

  useEffect(() => {
    if (view === 'chat' && target) loadThread();
  }, [view, target, loadThread]);

  useEffect(() => {
    if (!myId || !params.userId || target?.id === params.userId) return;
    let cancelled = false;
    supabase
      .from('profiles')
      .select('id,username,bio,avatar_url')
      .eq('id', params.userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) {
          setTarget(data as Account);
          setView('chat');
        }
      });
    return () => { cancelled = true; };
  }, [myId, params.userId, target?.id]);

  const startChat = (account: Account) => {
    setTarget(account);
    setMessages([]);
    setView('chat');
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || !myId || !target || sending) return;
    setSending(true);
    try {
      const { data, error: insertError } = await supabase
        .from('direct_messages')
        .insert({ sender_id: myId, recipient_id: target.id, body })
        .select('id,sender_id,recipient_id,body,created_at,read_at')
        .single();
      if (insertError || !data) throw insertError ?? new Error('Message was not sent.');
      setMessages((prev) => [...prev, data as DirectMessage]);
      setDraft('');
      loadConversations();
    } catch (e: any) {
      Alert.alert('Message not sent', e?.message ?? 'Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const title = view === 'picker' ? 'New message' : view === 'chat' && target ? `@${target.username}` : 'Messages';
  const unreadTotal = useMemo(() => conversations.reduce((sum, item) => sum + item.unread, 0), [conversations]);

  return (
    <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
      <View style={styles.headerRow}>
        {view !== 'list' ? (
          <Pressable style={styles.backBtn} onPress={() => setView(view === 'chat' ? 'list' : 'list')} hitSlop={12}>
            <MaterialCommunityIcons name="arrow-left" size={25} color="white" />
          </Pressable>
        ) : null}
        <Text style={styles.header}>{title}</Text>
        {view === 'list' && myId ? (
          <Pressable style={styles.newBtn} onPress={() => setView('picker')} hitSlop={10}>
            <MaterialCommunityIcons name="message-plus-outline" size={24} color="white" />
          </Pressable>
        ) : null}
      </View>

      {!myId ? (
        <View style={styles.center}>
          <MaterialCommunityIcons name="message-outline" size={54} color="#666" />
          <Text style={styles.title}>Log in to send messages</Text>
          <Text style={styles.sub}>Go to Profile to create an account or log in.</Text>
        </View>
      ) : view === 'picker' ? (
        <UserPicker myId={myId} onPick={startChat} />
      ) : view === 'chat' && target ? (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.chatIdentity}>
            <Avatar account={target} size={34} />
            <Text style={styles.chatIdentityText}>Chatting with @{target.username}</Text>
          </View>
          {loading && messages.length === 0 ? <ActivityIndicator color="white" style={styles.loader} /> : null}
          <FlatList
            ref={listRef}
            style={styles.flex}
            contentContainerStyle={styles.messageList}
            data={messages}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
            ListEmptyComponent={<Text style={styles.emptyText}>Say hello to start the conversation.</Text>}
            renderItem={({ item }) => {
              const mine = item.sender_id === myId;
              return (
                <View style={[styles.messageLine, mine ? styles.messageLineMine : styles.messageLineTheirs]}>
                  <View style={[styles.bubble, mine ? styles.myBubble : styles.theirBubble]}>
                    <Text style={styles.messageText}>{item.body}</Text>
                    <Text style={styles.messageTime}>{new Date(item.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Text>
                  </View>
                </View>
              );
            }}
          />
          {!!error && <Text style={styles.errorText}>{error}</Text>}
          <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
            <TextInput
              style={styles.composerInput}
              value={draft}
              onChangeText={setDraft}
              placeholder="Message..."
              placeholderTextColor="#777"
              multiline
              maxLength={4000}
              returnKeyType="send"
              onSubmitEditing={send}
            />
            <Pressable style={[styles.sendButton, (!draft.trim() || sending) && styles.disabled]} onPress={send} disabled={!draft.trim() || sending}>
              {sending ? <ActivityIndicator color="white" size="small" /> : <MaterialCommunityIcons name="send" size={20} color="white" />}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      ) : (
        <View style={styles.flex}>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          {loading && conversations.length === 0 ? <ActivityIndicator color="white" style={styles.loader} /> : null}
          {conversations.length === 0 && !loading ? (
            <View style={styles.center}>
              <MaterialCommunityIcons name="message-outline" size={56} color="#666" />
              <Text style={styles.title}>No messages yet</Text>
              <Text style={styles.sub}>Start a private conversation with another MyTok user.</Text>
              <Pressable style={styles.startBtn} onPress={() => setView('picker')}>
                <MaterialCommunityIcons name="message-plus-outline" size={19} color="white" />
                <Text style={styles.startText}>Start a DM</Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={conversations}
              keyExtractor={(item) => item.account.id}
              renderItem={({ item }) => (
                <Pressable style={styles.conversationRow} onPress={() => startChat(item.account)}>
                  <Avatar account={item.account} />
                  <View style={styles.conversationText}>
                    <Text style={styles.username}>@{item.account.username}</Text>
                    <Text numberOfLines={1} style={styles.preview}>{item.latest.body}</Text>
                  </View>
                  <View style={styles.conversationMeta}>
                    <Text style={styles.timestamp}>{new Date(item.latest.created_at).toLocaleDateString()}</Text>
                    {item.unread > 0 ? <View style={styles.unreadBadge}><Text style={styles.unreadText}>{formatCount(item.unread)}</Text></View> : null}
                  </View>
                </Pressable>
              )}
            />
          )}
          {unreadTotal > 0 ? <Text style={styles.inboxFooter}>{formatCount(unreadTotal)} unread message{unreadTotal === 1 ? '' : 's'}</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: 'black' },
  headerRow: { height: 48, alignItems: 'center', justifyContent: 'center' },
  header: { color: 'white', fontSize: 19, fontWeight: 'bold' },
  backBtn: { position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center' },
  newBtn: { position: 'absolute', right: 18, top: 0, bottom: 0, justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  title: { color: 'white', fontSize: 18, fontWeight: 'bold', marginTop: 16, textAlign: 'center' },
  sub: { color: '#888', fontSize: 14, marginTop: 7, textAlign: 'center', lineHeight: 21 },
  startBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 22, height: 44, paddingHorizontal: 20, borderRadius: 22, backgroundColor: '#ff2d55' },
  startText: { color: 'white', fontWeight: '700' },
  searchBox: { flexDirection: 'row', alignItems: 'center', margin: 14, height: 44, borderRadius: 22, backgroundColor: '#1c1c1e', paddingHorizontal: 14, gap: 8 },
  searchInput: { flex: 1, color: 'white', fontSize: 16 },
  loader: { margin: 14 },
  avatar: { backgroundColor: '#ff2d55', alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: 'white', fontWeight: 'bold' },
  conversationRow: { minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  conversationText: { flex: 1 },
  username: { color: 'white', fontSize: 15, fontWeight: '700' },
  preview: { color: '#999', fontSize: 13, marginTop: 4 },
  conversationMeta: { alignItems: 'flex-end', gap: 7 },
  timestamp: { color: '#777', fontSize: 11 },
  unreadBadge: { minWidth: 19, height: 19, borderRadius: 10, backgroundColor: '#ff2d55', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  unreadText: { color: 'white', fontWeight: 'bold', fontSize: 10 },
  messageList: { paddingHorizontal: 12, paddingVertical: 14, gap: 8 },
  messageLine: { flexDirection: 'row' },
  messageLineMine: { justifyContent: 'flex-end' },
  messageLineTheirs: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 13, paddingTop: 9, paddingBottom: 6 },
  myBubble: { backgroundColor: '#ff2d55', borderBottomRightRadius: 5 },
  theirBubble: { backgroundColor: '#252528', borderBottomLeftRadius: 5 },
  messageText: { color: 'white', fontSize: 15, lineHeight: 21 },
  messageTime: { color: 'rgba(255,255,255,0.65)', fontSize: 10, alignSelf: 'flex-end', marginTop: 4 },
  chatIdentity: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#292929' },
  chatIdentityText: { color: '#aaa', fontSize: 12 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#292929' },
  composerInput: { flex: 1, maxHeight: 110, minHeight: 42, borderRadius: 21, backgroundColor: '#242426', color: 'white', paddingHorizontal: 16, paddingTop: 11, paddingBottom: 9, fontSize: 15 },
  sendButton: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ff2d55' },
  disabled: { opacity: 0.45 },
  emptyText: { color: '#888', textAlign: 'center', padding: 28 },
  errorText: { color: '#ff8585', paddingHorizontal: 16, paddingVertical: 7, fontSize: 12 },
  inboxFooter: { color: '#888', fontSize: 11, textAlign: 'center', paddingVertical: 8 },
});
