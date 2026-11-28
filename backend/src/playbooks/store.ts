import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { DomainError } from "../contracts/errors";
import type { LiveIdentity } from "../identity/contract";
import { wazuhVerification, type Playbook } from "./catalog";
import {
	approvalFor,
	previewToken,
	samePlanScope,
	type Asset,
	type Classification,
	type PlanInput,
	type PlaybookAlert,
} from "./rules";

type Db = Pick<Pool, "query">;
type Incident = {
	id: string;
	status: "open" | "closed";
	analystId: string | null;
};
type Hooks = {
	db: Db;
	mutate: <T>(org: string, work: (client: PoolClient) => Promise<T>) => Promise<T>;
	incident: (db: Db, org: string, id: string, lock: boolean) => Promise<Incident>;
	allowWrite: (actor: LiveIdentity, analystId: string | null) => void;
	history: (
		db: Db,
		actor: LiveIdentity,
		id: string,
		action: string,
		reason: string | null,
		detail: object,
	) => Promise<void>;
};

const operationText = z
	.string()
	.trim()
	.max(4000)
	.refine((value) => !value.includes("\0"));
const progressValue = z.enum(["done", "skipped"]);
const planCommand = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("submit"),
		token: z.string().regex(/^[a-f0-9]{64}$/),
	}),
	z.strictObject({ action: z.literal("approve"), planId: z.uuid() }),
	z.strictObject({
		action: z.literal("reject"),
		planId: z.uuid(),
		reason: operationText.min(1).max(1000),
	}),
	z.strictObject({ action: z.literal("cancel"), planId: z.uuid() }),
	z.strictObject({
		action: z.literal("step"),
		planId: z.uuid(),
		stepId: z.string().min(1).max(100),
		value: progressValue.nullable(),
	}),
	z.strictObject({
		action: z.literal("complete"),
		planId: z.uuid(),
		note: operationText.optional(),
	}),
]);
export const playbookCommand = z.strictObject({
	commandId: z.uuid(),
	command: planCommand,
});
type Command = z.infer<typeof planCommand>;
type PlanStatus =
	"pending" | "approved" | "rejected" | "expired" | "obsolete" | "cancelled" | "completed";
type Progress = Partial<Record<string, z.infer<typeof progressValue>>>;
type Plan = {
	id: string;
	status: PlanStatus;
	input: PlanInput;
	definition: Playbook;
	submittedBy: string;
	submittedAt: Date;
	expiresAt: Date;
	decidedBy: string | null;
	decidedAt: Date | null;
	progress: Progress;
	note: string | null;
};
type SnapshotPlan = Omit<Plan, "submittedAt" | "expiresAt" | "decidedAt"> & {
	submittedAt: string;
	expiresAt: string;
	decidedAt: string | null;
};
type PlanEvidence = {
	evidenceId: string;
	reportId: string | null;
	sourceId: string | null;
	indexName: string | null;
	documentId: string | null;
	agentId: string | null;
	agentName: string | null;
	ruleId: string | null;
	description: string | null;
	classification: Classification | null;
	riskScore: number | null;
};

export class PlaybookConflict extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}

const activePlan = "plan.status IN ('pending','approved')";
const readPlan = `SELECT plan.id,plan.status,plan.input,definition,plan.progress,plan.note,
	plan.submitted_by AS "submittedBy",plan.submitted_at AS "submittedAt",plan.expires_at AS "expiresAt",
	plan.decided_by AS "decidedBy",plan.decided_at AS "decidedAt"
	FROM soc_playbook_plans plan JOIN soc_playbook_versions version USING (playbook_id,version)`;
const readEvidence = `SELECT e.id AS "evidenceId",e.report_id AS "reportId",e.source_id AS "sourceId",
	e.index_name AS "indexName",e.document_id AS "documentId",
	CASE WHEN e.snapshot->>'agentId' ~ '^[0-9]{3,32}$' THEN e.snapshot->>'agentId' END AS "agentId",
	e.snapshot->>'agentName' AS "agentName",e.snapshot->>'ruleId' AS "ruleId",
	e.snapshot->>'description' AS description,c.classification,i.risk_score AS "riskScore"
	FROM soc_evidence e JOIN soc_incidents i ON i.organization_id=e.organization_id AND i.id=e.incident_id
	LEFT JOIN soc_asset_classifications c ON c.organization_id=e.organization_id
		AND c.source_id::text=e.source_id AND c.agent_id=e.snapshot->>'agentId'
	WHERE e.organization_id=$1 AND e.incident_id=$2`;

async function planInput(
	db: Db,
	org: string,
	current: Incident,
	lockEvidence = false,
): Promise<PlanInput | null> {
	if (current.status !== "open") return null;
	const { rows } = await db.query<PlanEvidence>(
		`${readEvidence} ORDER BY e.id
		${lockEvidence ? "FOR KEY SHARE OF e NOWAIT" : ""}`,
		[org, current.id],
	);
	return buildPlanInput(rows);
}

function buildPlanInput(rows: PlanEvidence[]): PlanInput | null {
	const assets = new Map<string, Asset>();
	const alerts: PlaybookAlert[] = [];
	const reportEvidenceIds: string[] = [];
	for (const row of rows) {
		if (row.reportId) reportEvidenceIds.push(row.evidenceId);
		const {
			evidenceId,
			sourceId,
			indexName,
			documentId,
			agentId,
			agentName,
			ruleId,
			description,
			classification,
		} = row;
		if (sourceId && indexName && documentId) {
			alerts.push({
				evidenceId,
				sourceId,
				indexName,
				documentId,
				ruleId,
				description,
				agentId,
			});
			assets.set(JSON.stringify([sourceId, agentId]), {
				sourceId,
				agentId,
				agentName,
				classification,
			});
		}
	}
	if (!alerts.length) return null;
	const scopedAssets = [...assets.values()];
	return {
		alerts,
		assets: scopedAssets,
		reportEvidenceIds,
		riskScore: rows[0]?.riskScore ?? null,
		approval: approvalFor(scopedAssets),
	};
}

async function detailSnapshot(db: Db, org: string, caseId: string) {
	const { rows } = await db.query<{
		evidence: PlanEvidence[];
		active: SnapshotPlan[];
		due: boolean;
	}>(
		`SELECT COALESCE((
			SELECT jsonb_agg(to_jsonb(evidence) ORDER BY "evidenceId")
			FROM (${readEvidence} AND i.status='open') evidence
		), '[]'::jsonb) AS evidence, plans.active, plans.due
		FROM soc_incidents incident
		CROSS JOIN LATERAL (
			SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY "submittedAt", id)
			       FILTER (WHERE status='approved' OR "expiresAt" > statement_timestamp()), '[]'::jsonb) AS active,
			       COALESCE(bool_or(status='pending' AND "expiresAt" <= statement_timestamp()), false) AS due
			FROM (${readPlan} WHERE plan.organization_id=incident.organization_id
			      AND plan.incident_id=incident.id AND ${activePlan}) p
		) plans
		WHERE incident.organization_id=$1 AND incident.id=$2`,
		[org, caseId],
	);
	const snapshot = rows[0];
	if (!snapshot) throw new DomainError("NOT_FOUND");
	return { ...snapshot, input: buildPlanInput(snapshot.evidence) };
}

function stalePlans(snapshot: Awaited<ReturnType<typeof detailSnapshot>>) {
	const { active, input } = snapshot;
	return active.filter((plan) => !input || !samePlanScope(plan.input, input));
}

async function expire(db: Db, org: string) {
	await db.query("SELECT soc_expire_playbook_plans($1)", [org]);
}

async function endObsolete(db: Db, org: string, id: string) {
	await db.query(
		"UPDATE soc_playbook_plans SET status='obsolete' WHERE organization_id=$1 AND id=$2 AND status IN ('pending','approved')",
		[org, id],
	);
}

function mayDecide(actor: LiveIdentity, plan: Plan) {
	return (
		(actor.role === "admin" || actor.role === "analityk") &&
		(plan.input.approval === "self_allowed" || plan.submittedBy !== actor.subject)
	);
}

function inactive() {
	return new PlaybookConflict(
		"PLAYBOOK_INACTIVE",
		"Plan nie jest już aktywny. Odśwież szczegóły incydentu.",
	);
}

async function remember(
	db: Db,
	actor: LiveIdentity,
	incidentId: string,
	commandId: string,
	command: Command,
	planId: string,
) {
	await db.query(
		`INSERT INTO soc_playbook_commands (organization_id,incident_id,command_id,plan_id,actor_id,command)
		 VALUES ($1,$2,$3,$4,$5,$6)`,
		[
			actor.organizationId,
			incidentId,
			commandId,
			planId,
			actor.subject,
			JSON.stringify(command),
		],
	);
	return { id: planId };
}

export function playbookPlans({ db, mutate, incident, allowWrite, history }: Hooks) {
	async function record(
		db: Db,
		actor: LiveIdentity,
		caseId: string,
		plan: Plan,
		action: string,
		reason: string | null,
		detail: object = {},
	) {
		await history(db, actor, caseId, action, reason, {
			planId: plan.id,
			playbookId: plan.definition.id,
			version: plan.definition.version,
			...detail,
		});
	}

	return {
		async expireDue(org: string) {
			const { rows } = await db.query<{ due: boolean }>(
				`SELECT EXISTS (SELECT 1 FROM soc_playbook_plans WHERE organization_id=$1
				 AND status='pending' AND expires_at <= statement_timestamp()) AS due`,
				[org],
			);
			if (rows[0]?.due) await mutate(org, (client) => expire(client, org));
		},
		async detail(actor: LiveIdentity, caseId: string) {
			const org = actor.organizationId;
			let snapshot = await detailSnapshot(db, org, caseId);
			const needsReconciliation = stalePlans(snapshot).length > 0;
			if (snapshot.due || needsReconciliation) {
				await mutate(org, async (client) => {
					await client.query(
						`UPDATE soc_playbook_plans SET status='expired' WHERE organization_id=$1
						 AND incident_id=$2 AND status='pending' AND expires_at <= statement_timestamp()`,
						[org, caseId],
					);
					if (needsReconciliation) {
						const current = await detailSnapshot(client, org, caseId);
						for (const plan of stalePlans(current))
							await endObsolete(client, org, plan.id);
					}
				});
				snapshot = await detailSnapshot(db, org, caseId);
			}
			const { input } = snapshot;
			return {
				recommendation: input
					? {
							definition: wazuhVerification,
							input,
							token: previewToken(wazuhVerification, input),
						}
					: null,
				active: snapshot.active.flatMap(
					({ submittedAt, expiresAt, decidedAt, ...data }) => {
						if (!input || !samePlanScope(data.input, input)) return [];
						const plan: Plan = {
							...data,
							input:
								data.status === "pending"
									? { ...data.input, assets: input.assets }
									: data.input,
							submittedAt: new Date(submittedAt),
							expiresAt: new Date(expiresAt),
							decidedAt: decidedAt ? new Date(decidedAt) : null,
						};
						return [
							{
								...plan,
								mayDecide: plan.status === "pending" && mayDecide(actor, plan),
							},
						];
					},
				),
			};
		},
		async change(
			actor: LiveIdentity,
			caseId: string,
			{ commandId, command }: z.infer<typeof playbookCommand>,
		) {
			const org = actor.organizationId;
			const result = await mutate(org, async (db) => {
				const current = await incident(db, org, caseId, true);
				const receipt = (
					await db.query<{ id: string; matches: boolean }>(
						`SELECT plan_id AS id,actor_id=$4 AND command=$5::jsonb AS matches
					 FROM soc_playbook_commands WHERE organization_id=$1 AND incident_id=$2 AND command_id=$3`,
						[org, caseId, commandId, actor.subject, JSON.stringify(command)],
					)
				).rows[0];
				if (receipt) {
					if (!receipt.matches) throw new DomainError("IDEMPOTENCY_CONFLICT");
					return { id: receipt.id };
				}

				if (command.action === "submit") {
					allowWrite(actor, current.analystId);
					// Lock evidence before touching plans because cascading report deletion takes the same order.
					const input = await planInput(db, org, current, true).catch(
						(error: unknown) => {
							if (
								typeof error === "object" &&
								error &&
								"code" in error &&
								error.code === "55P03"
							)
								throw new PlaybookConflict(
									"PLAYBOOK_EVIDENCE_BUSY",
									"Dowody są właśnie zmieniane. Odśwież podgląd i ponów zgłoszenie.",
								);
							throw error;
						},
					);
					await expire(db, org);
					const known = (
						await db.query<{ id: string }>(
							`SELECT id FROM soc_playbook_plans plan WHERE organization_id=$1 AND incident_id=$2
						 AND playbook_id=$3 AND ${activePlan}`,
							[org, caseId, wazuhVerification.id],
						)
					).rows[0];
					if (known) return remember(db, actor, caseId, commandId, command, known.id);
					if (!input || command.token !== previewToken(wazuhVerification, input))
						return new PlaybookConflict(
							"PLAYBOOK_PREVIEW_CHANGED",
							"Zakres lub polityka uległy zmianie. Sprawdź aktualny podgląd.",
						);
					const { id, version } = wazuhVerification;
					const definition = JSON.stringify(wazuhVerification);
					await db.query(
						`INSERT INTO soc_playbook_versions (playbook_id,version,definition) VALUES ($1,$2,$3)
						 ON CONFLICT DO NOTHING`,
						[id, version, definition],
					);
					const inserted = (
						await db.query<{ id: string }>(
							`INSERT INTO soc_playbook_plans
						 (organization_id,incident_id,playbook_id,version,input,submitted_by,submitted_at,expires_at)
						 SELECT $1,$2,playbook_id,version,$5,$6,statement_timestamp(),
							statement_timestamp() + make_interval(hours => (definition->>'approvalHours')::int)
						 FROM soc_playbook_versions
						 WHERE playbook_id=$3 AND version=$4 AND definition=$7::jsonb RETURNING id`,
							[
								org,
								caseId,
								id,
								version,
								JSON.stringify(input),
								actor.subject,
								definition,
							],
						)
					).rows[0];
					if (!inserted)
						throw new Error("Playbook definition changed without a new version");
					await history(db, actor, caseId, "playbookSubmitted", null, {
						planId: inserted.id,
						playbookId: id,
						version,
						input,
					});
					return remember(db, actor, caseId, commandId, command, inserted.id);
				}

				await expire(db, org);
				const plan = (
					await db.query<Plan>(
						`${readPlan} WHERE plan.organization_id=$1 AND plan.incident_id=$2 AND plan.id=$3 FOR UPDATE OF plan`,
						[org, caseId, command.planId],
					)
				).rows[0];
				if (!plan) throw new DomainError("NOT_FOUND");
				const decision = command.action === "approve" || command.action === "reject";
				if (decision) {
					if (!mayDecide(actor, plan)) throw new DomainError("FORBIDDEN");
				} else {
					allowWrite(actor, current.analystId);
				}
				if (
					current.status !== "open" ||
					(plan.status !== "pending" && plan.status !== "approved")
				)
					return inactive();
				const input = await planInput(db, org, current);
				if (!input || !samePlanScope(plan.input, input)) {
					await endObsolete(db, org, plan.id);
					return inactive();
				}

				switch (command.action) {
					case "approve":
					case "reject": {
						if (plan.status !== "pending") return inactive();
						const approved = command.action === "approve";
						const reason = command.action === "reject" ? command.reason : null;
						const update = await db.query(
							`UPDATE soc_playbook_plans SET status=$3,decision=$4,decided_by=$5,
								decided_at=clock_timestamp(),decision_reason=$6
							 WHERE organization_id=$1 AND id=$2 AND expires_at > statement_timestamp()`,
							[
								org,
								plan.id,
								approved ? "approved" : "rejected",
								command.action,
								actor.subject,
								reason,
							],
						);
						if (!update.rowCount) {
							await expire(db, org);
							return inactive();
						}
						await record(
							db,
							actor,
							caseId,
							plan,
							approved ? "playbookApproved" : "playbookRejected",
							reason,
							{
								approval: input.approval,
								assets: input.assets,
							},
						);
						break;
					}
					case "cancel":
						await db.query(
							"UPDATE soc_playbook_plans SET status='cancelled' WHERE organization_id=$1 AND id=$2",
							[org, plan.id],
						);
						await record(db, actor, caseId, plan, "playbookCancelled", null);
						break;
					case "step": {
						if (plan.status !== "approved") return inactive();
						if (!plan.definition.steps.some((step) => step.id === command.stepId))
							throw new DomainError("VALIDATION_ERROR");
						if ((plan.progress[command.stepId] ?? null) !== command.value) {
							if (command.value) plan.progress[command.stepId] = command.value;
							else delete plan.progress[command.stepId];
							await db.query(
								"UPDATE soc_playbook_plans SET progress=$3 WHERE organization_id=$1 AND id=$2",
								[org, plan.id, JSON.stringify(plan.progress)],
							);
							await record(db, actor, caseId, plan, "playbookStepChanged", null, {
								stepId: command.stepId,
								value: command.value,
							});
						}
						break;
					}
					case "complete": {
						if (plan.status !== "approved") return inactive();
						const states = plan.definition.steps.map(({ id }) => plan.progress[id]);
						if (states.some((state) => !state))
							return new PlaybookConflict(
								"PLAYBOOK_STEPS_INCOMPLETE",
								"Oznacz wszystkie kroki jako wykonane lub pominięte.",
							);
						if (states.includes("skipped") && !command.note)
							return new PlaybookConflict(
								"PLAYBOOK_NOTE_REQUIRED",
								"Dodaj notatkę końcową z uzasadnieniem pominięcia.",
							);
						await db.query(
							"UPDATE soc_playbook_plans SET status='completed',note=$3 WHERE organization_id=$1 AND id=$2",
							[org, plan.id, command.note ?? null],
						);
						await record(
							db,
							actor,
							caseId,
							plan,
							"playbookCompleted",
							command.note ?? null,
							{ progress: plan.progress },
						);
						break;
					}
				}
				return remember(db, actor, caseId, commandId, command, plan.id);
			});
			if (result instanceof PlaybookConflict) throw result;
			return result;
		},
		async classification(actor: LiveIdentity, key: AgentKey) {
			const sourceId = key.sourceId.toLowerCase();
			return mutate(actor.organizationId, async (db) => {
				await checkAssetSource(db, actor, { ...key, sourceId });
				return {
					classification: await readClassification(
						db,
						actor.organizationId,
						sourceId,
						key.agentId,
					),
				};
			});
		},
		classify(
			actor: LiveIdentity,
			{
				sourceId: rawSourceId,
				agentId,
				revision,
				classification,
			}: AgentKey & { classification: Classification },
		) {
			const org = actor.organizationId;
			const sourceId = rawSourceId.toLowerCase();
			return mutate(org, async (db) => {
				await checkAssetSource(db, actor, { sourceId, agentId, revision });
				const old = await readClassification(db, org, sourceId, agentId);
				if (old === classification) return { classification };
				await expire(db, org);
				await db.query(
					`INSERT INTO soc_asset_classifications (organization_id,source_id,agent_id,classification)
					 VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id,source_id,agent_id)
					 DO UPDATE SET classification=EXCLUDED.classification`,
					[org, sourceId, agentId, classification],
				);
				await db.query(
					`INSERT INTO soc_asset_classification_history
					 (organization_id,source_id,agent_id,previous_classification,classification,actor_id)
					 VALUES ($1,$2,$3,$4,$5,$6)`,
					[org, sourceId, agentId, old, classification, actor.subject],
				);
				const { rows } = await db.query<{
					id: string;
					input: PlanInput;
					caseId: string;
				}>(
					`SELECT id,input,incident_id AS "caseId" FROM soc_playbook_plans plan
					 WHERE organization_id=$1 AND ${activePlan} AND input->'assets' @> $2::jsonb`,
					[org, JSON.stringify([{ sourceId, agentId }])],
				);
				for (const plan of rows) {
					const item = await incident(db, org, plan.caseId, false);
					const input = await planInput(db, org, item);
					if (!input || !samePlanScope(plan.input, input))
						await endObsolete(db, org, plan.id);
				}
				return { classification };
			});
		},
	};
}

type AgentKey = { sourceId: string; agentId: string; revision?: string };

async function checkAssetSource(
	db: Db,
	actor: LiveIdentity,
	{ sourceId, agentId, revision }: AgentKey,
) {
	if (actor.role !== "admin") throw new DomainError("FORBIDDEN");
	const result = revision
		? await db.query(
				"SELECT 1 FROM wazuh_sources WHERE organization_id=$1 AND source_id=$2 AND revision=$3 FOR SHARE",
				[actor.organizationId, sourceId, revision],
			)
		: await db.query(
				`SELECT 1 FROM soc_evidence WHERE organization_id=$1 AND source_id=$2
			 AND snapshot->>'agentId'=$3 LIMIT 1`,
				[actor.organizationId, sourceId, agentId],
			);
	if (!result.rowCount) throw new DomainError("NOT_FOUND");
}

async function readClassification(db: Db, org: string, sourceId: string, agentId: string) {
	const { rows } = await db.query<{ classification: Classification }>(
		"SELECT classification FROM soc_asset_classifications WHERE organization_id=$1 AND source_id=$2 AND agent_id=$3",
		[org, sourceId, agentId],
	);
	return rows[0]?.classification ?? null;
}
