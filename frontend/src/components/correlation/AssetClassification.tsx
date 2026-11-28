import { useCorrelation, useDecision } from "@/lib/correlation";
import { assetLabels, type AgentKey, type Classification } from "@/lib/playbooks";
import { Button } from "../ui/button";
import { Feedback } from "./Controls";

const path = "assets/classification";

export function AssetClassification({ agent }: { agent: AgentKey }) {
  const search = new URLSearchParams({
    sourceId: agent.sourceId,
    agentId: agent.agentId,
    ...(agent.revision && { revision: agent.revision }),
  });
  const current = useCorrelation<{ classification: Classification | null }>(path + "?" + search);
  const change = useDecision();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const classification = new FormData(event.currentTarget).get("classification");
        if (classification === "ordinary" || classification === "critical")
          change.mutate({ path, body: { ...agent, classification } });
      }}
    >
      <label>
        Krytyczność zasobu{" "}
        <select
          key={current.data?.classification ?? "unknown"}
          name="classification"
          defaultValue={current.data?.classification ?? ""}
          disabled={!current.isSuccess || change.isPending}
          required
        >
          <option value="" disabled>
            Bez klasyfikacji
          </option>
          <option value="ordinary">{assetLabels.ordinary}</option>
          <option value="critical">{assetLabels.critical}</option>
        </select>
      </label>
      <Button type="submit" variant="outline" disabled={!current.isSuccess || change.isPending}>
        Zapisz klasyfikację
      </Button>
      <Feedback pending={current.isPending} error={current.error ?? change.error} />
    </form>
  );
}
