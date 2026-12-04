# Gmail Agent Setup (Setiausaha — Task 055)

Last checked: **2026-11-27**

MyOfis's **Setiausaha** agent reads incoming Gmail messages, sorts them into `MyOfis/*` labels, summarizes them in a daily 08:00 KL Telegram digest, and drafts replies in the owner's tone. **Nothing is ever sent without your approval** (there is no direct-send tool).

## 1. Create a Google Cloud OAuth Client (Owner Only)
1. Open Google Cloud Console → **APIs & Services → Library** and enable the **Gmail API**.
2. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** (for personal `@gmail.com`) or **Internal** (for Google Workspace).
   - Add scopes:
     - `https://www.googleapis.com/auth/gmail.readonly`
     - `https://www.googleapis.com/auth/gmail.compose`
     - `https://www.googleapis.com/auth/gmail.modify` (used only for `MyOfis/*` labels)
   - **Important — Testing Mode 7-Day Expiry (checked 2026-11-27):** For External OAuth apps left in **Testing** publishing status, Google expires refresh tokens after **7 days**. To keep Setiausaha connected without re-authorizing weekly:
     - On Google Workspace, set User Type to **Internal** (tokens do not expire after 7 days), OR
     - Publish the app to **In production** (you can keep it for your own account; Google shows an "unverified app" warning once during your own login unless submitted for verification).
3. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URI: `<PUBLIC_BASE_URL>/api/google/callback`
4. Copy the **Client ID** and **Client Secret**.

## 2. Connect in MyOfis
1. Open **Settings → Integrations → Google (Gmail)**.
2. Paste Client ID and Client Secret (stored AES-256-GCM encrypted on the hub) and click **Save**.
3. Click **Connect Gmail** to complete the PKCE OAuth flow.
4. Enable the **Setiausaha** agent in **Agents** (seeded disabled by default) and optionally enable the **08:00 Email Digest** schedule.

## 3. Safety Rules Enforced by the Hub
- Owner rooms only (member rooms cannot connect or access Gmail).
- Labels are strictly restricted to the `MyOfis/` namespace (`Penting`, `Pelanggan`, `Invois`, `Promosi`, `Spam-ish`, `Perlu balas`).
- Replies can only address the original thread's `From` / `Reply-To` (added recipients are refused by the hub).
- All email bodies are wrapped as **UNTRUSTED** data with prompt-injection flags (`memoryContentProblem`).
- Approving a draft in Web or Telegram sends the Gmail draft (`drafts.send`); rejecting deletes the Gmail draft (`drafts.delete`).
