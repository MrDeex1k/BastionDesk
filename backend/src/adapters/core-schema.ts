import { getPgPool } from "../lib/database";
import type { Pool } from "pg";

/** Startup gate only; DDL remains an explicit operator migration. */
export async function assertCoreSchema(pool: Pick<Pool, "query"> = getPgPool()) {
	const tables = await pool.query<{ ready: boolean }>(`SELECT
		to_regclass('bastiondesk_meta.migrations') IS NOT NULL
		AND to_regclass('public.core_command_receipts') IS NOT NULL
		AND to_regclass('public.core_audit') IS NOT NULL
 AND to_regclass('public.core_jobs') IS NOT NULL AS ready`);
	if (!tables.rows[0]?.ready)
		throw new Error("CORE_MIGRATIONS_REQUIRED: run bun run db:migrate:apply before startup");
	const history = await pool.query(
		"SELECT id FROM bastiondesk_meta.migrations WHERE id = ANY($1::text[])",
		[["0001_core_operations", "0002_durable_jobs"]],
	);
	if (history.rowCount !== 2)
		throw new Error("CORE_MIGRATIONS_REQUIRED: missing migration history");
}

export async function assertIocEnrichmentSchema(pool: Pick<Pool, "query"> = getPgPool()) {
	const result = await pool.query<{ ready: boolean }>(`SELECT
		to_regclass('public.ioc_enrichment_jobs') IS NOT NULL
		AND to_regclass('public.incident_ioc_enrichment') IS NOT NULL
		AND EXISTS (SELECT 1 FROM bastiondesk_meta.migrations WHERE id='0006_ioc_enrichment') AS ready`);
	if (!result.rows[0]?.ready)
		throw new Error("IOC_MIGRATIONS_REQUIRED: run bun run db:migrate:apply before startup");
}

export async function assertCorrelationSchema(pool: Pick<Pool, "query"> = getPgPool()) {
	const result = await pool.query<{ ready: boolean }>(`SELECT
		to_regclass('public.soc_incidents') IS NOT NULL
		AND to_regclass('public.soc_correlation_jobs') IS NOT NULL
		AND to_regclass('public.soc_risk_history') IS NOT NULL
		AND to_regclass('public.soc_queue_revisions') IS NOT NULL
		AND to_regclass('public.soc_playbook_plans') IS NOT NULL
		AND (SELECT count(*) FROM bastiondesk_meta.migrations
		 WHERE id IN ('0007_correlation_cases','0008_correlation_jobs','0009_correlation_risk','0010_correlation_queue_revision','0011_playbooks'))=5 AS ready`);
	if (!result.rows[0]?.ready)
		throw new Error(
			"CORRELATION_MIGRATIONS_REQUIRED: run bun run db:migrate:apply before startup",
		);
}
