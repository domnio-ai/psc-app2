BEGIN;
-- PSC Gold becomes the default APP2 identity; every existing theme stays selectable.
ALTER TABLE user_preferences DROP CONSTRAINT IF EXISTS user_preferences_theme_mode_check;
ALTER TABLE user_preferences ADD CONSTRAINT user_preferences_theme_mode_check
  CHECK(theme_mode IN('Dark','Light','System','Gold Grey','Navy Blue','PSC Slate','Low-Contrast Navy','Executive Gold','Sage Ivory','PSC Gold'));
ALTER TABLE user_preferences ALTER COLUMN theme_mode SET DEFAULT 'PSC Gold';
-- Accounts still on the previous default move to the new identity; other explicit choices are kept.
UPDATE user_preferences SET theme_mode='PSC Gold' WHERE theme_mode='Executive Gold';
COMMIT;
