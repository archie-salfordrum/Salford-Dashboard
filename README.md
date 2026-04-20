# Salford Distillery — Acquisition Command Centre

Live dashboard pulling real data from Google Ads, Meta Ads, and Shopify.

## Stack
- **Backend**: Node.js + Express
- **Frontend**: Vanilla HTML/CSS/JS (no build step needed)
- **Hosting**: Railway
- **Data sources**: Google Ads API v17, Meta Graph API v19, Shopify Admin API 2024-01

---

## Deploy to Railway in 5 steps

### 1. Push to GitHub
```bash
git init
git add .
git commit -m "Initial dashboard"
git remote add origin https://github.com/YOUR_ORG/salford-dashboard.git
git push -u origin main
```

### 2. Create Railway project
1. Go to [railway.app](https://railway.app)
2. New Project → Deploy from GitHub repo → select this repo
3. Railway auto-detects Node.js and runs `npm start`

### 3. Add environment variables
In Railway → your service → Variables, add all variables from `.env.example`:

| Variable | Where to find it |
|----------|-----------------|
| `GOOGLE_ADS_DEVELOPER_TOKEN` | [Google Ads API Center](https://ads.google.com/aw/apicenter) |
| `GOOGLE_ADS_CLIENT_ID` | Google Cloud Console → APIs & Services → Credentials |
| `GOOGLE_ADS_CLIENT_SECRET` | Same as above |
| `GOOGLE_ADS_REFRESH_TOKEN` | See step 4 below |
| `GOOGLE_ADS_CUSTOMER_ID` | Your 10-digit Google Ads account ID |
| `META_ACCESS_TOKEN` | Meta Business Manager → System Users |
| `META_AD_ACCOUNT_ID` | Format: `act_XXXXXXXXXX` |
| `SHOPIFY_STORE` | e.g. `salford-distillery.myshopify.com` |
| `SHOPIFY_ACCESS_TOKEN` | Shopify Admin → Settings → Apps → Develop apps |

### 4. Generate Google Ads Refresh Token
Run this once locally to get your refresh token:

```bash
# Install Google Auth Library
npm install googleapis

# Run this script
node -e "
const { google } = require('googleapis');
const oauth2Client = new google.auth.OAuth2(
  'YOUR_CLIENT_ID',
  'YOUR_CLIENT_SECRET',
  'urn:ietf:wg:oauth:2.0:oob'
);
const url = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: ['https://www.googleapis.com/auth/adwords']
});
console.log('Visit this URL:', url);
"
```
Visit the URL, authorise, get the code, then:
```bash
node -e "
const { google } = require('googleapis');
const oauth2Client = new google.auth.OAuth2('CLIENT_ID', 'CLIENT_SECRET', 'urn:ietf:wg:oauth:2.0:oob');
oauth2Client.getToken('PASTE_CODE_HERE').then(({tokens}) => console.log('Refresh token:', tokens.refresh_token));
"
```

### 5. Meta Access Token (long-lived)
1. Go to Meta Business Manager → Settings → System Users
2. Create or select a System User
3. Generate Token → select your Ad Account → permissions: `ads_read`, `ads_management`
4. This token lasts ~60 days — set a calendar reminder to renew it

### 6. Shopify Private App
1. Shopify Admin → Settings → Apps → Develop apps
2. Create an app → Configure Admin API scopes
3. Enable: `read_orders`, `read_customers`
4. Install app → copy Admin API access token

---

## Local development
```bash
cp .env.example .env
# Fill in your credentials in .env
npm install
npm run dev
# Open http://localhost:3000
```

---

## Features
- **Blended ROAS** — Google + Meta combined spend vs revenue
- **Campaign breakdown tables** — spend, revenue, ROAS, CPA, CTR per campaign
- **Shopify KPIs** — revenue, orders, AOV, new vs returning customers
- **Daily revenue sparkline** — 14-day bar chart
- **7D / 30D / 90D** period selector
- **Auto-refresh** every 10 minutes
- **Error handling** — individual API failures shown inline, other channels still load

---

## Adding more dashboards
The `/api/dashboard` endpoint returns all raw data as JSON — you can build additional views (Klaviyo LTV, cohort retention) as separate HTML files in `/public` and link them in the header.
