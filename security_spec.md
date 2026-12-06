# Firestore Security Specification (Phase 0–5 Audit)

## 1. Data Invariants
1. **Team Code Integrity**: A team document ID MUST equal `^[A-Z0-9]{6}$`, match `data.team_code`, and bind `data.coach_uid == request.auth.uid` on creation.
2. **Relational Consistency**: A `records/{recordId}` document cannot exist unless `/teams/{team_code}` exists and `incoming.coach_uid == team.coach_uid`.
3. **Identity Integrity**: Uploaders (`athlete_uid`) MUST match `request.auth.uid`. Verified Google email (`request.auth.token.email_verified == true`) is required for all reads/writes.
4. **No Blanket Reads/Lists**: `list` on `/teams` is restricted to `resource.data.coach_uid == request.auth.uid`. `list` on `/records` is restricted to `resource.data.coach_uid == request.auth.uid || resource.data.athlete_uid == request.auth.uid` without `get()`/`exists()` inside `allow list`.
5. **Bounded Payload & Immutability**: All strings have explicit `.size()` bounds; arrays (`flagged`, `flagged_summaries`) are capped at 20 elements; `created_at == request.time`; immutable identity fields (`record_id`, `team_code`, `coach_uid`, `athlete_uid`, `created_at`) cannot be changed on `records` updates, and only the owning `athlete_uid` may update recalculated biomechanical summary fields.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write**: `request.auth == null` -> Denied by `isVerifiedUser()`.
2. **Unverified email**: `request.auth.token.email_verified == false` -> Denied by `isVerifiedUser()`.
3. **Blanket list on `/teams`**: Query all teams without `where('coach_uid', '==', uid)` -> Denied by `allow list`.
4. **Blanket list on `/records`**: Query `/records` without `where('coach_uid', '==', uid)` or `where('athlete_uid', '==', uid)` -> Denied by `allow list`.
5. **Identity Spoofing on Team Create**: `coach_uid != request.auth.uid` -> Denied.
6. **Identity Spoofing on Record Create**: `athlete_uid != request.auth.uid` -> Denied.
7. **Orphan Record Injection**: `team_code` does not exist in `/teams` -> Denied by `exists()`.
8. **Cross-Coach Spoofing**: `record.coach_uid != teams[team_code].coach_uid` -> Denied by `get()`.
9. **Shadow Field Injection**: Extra key `isAdmin: true` in payload -> Denied by `keys().hasOnly(...)`.
10. **ID Poisoning / Oversized String**: `team_code` length != 6 or `pitcher_name.size() > 60` -> Denied.
11. **Timestamp Forgery**: Client passes past/future timestamp for `created_at` (`!= request.time`) -> Denied.
12. **Unauthorized Record Tampering / Ownership Hijack**: A different user attempts to `update` `records/{recordId}`, or the owner attempts to mutate `coach_uid`, `team_code`, `athlete_uid`, or `created_at` -> Denied.
