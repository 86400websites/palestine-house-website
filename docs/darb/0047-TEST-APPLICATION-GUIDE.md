# Migration 0047 — TEST review package

> **Superseded on 29 December 2026.** Use [`0049-TEST-APPLICATION-GUIDE.md`](./0049-TEST-APPLICATION-GUIDE.md): 0047 is applied only together with 0049, 0050 and 0051. The text below is kept as the record of the earlier review.

**Status: NO-GO pending review of the revised SQL.** The previously reproduced price-per-guest classification, structured text/value conflict and legacy-reconciliation failures were corrected and retested locally. The revised SQL has not yet been independently reviewed or tested with genuinely concurrent database sessions. TEST's possible legacy conflicts still need individual owner review. Do not apply 0047 merely because these queries run successfully.

The owner has reported that TEST already has 0044, 0046 and 0048; this package does not independently verify hosted state. The migration depends on the existing 0035/0036 planning and authentication functions and 0046 draft objects. It can be reviewed against the actual TEST order (0044 → 0046 → 0048 → 0047); it does **not** require experimental 0045. Keep 0045 disabled.

## Preflight and stop conditions

1. Independently select the dedicated Supabase **TEST** project in the dashboard. Confirm the project identity there; do not use Production. Open its SQL editor under an administrator account. Do not paste credentials into the editor or reports.
2. Pause Beta writes while taking aggregate counts and, later, applying/verifying SQL. In a new editor tab, run `docs/darb/0047-PREFLIGHT-READONLY.sql` in full. It contains only read-only queries and returns aggregate counts, schema metadata, policies and grants—not event contents or identifiers.
3. Stop if a prerequisite table, column or function is absent; an unexpected 0047 object already exists; RLS, policy or privilege results differ from the script comments; or any query errors. Inspect any extra permissive policies. A retained history table from an earlier rollback is an existing object that needs a separate reapplication review, not a first application.
4. Nonzero potential legacy-conflict, malformed-structured or unclassified-confirmed counts require owner review and an explicit reconciliation plan. The counts are conservative heuristics and cannot establish that no other conflicts exist. Do not guess which decision wins or bulk-edit event data.
5. Record only the aggregate event, pending-draft and accepted-resource counts for the post-check. Quiescing writes matters: otherwise count differences do not by themselves prove data loss.
6. Stop until the final 0047 SQL, rollback, grants and application compatibility have been independently reviewed; local real-schema, rollback and relevant integration checks pass; and the owner has separately authorised TEST application. The current local 0047 covers attendance, not the requested full set of single-valued subjects. Concurrent-session testing remains outstanding unless separately reported as passed.

## Owner-led review of legacy conflicts — no database changes

The preflight's possible-conflict counts are intentionally broad heuristics; they are not a list of confirmed errors and do not use the stricter revised parser. Each event owner should privately open their own TEST event and compare the saved attendance, confirmed decision text and relevant plan prose. With the owner's input, record which statements are historical, which value is intended now, and which entries are genuinely independent decisions (for example, a cost per guest is not attendance). Keep any notes private and avoid copying contact data. If a record is ambiguous, leave it unchanged and mark it for individual review. Do not edit decisions or apply the current migration as a reconciliation method before independent review and owner approval.

After a corrected migration and workflow are independently reviewed, test reconciliation on representative non-sensitive TEST fixtures first. Verify the owner can explicitly identify the decision to supersede, the old decision is retained in history, unrelated decisions and plan data remain intact, and the final structured value and text agree. Only then agree a separate, owner-authorised procedure for each real event. No automatic title matching or bulk historical edits.

## Apply after those conditions and separate authorisation

1. Keep TEST writes paused. In the verified TEST project's SQL editor, open the final reviewed `supabase/sql/migrations/0047_darb_decision_history.up.sql`. Verify the file is the exact reviewed version and contains the complete transaction; execute it once. If it errors, stop and inspect the transaction outcome before any retry. Do not modify 0044, 0046, 0048 or migration-history records to force an order.
2. Run `docs/darb/0047-POST-MIGRATION-VERIFY.sql`. Each section states expected results. Verify the trigger and functions exist, SECURITY DEFINER functions use their specified empty search paths, RLS and owner policy are present, anonymous access is denied, and grants for 0046/0048 remain unchanged. Compare aggregate event, pending-draft and accepted-resource counts against the paused preflight; investigate any differences.
3. Only after verification and coordinated application-code availability, restore access and perform the smoke tests below. The application may currently run with 0047 absent, but an attempt to use the new atomic attendance correction requires its new RPC. Rolling back only SQL while leaving the new UI active makes that operation unavailable; do not represent the correction as working.

## Manual browser smoke test after application

Using approved TEST accounts and non-sensitive test data: create an event with 50 guests and a £1,500 budget, retain a timed programme and an accepted resource, then generate a draft and an attendance proposal for 100. Review the old and proposed values, explicitly select the previous attendance decision, and save. Verify 100 and £15 per guest in the saved plan, context on the next turn, Word and an actual PDF; verify the prior decision appears in history, the schedule and resource remain, and refresh/reopen preserves them. Test dismissal, a stale draft and a second user's access separately. Live Gemini calls require the owner's separate approval. Treat a failed check as a stop, not an invitation to adjust RLS or production settings.

## Rollback

Pause TEST writes and coordinate application rollback first. After explicit approval, execute the matching reviewed `supabase/sql/migrations/0047_darb_decision_history.down.sql` in TEST and verify the resulting functions and policies. It removes the new guard and correction RPC, restores the earlier event-update function, and **retains the owner-scoped history table and its data**; it does not roll back 0046 or 0048. Consequently, older update behaviour returns and confirmed decisions no longer have the new guard. Reapplication must inspect the retained table, its schema, grants and policies first; `CREATE TABLE IF NOT EXISTS` does not repair an incompatible object. Never drop retained history simply to make reapplication succeed.

The existing direct Program Library member RPC exposure is a separate security release concern. This migration does not resolve or change it.
