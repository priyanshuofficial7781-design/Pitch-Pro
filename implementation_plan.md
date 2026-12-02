# PitchPro — Test Tournament Expansion, Non-Auction Squad Builder & Match Scoring Integration

A comprehensive architectural and functional upgrade enabling PitchPro to support official multi-day Test Match tournaments, non-auction direct squad team building, standalone fixtures management in Admin, and multi-innings live scoring across the Matches Hub, Scorer Desk, and Live Match Centre.

---

### User Review & Critical Decisions

> [!IMPORTANT]
> The following 12 key architecture and product decisions were confirmed during the Phase 1 clarification interview and govern the implementation:

- **Confirmed Decision 1 (Test Tournament Format)**: Add "Test Match" as a first-class primary tournament format alongside T20, T10, ODI, and Custom in the Admin Tournament Creator and settings.
- **Confirmed Decision 2 (Non-Auction Squad Building)**: Support direct squad assignment where tournament administrators assign registered players directly to franchises, completely bypassing auctions and purse caps.
- **Confirmed Decision 3 (Independent Teams Strict Isolation)**: Independent Teams created in the Matches Hub remain strictly isolated in `/independentTeams` and are never auto-converted or leaked into tournament franchises.
- **Confirmed Decision 4 (Admin Match Fixtures Integration)**: Add a dedicated "Standalone Fixtures" tab inside the Admin Match Fixtures panel so administrators can view, schedule, and manage standalone matches alongside tournament fixtures.
- **Confirmed Decision 5 (Scorer Desk Unified Access)**: Support both deep-linking from the Matches Hub (`/scorer?matchId=...&scope=standalone`) and an integrated match selector dropdown listing both tournament and standalone fixtures.
- **Confirmed Decision 6 (Test Duration & Structure)**: Configurable duration from 1 to 5 days (default: 5 days), 90 overs/day, up to 4 innings (2 per team), with declaration and draw rules.
- **Confirmed Decision 7 (Test Tournament Points System)**: Standard World Test Championship points model: Win = 12 points, Tie = 6 points, Draw = 4 points, Loss = 0 points.
- **Confirmed Decision 8 (Follow-on Rule Enforcement)**: Configurable run margin (default 200 runs for 5-day matches, 150 for 3-day) with captain option to enforce or decline follow-on after Innings 2.
- **Confirmed Decision 9 (Direct Player Registration)**: In non-auction tournaments, player registration allows assigning players directly to a specific team roster.
- **Confirmed Decision 10 (Practice & Friendly Stats Isolation)**: Practice and friendly matches are excluded from tournament leaderboards and NRR; practice matches count toward player career stats only when the administrator explicitly toggles `includeInOverallStats`.
- **Confirmed Decision 11 (Session & Day Tracking)**: Live scoring includes Day 1–5 and Session markers (Morning, Afternoon, Evening) with dedicated session pause and resume controls.
- **Confirmed Decision 12 (Multi-Innings Broadcast Presentation)**: The Live Match Centre features a multi-tab scorecard for up to 4 innings with real-time aggregate lead/trail calculations and session summaries.

---

### 1. Overview & Core Concept

Currently, PitchPro excels at auction-based limited-overs leagues (T20, T10, ODI). However, cricket tournaments vary widely: many tournaments are multi-day Test championships, and many grassroots or corporate tournaments form teams through direct squad allocation rather than financial bidding auctions. Furthermore, standalone matches created in the Matches Hub must be fully visible to administrators and scorers.

This feature upgrade delivers:
1. **Official Test Match Tournaments**: Full tournament lifecycles for Test cricket, including multi-day scheduling, 2-innings-per-side structures, follow-on margins, declaration workflows, session management, and standard 12/6/4/0 points tables.
2. **Non-Auction Direct Squad Allocation**: Tournaments can be configured with `auctionMode: 'direct_squad'`, enabling administrators to allocate players directly to team squads without auction rounds or purse caps.
3. **Admin Standalone Fixtures Hub**: Seamless integration inside `AdminMatchFixturesPanel` to create, monitor, and manage standalone matches without leaving the Admin dashboard.
4. **Scorer Desk & Matches Hub Synchronization**: Flawless handover from `/matches` to `/scorer` with pre-loaded match data, allowing scorers to score Test, Friendly, and Practice matches with appropriate rule enforcement.

---

### 2. User Experience & Visual Design

#### A. Admin Tournament Configuration
- **Format Dropdown**: Options: `T20`, `T10`, `ODI`, `Test Match`, `Custom`.
- **Test Match Configuration Card**: Appears when "Test Match" is selected:
  - Duration: 1 to 5 Days (Default: 5).
  - Overs per Day: 90 overs.
  - Innings per Team: 2 (Total: up to 4 innings).
  - Follow-on Margin: 200 runs (editable).
  - Allow Declaration: Yes / No toggle.
  - Draw Rule: Match drawn on time/day expiration.
- **Team Building Mode**:
  - Options: `Open Auction`, `Player Draft`, `Hybrid (Retention + Auction)`, `Direct Squad Assignment (No Auction)`.
  - When `Direct Squad Assignment` is selected, the tournament moves directly from `registration` to `live` without requiring auction setup, and purse cap inputs are hidden.

#### B. Direct Squad Assignment Interface
- Inside Admin Franchise Management, a "Direct Squad Builder" modal allows:
  - Viewing all approved registered players.
  - One-click assignment of players to any franchise squad.
  - Designating Captain and Wicketkeeper.
  - Viewing squad size against minimum and maximum squad quotas.

#### C. Admin Match Fixtures Panel
- **Segmented Control Tabs**:
  - `Tournament Fixtures`: Displays regular tournament league and playoff matches.
  - `Standalone Fixtures`: Displays standalone Test, Friendly, and Practice matches.
- Includes quick-action buttons to launch live scoring, lock scorecards, or apply revisions.

#### D. Scorer Desk & Live Match Centre for Test Matches
- **Innings Switcher**: Tabs for `1st Innings`, `2nd Innings`, `3rd Innings`, `4th Innings`.
- **Session & Day Status Bar**: Displays current Day (e.g., `Day 2 · Session 2 (Afternoon)`), current lead/trail (e.g., `Team A lead by 142 runs`), and overs bowled today.
- **Tactical Controls**:
  - `Declare Innings`: Prompts for confirmation and closes the active batting innings without requiring all wickets to fall.
  - `Follow-On Modal`: Appears automatically after Innings 2 completion if the lead exceeds the margin threshold, offering `Enforce Follow-On` or `Decline Follow-On`.
  - `Session Break / End of Day`: Pauses the match with status `paused` and logs session notes.
- **Design & Typography**: Navy (`#040914`), Black, and Metallic Gold (`#D4AF37`), high-contrast tabular numbers (`tabular-nums`), zero-pill metadata with editorial dot separators, and full WCAG AA contrast compliance.

---

### 3. Key Product Decisions & Trade-Offs

- **Decision 1: Direct Squad Mode vs. Mandatory Auction**:
  - *Chosen Approach*: Add `direct_squad` to `AuctionMode` and allow skipping the auction phase entirely.
  - *Why*: Enables grassroots tournaments, bilateral series, and corporate cups where teams already have fixed rosters.
  - *Alternative Considered*: Forcing 0-cost auction sales was rejected as clunky and confusing for organizers.

- **Decision 2: Standalone Matches Visibility in Admin**:
  - *Chosen Approach*: Add a "Standalone Fixtures" tab directly inside `AdminMatchFixturesPanel.tsx` in addition to `/matches`.
  - *Why*: Eliminates the disconnection where admins could not see or manage standalone fixtures from the main fixture control room.

- **Decision 3: Test Match Points Table**:
  - *Chosen Approach*: When a tournament has `format: 'Test'`, `computePointsTableAndNRR` automatically switches to the 12/6/4/0 points system and replaces Net Run Rate with Win Percentage or quotient.
  - *Why*: Adheres to official international cricket standards (ICC World Test Championship).

---

### 4. Technical Architecture & Data Strategy

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                             PitchPro Platform                               │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
     ┌─────────────────────────────────┼─────────────────────────────────┐
     │                                 │                                 │
     ▼                                 ▼                                 ▼
┌─────────────────────────┐  ┌─────────────────────────┐  ┌─────────────────────────┐
│     Admin Console       │  │       Matches Hub       │  │       Scorer Desk       │
│  - Test Config Controls │  │  - Category Filters     │  │  - Multi-Innings Tabs   │
│  - Direct Squad Builder │  │  - Standalone Scheduler │  │  - Declaration Control  │
│  - Standalone Tab       │  │  - Direct Scorer Link   │  │  - Follow-On Prompt     │
└────────────┬────────────┘  └────────────┬────────────┘  └────────────┬────────────┘
             │                            │                            │
             ▼                            ▼                            ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                 cricketEngine & tournamentConfig Domain Layer                │
│  - evaluateTestMatchOutcome (Innings 1-4, Innings victory, wickets, runs)   │
│  - normalizeTestMatchConfig & getMatchPlayingTeamSize                       │
│  - computePointsTableAndNRR (Test 12/6/4 vs Limited Overs 2/1/0)           │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                        Firebase RTDB Data Model                             │
│  /tournaments/{id}/config/testConfig                                        │
│  /matches/{tId}/{mId} & /standaloneMatches/{mId} (with testConfig/state)    │
│  /innings/{tId}/{mId}/inn_X (X = 1..4, declared, followOnInnings, day)      │
│  /independentTeams/{teamId} (Strictly isolated from /franchises)            │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### Key Schema Additions:
1. `TournamentFormat`: Add `'Test'` to `'T20' | 'T10' | 'ODI' | 'Custom' | 'Test'`.
2. `AuctionMode`: Add `'direct_squad'` to `'open_auction' | 'draft' | 'hybrid' | 'direct_squad'`.
3. `TournamentConfig`: Include `testConfig: TestMatchConfig`.
4. `Innings`: Add `declared?: boolean`, `declaredAtTimestamp?: number`, `followOnInnings?: boolean`, `dayNumber?: number`, `sessionNumber?: number`.
5. `Match`: Unified support for `testConfig` and `testState` on both tournament matches and standalone matches.

---

### 5. Step-by-Step Implementation Strategy

1. **Step 1: Domain Types & Cricket Engine Updates**
   - Update `src/types/pitchpro.ts` with `'Test'` format and `'direct_squad'` auction mode.
   - Enhance `src/domain/tournamentConfig.ts` with Test defaults and direct squad helpers.
   - Refine `src/domain/cricketEngine.ts` to calculate Test championship points table (12 Win, 6 Tie, 4 Draw).

2. **Step 2: Admin Tournament Creator & Direct Squad Builder**
   - Update `src/pages/AdminDashboardPage.tsx` with Test format options, duration slider, overs/day, and follow-on margins.
   - Add Direct Squad Assignment UI to allocate registered players straight to franchises.

3. **Step 3: Admin Match Fixtures Standalone Tab**
   - Update `src/components/admin/AdminMatchFixturesPanel.tsx` to add `Standalone Fixtures` tab.
   - Allow admins to edit, score, and manage standalone matches right from the fixtures panel.

4. **Step 4: Scorer Desk Integration & Test Controls**
   - Update `src/pages/ScorerDashboardPage.tsx` to read `?matchId=...&scope=standalone`.
   - Add match dropdown support for standalone matches.
   - Add Day & Session tracker, Innings 1–4 tabs, "Declare Innings" button, and Follow-On dialog.

5. **Step 5: Live Match Centre Multi-Innings Display**
   - Update `src/pages/LivePortalPage.tsx` to render multi-innings Test scorecards, lead/trail calculations, and session badges.

6. **Step 6: Automated Verification & Security Validation**
   - Run unit and integration tests (`npx vitest run`).
   - Run compilation and lint checks (`compile_applet` and `lint_applet`).
