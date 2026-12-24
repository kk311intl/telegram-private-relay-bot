-- The menu now offers 60, 70, 80 and 90. Earlier values move up to the next step, so nobody is blocked more easily.
-- The column default stays 65, so new installations also get 70 from here.
UPDATE bot_settings SET ai_threshold = MIN(90, MAX(60, (ai_threshold + 9) / 10 * 10));
