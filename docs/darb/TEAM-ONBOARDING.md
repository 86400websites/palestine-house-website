# Controlled Beta: team onboarding

Use the **TEST** Supabase project and the dedicated Darb Beta Vercel project. Verify the project identity before making any change. The official website and Production database are separate. Do not invite additional users until the existing TEST Program Library member RPC exposure is accepted or resolved: approved TEST users can call it directly and may see published directory contact fields.

1. In TEST Auth, create or invite the selected user using the Supabase dashboard. Do not create users until the owner confirms the invite. Have the user set their own password through the normal Auth flow; do not send passwords in chat.
2. Check that the profile was created and is pending using the first query below. The repository defines an Auth trigger that creates the profile with approval false; verify it exists on TEST rather than assuming it fired.
3. An authorised TEST administrator approves only that user's profile using the approved administrative procedure. Never enable automatic approval.
4. Add the user's TEST Auth UUID to the server-only `DARB_BETA_USER_IDS` roster in the dedicated Beta Vercel project. Keep existing intended IDs. Redeploy that project so the updated setting takes effect. Do not copy Production identifiers or keys.
5. Confirm the user can sign in at `https://palestine-house-darb-beta.vercel.app/darb-beta`. Verify a pending user and an approved non-roster user are denied. With two authorised test accounts, check that neither can read the other's events, conversations or Word exports. Verify sign-out, sign-in persistence, and that an official-site session does not unlock Beta.

To revoke access, remove the user's UUID from the Beta roster and redeploy the dedicated Beta project; also withdraw TEST profile approval through the authorised administrative procedure. Verify denial after deployment, including an existing session. Removing approval can affect that user's other TEST platform access; coordinate with the owner. Preserve event data unless a separate deletion is authorised.

## Read-only TEST verification

Run in the TEST SQL editor only. Replace the placeholder locally with the selected TEST Auth UUID; do not share query output containing personal data.

```sql
select id, is_approved
from public.profiles
where id = '<TEST_USER_UUID>'::uuid;
```

```sql
select t.tgname, t.tgenabled, p.proname
from pg_trigger t
join pg_proc p on p.oid = t.tgfoid
where t.tgrelid = 'auth.users'::regclass
  and not t.tgisinternal
  and p.proname = 'handle_new_user';
```

The Vercel roster is configuration, not a database table; compare membership in the Vercel dashboard without disclosing roster values. Confirm the TEST Auth redirect allowlist includes the Beta origin before using password recovery. Do not rely on these queries alone to establish key provenance, event ownership or direct API permissions.
