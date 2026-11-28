import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "./fixtures";

const exec = promisify(execFile);
const project = process.env.E2E_PLAYBOOKS_COMPOSE_PROJECT;
const config = process.env.E2E_PLAYBOOKS_COMPOSE_CONFIG;
const envFile = process.env.E2E_PLAYBOOKS_COMPOSE_ENV;

test("Stage 9 goes from Wazuh recommendation to review and a saved manual checklist", async ({
  context,
  page,
  scenario,
}) => {
  test.skip(
    !project || !/^bastiondesk-e2e-\d+-\d+$/.test(project) || !config || !envFile,
    "Requires the disposable Compose stack for persisted Wazuh evidence.",
  );
  const compose = (...args: string[]) =>
    exec("docker", [
      "compose",
      "--project-name",
      project!,
      "--env-file",
      envFile!,
      "-f",
      config!,
      ...args,
    ]);
  await compose(
    "exec",
    "-T",
    "database",
    "sh",
    "-ec",
    'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v organization="$1" -v analyst="$2" -f /phase9-playbooks.sql',
    "stage9-fixture",
    scenario.organizationId,
    scenario.analyst.email,
  );

  const queue = () => page.getByRole("tab", { name: "Incydenty analityczne", exact: true });
  const openCase = () => page.getByRole("button", { name: "Otwórz incydent" }).click();
  const openQueue = async () => {
    await queue().click();
    await expect(page.getByRole("heading", { name: "Weryfikacja alertu Stage 9" })).toBeVisible();
  };
  await scenario.login(page, scenario.admin);
  await openQueue();
  await openCase();
  await page.getByLabel("Krytyczność zasobu").selectOption("critical");
  await page.getByRole("button", { name: "Zapisz klasyfikację" }).click();
  await expect(page.getByText("stage-9-host · agent 009 · Krytyczny")).toBeVisible();

  await context.clearCookies();
  await scenario.login(page, scenario.analyst);
  await openQueue();
  await openCase();
  await expect(page.getByRole("heading", { name: "Weryfikacja alertu Wazuh" })).toBeVisible();
  await expect(page.getByText(/Decyzję podejmuje druga osoba/)).toBeVisible();
  await page.getByRole("button", { name: "Przekaż do zatwierdzenia" }).click();
  await expect(page.getByText(/Oczekuje na zatwierdzenie · Wniosek/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Zatwierdź plan" })).toHaveCount(0);

  await context.clearCookies();
  await scenario.login(page, scenario.admin);
  await openQueue();
  const [filtered] = await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).searchParams.get("pendingApproval") === "true",
    ),
    page.getByRole("checkbox", { name: "Oczekuje na zatwierdzenie" }).check(),
  ]);
  expect(filtered.ok()).toBe(true);
  await openCase();
  const reason = page.getByLabel("Powód odrzucenia");
  await reason.fill("Brak danych do zweryfikowania.");
  await page.getByRole("button", { name: "Odrzuć plan" }).click();
  await expect(page.getByText(/Oczekuje na zatwierdzenie · Wniosek/)).toHaveCount(0);
  await page.getByText("Historia incydentu", { exact: true }).click();
  await expect(page.getByText("Brak danych do zweryfikowania.", { exact: true })).toBeVisible();

  await context.clearCookies();
  await scenario.login(page, scenario.analyst);
  await openQueue();
  await openCase();
  await page.getByRole("button", { name: "Przekaż do zatwierdzenia" }).click();
  await expect(page.getByText(/Oczekuje na zatwierdzenie · Wniosek/)).toBeVisible();

  await context.clearCookies();
  await scenario.login(page, scenario.admin);
  await openQueue();
  await openCase();
  await page.getByRole("button", { name: "Zatwierdź plan" }).click();
  await expect(page.getByRole("heading", { name: "Checklista weryfikacji" })).toBeVisible();

  await context.clearCookies();
  await scenario.login(page, scenario.analyst);
  await openQueue();
  await openCase();
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/playbooks"),
    ),
    page.getByLabel(/Przejrzyj alerty/).selectOption("done"),
  ]);
  expect(saved.ok()).toBe(true);
  await compose("restart", "backend");
  await compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "45", "backend");
  await page.reload();
  await openQueue();
  await openCase();
  await expect(page.getByLabel(/Przejrzyj alerty/)).toHaveValue("done");
  await page.getByLabel(/Zweryfikuj zasoby/).selectOption("skipped");
  await page.getByLabel(/Zapisz wynik weryfikacji/).selectOption("done");
  await page.getByLabel(/Notatka końcowa/).fill("Brak pełnych danych urządzenia.");
  await page.getByRole("button", { name: "Zakończ weryfikację" }).click();
  await expect(page.getByRole("heading", { name: "Checklista weryfikacji" })).toHaveCount(0);
  await page.getByText("Historia incydentu", { exact: true }).click();
  await expect(page.getByText(/Zakończono weryfikację ·/)).toBeVisible();
  await expect(page.getByText("Brak pełnych danych urządzenia.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zamknij incydent" })).toBeVisible();
});
