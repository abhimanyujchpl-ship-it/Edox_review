ALTER TABLE public.business_user_assignments
    DROP CONSTRAINT IF EXISTS uq_business_assignment_owner_email;

CREATE UNIQUE INDEX IF NOT EXISTS uq_business_assignment_workspace_email_active
    ON public.business_user_assignments (workspace_id, lower(assigned_email))
    WHERE removed_at IS NULL
      AND status IN ('pending', 'invited', 'active');
