# PRUNELLE Security Specification

## 1. Data Invariants
1. **PII Isolation**: Sensitive fields (`email`, `phoneNumber`, `birthDate`) live exclusively under `/users/{userId}/private/info` and are strictly readable/writable only by `request.auth.uid == userId`. They never appear on `/users/{userId}`.
2. **Verified Identity**: Write operations require a verified authentication credential (`email_verified == true` for email/OAuth accounts, or `sign_in_provider == 'phone'` with a verified `phone_number` for SMS OTP accounts).
3. **Conversation Membership**: Users can only read, list, create, or update conversations where `request.auth.uid in participantIds` (bounded to max 25 members). Subcollection messages enforce relational sync with the parent conversation and synchronize `participantIds` so list queries require zero `get()` calls.
4. **Sender Integrity**: Message, status, channel post, sticker, and call documents must carry `senderId`/`authorId`/`ownerId`/`callerId == request.auth.uid` on creation, immutable thereafter.
5. **Terminal Call Locking**: Once a call reaches terminal status (`ended`, `declined`, `missed`), further updates are blocked.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps on Firestore writes are strictly validated against `request.time`.
7. **Channel Ownership & Atomic Subscription**: Only channel owners may publish posts, publish ephemeral channel statuses, or edit channel metadata; subscribing/unsubscribing requires atomic `subscriberCount` delta sync via `getAfter` or batch enforcement.
8. **Ephemeral Channel Status Integrity**: Channel statuses under `/channels/{channelId}/statuses/{statusId}` may only be created or deleted by the parent channel's `ownerId`. Public channel viewers may only update `viewerIds`/`viewCount` (non-decreasing) or `reactions`.
9. **Custom Animated Emoji Ownership**: Custom animated emojis under `/animatedEmojis/{emojiId}` enforce `ownerId == request.auth.uid` on creation and deletion, with strict payload and sprite grid bounds.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **PII Read Leak**: User B reads `/users/userA/private/info` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: User with `email_verified: false` tries to create `/users/userA` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection**: Create `/users/userA` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
4. **UID Impersonation**: User B creates `/conversations/c1/messages/m1` with `senderId: "userA"` -> `PERMISSION_DENIED`.
5. **Non-Participant Snooping**: User C queries or reads `/conversations/c1/messages/m1` where User C is not in `participantIds` -> `PERMISSION_DENIED`.
6. **Oversized ID Poisoning**: Create document with 1500-char ID or invalid characters (`../hack`) -> `PERMISSION_DENIED`.
7. **Timestamp Forgery**: Create message with backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
8. **Foreign Message Edit**: User B attempts to edit `text` of User A's message -> `PERMISSION_DENIED`.
9. **Terminal Call Reopen**: User attempts to update `/calls/call1` from `ended` back to `ringing` -> `PERMISSION_DENIED`.
10. **Unauthorized Channel Post / Status**: Non-owner subscriber creates `/channels/ch1/posts/p1` or `/channels/ch1/statuses/st1` -> `PERMISSION_DENIED`.
11. **Sticker / Animated Emoji Ownership Hijack**: User B creates or deletes `/users/userA/stickers/s1` or `/animatedEmojis/ae1` with spoofed `ownerId` -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: Unauthenticated or non-discoverable user list query -> `PERMISSION_DENIED`.
