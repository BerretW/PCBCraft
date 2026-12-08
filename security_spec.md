# EAGLE Cloud EDA — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership & PII Isolation**: `users/{userId}` stores private email and per-user Git configuration (provider, server URL, repo, branch, author name/email, auth mode). Only the authenticated, email-verified user with `request.auth.uid == userId` may `get`, `create`, `update`, or `delete` their own document. Listing `/users` is strictly denied (`allow list: if false`).
2. **Private Git Credential Isolation (Master Gate)**: `users/{userId}/private/{docId}` stores the user's optional personal Git access token for multi-device sync. Access requires `isVerified() && request.auth.uid == userId` plus a Master Gate `exists(/databases/$(database)/documents/users/$(userId))`. Listing `/users/{userId}/private` is strictly denied (`allow list: if false`), and `docId` is restricted to `gitAuth`.
3. **Project Ownership**: Every `projects/{projectId}` document must have `ownerId == request.auth.uid`, valid ID format (`^[a-zA-Z0-9_\-]+$`, max 128 chars), and immutable `ownerId` and `createdAt`.
4. **Master Gate on Subcollections**: Every `projects/{projectId}/files/{fileId}` document MUST verify via `get()` that `/projects/$(projectId)` exists AND has `ownerId == request.auth.uid`, and that `incoming().projectId == projectId` and `incoming().ownerId == request.auth.uid`.
5. **Library Ownership**: Every `libraries/{libraryId}` document must have `ownerId == request.auth.uid`, valid `.lbr` XML string bounded to `<= 650000` chars, and immutable `ownerId` and `createdAt`.
6. **Temporal Integrity**: `createdAt == request.time` on `create`; `createdAt == existing().createdAt` and `updatedAt == request.time` on `update`.
7. **Zero Shadow Fields**: All writes enforce `hasAll` and `hasOnly` on create, and action-scoped `affectedKeys().hasOnly(...)` on update.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: Read `/projects/proj_1` or `/users/userA/private/gitAuth` with `auth == null`.
2. **Unverified Email Write/Read**: Read or write `/users/userA/private/gitAuth` or create `/projects/proj_1` with `auth.token.email_verified == false`.
3. **PII / Credential Cross-User Read**: User B attempts `get` on `/users/userA` or `/users/userA/private/gitAuth`.
4. **Collection Scrape**: User A attempts `list` on `/users` or `/users/userA/private`.
5. **Owner Spoofing on Create**: User A creates `/projects/proj_x` with `ownerId: "userB"` or `/users/userA/private/gitAuth` with `uid: "userB"`.
6. **Owner Reassignment on Update**: User A updates `/projects/proj_1` setting `ownerId: "userB"`.
7. **Shadow Field Injection**: User A creates `/users/userA` or `/users/userA/private/gitAuth` with extra field `isAdmin: true`.
8. **ID Poisoning**: User A creates `/projects/invalid$id/../hack` or writes `/users/userA/private/randomDoc`.
9. **Orphaned Subcollection Write**: User A creates `/projects/nonexistent/files/schematic` or `/users/userA/private/gitAuth` without parent `/users/userA`.
10. **Cross-Tenant File Injection**: User B creates `/projects/userA_proj/files/schematic` with `ownerId: "userB"`.
11. **Timestamp Forgery**: User A creates `/users/userA/private/gitAuth` or `/libraries/lib_1` with client timestamp instead of `request.time`.
12. **Value Poisoning / Invalid Provider**: User A updates `/users/userA` with `gitProvider: "evil"` or `accessToken` exceeding 512 chars.
