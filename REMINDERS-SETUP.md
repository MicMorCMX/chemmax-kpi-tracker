# End-of-shift reminders — setup (about 15 minutes, once)

Staff who haven't logged their KPIs get a phone notification at the end of their shift. Tapping it opens the app.

Nothing you've already set up changes: pharmacies, staff, PINs, KPIs and shifts all stay as they are.

**Already set reminders up with the earlier version?** Only do steps 3 and 4 again (new secrets, re-run the schedule), then push the new version to GitHub. Staff tap **Turn on reminders** once more.

Files you'll use from this folder:

- `supabase/reminders.sql`
- `supabase/functions/send-reminders/index.ts`
- `reminder-secrets.txt` (private bundle, never commit it)
- `reminders-schedule.sql` (private bundle, contains the cron secret)

---

## Step 1 — Add the reminder tables (2 min)

Supabase → **SQL Editor** → **+ New query** → paste all of `supabase/reminders.sql` → **Run**.
You should see *Success. No rows returned.*

## Step 2 — Create the sending function (5 min)

1. Supabase → **Edge Functions** (left menu) → **Deploy a new function** → **Via Editor**.
2. Delete the sample code in the editor, then paste in all of `supabase/functions/send-reminders/index.ts`. Open it in TextEdit, press ⌘A then ⌘C.
3. Set the **function name** to exactly `send-reminders`. The name box is near the Deploy button.
4. Click **Deploy function**.
5. Once deployed, open the function's **Details** (or **Settings**) tab and turn **off** "Verify JWT" / "Enforce JWT verification". Click Save if there's a button. The function has its own password (the CRON_SECRET), so this is safe.

## Step 3 — Add the secrets (3 min)

Supabase → **Edge Functions** → **Secrets** (sometimes under *Manage secrets*).

Add these four from `reminder-secrets.txt`, one name and value at a time, then **Save**:

| Name | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | from the file |
| `VAPID_PRIVATE_KEY` | from the file |
| `VAPID_SUBJECT` | from the file |
| `CRON_SECRET` | from the file |

## Step 4 — Run it every 5 minutes (1 min)

Supabase → **SQL Editor** → **+ New query** → paste all of `reminders-schedule.sql` → **Run**.
The last result should show one row: `pn-kpi-reminders | */5 * * * * | true`.

## Step 5 — App

Nothing to do: the app on https://kpi.cmxmembers.com.au already includes the reminder screens.

---

## Turning it on

**Store managers:** manager portal (https://kpi.cmxmembers.com.au/manage) → pharmacy → **Store** tab → **End-of-shift reminders**. Set the time (about 15 minutes before closing), tick the days the store is open, and tap **Turn on reminders**.

**Staff (once each):**
1. Open the app **from the home-screen icon**. On iPhone, reminders only work from the icon, not from Safari.
2. Scroll down to **End-of-shift reminder** and tap **Turn on reminders**, then **Allow**.
3. A test notification "Reminders are on" pops up straight away.
4. Staff on different shifts can tap **Change time** and choose their own time and days.

**Who gets reminded:** only staff who haven't logged a shift that day, on reminder days, within the hour after the reminder time. Nobody is reminded twice in a day.

## Testing it

1. In the **Store** tab, set the reminder time to **5 minutes from now** and save.
2. On a test phone, sign in as a staff member who hasn't logged today and turn reminders on.
3. Wait up to 10 minutes. The notification should arrive.
4. Set the time back to normal afterwards.

## If reminders don't arrive

- **Supabase → Edge Functions → send-reminders → Logs** shows each run. A run that returns `"due":0` worked but found nobody due.
- **"Forbidden" in the logs:** the CRON_SECRET in Secrets doesn't match `reminders-schedule.sql`. Copy it again exactly.
- **"401" in the logs, or the function never runs:** JWT verification is still on (step 2.5).
- **Staff panel says "Notifications are blocked":** the staff member tapped Don't Allow. Fix it in the phone's Settings → Notifications → ChemMax KPIs.
- **iPhone shows no "Turn on reminders" button:** the app was opened in Safari instead of from the home-screen icon.

If you ever re-run `schema.sql`, run `reminders.sql` again afterwards.
