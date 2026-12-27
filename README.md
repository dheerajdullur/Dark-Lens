# DarkLens

A Chrome side panel and a small Python backend that point out dark patterns on a checkout or sale page, in plain words and with the real numbers.

## Try deal history without an API key

Use Python 3.12+ to run the fictional shops from a checkout of this branch.

~~~powershell
git clone --branch feat/deal-intelligence https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python -m demo.server
~~~

Load the folder containing manifest.json as an unpacked extension in Chrome developer mode. Open [the two-bar simulation](http://127.0.0.1:8080/offers.html?shop=bars), click the extension toolbar icon and use **Check deal locally** in the side panel. This button never calls the backend.

1. Check the initial ₹89 online total. Select Cash on delivery yourself and check again. The COD total is ₹208, with a seven-day estimate versus one day online.
2. Click **+ 6 minutes** and check again. The shop restarted the 15-minute clock. The panel reports that the deadline moved.
3. Click **+ 1 day** and check again. Repeat twice more. The same ₹89 was available after three deadlines. The median of the three previous daily samples is ₹89 even though the reference price is ₹225.
4. Compare [the genuine sale](http://127.0.0.1:8080/offers.html?shop=honest) before and after advancing a day. It rises to ₹225. The [reading lamp](http://127.0.0.1:8080/offers.html?shop=shipping) displays two conflicting delivery estimates.
5. For a clean rehearsal use **Clear all scan history** and reset the demo clock. This clears the extension's saved samples for all sites and the old countdown history.

All shops and timestamps in this walkthrough are simulations. The demo controls only affect the local offers.html fixture. [More on evidence and limitations](docs/deal-history.md).

## Review this offer

The original checkout review is a separate workflow. It uses the Python backend.

1. The extension reads the open page (including web components and split prices) and paints over every form input, frame, and detected email, phone, UPI ID, OTP/PIN, card number, Aadhaar, PAN, GSTIN, and labelled address. Unlabelled plain-text names outside inputs may remain visible — review the picture before sending.
2. On a checkout you see that picture and decide whether to send it. A sale page skips the picture preview and sends timing and price information without the visible page text or picture.
3. On a checkout, Gemini (`gemini-helium`) points at tricks and must quote the page. Quotes that are not on the page are thrown away.
4. Python does the rupee and countdown maths. Gemini never calculates.

## Run it on Windows

You need Python 3.12 or newer, Git, Chrome, and a Gemini API key from https://aistudio.google.com/apikey. The key is set in the terminal and never goes into the repository.

**1. Get the code** (PowerShell)

```powershell
git clone --branch feat/deal-intelligence https://github.com/dheerajdullur/Dark-Lens.git
cd Dark-Lens
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
```

**2. Start the backend** in the same window, and leave it open

```powershell
$env:GEMINI_API_KEY = "paste your key here"
.venv\Scripts\python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000/healthz. It should say `"status":"ok"` and `"gemini":true`. `"gemini":false` means the key was not set in this window.

**3. Start the demo shops** in a second PowerShell window, in the same folder

```powershell
.venv\Scripts\python -m demo.server
```

Open http://127.0.0.1:8080/. You should see the checkout demos and six local offer simulations.

**4. Load the extension**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Press **Load unpacked** and pick the `Dark-Lens` folder itself, the one with `manifest.json` in it.
3. Pin DarkLens to the toolbar.

After changing extension code, press the reload arrow on its card and reopen the side panel.

## Try the demo

Open a demo page, then click the DarkLens icon while that page is in front. That click is what allows it to read the page.

| Page | Do this | You should see |
|---|---|---|
| Checkout | **Review this offer**, look at the masked picture, **Send redacted check** | ₹1,447 today, ₹1,048 without the add-on, three notes |
| Checkout | untick Protect+ on the page, then **Compare Before & After** | the total went down by ₹399 |
| Checkout with a bundle price | untick Protect+, then **Compare Before & After** | ₹1,447 → ₹1,099 (only ₹348 less, because a ₹51 bundle discount was dropped; no faint fee or upsell on this variant) |
| Checkout, plain | the same | nothing flagged |
| Sale A | Review, **Skip 6 minutes**, reload, Review, **Skip past the end**, Review | the end time holds, and the price goes up to ₹699 |
| Sale B | the same steps | the end time moves, and the price is still ₹499 after the end |

## If something goes wrong

| What you see | Why |
|---|---|
| Could not reach the checking service | the backend window is closed, or not on port 8000 |
| Couldn't check the wording on this page | Gemini failed or took over 7 seconds; the rupee totals still count. Send it again |
| Cannot read this page | click the DarkLens icon again on that tab; `chrome://` pages can never be read |

## Tests

```powershell
.venv\Scripts\python -m pytest -q      # backend, no Gemini calls
node --test                            # extension; needs Node 22 or newer
```

`node --test` also runs the whole demo in Chrome for Testing if it finds one: run `npx @puppeteer/browsers install chrome@stable` here first, or set `DARKLENS_CHROME` to its `chrome.exe`. It uses a stand-in backend. To send the same demo through the running backend and real Gemini, set `$env:DARKLENS_BACKEND = "http://127.0.0.1:8000"` first. Screenshots go to `tests/e2e/shots/`.

`eval/` measures Gemini against simple keyword rules. It makes real Gemini calls.

## Where things are

| Folder | What |
|---|---|
| `ui/`, `services/`, `preview.html` | the side panel; `preview.html` opens it with sample data and no backend (see `UI.md`) |
| `extension/core/` | reads and masks the page |
| `extension/adapters/` | connects the page reader and backend to the panel |
| `backend/` | FastAPI, Gemini, money and timer checks |
| `demo/` | the invented shops and offer simulator |
| `docs/archive/` | archived historical plan, evidence register, and 66 text fixtures |
| `plan.md` | concise current build status and test results |

The backend address is `backendUrl` in `extension/core/config.js`. For Cloud Run later, change it there and in `host_permissions` in `manifest.json`, and set `ALLOWED_EXTENSION_ID` and `RATE_LIMIT_PER_MIN` on the service.

`google-genai>=2.33.0` sets `store=False` on every `generate_content` call (confirm zero stored request rows in Google AI Studio Logs before sending real shopper pages).

DarkLens never clicks anything on the page, and nothing it says is a legal judgement.
