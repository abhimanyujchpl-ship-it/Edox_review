import type { BrowserContext, Frame, Page } from "playwright";

import type {
  SelectorRecord,
  WorkflowRecord,
  WorkflowStepRecord,
} from "../../modules/builder-to-portal/dto/models.js";

export type RuntimeContext = {
  runtimeInputs: Record<string, string>;
  credentials: { username?: string; password?: string };
  company: { pan?: string; tan?: string; gstin?: string };
  env: Record<string, string | undefined>;
  previousOutputs: Record<string, unknown>;
};

export type BrowserSessionRuntime = {
  context: BrowserContext;
  page: Page;
  currentFrame: Frame | null;
  contextKey: string;
};

export type ExecutionControl = {
  runId: number;
  isCancelRequested: () => boolean;
  consumeManualContinueSignal: () => boolean;
};

export type ActionExecutionContext = {
  workflow: WorkflowRecord;
  step: WorkflowStepRecord;
  page: Page;
  frame: Frame | null;
  selectorMap: Map<number, SelectorRecord>;
  resolvedValue: string | null;
  runtime: RuntimeContext;
  session: BrowserSessionRuntime;
  control: ExecutionControl;
};

export type ActionExecutionResult = {
  output?: Record<string, unknown>;
  switchToFrame?: Frame | null;
  message?: string;
};

export type ActionExecutor = (ctx: ActionExecutionContext) => Promise<ActionExecutionResult>;
