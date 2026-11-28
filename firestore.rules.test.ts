/**
 * PRUNELLE Firestore Rules Verification Matrix
 * Documents the 12 adversarial "Dirty Dozen" assertions mapped to firestore.rules guards.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  targetPath: string;
  expectedResult: 'PERMISSION_DENIED';
  enforcingGuard: string;
}

export const DIRTY_DOZEN_MATRIX: SecurityTestCase[] = [
  {
    id: 1,
    name: 'PII Read Leak',
    targetPath: '/users/userA/private/info',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'allow get: if isOwner(userId) && isVerifiedUser(); allow list: if false;'
  },
  {
    id: 2,
    name: 'Unverified Email Spoof',
    targetPath: '/users/userA',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isVerifiedUser() requires email_verified == true or verified phone provider'
  },
  {
    id: 3,
    name: 'Shadow Field Injection',
    targetPath: '/users/userA',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isValidUserPublicProfile() enforces data.keys().hasOnly([...])'
  },
  {
    id: 4,
    name: 'UID Impersonation on Message',
    targetPath: '/conversations/c1/messages/m1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'incoming().senderId == request.auth.uid'
  },
  {
    id: 5,
    name: 'Non-Participant Snooping',
    targetPath: '/conversations/c1/messages/m1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'request.auth.uid in resource.data.participantIds / parent get()'
  },
  {
    id: 6,
    name: 'Oversized ID Poisoning',
    targetPath: '/conversations/' + 'x'.repeat(200),
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isValidId() restricts length <= 128 and ^[a-zA-Z0-9_\\-]+$'
  },
  {
    id: 7,
    name: 'Timestamp Forgery',
    targetPath: '/conversations/c1/messages/m1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'incoming().createdAt == request.time && incoming().updatedAt == request.time'
  },
  {
    id: 8,
    name: 'Foreign Message Edit',
    targetPath: '/conversations/c1/messages/m1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'existing().senderId == request.auth.uid for text/edited/deleted actions'
  },
  {
    id: 9,
    name: 'Terminal Call Reopen',
    targetPath: '/calls/call1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: '!(existing().status in [\'ended\', \'declined\', \'missed\'])'
  },
  {
    id: 10,
    name: 'Unauthorized Channel Post',
    targetPath: '/channels/ch1/posts/p1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'get(/channels/$(channelId)).data.ownerId == request.auth.uid'
  },
  {
    id: 11,
    name: 'Sticker Ownership Hijack',
    targetPath: '/users/userA/stickers/s1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isOwner(userId) && data.ownerId == userId'
  },
  {
    id: 12,
    name: 'Blanket User Scraping',
    targetPath: '/users',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'allow list: if isVerifiedUser() && resource.data.isDiscoverable == true'
  },
  {
    id: 13,
    name: 'Animated Profile Payload Poisoning',
    targetPath: '/users/userA',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isValidUserPublicProfile() validates avatarType, profileEffect, animatedProfileVisibility enums and 350KB media bounds'
  },
  {
    id: 14,
    name: 'Unauthorized Channel Status Publish',
    targetPath: '/channels/ch1/statuses/st1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'get(/channels/$(channelId)).data.ownerId == request.auth.uid on create and existing().authorId == request.auth.uid on delete'
  },
  {
    id: 15,
    name: 'Animated Emoji Ownership Hijack',
    targetPath: '/animatedEmojis/ae1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isValidAnimatedEmoji() and incoming().ownerId == request.auth.uid on create; existing().ownerId == request.auth.uid on delete'
  },
  {
    id: 16,
    name: 'Cross-User Vision Analysis Read',
    targetPath: '/users/userA/visionAnalyses/va1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isOwner(userId) && isVerifiedUser() and ownerId == userId'
  },
  {
    id: 17,
    name: 'Cross-User LIA Memory Tampering',
    targetPath: '/users/userA/liaMemory/m1',
    expectedResult: 'PERMISSION_DENIED',
    enforcingGuard: 'isOwner(userId) && isVerifiedUser() && isValidLiaMemoryItem()'
  }
];
