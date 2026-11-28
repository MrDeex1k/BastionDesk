export type Classification = "ordinary" | "critical";
export type AgentKey = { sourceId: string; agentId: string; revision?: string };
export const assetLabels = {
  ordinary: "Zwykły",
  critical: "Krytyczny",
};

type StepStatus = "done" | "skipped";
type Definition = {
  id: string;
  version: number;
  title: string;
  steps: { id: string; label: string }[];
};
type Scope = {
  alerts: {
    evidenceId: string;
    ruleId: string | null;
    description: string | null;
    documentId: string;
    indexName: string;
    sourceId: string;
    agentId: string | null;
  }[];
  assets: {
    sourceId: string;
    agentId: string | null;
    agentName: string | null;
    classification: Classification | null;
  }[];
  reportEvidenceIds: string[];
  riskScore: number | null;
  approval: "self_allowed" | "second_person";
};
export type Plan = {
  id: string;
  status: "pending" | "approved";
  input: Scope;
  definition: Definition;
  expiresAt: string;
  submittedBy: string;
  decidedBy: string | null;
  mayDecide: boolean;
  progress: Partial<Record<string, StepStatus>>;
};
export type CasePlaybooks = {
  recommendation: {
    definition: Definition;
    input: Scope;
    token: string;
  } | null;
  active: Plan[];
};
export type PlanCommand =
  | { action: "submit"; token: string }
  | { action: "approve" | "cancel"; planId: string }
  | { action: "reject"; planId: string; reason: string }
  | { action: "step"; planId: string; stepId: string; value: StepStatus | null }
  | { action: "complete"; planId: string; note: string };

export const playbookHistoryLabels: Record<string, string> = {
  playbookSubmitted: "Przekazano playbook do zatwierdzenia",
  playbookApproved: "Zatwierdzono playbook",
  playbookRejected: "Odrzucono playbook",
  playbookExpired: "Wniosek wygasł",
  playbookObsolete: "Plan stał się nieaktualny",
  playbookCancelled: "Anulowano plan",
  playbookCancelledOnClose: "Anulowano plan po zamknięciu incydentu",
  playbookStepChanged: "Zapisano postęp checklisty",
  playbookCompleted: "Zakończono weryfikację",
};
