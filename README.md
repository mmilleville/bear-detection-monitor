# Bear Detection Monitor

Polls your HuntControl trail camera gallery every 5 minutes and sends a push notification via [ntfy.sh](https://ntfy.sh) when a new Bear detection appears.

## How it works

1. Logs in to HuntControl (`member.huntcontrol.com`) to get a JWT token
2. Calls the `image/gallery_v4` API with `categories: ["Bear"]` filter
3. Compares the latest detection ID against the last-seen ID stored in `last_seen.json`
4. If a new detection is found, POSTs a notification to your ntfy.sh topic
5. Repeats every 5 minutes (configurable)

## Local development

1. Copy `.env.example` to `.env` and fill in your credentials:
   ```
   cp .env.example .env
   ```

2. Install dependencies:
   ```
   npm install
   ```

3. Run the monitor:
   ```
   node monitor.js
   ```

## Setting up ntfy.sh notifications

1. Install the **ntfy** app on your phone (iOS or Android — free, no account needed)
2. In the app, tap **+** and subscribe to a topic name you make up — e.g. `mitch-bear-alerts`
3. Set `NTFY_TOPIC=mitch-bear-alerts` in your `.env`
4. Done — you'll receive push notifications when bears are detected

## Deploy to Render.com (free tier)

### Step 1 — Push to GitHub
Make sure your code is pushed to a GitHub repository (credentials must NOT be committed).

### Step 2 — Create a new Render service
1. Go to [render.com](https://render.com) and sign in
2. Click **New +** → **Background Worker**
3. Connect your GitHub repository
4. Render will auto-detect the `render.yaml` configuration

### Step 3 — Set environment variables
In the Render dashboard for your service, go to **Environment** and add:

| Variable | Value |
|---|---|
| `HUNTCONTROL_USERNAME` | Your HuntControl email |
| `HUNTCONTROL_PASSWORD` | Your HuntControl password |
| `NTFY_TOPIC` | Your ntfy topic name |
| `POLL_INTERVAL_MINUTES` | `5` (or adjust as desired) |

### Step 4 — Deploy
Click **Save Changes** → Render will deploy and start the worker. Check the **Logs** tab to confirm it's polling.

### Notes on Render free tier
- The free tier for background workers provides 750 hours/month — enough to run continuously
- The `disk` config in `render.yaml` persists `last_seen.json` across restarts so you don't get duplicate alerts
- If you see the service sleeping, upgrade to the Starter plan ($7/mo) or use a paid tier

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `HUNTCONTROL_USERNAME` | Yes | — | HuntControl login email |
| `HUNTCONTROL_PASSWORD` | Yes | — | HuntControl password |
| `NTFY_TOPIC` | Yes | — | ntfy.sh topic to publish to |
| `POLL_INTERVAL_MINUTES` | No | `5` | How often to check for new detections |
