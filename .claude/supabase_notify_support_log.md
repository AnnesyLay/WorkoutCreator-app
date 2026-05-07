# Email notifications for `support-logs` uploads

How to wire up "I get an email every time the app sends a log file to the
`support-logs` Supabase Storage bucket." Setup is one-time and lives entirely
in the Supabase dashboard + a Resend account. ~15 min total.

Final flow: **app uploads `.log` to bucket → Database Webhook fires →
Edge Function calls Resend → email lands in inbox.**

---

## Step 1 — Resend account + API key (3 min)

1. Sign up at https://resend.com with `tapesome@gmail.com`.
2. **API Keys → Create API Key**. Name it `support-log-notify`. Copy the
   `re_…` value immediately (only shown once); save for Step 3.
3. Use Resend's test sender `onboarding@resend.dev` for now — no domain
   verification needed. The catch: it can ONLY email the address you
   signed up with. That's fine here since logs go to you anyway. To
   broaden the recipient list later, verify a sending domain in Resend
   and update the `from:` line in the Edge Function.

## Step 2 — Edge Function (5 min, all in dashboard)

Supabase Dashboard → **Edge Functions → Create a new function**:

- **Name**: `notify-support-log`
- Paste the code below
- Click **Deploy**

```ts
// notify-support-log/index.ts
// Triggered by a Database Webhook on INSERT into storage.objects.
// Filters to bucket_id='support-logs' (other buckets ignored), then
// sends a one-line email via Resend.
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const NOTIFY_EMAIL   = Deno.env.get("NOTIFY_EMAIL")!;
const PROJECT_REF    = Deno.env.get("PROJECT_REF") ?? "";

serve(async (req) => {
  try {
    const payload = await req.json();
    const record = payload?.record;
    if (!record || record.bucket_id !== "support-logs") {
      return new Response("ignored", { status: 200 });
    }

    const fileName   = record.name ?? "(unknown)";
    const fileSize   = record.metadata?.size ?? "?";
    const uploadedBy = record.owner_id ?? "(anonymous)";
    const dashUrl    = PROJECT_REF
      ? `https://supabase.com/dashboard/project/${PROJECT_REF}/storage/buckets/support-logs`
      : "https://supabase.com/dashboard";

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: "WorkoutCreator <onboarding@resend.dev>",
        to: NOTIFY_EMAIL,
        subject: "support-log - WorkoutCreator",
        text: [
          "New support log uploaded.",
          "",
          `File:  ${fileName}`,
          `Size:  ${fileSize} bytes`,
          `User:  ${uploadedBy}`,
          "",
          `Open:  ${dashUrl}`
        ].join("\n")
      })
    });

    if (!r.ok) {
      const err = await r.text();
      return new Response(`resend error: ${err}`, { status: 500 });
    }
    return new Response("sent", { status: 200 });
  } catch (e) {
    return new Response(`error: ${e?.message || e}`, { status: 500 });
  }
});
```

## Step 3 — Function secrets (2 min)

Edge Functions → `notify-support-log` → **Secrets**:

| Key               | Value                                         |
|-------------------|-----------------------------------------------|
| `RESEND_API_KEY`  | the `re_…` key from Step 1                    |
| `NOTIFY_EMAIL`    | `tapesome@gmail.com`                          |
| `PROJECT_REF`     | `kguivlrjfhjvrvdlfhxc` (from the Supabase URL)|

## Step 4 — Database Webhook (3 min)

Database → **Webhooks → Create a new hook**:

- **Name**: `support_log_uploaded`
- **Table**: schema `storage` → table `objects`
- **Events**: tick **Insert** only (uncheck Update / Delete)
- **Webhook type**: **Supabase Edge Functions**
- **Edge Function**: `notify-support-log`
- **HTTP Method**: POST
- **HTTP Headers**: keep the default `Content-type: application/json`.
  Supabase auto-injects the function's auth header for its own functions.

Save.

> The webhook fires on every Storage upload across every bucket — the
> dashboard doesn't filter by `bucket_id`. The function ignores non-
> `support-logs` writes in its first four lines, so the cost is just an
> early-return invocation. If Storage gets heavy across other buckets
> later, swap the webhook for a Postgres trigger with a
> `WHEN NEW.bucket_id = 'support-logs'` clause.

---

## Smoke test

1. App → drawer → Log console → **Send to developer**.
2. Inbox within ~5 seconds.
3. Subject: `support-log - WorkoutCreator`. Body lists filename, size,
   uploader, and a link to the bucket in the dashboard.

If nothing arrives:

- **Resend dashboard → Logs** — if delivery shows here, it's a mail-client
  thing (check spam, Promotions tab).
- **Supabase Dashboard → Edge Functions → notify-support-log → Logs** —
  errors show with reason. Usual suspects: missing/wrong secret,
  webhook payload shape mismatch, or Resend domain not verified.

---

## SMS variant (later, if needed)

Same wiring, swap Resend for Twilio or MessageBird (both expose a
similar `POST /messages` API). SMS costs ~$0.01–0.04 per message, so
unless a phone-buzz is meaningfully faster than email for triage, stay
on email.
