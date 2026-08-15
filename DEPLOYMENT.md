# Deployment Guide - IPTV Proxy to Render.com

This guide walks you through deploying the IPTV Proxy application to Render.com's free tier.

## Prerequisites

1. A [GitHub](https://github.com) account
2. A [Render.com](https://render.com) account (free)
3. Your IPTV credentials:
   - `STB_MAC` - Your STB MAC address
   - `STB_SERIAL_NUMBER` - Your device serial number
   - `STB_DEVICE_ID` - Your device ID

## Step 1: Build the Frontend

Before deploying, you need to build the production-ready frontend:

```bash
cd /Users/rohitromley/IPTV/iptv-proxy
npm run build
```

This creates a `dist/` folder with optimized static files.

## Step 2: Push to GitHub

Initialize git and push your code to GitHub:

```bash
# Navigate to project root
cd /Users/rohitromley/IPTV

# Initialize git repository
git init

# Add all files
git add .

# Create initial commit
git commit -m "Initial commit: IPTV Proxy application"

# Create a new repository on GitHub, then add it as remote
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git

# Push to GitHub
git branch -M main
git push -u origin main
```

## Step 3: Deploy to Render.com

### 3.1 Create a New Web Service

1. Go to [render.com/dashboard](https://dashboard.render.com/)
2. Click **"New +"** → **"Blueprint"**
3. Connect your GitHub account if you haven't already
4. Select the repository you just created
5. Render will automatically detect `render.yaml` and show the deployment plan

### 3.2 Add Environment Secrets

**CRITICAL:** Before deploying, you must add your sensitive credentials:

1. After selecting your repo, Render will show the Blueprint configuration
2. Click on the **"iptv-proxy"** service
3. Scroll to **"Environment Variables"** section
4. Add the following secrets manually:

| Variable Name | Value | Notes |
|---------------|-------|-------|
| `STB_MAC` | `10:27:BE:25:91:8D` | Your STB MAC address |
| `STB_SERIAL_NUMBER` | `3A8D8DADFAEB1` | Your device serial number |
| `STB_DEVICE_ID` | `36D02408B0C4209F71663A0C9047264988A2AA5B769305652B69F73DA475FCC2` | Your device ID |

**Note:** Replace the values above with your actual credentials.

5. Click **"Apply"** to deploy

### 3.3 Wait for Deployment

- Render will install dependencies (`npm install`)
- Start the server (`npm start`)
- Run health checks on `/health`
- Deployment typically takes 2-5 minutes

## Step 4: Access Your Deployed App

Once deployed, your app will be available at:

```
https://iptv-proxy-XXXXX.onrender.com
```

Where `XXXXX` is a random ID assigned by Render.

### Available Endpoints:

- **Web UI:** `https://your-app.onrender.com/`
- **Live TV M3U:** `https://your-app.onrender.com/playlist.m3u`
- **VOD M3U:** `https://your-app.onrender.com/vod-playlist.m3u`
- **Health Check:** `https://your-app.onrender.com/health`

## Troubleshooting

### Deployment Fails

**Check the logs:**
1. Go to Render dashboard
2. Click on your service
3. Click **"Logs"** tab
4. Look for error messages

**Common issues:**
- Missing environment variables → Add them in dashboard
- Build fails → Ensure `dist/` folder exists after `npm run build`
- Health check fails → Server might be crashing, check logs

### App Crashes After Deployment

1. Check environment variables are set correctly
2. Verify `NODE_ENV=production` is set
3. Ensure `dist/` folder was included in git commit
4. Check logs for authentication errors with the owner's Stalker portal

### Static Files Not Loading

Ensure you ran `npm run build` before committing, and that `dist/` folder is in your repository.

## Free Tier Limitations

Render's free tier has some limitations:

- **Spin down after 15 minutes of inactivity**
  - First request after spin-down takes ~30 seconds
- **750 hours/month** (enough for 1 app running 24/7)
- **Limited resources:** 512MB RAM, 0.1 CPU

### Keeping Your App Awake

To prevent spin-down, you can:
1. Use a service like [UptimeRobot](https://uptimerobot.com/) to ping your health endpoint every 5 minutes
2. Upgrade to a paid Render plan ($7/month)

## Updating Your Deployment

To deploy changes:

```bash
cd /Users/rohitromley/IPTV

# Make your changes, then:
git add .
git commit -m "Description of changes"
git push

# Render will automatically redeploy
```

## Security Best Practices

✅ **DO:**
- Keep sensitive credentials in Render's environment variables only
- Use HTTPS for all connections (Render provides this automatically)
- Regularly rotate your IPTV credentials

❌ **DON'T:**
- Commit sensitive credentials to git
- Share your deployment URL publicly (contains your IPTV access)
- Use the same credentials across multiple services

## Alternative Deployment Options

If Render doesn't meet your needs:

- **Vercel** - Better for static sites, requires slight config changes
- **Railway** - Similar to Render, $5/month minimum
- **Fly.io** - More control, free tier available
- **Digital Ocean App Platform** - $5/month minimum
- **Your own VPS** - Full control via Node.js + PM2

---

## Quick Reference: Environment Variables

These must be set in Render dashboard (not in code):

```bash
# Required secrets (set in Render dashboard)
STB_MAC=10:27:BE:25:91:8D
STB_SERIAL_NUMBER=3A8D8DADFAEB1
STB_DEVICE_ID=36D02408B0C4209F71663A0C9047264988A2AA5B769305652B69F73DA475FCC2

# Optional: Subtitle Support (OpenSubtitles API)
# Get your key from: https://www.opensubtitles.com/en/consumers
OPENSUBTITLES_API_KEY=your_api_key_here
SUBTITLE_DEFAULT_LANGUAGE=en

# Optional: Rating Service API Keys
OMDB_API_KEY=your_omdb_key
TMDB_API_KEY=your_tmdb_key
TMDB_READ_TOKEN=your_tmdb_token

# Public config (already in render.yaml)
NODE_ENV=production
STB_HOSTNAME=tv.kiwi4k.me
STB_PORT=80
STB_CONTEXT_PATH=/stalker_portal
```

---

**Need help?** Check Render's documentation: https://render.com/docs

