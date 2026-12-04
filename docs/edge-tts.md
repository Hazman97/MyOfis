# Local Edge TTS Server (No Docker)

MyOfis's `explainer_render` tool (used by **Cikgu Info / `cikgu-tech`**) synthesises Malay voice-overs through the hub's **Settings → Integrations → TTS** card (`POST /api/runner/tts`). You can run a free local OpenAI-compatible Edge TTS server on the hub PC without Docker.

> **Important (unofficial service):** `edge-tts` calls Microsoft Edge's online "Read Aloud" endpoint. It is unofficial and has no uptime guarantee. If Microsoft blocks or rate-limits it, `explainer_render` automatically falls back to silent on-screen text and records a note on the draft.

## Licence Check

- **Server wrapper:** [`travisvn/openai-edge-tts`](https://github.com/travisvn/openai-edge-tts) — licensed under **GNU General Public License v3.0 (GPL-3.0)**. The repository notes it is intended for **personal use** (contact the author for enterprise/commercial use).
- **Upstream Python library:** [`rany2/edge-tts`](https://github.com/rany2/edge-tts) — licensed under **LGPL-3.0**.
- Because MyOfis talks to this server only over local HTTP (`http://127.0.0.1:5050/v1`) as an external process, no GPL code is bundled into MyOfis.

## 1. Install in a Python Virtual Environment (Windows / PowerShell)

Pick a folder outside the MyOfis repository (for example `C:\Tools\openai-edge-tts`).

```powershell
mkdir C:\Tools -Force
cd C:\Tools
git clone https://github.com/travisvn/openai-edge-tts.git
cd openai-edge-tts

# Pin to a reviewed commit (replace with the commit SHA you verified on GitHub)
git log -n 1 --oneline

python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install flask==3.1.0 gevent==24.11.1 python-dotenv==1.0.1 edge-tts==7.2.0 emoji==2.14.1
```

## 2. Configure `.env` (Loopback + Own API Key)

Create `C:\Tools\openai-edge-tts\.env`:

```env
API_KEY=change-this-to-a-long-random-secret
HOST=127.0.0.1
PORT=5050
DEFAULT_VOICE=ms-MY-YasminNeural
DEFAULT_RESPONSE_FORMAT=mp3
DEFAULT_SPEED=1.0
```

- Always bind to `127.0.0.1:5050` (never expose port `5050` on the LAN or Cloudflare Tunnel).
- Use a dedicated random `API_KEY` (never reuse `SECRETS_KEY` or `LOCAL_AUTH_TOKEN`).

## 3. Run Under PM2 & Add to MyOfis Services

Start it with PM2 using the venv Python directly:

```powershell
pm2 start C:\Tools\openai-edge-tts\app\server.py `
  --name edge-tts `
  --interpreter C:\Tools\openai-edge-tts\.venv\Scripts\python.exe `
  --cwd C:\Tools\openai-edge-tts
pm2 save
```

Add `edge-tts` to the Services allow-list in **System → Services** (example):

```text
myofis-hub, myofis-runner, myofis-watchdog, edge-tts
```

You can then check or restart it from **System → Services** or Telegram (`/services`, `/svcrestart edge-tts`).

## 4. Connect in MyOfis (Settings → Integrations → TTS)

Fill in the TTS card:

| Field | Value |
|---|---|
| **Base URL** | `http://127.0.0.1:5050/v1` |
| **API Key** | The `API_KEY` from `.env` above |
| **Model** | `tts-1` |
| **Voice** | `ms-MY-YasminNeural` (female BM) or `ms-MY-OsmanNeural` (male BM) |
| **Speed** | `1.0` |

Click **Save**, then click **Test**. You should hear/receive a short Malay MP3 sample.
