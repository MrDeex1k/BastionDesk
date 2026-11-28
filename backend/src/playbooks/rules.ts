import { createHash } from "node:crypto";
import type { Playbook } from "./catalog";

export type Classification = "ordinary" | "critical";
export type Asset = {
	sourceId: string;
	agentId: string | null;
	agentName: string | null;
	classification: Classification | null;
};
export type PlaybookAlert = {
	evidenceId: string;
	sourceId: string;
	indexName: string;
	documentId: string;
	ruleId: string | null;
	description: string | null;
	agentId: string | null;
};
export type PlanInput = {
	alerts: PlaybookAlert[];
	assets: Asset[];
	reportEvidenceIds: string[];
	riskScore: number | null;
	approval: "self_allowed" | "second_person";
};

export function approvalFor(assets: Asset[]): PlanInput["approval"] {
	return assets.length &&
		assets.every((asset) => asset.agentId && asset.classification === "ordinary")
		? "self_allowed"
		: "second_person";
}

export function previewToken(playbook: Playbook, input: PlanInput) {
	return createHash("sha256")
		.update(
			JSON.stringify([
				playbook.id,
				playbook.version,
				input.alerts.map(({ evidenceId }) => evidenceId),
				input.reportEvidenceIds,
				input.assets.map(({ sourceId, agentId, classification }) => [
					sourceId,
					agentId,
					classification,
				]),
			]),
		)
		.digest("hex");
}

export function samePlanScope(saved: PlanInput, current: PlanInput) {
	return (
		saved.approval === current.approval &&
		saved.alerts.length === current.alerts.length &&
		saved.alerts.every(
			(alert, index) => alert.evidenceId === current.alerts[index]?.evidenceId,
		) &&
		saved.reportEvidenceIds.every((id) => current.reportEvidenceIds.includes(id))
	);
}
