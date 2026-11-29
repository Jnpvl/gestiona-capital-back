-- Dueño/asesor de la empresa (mismo patrón que students.created_by_staff_id).
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS created_by_staff_id UUID NULL REFERENCES staff(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_companies_created_by_staff_id
  ON companies (created_by_staff_id);

-- Backfill: staff que asignó formularios más recientemente en esa empresa.
UPDATE companies c
SET created_by_staff_id = sub.staff_id
FROM (
  SELECT DISTINCT ON (a.company_id)
         a.company_id,
         a.created_by_staff_id AS staff_id
    FROM form_assignments a
   WHERE a.created_by_staff_id IS NOT NULL
   ORDER BY a.company_id, a.created_at DESC
) sub
WHERE c.id = sub.company_id
  AND c.created_by_staff_id IS NULL;
