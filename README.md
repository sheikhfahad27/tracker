# Consent-Based Location Share

A minimal, zero-dependency Node.js web app for transparent, permission-based one-time location sharing—ready for both **Vercel + Upstash Redis** and local Node.js.

## Features

- **Requester Dashboard (`/`)**: Generate a one-time consent link with your name and purpose, poll for incoming responses every 3 seconds, preview shared coordinates on OpenStreetMap, or open them in Google Maps.
- **Transparent Consent Page (`/share/:token`)**: Clearly informs the recipient who is asking, why, and what data will be sent. Requires an explicit button click and browser GPS permission (`navigator.geolocation`). Includes a **Decline** option and does not fall back to IP tracking.
- **Privacy Controls**: One-time links expire automatically after 24 hours and can be revoked anytime from the dashboard.

## Deploy on Vercel + Upstash Redis (Recommended)

1. Push this folder to a **GitHub** repository.
2. Go to [Vercel](https://vercel.com), click **Add New → Project**, and import your GitHub repository.
3. Keep the default **Framework Preset: Other** and click **Deploy**.
4. In your Vercel project, open **Storage** (or **Integrations → Marketplace**) and add **Upstash Redis** (free tier). Connect it to your project so `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` and `KV_REST_API_TOKEN`) are injected automatically.
5. **Redeploy** once after connecting Redis so the environment variables take effect.

Your app will now stay live on HTTPS with persistent 24-hour storage.

## Running Locally

Requires **Node.js 18+**:

```bash
node server.js
```

Then open `http://localhost:3000` in your browser. Locally without Redis env vars, it uses an in-memory fallback automatically.
