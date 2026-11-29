-- MyTok social features: direct messages, notifications and collection privacy.
-- Run this once in Supabase Dashboard -> SQL Editor -> New query.

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint direct_messages_no_self_message check (sender_id <> recipient_id)
);

create index if not exists direct_messages_sender_recipient_created_idx
  on public.direct_messages (sender_id, recipient_id, created_at desc);
create index if not exists direct_messages_recipient_sender_created_idx
  on public.direct_messages (recipient_id, sender_id, created_at desc);

alter table public.direct_messages enable row level security;
drop policy if exists direct_messages_select_participant on public.direct_messages;
drop policy if exists direct_messages_insert_sender on public.direct_messages;
drop policy if exists direct_messages_update_recipient_read on public.direct_messages;
drop policy if exists direct_messages_delete_sender on public.direct_messages;
create policy direct_messages_select_participant
  on public.direct_messages for select to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);
create policy direct_messages_insert_sender
  on public.direct_messages for insert to authenticated
  with check (auth.uid() = sender_id and sender_id <> recipient_id);
create policy direct_messages_update_recipient_read
  on public.direct_messages for update to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);
create policy direct_messages_delete_sender
  on public.direct_messages for delete to authenticated
  using (auth.uid() = sender_id);

-- Only recipients can change the read timestamp through the client API.
revoke all on public.direct_messages from anon, authenticated;
grant select, insert, delete on public.direct_messages to authenticated;
grant update (read_at) on public.direct_messages to authenticated;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'follow', 'repost', 'message')),
  video_id uuid references public.videos(id) on delete cascade,
  comment_id uuid references public.video_comments(id) on delete cascade,
  message_id uuid references public.direct_messages(id) on delete cascade,
  details text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);
create index if not exists notifications_recipient_unread_idx
  on public.notifications (recipient_id, is_read) where is_read = false;

alter table public.notifications enable row level security;
drop policy if exists notifications_select_recipient on public.notifications;
drop policy if exists notifications_update_recipient on public.notifications;
create policy notifications_select_recipient
  on public.notifications for select to authenticated
  using (auth.uid() = recipient_id);
create policy notifications_update_recipient
  on public.notifications for update to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

create index if not exists saved_videos_user_idx on public.saved_videos (user_id);
create index if not exists video_reactions_user_kind_idx on public.video_reactions (user_id, kind);
create index if not exists video_reposts_user_idx on public.video_reposts (user_id);

-- Saved videos are always private to the account that saved them.
alter table public.saved_videos enable row level security;
do $$
declare policy_row record;
begin
  for policy_row in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'saved_videos'
  loop
    execute format('drop policy if exists %I on public.saved_videos', policy_row.policyname);
  end loop;
end $$;
create policy saved_videos_select_own
  on public.saved_videos for select to authenticated using (auth.uid() = user_id);
create policy saved_videos_insert_own
  on public.saved_videos for insert to authenticated with check (auth.uid() = user_id);
create policy saved_videos_delete_own
  on public.saved_videos for delete to authenticated using (auth.uid() = user_id);

-- Liked-video membership is private; a small definer RPC exposes only aggregate like counts.
alter table public.video_reactions enable row level security;
do $$
declare policy_row record;
begin
  for policy_row in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'video_reactions'
  loop
    execute format('drop policy if exists %I on public.video_reactions', policy_row.policyname);
  end loop;
end $$;
create policy video_reactions_select_own
  on public.video_reactions for select to authenticated using (auth.uid() = user_id);
create policy video_reactions_insert_own
  on public.video_reactions for insert to authenticated with check (auth.uid() = user_id);
create policy video_reactions_update_own
  on public.video_reactions for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy video_reactions_delete_own
  on public.video_reactions for delete to authenticated using (auth.uid() = user_id);

create or replace function public.get_video_like_count(p_video_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*) from public.video_reactions
  where video_id = p_video_id and kind = 'like';
$$;
revoke all on function public.get_video_like_count(uuid) from public;
grant execute on function public.get_video_like_count(uuid) to anon, authenticated;

-- Reposts are public activity, but only the account owner can create/remove their repost.
alter table public.video_reposts enable row level security;
do $$
declare policy_row record;
begin
  for policy_row in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'video_reposts'
  loop
    execute format('drop policy if exists %I on public.video_reposts', policy_row.policyname);
  end loop;
end $$;
create policy video_reposts_select_public
  on public.video_reposts for select to anon, authenticated using (true);
create policy video_reposts_insert_own
  on public.video_reposts for insert to authenticated with check (auth.uid() = user_id);
create policy video_reposts_delete_own
  on public.video_reposts for delete to authenticated using (auth.uid() = user_id);

-- Trigger functions create activity notifications without allowing clients to forge them.
create or replace function public.notify_video_like()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare video_owner uuid;
begin
  if new.kind <> 'like' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.kind = 'like' then return new; end if;
  end if;
  select user_id into video_owner from public.videos where id = new.video_id;
  if video_owner is not null and video_owner <> new.user_id then
    insert into public.notifications(recipient_id, actor_id, type, video_id)
    values(video_owner, new.user_id, 'like', new.video_id);
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_video_like_insert on public.video_reactions;
drop trigger if exists notifications_video_like_update on public.video_reactions;
create trigger notifications_video_like_insert
  after insert on public.video_reactions
  for each row execute function public.notify_video_like();
create trigger notifications_video_like_update
  after update of kind on public.video_reactions
  for each row execute function public.notify_video_like();

create or replace function public.notify_video_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare video_owner uuid;
begin
  select user_id into video_owner from public.videos where id = new.video_id;
  if video_owner is not null and video_owner <> new.user_id then
    insert into public.notifications(recipient_id, actor_id, type, video_id, comment_id, details)
    values(video_owner, new.user_id, 'comment', new.video_id, new.id, left(new.body, 140));
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_video_comment on public.video_comments;
create trigger notifications_video_comment
  after insert on public.video_comments
  for each row execute function public.notify_video_comment();

create or replace function public.notify_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.follower_id <> new.following_id then
    insert into public.notifications(recipient_id, actor_id, type)
    values(new.following_id, new.follower_id, 'follow');
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_follow on public.follows;
create trigger notifications_follow
  after insert on public.follows
  for each row execute function public.notify_follow();

create or replace function public.notify_repost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare video_owner uuid;
begin
  select user_id into video_owner from public.videos where id = new.video_id;
  if video_owner is not null and video_owner <> new.user_id then
    insert into public.notifications(recipient_id, actor_id, type, video_id)
    values(video_owner, new.user_id, 'repost', new.video_id);
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_repost on public.video_reposts;
create trigger notifications_repost
  after insert on public.video_reposts
  for each row execute function public.notify_repost();

create or replace function public.notify_direct_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications(recipient_id, actor_id, type, message_id, details)
  values(new.recipient_id, new.sender_id, 'message', new.id, left(new.body, 100));
  return new;
end;
$$;

drop trigger if exists notifications_direct_message on public.direct_messages;
create trigger notifications_direct_message
  after insert on public.direct_messages
  for each row execute function public.notify_direct_message();

-- Enable Supabase Realtime for inbox and notification updates when the publication exists.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages') then
      execute 'alter publication supabase_realtime add table public.direct_messages';
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
      execute 'alter publication supabase_realtime add table public.notifications';
    end if;
  end if;
end $$;
