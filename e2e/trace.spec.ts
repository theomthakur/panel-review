import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

// One complaint followed back through the design: Procore (installed panel) -> NetSuite (factory
// build) -> Arena PLM (released design, parts list, change order) -> SolidWorks PDM (drawing version).
// Runs against the real app and mock sources (npm run dev). Synthetic sample records only.

async function clean(request: APIRequestContext) {
  for (const caseId of ['revision-conflict', 'missing-drawing']) await request.post('/api/demo/sources/case', { data: { caseId, active: false } });
  await request.post('/api/demo/sources/missing-build', { data: { removed: false } });
  for (const system of ['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets']) await request.post('/api/demo/sources/outage', { data: { system, down: false } });
  await request.post('/api/sources/sync', { data: {} });
}
test.beforeEach(async ({ request }) => clean(request));
test.afterEach(async ({ request }) => clean(request));

async function openTrace(page: Page, scenario: 'balanced-crews' | 'one-crew-dominates') {
  await page.getByTestId(`scenario-option-${scenario}`).click();
  await page.getByTestId('tab-investigation').click();
  await page.getByTestId('view-evidence').click();
  await page.getByTestId('detail-trace').click();
  await expect(page.getByTestId('design-trace-chain')).toBeVisible();
}

async function toggleCaseAndSync(page: Page, caseId: string) {
  await page.getByTestId('tab-demo').click();
  await page.getByTestId(`demo-case-${caseId}-toggle`).click();
  await expect(page.getByTestId(`demo-case-${caseId}-at-source`)).toContainText('Changed in');
  await expect(page.getByTestId('demo-trace-in-app')).toContainText('Revision verified, drawing linked'); // not until the sync
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-result')).toContainText('all 6 sources pulled successfully');
}

test('clean trace: View evidence follows CMP-48213 from Procore to the SolidWorks drawing, in both scenarios', async ({ page }) => {
  await page.goto('/');
  for (const scenario of ['balanced-crews', 'one-crew-dominates'] as const) {
    await openTrace(page, scenario);
    await expect(page.getByTestId('trace-result')).toHaveAttribute('data-status', 'verified');
    for (const step of ['home_to_installed_panel', 'panel_to_build_record', 'build_to_plm_revision', 'release_to_drawing']) {
      await expect(page.getByTestId(`link-${step}`)).toHaveAttribute('data-status', 'linked');
    }
    const arena = page.getByTestId('link-build_to_plm_revision');
    await expect(arena.getByRole('link', { name: 'PLM-WP-210-C', exact: true })).toHaveAttribute('href', 'https://arena.example.test/items/WP-210/revisions/C');
    await expect(arena.getByRole('link', { name: 'PLM-WP-210-C/BOM' })).toHaveAttribute('href', 'https://arena.example.test/items/WP-210/revisions/C/bom');
    await expect(arena.getByRole('link', { name: 'ECO-0412' })).toBeVisible();
    await expect(page.getByTestId('record-PLM-WP-210-C/BOM')).toContainText('Proves');
    const drawing = page.getByTestId('record-WP-210.SLDDRW@7');
    await expect(drawing.getByRole('link')).toHaveAttribute('href', 'https://pdm.example.test/vault/WP-210/WP-210.SLDDRW?version=7');
    await expect(drawing).toContainText('sample metadata');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('view-evidence')).toBeFocused();
  }
});

test('conflicting revision: trigger from Demo controls, sync, and see which link disagrees and who checks it', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('scenario-option-balanced-crews').click();
  await toggleCaseAndSync(page, 'revision-conflict');
  await expect(page.getByTestId('demo-trace-in-app')).toContainText("Can't verify the revision");

  await openTrace(page, 'balanced-crews');
  await expect(page.getByTestId('trace-result')).toHaveAttribute('data-status', 'conflict');
  await expect(page.getByTestId('trace-owner')).toContainText('Manufacturing engineering');
  await expect(page.getByTestId('link-panel_to_build_record')).toHaveAttribute('data-status', 'linked');
  const arena = page.getByTestId('link-build_to_plm_revision');
  await expect(arena).toHaveAttribute('data-status', 'conflicting');
  await expect(arena).toContainText('built on 2025-02-18, but Arena released rev C on 2025-03-01 (ECO-0412)');
  await expect(arena).toContainText("can't tell which revision is in the wall");
  await expect(page.getByTestId('owner-build_to_plm_revision')).toContainText('Arena change analyst');
  await page.keyboard.press('Escape');

  // The same chain from the Complaints page, with the grade the rates use.
  await page.getByTestId('tab-demo').click();
  await page.getByTestId('demo-case-revision-conflict-open').click();
  await expect(page.getByTestId('evidence-grade')).toContainText('conflicting');
  await page.keyboard.press('Escape');

  // Undo + sync: the clean trace is back.
  await page.getByTestId('demo-case-revision-conflict-toggle').click();
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('demo-trace-in-app')).toContainText('Revision verified, drawing linked');
});

test('missing drawing link: shown as its own gap; the Arena-to-build match and the decision stay', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('scenario-option-one-crew-dominates').click();
  const before = (await page.getByTestId('headline').textContent())!;
  const decision = (await page.getByTestId('decision').textContent())!;
  await toggleCaseAndSync(page, 'missing-drawing');
  await expect(page.getByTestId('demo-trace-in-app')).toContainText('Revision verified · drawing link missing');

  await openTrace(page, 'one-crew-dominates');
  await expect(page.getByTestId('trace-result')).toHaveAttribute('data-status', 'drawing_missing');
  await expect(page.getByTestId('trace-owner')).toContainText('Design engineering');
  await expect(page.getByTestId('link-build_to_plm_revision')).toHaveAttribute('data-status', 'linked');
  const dw = page.getByTestId('link-release_to_drawing');
  await expect(dw).toHaveAttribute('data-status', 'missing');
  await expect(dw).toContainText('The build-to-Arena match above still stands');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('headline')).toHaveText(before);
  await expect(page.getByTestId('decision')).toHaveText(decision);

  await page.getByTestId('tab-analytics').click();
  await expect(page.getByTestId('kpi-missing-drawing')).toContainText('They still count as verified');
  await expect(page.getByTestId('kpi-missing-drawing').locator('.kpi-value')).not.toHaveText('0');
  await expect(page.getByTestId('kpi-verified-coverage')).toContainText('84 of 140');
});
