/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface RuleNode {
  '.read'?: boolean | string;
  '.write'?: boolean | string;
  '.validate'?: string;
  '.indexOn'?: string[];
  [key: string]: unknown;
}

const RULES_PATH = path.resolve(process.cwd(), 'database.rules.json');
const parsedRules = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8')) as {
  rules: RuleNode & Record<string, RuleNode>;
};

describe('Firebase Realtime Database Security Rules (Static & Structural Audit)', () => {
  it('enforces strict default-deny at root', () => {
    expect(parsedRules.rules['.read']).toBe(false);
    expect(parsedRules.rules['.write']).toBe(false);
  });

  it('prevents unauthenticated or public listing of /users and /accessRequests', () => {
    const usersRule = parsedRules.rules.users as RuleNode & { $uid: RuleNode };
    expect(String(usersRule['.read'])).toContain("role').val() == 'admin'");
    expect(String(usersRule.$uid['.read'])).toContain('auth.uid == $uid');
    // Self-creation only permits public_viewer role, never admin escalation
    const userWrite = String(usersRule.$uid['.write']);
    expect(userWrite).toContain("newData.child('role').val() == 'public_viewer'");
    expect(userWrite).toContain("newData.child('role').val() == data.child('role').val()");
    expect(userWrite).toContain("newData.child('status').val() == data.child('status').val()");
    expect(userWrite).toContain("newData.child('franchiseId').val() == data.child('franchiseId').val()");
    expect(userWrite).toContain("newData.child('scorerTier').val() == data.child('scorerTier').val()");

    const reqRule = parsedRules.rules.accessRequests as RuleNode & { $requestId: RuleNode };
    expect(String(reqRule['.read'])).toContain('query.equalTo == auth.uid');
    const reqWrite = String(reqRule.$requestId['.write']);
    expect(reqWrite).not.toContain("'admin')");
    expect(reqWrite).toContain("newData.child('status').val() == 'pending'");
  });

  it('separates public franchise profiles from private franchise membership data', () => {
    const franchises = parsedRules.rules.franchises as {
      $tournamentId: RuleNode & {
        $franchiseId: {
          memberUids: RuleNode;
          purseRemaining: RuleNode;
          retainedCount: RuleNode;
        };
      };
    };
    // Legacy memberUids completely locked down
    expect(franchises.$tournamentId.$franchiseId.memberUids['.read']).toBe(false);
    expect(franchises.$tournamentId.$franchiseId.memberUids['.write']).toBe(false);

    // Private franchiseMembers readable only by admin, assigned auctioneer, or matching franchise members
    const franchiseMembers = parsedRules.rules.franchiseMembers as {
      $tournamentId: RuleNode & {
        $franchiseId: RuleNode;
      };
    };
    expect(String(franchiseMembers.$tournamentId['.read'])).toContain('tournamentOfficials');
    expect(String(franchiseMembers.$tournamentId.$franchiseId['.read'])).toContain('data.child(auth.uid).exists()');
    expect(String(franchiseMembers.$tournamentId.$franchiseId['.write'])).toContain("role').val() == 'admin'");
  });

  it('protects private player PII in /playerContacts and blocks PII inside public /players', () => {
    const players = parsedRules.rules.players as {
      $tournamentId: {
        $playerId: RuleNode;
      };
    };
    const validateExpr = String(players.$tournamentId.$playerId['.validate']);
    for (const piiField of [
      'email',
      'phone',
      'residentialAddress',
      'village',
      'dateOfBirth',
      'emergencyContactName',
      'emergencyContactPhone',
    ]) {
      expect(validateExpr).toContain(`!newData.hasChild('${piiField}')`);
    }

    const contacts = parsedRules.rules.playerContacts as RuleNode;
    expect(String(contacts['.read'])).toContain("role').val() == 'admin'");
    expect(String(contacts['.write'])).toContain("role').val() == 'admin'");
    expect(String(contacts['.read'])).toContain("status').val() == 'active'");
  });

  it('prevents public reads of draft tournaments and tournament subtrees', () => {
    const tournaments = parsedRules.rules.tournaments as RuleNode & { $tournamentId: RuleNode };
    expect(String(tournaments['.read'])).toContain("query.orderByChild == 'isPublished' && query.equalTo == true");
    expect(String(tournaments.$tournamentId['.read'])).toContain("data.child('status').val() != 'draft'");

    for (const publicSubtree of [
      'franchises',
      'players',
      'auctions',
      'auctionRounds',
      'draftOrders',
      'bids',
      'purchases',
      'retentions',
      'squads',
      'matches',
      'innings',
      'ballEvents',
      'scorecards',
      'partnerships',
      'fallOfWickets',
      'superOvers',
      'pointsTable',
      'playerStats',
      'announcements',
    ]) {
      const node = parsedRules.rules[publicSubtree] as { $tournamentId: RuleNode };
      expect(String(node.$tournamentId['.read'])).toContain("child('status').val() != 'draft'");
    }
  });

  it('restricts auctioneers and scorers strictly to assigned tournaments and assigned matches', () => {
    for (const auctionNode of ['auctions', 'auctionRounds', 'draftOrders', 'purchases', 'retentions', 'squads']) {
      const node = parsedRules.rules[auctionNode] as { $tournamentId: RuleNode };
      expect(String(node.$tournamentId['.write'])).toContain('tournamentOfficials');
      expect(String(node.$tournamentId['.write'])).toContain("role').val() == 'auctioneer'");
    }

    const matches = parsedRules.rules.matches as { $tournamentId: { $matchId: RuleNode } };
    const matchWrite = String(matches.$tournamentId.$matchId['.write']);
    expect(matchWrite).toContain("scorerTier').val() == 'chief_scorer'");
    expect(matchWrite).toContain("data.child('isScorecardLocked').val() != true");
    expect(matchWrite).toContain("newData.child('isScorecardLocked').val() == data.child('isScorecardLocked').val()");
    expect(matchWrite).toContain('tournamentOfficials');

    for (const scoreNode of ['innings', 'ballEvents', 'scorecards', 'partnerships', 'fallOfWickets', 'superOvers']) {
      const node = parsedRules.rules[scoreNode] as { $tournamentId: { $matchId: RuleNode } };
      const expr = String(node.$tournamentId.$matchId['.write']);
      expect(expr).toContain("isScorecardLocked').val() != true");
      expect(expr).toContain("assignedScorerUids').child(auth.uid).val() == true");
      expect(expr).toContain("chiefScorerUid').val() == auth.uid");
      expect(expr).toContain('tournamentOfficials');
    }

    const pointsWrite = String((parsedRules.rules.pointsTable as { $tournamentId: RuleNode }).$tournamentId['.write']);
    expect(pointsWrite).toContain("scorerTier').val() == 'chief_scorer'");
    expect(pointsWrite).toContain('tournamentOfficials');
  });

  it('restricts franchise bids to matching franchise membership and immutable audit logs', () => {
    const bids = parsedRules.rules.bids as { $tournamentId: { $bidId: RuleNode } };
    const bidWrite = String(bids.$tournamentId.$bidId['.write']);
    expect(bidWrite).toContain('!data.exists()');
    expect(bidWrite).toContain("newData.child('bidderUid').val() == auth.uid");
    expect(bidWrite).toContain("newData.child('amount').val() > 0");
    expect(bidWrite).toContain('franchiseMembers');

    const audit = parsedRules.rules.auditLogs as RuleNode & { $logId: RuleNode };
    expect(String(audit['.read'])).toContain("role').val() == 'admin'");
    const auditWrite = String(audit.$logId['.write']);
    expect(auditWrite).toContain('!data.exists()');
    expect(auditWrite).toContain("newData.child('actorUid').val() == auth.uid");
    expect(auditWrite).toContain("newData.child('actorRole').val() == root.child('users').child(auth.uid).child('role').val()");
  });

  it('locks backupMeta and tournamentArchives strictly to active Admins', () => {
    for (const adminNode of ['backupMeta', 'tournamentArchives']) {
      const node = parsedRules.rules[adminNode] as RuleNode;
      expect(String(node['.read'])).toContain("role').val() == 'admin'");
      expect(String(node['.read'])).toContain("status').val() == 'active'");
      expect(String(node['.write'])).toContain("role').val() == 'admin'");
      expect(String(node['.write'])).toContain("status').val() == 'active'");
    }
  });
});
