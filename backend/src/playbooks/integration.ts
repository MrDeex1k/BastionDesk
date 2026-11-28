import assert from "node:assert/strict";
import type { Pool } from "pg";
import type { correlationCases } from "../adapters/core-correlation-store";
import type { CorrelationAlert } from "../correlation/service";
import type { LiveIdentity } from "../identity/contract";
import type { playbookCommand } from "./store";
import type { z } from "zod";

export async function checkPlaybooks(
	db: Pool,
	cases: ReturnType<typeof correlationCases>,
	restart: () => ReturnType<typeof correlationCases>,
	refreshRisk: () => Promise<boolean>,
	owner: LiveIdentity,
	reviewer: LiveIdentity,
	alert: CorrelationAlert,
) {
	const admin = { ...reviewer, role: "admin" as const };
	const outsider = { ...admin, organizationId: "foreign" };
	const first = { ...alert, documentId: "playbook-fixture-1" };
	const { id: caseId } = await cases.create(owner, {
		title: "Playbook fixture",
		alert: first,
	});
	const second = { ...alert, agentId: "002", documentId: "playbook-fixture-2" };
	await cases.change(owner, caseId, { action: "attachAlert", alert: second });
	const workflow = cases.playbooks;
	const detail = (actor = owner) => workflow.detail(actor, caseId);
	const dispatch = (
		actor: LiveIdentity,
		command: z.infer<typeof playbookCommand>["command"],
		commandId: string = crypto.randomUUID(),
	) => workflow.change(actor, caseId, { commandId, command });
	const commandForPreview = async () => {
		const { recommendation } = await detail();
		assert.ok(recommendation);
		return { action: "submit" as const, token: recommendation.token };
	};
	const submit = () => commandForPreview().then((command) => dispatch(owner, command));
	const listPending = () =>
		cases.list(owner.organizationId, "recent", undefined, undefined, true);
	const planStatus = async (id: string) =>
		(
			await db.query<{ status: string }>(
				"SELECT status FROM soc_playbook_plans WHERE id=$1",
				[id],
			)
		).rows[0]?.status;
	const changeAsset = (agentId: string, classification: "ordinary" | "critical") =>
		workflow.classify(admin, {
			sourceId: alert.sourceId,
			agentId,
			classification,
		});

	const initial = await detail();
	assert.equal(initial.recommendation?.input.alerts.length, 2);
	assert.equal(initial.recommendation?.input.reportEvidenceIds.length, 0);
	assert.equal(initial.recommendation?.input.approval, "second_person");
	assert.equal(initial.active.length, 0);
	await assert.rejects(() => detail(outsider), /Zasób nie został znaleziony/);
	await assert.rejects(
		() =>
			workflow.classify(owner, {
				sourceId: alert.sourceId,
				agentId: first.agentId,
				classification: "ordinary",
			}),
		/Brak uprawnień/,
	);
	await assert.rejects(
		() =>
			workflow.classify(outsider, {
				sourceId: alert.sourceId,
				agentId: first.agentId,
				classification: "ordinary",
			}),
		/Zasób nie został znaleziony/,
	);

	const preview = await commandForPreview();
	const submissionKey = crypto.randomUUID();
	const [pending, parallel] = await Promise.all([
		dispatch(owner, preview, submissionKey),
		dispatch(owner, preview),
	]);
	assert.deepEqual(parallel, pending);
	assert.equal((await listPending()).items[0]?.id, caseId);
	assert.equal((await detail()).active[0]?.mayDecide, false);
	assert.equal((await detail(reviewer)).active[0]?.mayDecide, true);
	await assert.rejects(
		() => dispatch(owner, { action: "approve", planId: pending.id }),
		/Brak uprawnień/,
	);
	await assert.rejects(
		() => dispatch(outsider, { action: "approve", planId: pending.id }),
		/Zasób nie został znaleziony/,
	);
	await assert.rejects(
		() => dispatch(reviewer, { action: "cancel", planId: pending.id }),
		/Brak uprawnień/,
	);
	const rejectKey = crypto.randomUUID();
	const reject = {
		action: "reject" as const,
		planId: pending.id,
		reason: "Weryfikacja wymaga dalszych informacji",
	};
	await dispatch(reviewer, reject, rejectKey);
	assert.deepEqual(await dispatch(reviewer, reject, rejectKey), pending);
	await assert.rejects(
		() => dispatch(reviewer, { ...reject, reason: "Inny powód" }, rejectKey),
		/Klucz operacji/,
	);
	assert.deepEqual(await dispatch(owner, preview, submissionKey), pending);
	assert.equal((await listPending()).items.length, 0);
	assert.equal(await planStatus(pending.id), "rejected");
	const rejected = (await cases.history(owner.organizationId, caseId, "operations")).items.filter(
		(event) => "action" in event && event.action === "playbookRejected",
	);
	assert.equal(rejected.length, 1);

	const unclassified = await submit();
	await changeAsset(first.agentId, "ordinary");
	assert.equal(await planStatus(unclassified.id), "pending");
	const compatible = (await detail(reviewer)).active[0];
	assert.equal(compatible?.mayDecide, true);
	assert.equal(compatible.input.approval, "second_person");
	assert.equal(
		compatible.input.assets.find((asset) => asset.agentId === first.agentId)?.classification,
		"ordinary",
	);
	const {
		rows: [source],
	} = await db.query<{ revision: string }>(
		"SELECT revision FROM wazuh_sources WHERE organization_id=$1 AND source_id=$2",
		[owner.organizationId, alert.sourceId],
	);
	assert.ok(source);
	await workflow.classify(admin, {
		sourceId: alert.sourceId.toUpperCase(),
		agentId: second.agentId,
		revision: source.revision,
		classification: "ordinary",
	});
	assert.equal(await planStatus(unclassified.id), "obsolete");
	await assert.rejects(
		() => dispatch(reviewer, { action: "approve", planId: unclassified.id }),
		/Plan nie jest już aktywny/,
	);
	await assert.rejects(() => dispatch(owner, preview), /Zakres lub polityka uległy zmianie/);

	const stale = await submit();
	assert.equal((await detail()).active[0]?.mayDecide, true);
	const setStoredClassification = (classification: "ordinary" | "critical") =>
		db.query(
			`UPDATE soc_asset_classifications SET classification=$4
			 WHERE organization_id=$1 AND source_id=$2 AND agent_id=$3`,
			[owner.organizationId, alert.sourceId, first.agentId, classification],
		);
	// Bypass the normal classification handler to exercise the stale-scope fallback on read.
	await setStoredClassification("critical");
	assert.equal(await planStatus(stale.id), "pending");
	const staleRead = await detail();
	assert.deepEqual(staleRead.active, []);
	assert.equal(staleRead.recommendation?.input.approval, "second_person");
	assert.equal(await planStatus(stale.id), "obsolete");
	await setStoredClassification("ordinary");

	const ordinary = await submit();
	const approval = { action: "approve" as const, planId: ordinary.id };
	const approvalKey = crypto.randomUUID();
	await dispatch(owner, approval, approvalKey);
	assert.deepEqual(await dispatch(owner, approval, approvalKey), ordinary);
	const checklist = (await detail()).active[0]!;
	assert.equal(checklist.id, ordinary.id);
	assert.equal(checklist.status, "approved");
	const stepIds = checklist.definition.steps.map((step) => step.id);
	assert.equal(stepIds.length, 3);
	const done = {
		action: "step" as const,
		planId: ordinary.id,
		stepId: stepIds[0]!,
		value: "done" as const,
	};
	const stepKey = crypto.randomUUID();
	await dispatch(owner, done, stepKey);
	await dispatch(owner, { ...done, value: null });
	await dispatch(owner, done, stepKey);
	assert.deepEqual((await detail()).active[0]?.progress, {});
	await dispatch(owner, done);
	await assert.rejects(
		() => dispatch(owner, { action: "complete", planId: ordinary.id }),
		/Oznacz wszystkie kroki/,
	);

	const restarted = restart();
	assert.deepEqual((await restarted.playbooks.detail(owner, caseId)).active[0]?.progress, {
		[stepIds[0]!]: "done",
	});
	await cases.change(admin, caseId, { action: "take" });
	await assert.rejects(() => dispatch(owner, done), /Brak uprawnień/);
	await dispatch(reviewer, { ...done, stepId: stepIds[1]!, value: "skipped" });
	await dispatch(reviewer, { ...done, stepId: stepIds[2]! });
	await assert.rejects(
		() => dispatch(reviewer, { action: "complete", planId: ordinary.id }),
		/Dodaj notatkę/,
	);
	await dispatch(reviewer, {
		action: "complete",
		planId: ordinary.id,
		note: "Brak dodatkowych danych",
	});
	assert.equal(await planStatus(ordinary.id), "completed");
	assert.equal((await cases.detail(owner.organizationId, caseId)).status, "open");

	await cases.change({ ...owner, role: "admin" }, caseId, { action: "take" });
	const expiring = await submit();
	const restoredPending = (await restarted.playbooks.detail(owner, caseId)).active[0];
	assert.equal(restoredPending?.id, expiring.id);
	assert.equal(restoredPending?.status, "pending");
	assert.equal(
		restoredPending.expiresAt.getTime() - restoredPending.submittedAt.getTime(),
		24 * 60 * 60 * 1000,
	);
	const otherCase = await cases.create(owner, {
		title: "Unrelated expiration",
		alert: { ...first, documentId: "playbook-other-expiration" },
	});
	const otherPreview = (await workflow.detail(owner, otherCase.id)).recommendation;
	assert.ok(otherPreview);
	const otherPlan = await workflow.change(owner, otherCase.id, {
		commandId: crypto.randomUUID(),
		command: { action: "submit", token: otherPreview.token },
	});
	await db.query(
		"UPDATE soc_playbook_plans SET expires_at=clock_timestamp() - interval '1 second' WHERE id=$1",
		[otherPlan.id],
	);
	const writeLock = await db.connect();
	try {
		await writeLock.query("BEGIN");
		await writeLock.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 8007))", [
			owner.organizationId,
		]);
		await writeLock.query("SELECT id FROM soc_incidents WHERE id=$1 FOR UPDATE", [caseId]);
		const read = Promise.allSettled([detail()]);
		const completed = await Promise.race([read, Bun.sleep(2000).then(() => null)]);
		assert.ok(
			completed,
			"Reading a current plan should finish while both write locks are held",
		);
		assert.equal(completed[0]?.status, "fulfilled");
		assert.equal(completed[0].value.active[0]?.id, expiring.id);
		assert.equal(await planStatus(otherPlan.id), "pending");
	} finally {
		await writeLock.query("ROLLBACK");
		writeLock.release();
	}
	await db.query(
		"UPDATE soc_playbook_plans SET expires_at=clock_timestamp() - interval '1 second' WHERE id=$1",
		[expiring.id],
	);
	const snapshots = await Promise.all([restarted.playbooks.detail(owner, caseId), detail()]);
	assert.ok(snapshots.every((snapshot) => snapshot.active.length === 0));
	assert.equal(await planStatus(otherPlan.id), "pending");
	const {
		rows: [expiration],
	} = await db.query<{ count: number }>(
		`SELECT COUNT(*)::int AS count FROM soc_case_history WHERE organization_id=$1 AND incident_id=$2
		 AND action='playbookExpired' AND detail->>'planId'=$3`,
		[owner.organizationId, caseId, expiring.id],
	);
	assert.equal(expiration?.count, 1);
	assert.equal((await listPending()).items.length, 0);
	assert.equal(await planStatus(expiring.id), "expired");

	const competing = await submit();
	const [decision, classification] = await Promise.allSettled([
		dispatch(owner, { action: "approve", planId: competing.id }),
		changeAsset(first.agentId, "critical"),
	]);
	assert.equal(classification.status, "fulfilled");
	if (decision.status === "rejected")
		assert.match(String(decision.reason), /Plan nie jest już aktywny/);
	assert.equal(await planStatus(competing.id), "obsolete");
	await changeAsset(first.agentId, "ordinary");

	const outdated = await submit();
	await cases.change(owner, caseId, {
		action: "attachAlert",
		alert: { ...first, documentId: "playbook-unidentified", agentId: "" },
	});
	assert.equal(await planStatus(outdated.id), "obsolete");
	assert.equal((await detail()).recommendation?.input.approval, "second_person");
	const closeMe = await submit();
	await dispatch(admin, { action: "approve", planId: closeMe.id });
	await cases.change(owner, caseId, { action: "close" });
	assert.equal(await planStatus(closeMe.id), "cancelled");
	assert.equal((await detail()).recommendation, null);
	await cases.change(owner, caseId, {
		action: "reopen",
		reason: "Kolejna weryfikacja",
	});
	const cancelMe = await submit();
	await dispatch(owner, { action: "cancel", planId: cancelMe.id });
	assert.equal(await planStatus(cancelMe.id), "cancelled");

	const extraEvidence = await submit();
	const {
		rows: [report],
	} = await db.query<{ id: string }>(
		`INSERT INTO incidents ("organizationId","userId","userDescription")
		 VALUES ($1,$2,'Supporting report') RETURNING id`,
		[owner.organizationId, owner.subject],
	);
	assert.ok(report);
	await cases.change(owner, caseId, {
		action: "attachReport",
		reportId: report.id,
	});
	assert.equal(await planStatus(extraEvidence.id), "pending");
	await dispatch(reviewer, { action: "approve", planId: extraEvidence.id });
	assert.equal(await planStatus(extraEvidence.id), "approved");
	await dispatch(owner, { action: "cancel", planId: extraEvidence.id });

	await changeAsset(first.agentId, "critical");
	const critical = await submit();
	await assert.rejects(
		() => dispatch(owner, { action: "approve", planId: critical.id }),
		/Brak uprawnień/,
	);
	await dispatch(admin, { action: "approve", planId: critical.id });
	assert.equal(await planStatus(critical.id), "approved");
	await db.query("DELETE FROM incidents WHERE id=$1", [report.id]);
	assert.equal(await planStatus(critical.id), "obsolete");

	const {
		rows: [removable],
	} = await db.query<{ id: string }>(
		`INSERT INTO incidents ("organizationId","userId","userDescription")
		 VALUES ($1,$2,'Report removed during submission') RETURNING id`,
		[owner.organizationId, owner.subject],
	);
	assert.ok(removable);
	await cases.change(owner, caseId, { action: "attachReport", reportId: removable.id });
	const beforeDeletion = await commandForPreview();
	const deletion = await db.connect();
	try {
		await deletion.query("BEGIN");
		await deletion.query("DELETE FROM incidents WHERE id=$1", [removable.id]);
		await assert.rejects(() => dispatch(owner, beforeDeletion), /Dowody są właśnie zmieniane/);
		await deletion.query("COMMIT");
		await assert.rejects(
			() => dispatch(owner, beforeDeletion),
			/Zakres lub polityka uległy zmianie/,
		);
		assert.equal((await detail()).active.length, 0);
	} finally {
		await deletion.query("ROLLBACK");
		deletion.release();
	}

	assert.equal(
		(
			await db.query(
				"SELECT 1 FROM soc_asset_classification_history WHERE organization_id=$1 AND source_id=$2",
				[owner.organizationId, alert.sourceId],
			)
		).rowCount,
		5,
	);

	const agentId = "903";
	const createPending = async (documentId: string) => {
		const { id } = await cases.create(owner, {
			title: "Concurrent risk and classification",
			alert: { ...alert, agentId, documentId },
		});
		const { recommendation } = await workflow.detail(owner, id);
		assert.ok(recommendation);
		const plan = await workflow.change(owner, id, {
			commandId: crypto.randomUUID(),
			command: { action: "submit", token: recommendation.token },
		});
		return { caseId: id, planId: plan.id };
	};
	const org = owner.organizationId;
	await workflow.classify(admin, {
		sourceId: alert.sourceId,
		agentId,
		revision: source.revision,
		classification: "ordinary",
	});
	const pendingA = await createPending("playbook-risk-1");
	const pendingB = await createPending("playbook-risk-2");
	await db.query("DELETE FROM soc_risk_updates WHERE organization_id=$1", [org]);
	await db.query(
		"INSERT INTO soc_risk_updates (organization_id,incident_id,cause) VALUES ($1,$2,'playbook-concurrency')",
		[org, pendingB.caseId],
	);
	const barrier = await db.connect();
	try {
		await barrier.query("BEGIN");
		const {
			rows: [lock],
		} = await barrier.query<{ pid: number }>(
			"SELECT pg_backend_pid() AS pid, pg_advisory_xact_lock(hashtextextended($1, 8009))",
			[org],
		);
		assert.ok(lock);
		const refresh = Promise.allSettled([refreshRisk()]);
		let blocked = false;
		for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
			const { rows } = await db.query<{ blocked: boolean }>(
				"SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
				[lock.pid],
			);
			blocked = Boolean(rows[0]?.blocked);
			if (!blocked) await Bun.sleep(10);
		}
		assert.ok(blocked, "Risk worker should be waiting with the incident locked");
		const change = Promise.allSettled([changeAsset(agentId, "critical")]);
		const completed = await Promise.race([
			change.then(() => true),
			Bun.sleep(2000).then(() => false),
		]);
		await barrier.query("COMMIT");
		assert.equal((await refresh)[0]?.status, "fulfilled");
		assert.equal((await change)[0]?.status, "fulfilled");
		assert.ok(
			completed,
			"Classification should update plans while the worker holds its incident lock",
		);
		assert.equal(await planStatus(pendingA.planId), "obsolete");
		assert.equal(await planStatus(pendingB.planId), "obsolete");
	} finally {
		await barrier.query("ROLLBACK");
		barrier.release();
	}
	console.log(
		"PASS Stage 9 recommendations, duplicate commands, separation of roles, change of scope, expiry, cancellation, restart and audit",
	);
}
