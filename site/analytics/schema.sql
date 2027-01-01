CREATE TABLE IF NOT EXISTS traffic (
  day TEXT PRIMARY KEY, views INTEGER, visitors INTEGER, clones INTEGER, cloners INTEGER
);
-- Each top ten is a rolling 14-day snapshot, never an additive daily count.
CREATE TABLE IF NOT EXISTS popular (
  snapshot TEXT, kind TEXT, item TEXT, views INTEGER, visitors INTEGER,
  PRIMARY KEY (snapshot, kind, item)
);
CREATE TABLE IF NOT EXISTS events (
  day TEXT, channel TEXT, language TEXT, placement TEXT, advertiser TEXT, campaign TEXT, creative TEXT,
  impressions INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0,
  PRIMARY KEY (day, channel, language, placement, advertiser, campaign, creative)
);
CREATE VIEW IF NOT EXISTS daily AS
SELECT day, channel, language, placement, advertiser, campaign, creative,
  CASE WHEN channel='site' THEN impressions END AS impressions, clicks,
  CASE WHEN channel='site' THEN round(100.0 * clicks / nullif(impressions, 0), 2) END AS ctr_percent
FROM events;

-- Ordinary page views and non-placement link clicks, aggregated by section.
CREATE TABLE IF NOT EXISTS site_daily (
  day TEXT NOT NULL, section TEXT NOT NULL, views INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0,
  PRIMARY KEY (day, section)
);
