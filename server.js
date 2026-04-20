const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── ENV VARS (set in Railway) ────────────────────────────────────────────────
const {
  GOOGLE_ADS_DEVELOPER_TOKEN,
  GOOGLE_ADS_CLIENT_ID,
  GOOGLE_ADS_CLIENT_SECRET,
  GOOGLE_ADS_REFRESH_TOKEN,
  GOOGLE_ADS_CUSTOMER_ID,         // e.g. 1234567890 (no dashes)
  META_ACCESS_TOKEN,
  META_AD_ACCOUNT_ID,             // e.g. act_1234567890
  SHOPIFY_STORE,                  // e.g. salford-distillery.myshopify.com
  SHOPIFY_ACCESS_TOKEN,
  PORT = 3000
} = process.env;

// ─── DATE HELPERS ─────────────────────────────────────────────────────────────
function getDateRange(days) {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - days);
  return {
    start: start.toISOString().split('T')[0],
    end: end.toISOString().split('T')[0]
  };
}

// ─── GOOGLE ADS ───────────────────────────────────────────────────────────────
async function getGoogleToken() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: GOOGLE_ADS_CLIENT_ID,
      client_secret: GOOGLE_ADS_CLIENT_SECRET,
      refresh_token: GOOGLE_ADS_REFRESH_TOKEN,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json();
  return data.access_token;
}

async function fetchGoogleAds(days = 30) {
  const { start, end } = getDateRange(days);
  const token = await getGoogleToken();
  const customerId = GOOGLE_ADS_CUSTOMER_ID.replace(/-/g, '');

  const query = `
    SELECT
      campaign.name,
      campaign.status,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value,
      metrics.ctr,
      segments.date
    FROM campaign
    WHERE segments.date BETWEEN '${start}' AND '${end}'
      AND campaign.status = 'ENABLED'
    ORDER BY metrics.cost_micros DESC
    LIMIT 50
  `;

  const res = await fetch(
    `https://googleads.googleapis.com/v17/customers/${customerId}/googleAds:search`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'developer-token': GOOGLE_ADS_DEVELOPER_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query })
    }
  );

  const data = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(data));

  const rows = data.results || [];

  // Aggregate by campaign
  const campaigns = {};
  let totals = { spend: 0, clicks: 0, impressions: 0, conversions: 0, revenue: 0 };

  rows.forEach(row => {
    const name = row.campaign.name;
    const spend = (row.metrics.costMicros || 0) / 1_000_000;
    const clicks = row.metrics.clicks || 0;
    const impressions = row.metrics.impressions || 0;
    const conversions = row.metrics.conversions || 0;
    const revenue = row.metrics.conversionsValue || 0;

    if (!campaigns[name]) {
      campaigns[name] = { name, spend: 0, clicks: 0, impressions: 0, conversions: 0, revenue: 0 };
    }
    campaigns[name].spend += spend;
    campaigns[name].clicks += clicks;
    campaigns[name].impressions += impressions;
    campaigns[name].conversions += conversions;
    campaigns[name].revenue += revenue;

    totals.spend += spend;
    totals.clicks += clicks;
    totals.impressions += impressions;
    totals.conversions += conversions;
    totals.revenue += revenue;
  });

  const campaignList = Object.values(campaigns).map(c => ({
    ...c,
    ctr: c.impressions > 0 ? ((c.clicks / c.impressions) * 100).toFixed(2) : 0,
    cpc: c.clicks > 0 ? (c.spend / c.clicks).toFixed(2) : 0,
    roas: c.spend > 0 ? (c.revenue / c.spend).toFixed(2) : 0,
    cpa: c.conversions > 0 ? (c.spend / c.conversions).toFixed(2) : 0
  }));

  return {
    totals: {
      ...totals,
      ctr: totals.impressions > 0 ? ((totals.clicks / totals.impressions) * 100).toFixed(2) : 0,
      cpc: totals.clicks > 0 ? (totals.spend / totals.clicks).toFixed(2) : 0,
      roas: totals.spend > 0 ? (totals.revenue / totals.spend).toFixed(2) : 0,
      cpa: totals.conversions > 0 ? (totals.spend / totals.conversions).toFixed(2) : 0
    },
    campaigns: campaignList.sort((a, b) => b.spend - a.spend)
  };
}

// ─── META ADS ─────────────────────────────────────────────────────────────────
async function fetchMetaAds(days = 30) {
  const { start, end } = getDateRange(days);
  const baseUrl = `https://graph.facebook.com/v19.0/${META_AD_ACCOUNT_ID}`;
  const fields = 'campaign_name,spend,impressions,clicks,actions,action_values,ctr,cpc,cpp,frequency';
  const params = new URLSearchParams({
    access_token: META_ACCESS_TOKEN,
    fields,
    time_range: JSON.stringify({ since: start, until: end }),
    level: 'campaign',
    limit: 50
  });

  const res = await fetch(`${baseUrl}/insights?${params}`);
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(JSON.stringify(data.error || data));

  const rows = data.data || [];

  function getAction(actions, type) {
    if (!actions) return 0;
    const a = actions.find(x => x.action_type === type);
    return a ? parseFloat(a.value) : 0;
  }

  let totals = { spend: 0, clicks: 0, impressions: 0, conversions: 0, revenue: 0 };

  const campaigns = rows.map(row => {
    const spend = parseFloat(row.spend || 0);
    const clicks = parseInt(row.clicks || 0);
    const impressions = parseInt(row.impressions || 0);
    const conversions = getAction(row.actions, 'purchase');
    const revenue = getAction(row.action_values, 'purchase');
    const frequency = parseFloat(row.frequency || 0);

    totals.spend += spend;
    totals.clicks += clicks;
    totals.impressions += impressions;
    totals.conversions += conversions;
    totals.revenue += revenue;

    return {
      name: row.campaign_name,
      spend,
      clicks,
      impressions,
      conversions,
      revenue,
      frequency: frequency.toFixed(2),
      ctr: row.ctr ? parseFloat(row.ctr).toFixed(2) : 0,
      cpc: row.cpc ? parseFloat(row.cpc).toFixed(2) : 0,
      roas: spend > 0 ? (revenue / spend).toFixed(2) : 0,
      cpa: conversions > 0 ? (spend / conversions).toFixed(2) : 0
    };
  });

  return {
    totals: {
      ...totals,
      ctr: totals.impressions > 0 ? ((totals.clicks / totals.impressions) * 100).toFixed(2) : 0,
      cpc: totals.clicks > 0 ? (totals.spend / totals.clicks).toFixed(2) : 0,
      roas: totals.spend > 0 ? (totals.revenue / totals.spend).toFixed(2) : 0,
      cpa: totals.conversions > 0 ? (totals.spend / totals.conversions).toFixed(2) : 0
    },
    campaigns: campaigns.sort((a, b) => b.spend - a.spend)
  };
}

// ─── SHOPIFY ──────────────────────────────────────────────────────────────────
async function fetchShopify(days = 30) {
  const { start } = getDateRange(days);
  const baseUrl = `https://${SHOPIFY_STORE}/admin/api/2024-01`;
  const headers = {
    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN,
    'Content-Type': 'application/json'
  };

  // Fetch orders
  const ordersRes = await fetch(
    `${baseUrl}/orders.json?status=any&created_at_min=${start}T00:00:00Z&limit=250&fields=id,created_at,total_price,customer,financial_status`,
    { headers }
  );
  const ordersData = await ordersRes.json();
  const orders = ordersData.orders || [];

  // Customer analysis
  const customerOrderCounts = {};
  orders.forEach(o => {
    const cid = o.customer?.id;
    if (cid) {
      customerOrderCounts[cid] = (customerOrderCounts[cid] || 0) + 1;
    }
  });

  const newCustomers = Object.values(customerOrderCounts).filter(c => c === 1).length;
  const returningCustomers = Object.values(customerOrderCounts).filter(c => c > 1).length;
  const totalRevenue = orders.reduce((sum, o) => sum + parseFloat(o.total_price || 0), 0);
  const totalOrders = orders.length;
  const aov = totalOrders > 0 ? (totalRevenue / totalOrders) : 0;

  // Revenue by day (last 14)
  const revenueByDay = {};
  orders.forEach(o => {
    const day = o.created_at.split('T')[0];
    revenueByDay[day] = (revenueByDay[day] || 0) + parseFloat(o.total_price || 0);
  });

  const last14 = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const key = d.toISOString().split('T')[0];
    return { date: key, revenue: revenueByDay[key] || 0 };
  });

  return {
    totalRevenue,
    totalOrders,
    aov,
    newCustomers,
    returningCustomers,
    returningRate: totalOrders > 0 ? ((returningCustomers / (newCustomers + returningCustomers)) * 100).toFixed(1) : 0,
    revenueByDay: last14
  };
}

// ─── ROUTES ───────────────────────────────────────────────────────────────────
app.get('/api/dashboard', async (req, res) => {
  const days = parseInt(req.query.days || 30);
  try {
    const [google, meta, shopify] = await Promise.allSettled([
      fetchGoogleAds(days),
      fetchMetaAds(days),
      fetchShopify(days)
    ]);

    res.json({
      period: days,
      lastUpdated: new Date().toISOString(),
      google: google.status === 'fulfilled' ? google.value : { error: google.reason?.message },
      meta: meta.status === 'fulfilled' ? meta.value : { error: meta.reason?.message },
      shopify: shopify.status === 'fulfilled' ? shopify.value : { error: shopify.reason?.message }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/health', (_, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, '0.0.0.0', () => console.log(`Salford Dashboard running on port ${PORT}`));
