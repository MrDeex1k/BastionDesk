import { z } from "zod";
import catalog from "./wazuh-verification.json";

const definition = z
	.strictObject({
		id: z.string().min(1),
		version: z.number().int().positive(),
		title: z.string().min(1),
		trigger: z.literal("open-incident-with-wazuh-alerts"),
		approvalHours: z.literal(24),
		steps: z.array(z.strictObject({ id: z.string().min(1), label: z.string().min(1) })).min(1),
	})
	.refine(({ steps }) => new Set(steps.map(({ id }) => id)).size === steps.length);

export type Playbook = z.infer<typeof definition>;
export const wazuhVerification = definition.parse(catalog);
