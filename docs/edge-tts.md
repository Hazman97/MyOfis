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

# Pin to the commit Claude reviewed on 2026-12-05
git checkout edaed2afd2cdedcc4648380185d8d7cf7a1eee97

python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install flask==3.1.0 gevent==24.11.1 python-dotenv==1.0.1 edge-tts==7.4.2 emoji==2.14.1
```

- Use `edge-tts` 7.4.2 or newer. Microsoft refuses 7.2.0 (websocket HTTP 403, old `Sec-MS-GEC-Version`).
  When that happens again, run `pip install --upgrade edge-tts` in the venv and update the pin here.
- Upstream `server.py` always binds `0.0.0.0` and ignores `HOST`. Start it through this launcher instead, saved as
  `C:\Tools\openai-edge-tts\serve_local.py`, so it listens on `127.0.0.1:5050` only:

```python
# MyOfis launcher: serve the upstream app on loopback only (upstream server.py binds 0.0.0.0).
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "app"))
os.chdir(HERE)
from gevent.pywsgi import WSGIServer
from server import app, PORT
WSGIServer(("127.0.0.1", PORT), app).serve_forever()
```

## 2. Configure `.env` (Loopback + Own API Key)

Create `C:\Tools\openai-edge-tts\.env`:

```env
API_KEY=change-this-to-a-long-random-secret
PORT=5050
DEFAULT_VOICE=ms-MY-YasminNeural
DEFAULT_RESPONSE_FORMAT=mp3
DEFAULT_SPEED=1.0
```

- Always bind to `127.0.0.1:5050` (never expose port `5050` on the LAN or Cloudflare Tunnel).
- Use a dedicated random `API_KEY` (never reuse `SECRETS_KEY` or `LOCAL_AUTH_TOKEN`).

## 3. Run Under PM2 & Add to MyOfis Services

Add it to the PM2 ecosystem file (on the owner's PC: `C:\Users\Hazman\ecosystem.config.js`, started at boot by
`pm2-startup.ps1`):

```js
{
  name: "edge-tts",
  cwd: "C:/Tools/openai-edge-tts",
  script: "serve_local.py",
  interpreter: "C:/Tools/openai-edge-tts/.venv/Scripts/python.exe",
  env: { PATH: "C:\\ffmpeg\\bin;" + process.env.PATH },
}
```

The owner's PM2 daemon runs elevated, so to start it before the next boot use an **admin** PowerShell:
`pm2 start C:\Users\Hazman\ecosystem.config.js --only edge-tts; pm2 save`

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
