import type { WorkflowStepDraft } from "../components/workflow/WorkflowStepEditor";

export function validateWorkflowDraft(input: {
  name: string;
  code: string;
  portalId: number | null;
  steps: WorkflowStepDraft[];
}): string[] {
  const errors: string[] = [];
  if (!input.portalId) errors.push("Portal is required.");
  if (!input.name.trim()) errors.push("Workflow name is required.");
  if (!input.code.trim()) errors.push("Workflow code is required.");
  if (input.steps.length === 0) errors.push("At least one workflow step is required.");

  input.steps.forEach((step, index) => {
    if (!step.step_name.trim()) errors.push(`Step ${index + 1}: step name is required.`);
    if (step.timeout_ms < 1000) errors.push(`Step ${index + 1}: timeout must be >= 1000 ms.`);
    if (step.retry_count < 0) errors.push(`Step ${index + 1}: retry count must be >= 0.`);
    if (step.action_type === "open_url" && !step.url.trim()) {
      errors.push(`Step ${index + 1}: URL is required for open_url action.`);
    }
  });

  return errors;
}

