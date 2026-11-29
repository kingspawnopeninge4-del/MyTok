# MyTok 1.0.1

MyTok is a React Native / Expo short-video social app using Supabase for authentication, profiles, media records, likes, saves, reposts, comments and follows.

## What's included in this update

- **Private Saved collection** on your own profile.
- **Private Liked collection** on your own profile. The database migration restricts reaction rows to their owner; an aggregate RPC keeps public like counts working.
- **Public Reposts collection** on your profile and on public creator profiles.
- **Working direct messages** backed by `public.direct_messages`, with inbox grouping, read receipts, realtime inbox updates and a user picker.
- **Activity notifications** for likes, comments, follows, reposts and direct messages, with unread state, read-all and realtime updates.
- **Working creator and video search**. Account results open public profiles; video results open the video viewer; hashtag searches use `#tag`.
- Public creator profile pages with follow/message actions, videos and reposts.
- Fixed the broken previous patch packaging: the original `video-viewer.tsx` was restored from the source archive.
- Re-applied the Android feed layout offsets: profile/caption block and right-side controls moved down by approximately 36 dp, and the Following / For You header moved down by 10 dp.
- Replaced the Expo starter launcher icon and splash image with the MyTok logo; set the visible app name to **MyTok**.
- Android build version is now **1.0.1 (versionCode 2)** so it can be installed as an update to 1.0.0.

## Important first step: apply the Supabase migration

The new DM and notifications screens require new database objects. Existing app features also rely on tables already present in your Supabase project (`profiles`, `videos`, `video_comments`, `video_reactions`, `video_reposts`, `saved_videos`, and `follows`).

1. Open the Supabase dashboard for the project configured in `src/lib/supabase.ts`.
2. Open **SQL Editor** and create a new query.
3. Copy the complete contents of `supabase/migrations/202611260001_social_features.sql` into the editor.
4. Run it once and check that Supabase reports success.
5. In **Database → Replication**, confirm Realtime is enabled for `direct_messages` and `notifications` if you want live inbox/activity refresh. The migration attempts to add both tables to `supabase_realtime` automatically.

The migration creates:

- `direct_messages` with participant-only row access, sender-only inserts and recipient-only read-receipt updates.
- `notifications` with recipient-only access and server-side triggers for likes, comments, follows, reposts and DMs.
- private `saved_videos` policies and private `video_reactions` membership policies.
- public read access for repost records while only the account owner may create/remove their repost.
- `get_video_like_count(p_video_id)` so like totals can be shown without exposing who liked a video.

**Run the migration against a backup or staging database first if your existing app already has custom Supabase policies.** It replaces all existing RLS policies on `saved_videos`, `video_reactions`, and `video_reposts` with the explicit policies in this migration. It does not delete existing rows.

## Install dependencies and run locally

Use Node.js LTS and npm.

```bash
npm ci
npx expo-doctor
npx tsc --noEmit
npx expo start
```

To test the Android app in Expo Go, scan the Metro QR code. Native app icon and final splash-screen behavior must be checked in a standalone build, not Expo Go.

## Build a new Android APK

The `preview` profile already produces an APK.

```powershell
npx eas-cli build --platform android --profile preview --clear-cache
```

The build uploads the project to EAS and produces an APK artifact. After the build finishes, run:

```powershell
npx eas-cli build:list --platform android --status finished --limit 5
npx eas-cli build:view YOUR_REAL_BUILD_UUID
```

Use the **Application Archive URL** ending in `.apk` for a direct download. Do not share your Expo password or access token. Test the APK on a real Android device before distributing it.

## Supabase configuration and security

`src/lib/supabase.ts` contains the project's Supabase URL and a publishable/anon key. This key is expected to be present in a client app; it is **not** a service-role key. Never put a Supabase `service_role` key, database password, or other privileged secret in this repository or APK.

RLS is essential. Any new Supabase table added later must have appropriate policies before release. The current migration protects direct messages, notifications, saved items, liked-video membership and repost writes. Review the rest of the existing tables and Storage bucket policies in the dashboard before inviting the public.

## Current scope and production work still needed

This update adds functional in-app DMs and activity notifications. It does **not** implement end-to-end encryption or native push notifications. DMs are stored in Supabase and protected by participant-only RLS; they are not end-to-end encrypted. Notifications appear inside the app while the user can access the service; native push delivery still needs Expo Notifications credentials and user permission flows.

A production social network also needs operational work beyond client code: content moderation and reporting review, blocking/muting, spam/abuse rate limits, account deletion/data export, privacy policy and terms, upload transcoding/CDN, analytics, backups, support, and load/security testing. The app should be treated as an expanded beta until these are implemented and the database policies are reviewed.
