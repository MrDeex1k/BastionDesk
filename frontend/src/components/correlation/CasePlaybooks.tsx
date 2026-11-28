import type { FormEvent } from "react";
import { ApiFetchError } from "@/lib/api";
import { formText, useCorrelation, useDecision } from "@/lib/correlation";
import { assetLabels, type CasePlaybooks, type Plan, type PlanCommand } from "@/lib/playbooks";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Feedback } from "./Controls";

type Action = (command: PlanCommand) => void;

export function IncidentPlaybooks({ path, editable }: { path: string; editable: boolean }) {
  const url = path + "/playbooks";
  const result = useCorrelation<CasePlaybooks>(url, true, true);
  const decision = useDecision();
  const recommendation = result.data?.recommendation;
  const active = result.data?.active ?? [];
  const isActive = active.some((plan) => plan.definition.id === recommendation?.definition.id);
  const send = (request: NonNullable<typeof decision.variables>) =>
    decision.mutate(request, { onError: () => void result.refetch() });
  const run: Action = (command) =>
    send({ path: url, body: { commandId: crypto.randomUUID(), command } });
  const retry = decision.error instanceof ApiFetchError ? decision.variables : undefined;
  const pending = decision.isPending || Boolean(retry);
  if (result.isSuccess && !recommendation && !active.length && !decision.error) return null;

  return (
    <section className="grid gap-3 border-t pt-4">
      <h3 className="font-semibold">Playbooki</h3>
      <Feedback pending={result.isPending} error={result.error} />
      {active.map((plan) => (
        <ActivePlan
          key={plan.id}
          plan={plan}
          editable={editable}
          pending={pending}
          currentInput={
            recommendation?.definition.id === plan.definition.id ? recommendation.input : undefined
          }
          run={run}
        />
      ))}
      {recommendation && !isActive && (
        <article className="grid gap-3 rounded-md border p-3">
          <h4 className="font-semibold">{recommendation.definition.title}</h4>
          <p>Rekomendacja na podstawie alertów Wazuh powiązanych z tym incydentem.</p>
          <PlanPreview input={recommendation.input} version={recommendation.definition.version} />
          {editable && (
            <div>
              <Button
                disabled={pending}
                onClick={() => run({ action: "submit", token: recommendation.token })}
              >
                Przekaż do zatwierdzenia
              </Button>
            </div>
          )}
        </article>
      )}
      <Feedback error={decision.error} />
      {retry && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => send(retry)}>
            Ponów tę samą operację
          </Button>
          <Button type="button" variant="ghost" onClick={() => decision.reset()}>
            Pomiń ponowienie
          </Button>
        </div>
      )}
    </section>
  );
}

function PlanPreview({ input, version }: { input: Plan["input"]; version: number }) {
  return (
    <div className="grid gap-2 text-sm">
      <h5 className="font-semibold">Podgląd planu (dry-run) · wersja {version}</h5>
      <ul
        className="list-disc space-y-1 pl-5 [overflow-wrap:anywhere]"
        aria-label="Alerty objęte planem"
      >
        {input.alerts.map((alert) => (
          <li key={alert.evidenceId}>
            {alert.description && <span>{alert.description} · </span>}
            {alert.ruleId && <span>reguła {alert.ruleId} · </span>}
            {alert.indexName} / {alert.documentId}
            <span className="block text-muted-foreground">
              Źródło {alert.sourceId} ·{" "}
              {alert.agentId ? `agent ${alert.agentId}` : "Brak identyfikatora agenta"}
            </span>
          </li>
        ))}
      </ul>
      <ul className="list-disc space-y-1 pl-5" aria-label="Zasoby objęte planem">
        {input.assets.map((asset) => (
          <li key={JSON.stringify([asset.sourceId, asset.agentId])}>
            {asset.agentId
              ? `${asset.agentName ? asset.agentName + " · " : ""}agent ${asset.agentId} · ${asset.classification ? assetLabels[asset.classification] : "Brak klasyfikacji"}`
              : "Brak identyfikatora agenta w alercie"}
          </li>
        ))}
      </ul>
      {(input.reportEvidenceIds.length > 0 || input.riskScore !== null) && (
        <p>
          {input.reportEvidenceIds.length > 0 &&
            `Powiązane zgłoszenia: ${input.reportEvidenceIds.length}. `}
          {input.riskScore !== null && `Ocena ryzyka incydentu: ${input.riskScore} pkt.`}
        </p>
      )}
      <p>
        {input.approval === "second_person"
          ? "Decyzję podejmuje druga osoba, ponieważ co najmniej jeden zasób jest krytyczny, nieznany lub bez klasyfikacji."
          : "Wszystkie zasoby są oznaczone jako zwykłe. Autor może zatwierdzić plan."}
      </p>
      <p>Zatwierdzenie udostępnia checklistę do ręcznej weryfikacji.</p>
    </div>
  );
}

function ActivePlan({
  plan,
  editable,
  pending,
  currentInput,
  run,
}: {
  plan: Plan;
  editable: boolean;
  pending: boolean;
  currentInput?: Plan["input"];
  run: Action;
}) {
  return (
    <article className="grid gap-3 rounded-md border p-3">
      <h4 className="font-semibold">{plan.definition.title}</h4>
      <p>
        {plan.status === "pending"
          ? "Oczekuje na zatwierdzenie"
          : "Zatwierdzony · w trakcie weryfikacji"}
        {" · Wniosek: "}
        {plan.submittedBy}
        {plan.decidedBy && ` · Decyzja: ${plan.decidedBy}`}
      </p>
      {plan.status === "pending" && (
        <p>
          Termin decyzji:{" "}
          <time dateTime={plan.expiresAt}>{new Date(plan.expiresAt).toLocaleString("pl-PL")}</time>
        </p>
      )}
      {plan.status === "pending" && currentInput && (
        <p className="text-sm">Podgląd uwzględnia aktualną klasyfikację zasobów.</p>
      )}
      <PlanPreview
        input={
          plan.status === "pending" && currentInput
            ? { ...plan.input, assets: currentInput.assets }
            : plan.input
        }
        version={plan.definition.version}
      />
      {plan.status === "pending" && plan.mayDecide && (
        <div className="grid gap-2">
          <div>
            <Button disabled={pending} onClick={() => run({ action: "approve", planId: plan.id })}>
              Zatwierdź plan
            </Button>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const reason = formText(new FormData(event.currentTarget), "reason");
              if (reason) run({ action: "reject", planId: plan.id, reason });
            }}
          >
            <label>
              Powód odrzucenia
              <Input name="reason" maxLength={1000} required pattern={String.raw`.*\S.*`} />
            </label>
            <Button disabled={pending} variant="outline" type="submit">
              Odrzuć plan
            </Button>
          </form>
        </div>
      )}
      {plan.status === "approved" && (
        <Checklist plan={plan} editable={editable} pending={pending} run={run} />
      )}
      {editable && (
        <div>
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => run({ action: "cancel", planId: plan.id })}
          >
            Anuluj plan
          </Button>
        </div>
      )}
    </article>
  );
}

function Checklist({
  plan,
  editable,
  pending,
  run,
}: {
  plan: Plan;
  editable: boolean;
  pending: boolean;
  run: Action;
}) {
  const steps = plan.definition.steps;
  const allMarked = steps.every(({ id }) => plan.progress[id]);
  const hasSkipped = steps.some(({ id }) => plan.progress[id] === "skipped");
  function complete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run({
      action: "complete",
      planId: plan.id,
      note: formText(new FormData(event.currentTarget), "note"),
    });
  }
  return (
    <section className="grid gap-3">
      <h5 className="font-semibold">Checklista weryfikacji</h5>
      <ol className="list-decimal space-y-2 pl-5">
        {steps.map((step) => (
          <li key={step.id}>
            <label className="flex flex-wrap items-center justify-between gap-2">
              {step.label}
              <select
                value={plan.progress[step.id] ?? ""}
                disabled={pending || !editable}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  run({
                    action: "step",
                    planId: plan.id,
                    stepId: step.id,
                    value: value === "done" || value === "skipped" ? value : null,
                  });
                }}
              >
                <option value="">Do wykonania</option>
                <option value="done">Wykonany</option>
                <option value="skipped">Pominięty</option>
              </select>
            </label>
          </li>
        ))}
      </ol>
      {editable && (
        <form className="grid gap-2" onSubmit={complete}>
          <label>
            {hasSkipped ? "Notatka końcowa (wymagana przy pominięciu kroku)" : "Notatka końcowa"}
            <Textarea name="note" maxLength={4000} required={hasSkipped} />
          </label>
          <div>
            <Button type="submit" disabled={pending || !allMarked}>
              Zakończ weryfikację
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
