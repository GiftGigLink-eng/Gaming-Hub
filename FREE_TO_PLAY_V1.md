# Gaming Hub V1 — Free-to-Play Migration

## Product decision

Gaming Hub V1 is free-to-play. Players do not need a wallet, deposit, paid match pass, or entry fee to browse and launch supported games, join rooms, invite friends, or use room chat.

## Changes implemented on this branch

- Game launch authorization is based on the authenticated player and the server-side game catalog; it no longer creates, checks, debits, or consumes a paid match-opportunity record.
- The game library launches installed supported games without asking the player to purchase a pass.
- Player-added custom games are persisted in owner-scoped Firestore records and are only returned to their owning account.
- Wallet controls have been removed from the app header and bottom navigation.
- The main app experience is centered on game discovery, live rooms, and player profiles.
- Recently played games are kept locally on the player's device, avoiding extra Firestore reads and writes.
- The legacy authenticated `/api/games/recent` response is retained for compatibility with an empty list; current clients do not call it.
- The account profile endpoint no longer creates a wallet as a side effect.
- Legacy wallet, transaction, Paystack, and paid match-opportunity HTTP endpoints return HTTP 410 with a free-to-play explanation.
- Firestore client rules no longer grant access to wallet, transaction, or paid match-opportunity collections. The global default-deny rule remains in place.
- Existing historical Firestore documents are not deleted or modified.

## Deliberately unchanged

- Authentication and account identity.
- Game catalog and Android game launching.
- Live rooms, invitations, and chat.
- Existing security controls for authentication, CORS, proxy trust, and server-side authorization.
- No Firebase production data is migrated or deleted by this code change.

## Remaining verification before V1 sign-off

- Run the full CI suite against the final branch head, including TypeScript validation, frontend build, authentication tests, and Firestore emulator tests.
- Regression tests cover free game-launch authorization, rejection of unknown games, wallet-free account registration/profile responses, and HTTP 410 responses from retired monetization endpoints.
- Legacy financial repository methods and historical types are retained for compatibility with old records and migration/test code; no active V1 player route calls them. The retired HTTP endpoints fail closed with HTTP 410.
- Complete the outstanding dependency vulnerability remediation and Docker build verification.
- Verify deployment configuration and production behavior only after explicit deployment approval.

## Android build configuration

The Android WebView host is supplied at build time through the Gradle property or environment variable `GAMING_HUB_WEB_URL`. It must be a valid HTTPS URL. No deployment host is hardcoded into the Android source. If the value is missing, the app displays a configuration message rather than silently loading an obsolete host. The APK workflow accepts a manual `web_app_url` input or the repository variable `GAMING_HUB_WEB_URL`; without either, it intentionally builds an unconfigured shell.

Native gameplay broadcast uses LiveKit Android SDK 2.11.0. Screen video is published through MediaProjection; optional device/game playback audio uses LiveKit's `ScreenAudioCapturer`, with an explicit runtime `RECORD_AUDIO` permission request and a video-only fallback when permission is declined. Physical microphone capture is disabled for this gameplay-audio path. The foreground service declares MediaProjection and microphone types for Android 14+ audio capture.

## Deployment boundary

This branch is not deployed. Do not merge it into `main`, deploy it, or alter production Firebase data without owner approval.
