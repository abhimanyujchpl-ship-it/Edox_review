ALTER TABLE tracker_entities
  ADD COLUMN IF NOT EXISTS license_id INTEGER,
  ADD COLUMN IF NOT EXISTS created_by INTEGER;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'workspace_licenses'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_tracker_entities_license_id_workspace'
  ) THEN
    ALTER TABLE tracker_entities
      ADD CONSTRAINT fk_tracker_entities_license_id_workspace
      FOREIGN KEY (license_id)
      REFERENCES workspace_licenses(id);
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'global_users'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_tracker_entities_created_by_user'
  ) THEN
    ALTER TABLE tracker_entities
      ADD CONSTRAINT fk_tracker_entities_created_by_user
      FOREIGN KEY (created_by)
      REFERENCES global_users(id);
  END IF;
END $$;

DO $$
DECLARE
  v_default_license_id INTEGER;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'workspace_licenses'
  ) THEN
    SELECT wl.id
    INTO v_default_license_id
    FROM workspace_licenses wl
    WHERE LOWER(wl.license_name) = LOWER('Default License')
    ORDER BY wl.id ASC
    LIMIT 1;

    IF v_default_license_id IS NULL THEN
      SELECT wl.id
      INTO v_default_license_id
      FROM workspace_licenses wl
      WHERE wl.is_active = TRUE
      ORDER BY wl.id ASC
      LIMIT 1;
    END IF;

    IF v_default_license_id IS NOT NULL THEN
      UPDATE tracker_entities
      SET license_id = v_default_license_id
      WHERE license_id IS NULL;
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM tracker_entities
    WHERE license_id IS NULL
  ) THEN
    ALTER TABLE tracker_entities
      ALTER COLUMN license_id SET NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tracker_entities_license_id
ON tracker_entities (license_id);

CREATE INDEX IF NOT EXISTS idx_tracker_entities_status
ON tracker_entities (status);

CREATE INDEX IF NOT EXISTS idx_tracker_entities_license_status
ON tracker_entities (license_id, status);

WITH selected_license AS (
  SELECT wl.id AS license_id, wl.owner_username
  FROM workspace_licenses wl
  WHERE LOWER(wl.license_name) = LOWER('Default License')
  ORDER BY wl.id ASC
  LIMIT 1
),
fallback_license AS (
  SELECT wl.id AS license_id, wl.owner_username
  FROM workspace_licenses wl
  WHERE wl.is_active = TRUE
  ORDER BY wl.id ASC
  LIMIT 1
),
seed_license AS (
  SELECT * FROM selected_license
  UNION ALL
  SELECT * FROM fallback_license
  WHERE NOT EXISTS (SELECT 1 FROM selected_license)
),
seed_rows(entity_name, entity_code, financial_year, status) AS (
  VALUES
    ('testing', '', '', 'active'),
    ('Metalco Extrusions Global LLP - (2025-27)', '', '2025-27', 'active'),
    ('Testing M Branches', '', '', 'active'),
    ('Allozen Pharma Private Limited', '', '', 'active'),
    ('MAGNETKRAFT CLOTHING PRIVATE LIMITED', '', '', 'active')
),
owner_user AS (
  SELECT gu.id AS user_id
  FROM seed_license sl
  LEFT JOIN global_users gu
    ON LOWER(gu.username) = LOWER(sl.owner_username)
  ORDER BY gu.id ASC NULLS LAST
  LIMIT 1
)
INSERT INTO tracker_entities (
  id,
  license_id,
  entity_name,
  entity_code,
  financial_year,
  status,
  created_by,
  created_at,
  updated_at
)
SELECT
  (
    SUBSTR(h.hash_value, 1, 8) || '-' ||
    SUBSTR(h.hash_value, 9, 4) || '-' ||
    '4' || SUBSTR(h.hash_value, 14, 3) || '-' ||
    'a' || SUBSTR(h.hash_value, 18, 3) || '-' ||
    SUBSTR(h.hash_value, 21, 12)
  )::uuid AS id,
  sl.license_id,
  sr.entity_name,
  sr.entity_code,
  sr.financial_year,
  sr.status,
  ou.user_id,
  NOW(),
  NOW()
FROM seed_license sl
CROSS JOIN seed_rows sr
CROSS JOIN LATERAL (
  SELECT MD5(sl.license_id::text || ':' || LOWER(sr.entity_name)) AS hash_value
) h
LEFT JOIN owner_user ou ON TRUE
WHERE NOT EXISTS (
  SELECT 1
  FROM tracker_entities te
  WHERE te.license_id = sl.license_id
    AND LOWER(te.entity_name) = LOWER(sr.entity_name)
);
