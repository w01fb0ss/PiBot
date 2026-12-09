-- pibot:compatible
-- The earlier app used false when an existing installation had never saved this preference.
INSERT OR IGNORE INTO settings(key,value)
  SELECT 'memoryDreamEnabled','false' WHERE EXISTS (SELECT 1 FROM bots);
