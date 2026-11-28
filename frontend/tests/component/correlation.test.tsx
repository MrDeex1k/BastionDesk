import { beforeEach, expect, test } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import { AlertTriage, ReportTriage } from "../../src/components/correlation/Triage";
import { Cases } from "../../src/components/correlation/Cases";
import { IncidentPlaybooks } from "../../src/components/correlation/CasePlaybooks";
import { Suggestions } from "../../src/components/correlation/Controls";
import { renderApp } from "../support/render";
import { respond } from "../support/network";

const date = new Date("2026-11-21T15:06:03.745Z");
const analyst = {
  id: "analyst",
  name: "A",
  email: "a@example.test",
  emailVerified: true,
  createdAt: date,
  updatedAt: date,
};
const auth = {
  role: "analityk" as const,
  organizationId: "org",
  user: analyst,
  session: {
    session: { id: "session", userId: "analyst", token: "fixture", expiresAt: date },
    user: analyst,
  },
};
const reference = { revision: "rev", indexName: "wazuh-alerts", documentId: "alert-42" };
const alert = {
  ...reference,
  sourceId: "source",
  description: "Alert testowy",
  ruleLevel: 7,
  ruleId: "100",
  agentName: "Host",
  agentId: "001",
  timestamp: date.toISOString(),
};
const matchedCase = {
  id: "test-case",
  title: "Incydent testowy",
  createdAt: date.toISOString(),
  status: "open",
  analystId: "analyst",
  riskScore: 0,
  riskLevel: "low",
  riskReasons: [],
  pendingRiskUpdate: false,
};
const reply = (data: unknown) => Response.json({ success: true, data });

beforeEach(() => {
  respond("GET", "/api/correlation/cases/test-case/playbooks", () =>
    reply({ recommendation: null, active: [] }),
  );
});

test("expired suggestions show their status and offer no decision", async () => {
  renderApp(
    <Suggestions
      items={[
        {
          id: "expired",
          status: "expired",
          reportId: "report-1",
          alert,
          confidence: 90,
          signals: ["asset:001"],
          version: "fixture",
        },
      ]}
      open={() => {}}
    />,
    auth,
  );
  expect(await screen.findByText("Wygasła")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Zaakceptuj" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Odrzuć" })).toBeNull();
});

for (const entry of ["report", "alert"] as const) {
  test(
    "manual pairing from " + entry + " sends both evidence references and opens the linked case",
    async () => {
      respond("GET", "/api/correlation/alert-case", () => reply({ caseId: null }));
      respond("GET", "/api/correlation/reports/report-1", () =>
        reply({ caseId: null, suggestions: [], asset: null }),
      );
      respond("GET", "/api/correlation/reports", () =>
        reply([{ id: "report-1", description: "Zgłoszenie", createdAt: date.toISOString() }]),
      );
      respond("GET", "/api/correlation/alerts", () => reply([alert]));
      respond("POST", "/api/correlation/links", async (req) => {
        expect(req.headers.get("X-CSRF-Token")).toBe("component-csrf");
        expect(await req.json()).toEqual({ reportId: "report-1", alert: reference });
        return reply({ id: "test-case" });
      });
      respond("GET", "/api/correlation/cases/test-case", () => reply(matchedCase));
      const report = entry === "report";
      const { user } = renderApp(
        report ? (
          <ReportTriage reportId="report-1" />
        ) : (
          <AlertTriage alert={alert} revision="rev" />
        ),
        auth,
      );
      await user.click(
        await screen.findByRole("button", {
          name: report ? "Korelacja z alertami Wazuh" : /Utwórz incydent/,
        }),
      );
      const field = await screen.findByRole("searchbox", {
        name: report ? "Wyszukaj alert do powiązania" : "Powiąż istniejące zgłoszenie",
      });
      await user.click(within(field.closest("form")!).getByRole("button", { name: "Szukaj" }));
      await user.click(await screen.findByRole("button", { name: "Wybierz" }));
      expect(await screen.findByText("Incydent testowy")).toBeVisible();
      expect(await screen.findByRole("heading", { name: /Ryzyko · Niskie \(0\)/ })).toBeVisible();
    },
  );
}
test("the queue opts into numeric sorting and keeps risk labels descriptive", async () => {
  const sorts: (string | null)[] = [];
  respond("GET", "/api/correlation/cases", (req) => {
    const sort = new URL(req.url).searchParams.get("sort");
    sorts.push(sort);
    const unrated = {
      ...matchedCase,
      title: "Bez danych",
      id: "unrated",
      riskScore: null,
      riskLevel: null,
    };
    return reply({
      items: sort === "risk" ? [matchedCase, unrated] : [unrated, matchedCase],
      nextCursor: null,
    });
  });
  const { user } = renderApp(<Cases />, auth);
  await screen.findByRole("heading", { name: "Bez danych" });
  expect(screen.getAllByRole("heading", { level: 3 })[0]).toHaveTextContent("Bez danych");
  await user.click(screen.getByRole("checkbox", { name: /Sortuj/ }));
  await screen.findByText(/Otwarty · Niskie/);
  expect(sorts).toEqual(["recent", "risk"]);
  expect(screen.getAllByRole("heading", { level: 3 })[0]).toHaveTextContent("Incydent testowy");
  expect(screen.getByText(/Brak oceny/)).toBeVisible();
});

test("the queue pages and only fetches history when opened", async () => {
  const paths: (string | null)[] = [];
  respond("GET", "/api/correlation/cases", (req) => {
    const query = new URL(req.url).searchParams;
    paths.push(query.get("cursor"));
    if (query.get("cursor")) return reply({ items: [matchedCase], nextCursor: null });
    return reply({ items: [], nextCursor: "next" });
  });
  respond("GET", "/api/correlation/cases/test-case", () => reply(matchedCase));
  let historyReads = 0;
  respond("GET", "/api/correlation/cases/test-case/history", (req) => {
    historyReads++;
    expect(new URL(req.url).searchParams.get("kind")).toBe("operations");
    return reply({
      items: [{ id: "1", action: "created", actorId: "analyst", createdAt: date.toISOString() }],
      nextCursor: null,
    });
  });
  const { user } = renderApp(<Cases />, auth);
  await user.selectOptions(await screen.findByLabelText("Status"), "open");
  await user.click(await screen.findByRole("button", { name: "Następna strona" }));
  expect(paths.at(-1)).toBe("next");
  await user.click(await screen.findByRole("button", { name: "Otwórz incydent" }));
  await screen.findByText("Incydent testowy");
  expect(historyReads).toBe(0);
  await user.click(screen.getByText("Historia incydentu"));
  expect(await screen.findByText("created · analyst")).toBeVisible();
  expect(historyReads).toBe(1);
});

test("an invalidated queue page offers a return to the first page", async () => {
  let firstPages = 0;
  respond("GET", "/api/correlation/cases", (req) => {
    if (new URL(req.url).searchParams.has("cursor"))
      return Response.json(
        { error: { code: "CASE_QUEUE_CHANGED", message: "Kolejka uległa zmianie." } },
        { status: 409 },
      );
    firstPages++;
    return reply({ items: [matchedCase], nextCursor: "next" });
  });
  const { user } = renderApp(<Cases />, auth);
  await user.click(await screen.findByRole("button", { name: "Następna strona" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Kolejka uległa zmianie.");
  await user.click(screen.getByRole("button", { name: "Wróć na pierwszą stronę" }));
  expect(await screen.findByText("Incydent testowy")).toBeVisible();
  expect(firstPages).toBe(2);
});

test("retrying an interrupted playbook request sends the original command ID", async () => {
  const path = "/api/correlation/cases/test-case/playbooks";
  respond("GET", path, () =>
    reply({
      recommendation: {
        definition: {
          id: "wazuh-alert-verification",
          version: 1,
          title: "Weryfikacja alertu Wazuh",
          steps: [],
        },
        input: {
          alerts: [],
          assets: [],
          reportEvidenceIds: [],
          riskScore: null,
          approval: "second_person",
        },
        token: "preview-token",
      },
      active: [],
    }),
  );
  const commands: unknown[] = [];
  respond("POST", path, async (request) => {
    commands.push(await request.json());
    if (commands.length === 1) throw new Error("Connection lost");
    return reply({ id: "plan-1" });
  });
  const { user } = renderApp(<IncidentPlaybooks path="cases/test-case" editable />, auth);
  await user.click(await screen.findByRole("button", { name: "Przekaż do zatwierdzenia" }));
  const retry = await screen.findByRole("button", { name: "Ponów tę samą operację" });
  expect(screen.getByRole("button", { name: "Przekaż do zatwierdzenia" })).toBeDisabled();
  await user.click(retry);
  await waitFor(() => expect(commands).toHaveLength(2));
  expect(commands[1]).toEqual(commands[0]);
});
