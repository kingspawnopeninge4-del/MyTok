# MyTok 1.0.1 — build and launch checklist

## Before you build

1. Extract this ZIP into a fresh folder, for example `Documents\mytok-1.0.1`.
2. Open that extracted folder in VS Code (not the ZIP preview, and not the old 1.0.0 folder).
3. Open your Supabase project and run `supabase/migrations/202611260001_social_features.sql` in **SQL Editor**. Confirm it completes successfully.
4. Verify your Supabase project is the one configured in `src/lib/supabase.ts`, and confirm the existing app tables and storage buckets are still present.

## Install and validate locally

In the VS Code terminal, run these one at a time:

```powershell
npm ci
npx expo-doctor
npx tsc --noEmit
```

Fix any reported issue before building. Then start the development server:

```powershell
npx expo start
```

Test login, video playback, follow/unfollow, like/unlike, save/unsave, repost/unrepost, account/video/hashtag search, notifications and DMs using at least two test accounts.

## Create the Android APK

```powershell
npx eas-cli build --platform android --profile preview --clear-cache
```

When it finishes:

```powershell
npx eas-cli build:list --platform android --status finished --limit 5
```

Copy the real UUID from the output, then:

```powershell
npx eas-cli build:view REAL-BUILD-UUID
```

Download the `Application Archive URL` ending in `.apk`. The app config is now version `1.0.1`, Android version code `2`, so it should install as an update over MyTok 1.0.0 with the same Android application ID. If Android says the signatures do not match, uninstall the old app first (this can remove local app data) and install the new APK.

## Release testing checklist

- [ ] The launcher icon shows the MyTok neon M mark (not the Expo icon).
- [ ] The opening splash screen uses the MyTok mark.
- [ ] For You / Following header is correctly placed.
- [ ] Username, view count, title, description and hashtags are correctly placed over video.
- [ ] Right-side avatar, like, dislike, comments, repost and share controls are correctly placed and reachable.
- [ ] Saved videos appear in the private Saved tab on the account's own profile.
- [ ] Liked videos appear in the private Liked tab on the account's own profile.
- [ ] Reposts appear on the public Reposts tab of the account's creator page.
- [ ] Search opens creator pages and opens matching videos.
- [ ] Two different accounts can send and receive DMs; read state updates.
- [ ] Likes, comments, follows, reposts and DMs create in-app notifications for the recipient.
- [ ] Test with a signed-out user and with a second account to check private collection access.

Do not make this public until the tests pass and you have reviewed Supabase RLS and Storage policies. This build does not yet include native push notifications, E2E-encrypted chat, block/mute, full moderation tooling, or creator monetization.
