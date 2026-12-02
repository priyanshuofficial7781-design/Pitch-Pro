# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| RTDB Rules Syntax | `database.rules.json` | 7–130 | Security rules used JavaScript strict equality (`===`), which fails Firebase Realtime Database rule compilation and blocks rule deployment. | Critical | Fixed | Replaced all `===` operators with RTDB-valid `==` and validated the file as strict JSON. |
| User Directory & Request Reads | `database.rules.json`, `src/contexts/AuthContext.tsx` | 7, 16, 131 | Active Admins could not subscribe to `/users` due to missing root `.read`, and non-admin users subscribed to the full `/accessRequests` path without an `uid` query filter. | High | Fixed | Added active-admin `.read` on `/users`, enabled `query.orderByChild == 'uid' && query.equalTo == auth.uid` on `/accessRequests`, and updated `AuthContext.tsx` to query by `uid`. |
| Audit Log Spoofing & Role Restriction | `database.rules.json` | 129 | Any active account (including `public_viewer`) could insert arbitrary `actorRole` values into `/auditLogs/$logId`. | High | Fixed | Restricted `/auditLogs/$logId/.write` to active operational roles (`admin`, `auctioneer`, `scorer`, `franchise_owner`), enforced `actorRole == root.child('users').child(auth.uid).child('role').val()`, and required all log fields via `hasChildren`. |
| Scorer Match Assignment Bypass | `src/pages/ScorerDashboardPage.tsx` | 61–66 | Standard scorers with zero assigned matches fell back to viewing all tournament matches instead of an empty queue. | Medium | Fixed | Removed the `return matches` fallback so non-chief scorers only see matches where their UID is listed in `assignedScorerUids` or `chiefScorerUid`. |
| Empty Path Mutation on Unassign | `src/services/rtdb.ts` | 263–284 | Unassigning a franchise owner (`franchiseId = ''`) wrote `null` to `franchises/${tournamentId}//memberUids/${uid}` and stored `""` instead of `null`. | Medium | Fixed | Trimmed `franchiseId`, normalized empty values to `null`, and skipped the franchise `memberUids` update when unassigning. |
| Orphaned Franchise Membership | `src/services/rtdb.ts` | 549–569 | Deleting a franchise left stale `franchiseId` references on linked `users/$uid` records. | Medium | Fixed | Read the franchise `memberUids` map prior to deletion and atomically cleared `users/${memberUid}/franchiseId = null` in the same multi-path `update`. |
| Silent Offline Write Queuing | `src/services/rtdb.ts`, `src/components/ui/BroadcastPrimitives.tsx` | 40–44, 221 | Mutations invoked while offline could queue silently in memory without warning, while the offline badge only mentioned showing cached UI. | Medium | Fixed | Added an offline guard in `requireDb(forWrite = true)` rejecting writes immediately when `!navigator.onLine`, and updated `OfflineIndicator` to state read-only cached behavior. |
| Unhandled Admin Mutation Errors | `src/pages/AdminDashboardPage.tsx` | 155–240, 599–1625 | Several inline Admin dropdown/delete actions lacked `try/catch` and RTDB subscriptions lacked `onError` callbacks, hiding permission or network failures. | Medium | Fixed | Added `runAdminAction` with `busy`/`error`/`notice` handling, wired `onSubError` to all Admin RTDB subscriptions, and added `hasTextLayer` detection for scanned PDFs. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Credentials | `.env.example`, `.gitignore`, `src/lib/firebase.ts` | No hardcoded keys or default admin passwords; `.env*` is gitignored and `firebase.ts` validates Firebase URLs safely before initialization. |
| Role-Based Access Enforcement | `database.rules.json`, `src/components/auth/ProtectedRoute.tsx` | Server-side RTDB rules enforce role and account `status == 'active'` independently of client route guards; self-registration defaults strictly to `public_viewer`. |
| Player PII Isolation | `database.rules.json`, `src/services/rtdb.ts` | Sensitive contact fields (`PlayerPrivateContact`) are stored separately under `/playerContacts/{tournamentId}/{playerId}` readable/writable only by active Admins and excluded from `exportTournamentBackup`. |
| Zero-Cost Spark Compliance | `src/lib/firebase.ts`, `package.json` | Uses only Firebase Authentication (Email/Password) and Firebase Realtime Database Web SDK; zero Firestore, Cloud Functions, Storage, SMS Auth, or Gemini API calls in application code. |

---

## PoC Verification

### 1. RTDB Rules Compilation & Audit Log Role Spoofing Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Security Rules Syntax Failure & Audit Log Role Spoofing |
| Impact | Critical / High |
| Affected File | `database.rules.json:129` |
| Test Scenario | A `public_viewer` user attempts to write an audit log entry to `/auditLogs/fakeLog1` claiming `actorRole: "admin"`. |

#### How It Was Fixed
Replaced invalid `===` operators across `database.rules.json` with `==` and tightened `/auditLogs/$logId/.write` so only active `admin`, `auctioneer`, `scorer`, or `franchise_owner` accounts may append immutable records where `actorUid == auth.uid` and `actorRole` equals their server-stored role.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client sends `set` to `/auditLogs/fakeLog1` with `{ actorUid: auth.uid, actorRole: 'admin', ... }` as a `public_viewer`. | Write reaches Firebase RTDB rules evaluation at `database.rules.json:129` |
| 2 | Rule checks `newData.child('actorRole').val() == root.child('users').child(auth.uid).child('role').val()` and role membership (`admin \| auctioneer \| scorer \| franchise_owner`). | Both conditions fail for `public_viewer` |
| 3 | Firebase RTDB rejects the write before persistence. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Invalid rule syntax (`===`) is eliminated and non-operational or role-spoofing audit log writes are blocked at the database layer.

---

### 2. Non-Admin `/accessRequests` Scoped Read Query

#### Summary
| Field | Value |
|---|---|
| Issue Type | Overly Broad Client Subscription / Rules Mismatch |
| Impact | High |
| Affected File | `src/contexts/AuthContext.tsx:131`, `database.rules.json:16` |
| Test Scenario | A signed-in `public_viewer` loads the app and attempts to read pending access requests for all users vs. their own requests. |

#### How It Was Fixed
Added a `.read` rule on `/accessRequests` allowing either an active Admin or a query strictly filtered by `orderByChild == 'uid'` and `equalTo == auth.uid`, and updated `AuthContext.tsx` to subscribe using `query(ref(firebaseDb, 'accessRequests'), orderByChild('uid'), equalTo(user.uid))`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Signed-in `public_viewer` triggers `onAuthStateChanged` in `src/contexts/AuthContext.tsx:75`. | Auth listener initializes |
| 2 | `AuthContext.tsx:131-135` constructs `query(ref(firebaseDb!, 'accessRequests'), orderByChild('uid'), equalTo(user.uid))`. | Query is scoped to caller's UID |
| 3 | `database.rules.json:16` authorizes the query when `query.orderByChild == 'uid' && query.equalTo == auth.uid`, while denying unfiltered reads to non-admins. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Non-admin users can inspect only their own access request statuses while other users' requests remain protected.

---

### 3. Franchise Unassignment Empty-Path & Offline Write Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Invalid RTDB Path Construction & Silent Offline Queuing |
| Impact | Medium |
| Affected File | `src/services/rtdb.ts:40-44, 263-273` |
| Test Scenario | Admin selects "Unassigned" (`franchiseId = ""`) for a franchise owner, or triggers a mutation while `navigator.onLine === false`. |

#### How It Was Fixed
`requireDb(forWrite = true)` in `src/services/rtdb.ts:40-44` immediately throws a descriptive error when `!navigator.onLine`. `assignUserToFranchise` trims `franchiseId`, writes `null` to `users/${uid}/franchiseId` when empty, and only writes `franchises/${tournamentId}/${cleanFranchiseId}/memberUids/${uid}` when `cleanFranchiseId` is non-empty.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Admin triggers `assignUserToFranchise(u, tId, '', actor)` in `AdminDashboardPage.tsx`. | Enters `src/services/rtdb.ts:256` |
| 2 | If offline, `requireDb()` throws at `src/services/rtdb.ts:40-44`, caught by `runAdminAction` and displayed via `ErrorBanner`. | Offline write blocked cleanly |
| 3 | If online, `cleanFranchiseId` is `''`; `updates['users/.../franchiseId'] = null` and `if (cleanFranchiseId)` skips invalid `//` path construction. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Empty-string franchise unassignment updates cleanly without malformed RTDB paths, and offline mutations fail loudly instead of appearing synced.

---

### 4. Non-Chief Scorer Match Visibility Scoping

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Side Scope Fallback Leak |
| Impact | Medium |
| Affected File | `src/pages/ScorerDashboardPage.tsx:61-66` |
| Test Scenario | A standard `scorer` (`scorerTier === 'scorer'`) with zero matches in `assignedScorerUids` opens `/scorer`. |

#### How It Was Fixed
Removed the `return matches` fallback in `ScorerDashboardPage.tsx:64-65` so standard scorers only see matches explicitly assigned via `assignedScorerUids[profile.uid]` or `chiefScorerUid === profile.uid`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Standard scorer opens `/scorer` and `assignedMatches` memo evaluates at `src/pages/ScorerDashboardPage.tsx:61`. | `isChiefScorer` is `false` |
| 2 | `matches.filter(...)` checks `m.assignedScorerUids?.[profile.uid] \|\| m.chiefScorerUid === profile.uid`. | Returns `[]` when unassigned |
| 3 | UI renders the unassigned empty state instead of displaying unassigned tournament fixtures. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Standard scorers can no longer view unassigned tournament matches via fallback logic.
