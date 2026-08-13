import { describe, expect, it } from 'vitest';
import { planMigration } from '../src/db/body-profiles.js';

/**
 * Migrating a signed-out body scan into an account on first sign-in.
 *
 * This is the kind of code that silently drops data: it runs once, at a moment
 * the user is not looking at it, and if it gets the idempotency wrong the
 * symptom is either a duplicated scan or — far worse — a lost one. The user's
 * body profile is the only thing in this product they cannot trivially
 * recreate, so the decision logic is pure and tested rather than tangled into
 * the database call.
 */
describe('anonymous → signed-in profile migration', () => {
  it('inserts when the account has no profile', () => {
    expect(planMigration([], 'local-abc')).toEqual({ action: 'insert' });
  });

  it('is idempotent — the same local scan does not migrate twice', () => {
    // Signing out and back in, or signing in on a second machine that still
    // holds the same local profile, must not duplicate the scan.
    const existing = [{ id: 'row-1', clientProfileId: 'local-abc' }];

    expect(planMigration(existing, 'local-abc')).toEqual({
      action: 'already_migrated',
      existingId: 'row-1',
    });
  });

  it('does not overwrite a scan the account already has', () => {
    // Arriving with a local scan when the account holds a different one means
    // the user scanned elsewhere. The account's scan wins — it may have been
    // taken more carefully, and silently replacing it is not ours to do.
    const existing = [{ id: 'row-server', clientProfileId: null }];

    expect(planMigration(existing, 'local-abc')).toEqual({
      action: 'account_already_has_profile',
      existingId: 'row-server',
    });
  });

  it('matches the right scan when the account holds several', () => {
    const existing = [
      { id: 'row-3', clientProfileId: 'local-ccc' },
      { id: 'row-2', clientProfileId: null },
      { id: 'row-1', clientProfileId: 'local-abc' },
    ];

    expect(planMigration(existing, 'local-abc')).toEqual({
      action: 'already_migrated',
      existingId: 'row-1',
    });
  });

  it('prefers the newest profile when declining to overwrite', () => {
    // listProfilesForUser orders newest first, so index 0 is the current scan.
    const existing = [
      { id: 'newest', clientProfileId: null },
      { id: 'oldest', clientProfileId: null },
    ];

    expect(planMigration(existing, 'local-new')).toEqual({
      action: 'account_already_has_profile',
      existingId: 'newest',
    });
  });

  it('never returns insert when any row could be reused', () => {
    // The property that actually matters: insert is only ever correct on an
    // empty account, because every other branch would create a duplicate.
    const cases: Array<Array<{ id: string; clientProfileId: string | null }>> = [
      [{ id: 'a', clientProfileId: 'local-abc' }],
      [{ id: 'a', clientProfileId: null }],
      [
        { id: 'a', clientProfileId: 'other' },
        { id: 'b', clientProfileId: null },
      ],
    ];

    for (const existing of cases) {
      expect(planMigration(existing, 'local-abc').action).not.toBe('insert');
    }
  });
});
