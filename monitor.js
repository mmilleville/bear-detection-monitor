#!/usr/bin/env node

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE_API = 'https://member.huntcontrol.com/api_react_token_v3';
const IMAGE_CDN = 'https://d7s85wyrr26qk.cloudfront.net';
const STATE_FILE = path.join(__dirname, 'last_seen.json');
const POLL_INTERVAL_MS = (parseInt(process.env.POLL_INTERVAL_MINUTES) || 5) * 60 * 1000;

const HUNTCONTROL_USERNAME = process.env.HUNTCONTROL_USERNAME;
const HUNTCONTROL_PASSWORD = process.env.HUNTCONTROL_PASSWORD;
const NTFY_TOPIC = process.env.NTFY_TOPIC;

if (!HUNTCONTROL_USERNAME || !HUNTCONTROL_PASSWORD || !NTFY_TOPIC) {
  console.error('Missing required env vars: HUNTCONTROL_USERNAME, HUNTCONTROL_PASSWORD, NTFY_TOPIC');
  process.exit(1);
}

function request(url, options = {}, body = null, binary = false) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(url, options, res => {
      const chunks = [];
      res.on('data', chunk => { chunks.push(chunk); });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body: binary ? buf : buf.toString() });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function fetchImageBytes(imageName) {
  const url = `${IMAGE_CDN}/${imageName}`;
  const res = await request(url, {
    headers: {
      'Referer': 'https://v2.huntcontrol.com/',
      'User-Agent': 'Mozilla/5.0',
    },
  }, null, true);
  if (res.status !== 200) throw new Error(`Image fetch failed: ${res.status} ${url}`);
  return res.body;
}

async function login() {
  const url = `${BASE_API}/auth/login?password=${encodeURIComponent(HUNTCONTROL_PASSWORD)}&username=${encodeURIComponent(HUNTCONTROL_USERNAME)}`;
  const res = await request(url, { method: 'GET' });
  if (res.status !== 200) throw new Error(`Login failed: ${res.status} ${res.body}`);
  const data = JSON.parse(res.body);
  if (!data.success) throw new Error(`Login error: ${data.data?.message}`);
  return data.data.jwt;
}

async function fetchBearImages(jwt) {
  const body = JSON.stringify({
    cameras: [],
    categories: ['Bear'],
    tags: [],
    fromDate: '',
    toDate: '',
    fromHour: -1,
    toHour: -1,
    sort: 'DESC',
    order_by: 'time',
    last_id: -1,
    last_time: '',
    length: 36,
    video_only: 0,
    favorite_only: 0,
    xl_only: 0,
    is_trash: 0,
  });

  const res = await request(`${BASE_API}/image/gallery_v4`, {
    method: 'POST',
    headers: {
      'authorization': jwt,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    },
  }, body);

  if (res.status !== 200) throw new Error(`Gallery fetch failed: ${res.status}`);
  const data = JSON.parse(res.body);
  return data?.data || [];
}

async function sendNotification(images) {
  const count = images.length;
  const latest = images[0];
  const camera = latest.camera_name || latest.camera_id || 'unknown camera';
  const time = latest.time;
  const title = `Bear detected on ${camera}!`;
  const msg = `${count} new bear detection${count > 1 ? 's' : ''}. Camera: ${camera} at ${time}`;

  // Fetch the actual image to attach to the notification
  let imageBytes = null;
  try {
    imageBytes = await fetchImageBytes(latest.image_name);
    console.log(`[${now()}] Fetched image: ${latest.image_name} (${imageBytes.length} bytes)`);
  } catch (err) {
    console.warn(`[${now()}] Could not fetch image: ${err.message}`);
  }

  if (imageBytes) {
    // Send image as attachment — ntfy renders it inline on mobile
    const filename = latest.image_name.split('/').pop();
    const res = await request(`https://ntfy.sh/${NTFY_TOPIC}`, {
      method: 'POST',
      headers: {
        'Title': title,
        'Message': msg,
        'Priority': 'high',
        'Tags': 'bear',
        'Filename': filename,
        'Content-Type': 'image/jpeg',
        'Content-Length': imageBytes.length,
      },
    }, imageBytes);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`ntfy notification failed: ${res.status} ${res.body}`);
    }
  } else {
    // Fallback: text-only notification with image URL
    const imageUrl = `${IMAGE_CDN}/${latest.image_name}`;
    const body = `${msg}\n${imageUrl}`;
    const res = await request(`https://ntfy.sh/${NTFY_TOPIC}`, {
      method: 'POST',
      headers: {
        'Title': title,
        'Priority': 'high',
        'Tags': 'bear',
        'Content-Type': 'text/plain',
        'Content-Length': Buffer.byteLength(body),
      },
    }, body);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`ntfy notification failed: ${res.status} ${res.body}`);
    }
  }

  console.log(`[${now()}] Notification sent: ${msg.replace('\n', ' | ')}`);
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { lastSeenTime: null, lastSeenId: null };
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function now() {
  return new Date().toISOString();
}

async function poll() {
  console.log(`[${now()}] Polling for bear detections...`);
  try {
    const jwt = await login();
    const images = await fetchBearImages(jwt);

    if (!images || images.length === 0) {
      console.log(`[${now()}] No bear detections found.`);
      return;
    }

    const state = loadState();
    const latestId = String(images[0].id);
    const latestTime = images[0].time;

    if (state.lastSeenId === latestId) {
      console.log(`[${now()}] No new bear detections (latest: ${latestTime}).`);
      return;
    }

    // Find all images newer than what we last saw
    let newImages = images;
    if (state.lastSeenId) {
      const idx = images.findIndex(img => String(img.id) === state.lastSeenId);
      newImages = idx === -1 ? images : images.slice(0, idx);
    }

    if (newImages.length === 0) {
      console.log(`[${now()}] No new bear detections.`);
      return;
    }

    console.log(`[${now()}] Found ${newImages.length} new bear detection(s)! Sending notification...`);
    await sendNotification(newImages);
    saveState({ lastSeenId: latestId, lastSeenTime: latestTime });
  } catch (err) {
    console.error(`[${now()}] Poll error: ${err.message}`);
    try {
      const body = `Error: ${err.message}`;
      await request(`https://ntfy.sh/${NTFY_TOPIC}`, {
        method: 'POST',
        headers: {
          'Title': 'Bear monitor error',
          'Priority': 'default',
          'Tags': 'warning',
          'Content-Type': 'text/plain',
          'Content-Length': Buffer.byteLength(body),
        },
      }, body);
    } catch (_) { /* don't let notification failure crash the loop */ }
  }
}

async function main() {
  console.log(`[${now()}] Bear detection monitor started. Polling every ${POLL_INTERVAL_MS / 60000} minutes.`);
  console.log(`[${now()}] ntfy topic: ${NTFY_TOPIC}`);

  await poll();
  setInterval(poll, POLL_INTERVAL_MS);
}

main();
