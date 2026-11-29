import { test, expect, type Page } from '@playwright/test';

// Both scenarios against the real server (no mocks). Same headline, different decision.

async function openScenario(page: Page, id: 'balanced-crews' | 'one-crew-dominates') {
  // Reset demo now lives on the Demo controls page; reset through the same API it calls.
  await page.request.post('/api/reset', { headers: { 'X-Demo-User': 'pm.alex' } });
  await page.goto('/');
  await expect(page.getByTestId('scenario-switcher')).toBeVisible();
  if (await page.getByRole('button', { name: 'Open navigation menu', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  }
  await page.getByTestId('tab-investigation').click();
  const option = page.getByTestId(`scenario-option-${id}`);
  // The switcher may be a <select> or a set of buttons.
  const switcher = page.getByTestId('scenario-switcher');
  if ((await switcher.evaluate((el) => el.tagName)) === 'SELECT') {
    await switcher.selectOption(id);
  } else {
    await option.click();
  }
  await expect(page.getByTestId('investigation')).toHaveAttribute('data-scenario', id);
  await expect(page.getByTestId('mock-label')).toHaveCount(0); // real API, not mocks
}

async function expectSameHeadline(page: Page) {
  await expect(page.getByTestId('headline-revC')).toContainText('41');
  await expect(page.getByTestId('headline-revC')).toContainText('180');
  await expect(page.getByTestId('headline-revB')).toContainText('9');
  await expect(page.getByTestId('headline-revB')).toContainText('210');
}

test('balanced crews: checks pass, PM previews and confirms a draft change request', async ({ page }) => {
  await openScenario(page, 'balanced-crews');
  await expectSameHeadline(page);
  await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);

  // One View evidence button opens the checks, crews and coverage.
  await page.getByTestId('view-evidence').click();
  await page.getByTestId('detail-checks').click();
  await expect(page.getByTestId('checks')).toBeVisible();
  for (const id of ['coverage', 'concentration', 'overlap', 'missing_like_verified', 'gap_within_groups']) {
    await expect(page.getByTestId(`check-${id}`)).toHaveAttribute('data-status', 'pass');
  }
  await expect(page.getByTestId('citation-check')).toHaveAttribute('data-status', 'passed');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view-evidence')).toBeFocused();
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'engineering_review_candidate');
  await expect(page.getByTestId('prepare-field-ops')).toHaveCount(0);

  // The PM must explicitly leave the read-only investigation before any preview exists.
  await page.getByTestId('prepare-change-request').click();
  await expect(page.getByTestId('leave-read-only-dialog')).toBeVisible();
  await expect(page.getByTestId('preview-payload')).toHaveCount(0);
  await page.getByTestId('stay-read-only').click();
  await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);

  // Leave, preview, then cancel: creates nothing and returns to read-only.
  await page.getByTestId('prepare-change-request').click();
  await page.getByTestId('start-session').click();
  await expect(page.getByTestId('session-mode')).toContainText(/change request session/i);
  await expect(page.getByTestId('active-session')).toContainText(/change request session/i);
  await expect(page.getByTestId('preview-payload')).toContainText('WP-210');
  await expect(page.getByTestId('will-create-in')).toContainText('PLM');
  await page.getByTestId('cancel-action').click();
  await expect(page.getByTestId('action-success')).toHaveCount(0);
  await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);

  // Leave read-only, preview, then explicit confirm.
  await page.getByTestId('prepare-change-request').click();
  await page.getByTestId('start-session').click();
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('action-success')).toBeVisible();
  await expect(page.getByTestId('created-id')).toContainText('ECR-DRAFT-');
  await expect(page.getByTestId('created-status')).toContainText(/draft/i);
  await expect(page.getByTestId('next-steps')).toContainText(/triage/i);
  await expect(page.getByTestId('local-demo-record')).toBeVisible();
  await expect(page.getByTestId('record-note')).toContainText(/local demo record/i);
  await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);

  await page.getByTestId('tab-activity').click();
  await expect(page.locator('[data-action="confirm_change_request"][data-decision="allowed"]')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('all');
  await expect(page.locator('[data-action="leave_read_only_investigation"]')).toHaveCount(2);
  await page.screenshot({ path: 'e2e/.results/balanced-crews.png', fullPage: true });
});

test('one crew dominates: inconclusive, no change request, PM sends a field-ops check', async ({ page }) => {
  await openScenario(page, 'one-crew-dominates');
  await expectSameHeadline(page);

  await page.getByTestId('view-evidence').click();
  await page.getByTestId('detail-checks').click();
  await expect(page.getByTestId('checks')).toBeVisible();
  await expect(page.getByTestId('check-coverage')).toHaveAttribute('data-status', 'pass');
  // Three checks each block on their own.
  for (const id of ['concentration', 'overlap', 'missing_like_verified']) {
    await expect(page.getByTestId(`check-${id}`)).toHaveAttribute('data-status', 'fail');
    await expect(page.getByTestId(`check-${id}`)).toHaveAttribute('data-effect', 'blocks');
  }
  // The within-crew gap rests on one qualifying crew, so it is context only.
  await expect(page.getByTestId('check-gap_within_groups')).toHaveAttribute('data-effect', 'context');
  await expect(page.getByTestId('check-gap_within_groups-basis')).toHaveAttribute('data-qualifying-crews', '1');
  await expect(page.getByTestId('check-gap_within_groups-basis')).toContainText('1 qualifying crew only (Crew 3)');
  await expect(page.getByTestId('narrative')).toContainText(/field operations should check/i);
  await expect(page.getByTestId('narrative')).not.toContainText(/candidate for engineering review/i);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('blocking-checks')).toContainText('Concentration, Overlap, Missing looks like verified');
  await expect(page.getByTestId('context-checks')).toContainText('Gap holds within crews');
  await expect(page.getByTestId('context-checks')).toContainText('one qualifying crew');
  await expect(page.getByTestId('decision')).toContainText('Crew 3 installed 83%');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'inconclusive');
  await expect(page.getByTestId('prepare-change-request')).toHaveCount(0);
  await expect(page.getByTestId('change-request-unavailable')).toBeVisible();
  await expect(page.getByTestId('next-step')).toContainText('Crew 3 (South)');
  await expect(page.getByTestId('field-ops-target')).toContainText('180 homes in scope');

  await page.getByTestId('prepare-field-ops').click();
  await expect(page.getByTestId('leave-read-only-dialog')).toBeVisible();
  await page.getByTestId('start-session').click();
  await expect(page.getByTestId('session-mode')).toContainText(/field-ops request session/i);
  await expect(page.getByTestId('preview-payload')).toContainText('Crew 3');
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('created-id')).toContainText('FOC-');
  await expect(page.getByTestId('local-demo-record')).toBeVisible();
  await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);
  await page.screenshot({ path: 'e2e/.results/one-crew-dominates.png', fullPage: true });
});

test('server refuses a change request for the inconclusive scenario even if the UI is bypassed', async ({ request }) => {
  const res = await request.post('/api/scenarios/one-crew-dominates/change-request-previews', { data: {} });
  expect(res.status()).toBe(409);
  const audit = await (await request.get('/api/audit')).json();
  expect(audit.entries[0].decision).toBe('denied');
});

test('evidence drawer shows the 5-link chain with the customer restricted', async ({ page }) => {
  await openScenario(page, 'balanced-crews');
  await page.getByTestId('tab-complaints').click();
  await page.getByTestId('filter-grade').selectOption('verified');
  await page.getByTestId('filter-crew').selectOption('crew-3');
  await page.getByTestId('filter-revision').selectOption('C');
  await expect(page.getByTestId('complaint-total')).toContainText('24');
  const row = page.getByTestId('complaint-CMP-48213');
  for (let pageNo = 0; pageNo < 5; pageNo++) {
    if (await row.isVisible()) break;
    const firstId = await page.locator('[data-testid^="complaint-CMP-"]').first().getAttribute('data-testid');
    await page.getByTestId('page-next').click();
    // Wait for the next page to render before checking again.
    await expect(page.locator('[data-testid^="complaint-CMP-"]').first()).not.toHaveAttribute('data-testid', firstId!);
  }
  await row.click();
  await expect(page.getByTestId('evidence-grade')).toContainText(/verified/i);
  await expect(page.getByTestId('evidence-customer')).toContainText('[restricted]');
  await expect(page.getByTestId('evidence-drawer')).toContainText('[redacted-phone]');
  for (const step of ['complaint_to_home', 'home_to_installed_panel', 'panel_to_build_record', 'build_to_plm_revision']) {
    await expect(page.getByTestId(`link-${step}`)).toHaveAttribute('data-status', 'linked');
  }
  await expect(page.getByTestId('link-field_changes_after_install')).toHaveAttribute('data-status', 'none_found');
});



for (const scenario of ['balanced-crews', 'one-crew-dominates'] as const) {
  test(`${scenario}: overview makes the outcome and next action visible on a laptop`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openScenario(page, scenario);
    await expect(page.getByTestId('decision-outcome')).toBeInViewport();
    await expect(page.getByTestId(scenario === 'balanced-crews' ? 'prepare-change-request' : 'prepare-field-ops')).toBeInViewport();
    await page.screenshot({ path: `e2e/.results/${scenario}-overview.png`, fullPage: true });
    // The three steps come first, in order, then one evidence button.
    const tops = await Promise.all(['headline', 'decision', 'next-step-card'].map(async (id) => (await page.getByTestId(id).boundingBox())!.x));
    expect(tops[0]).toBeLessThan(tops[1]);
    expect(tops[1]).toBeLessThan(tops[2]);
    await page.getByTestId('view-evidence').press('Enter');
    await expect(page.getByTestId('evidence-panel')).toBeVisible();
    await expect(page.getByTestId('coverage')).toBeVisible();
    await expect(page.getByTestId('source-freshness')).toBeVisible();
    await page.getByTestId('detail-crews').click();
    await expect(page.getByTestId('crew-table')).toBeInViewport();
    await page.getByTestId('detail-checks').click();
    await expect(page.getByTestId('checks')).toBeVisible();
    await page.screenshot({ path: `e2e/.results/${scenario}-evidence.png` });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('evidence-panel')).toHaveCount(0);
    await expect(page.getByTestId('view-evidence')).toBeFocused();
  });
}

test('mobile layout keeps navigation, actions and evidence usable without page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScenario(page, 'one-crew-dominates');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByTestId('prepare-field-ops').click();
  await expect(page.getByTestId('leave-read-only-dialog')).toBeVisible();
  await page.getByTestId('stay-read-only').click();
  await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  await page.getByTestId('tab-complaints').click();
  await expect(page.getByTestId('complaint-filters')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'e2e/.results/mobile-complaints.png', fullPage: true });
});

test('complaint date controls apply to the full result set before paging', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-complaints').click();
  const table = page.getByTestId('complaint-table');
  const dates = table.locator('tbody tr[data-testid] td:nth-child(2)');
  await expect(dates).toHaveCount(25);
  const newest = await dates.first().innerText();
  await page.getByTestId('page-next').click();
  await expect(page.getByTestId('complaint-total')).toHaveText('140 matching');
  await page.getByLabel('Sort by date').selectOption('oldest');
  await expect(page.getByTestId('page-prev')).toBeDisabled();
  await expect(page.getByTestId('complaint-total')).toHaveText('140 matching');
  const oldest = await dates.first().innerText();
  expect(oldest < newest).toBe(true);
  await page.getByText('Date range', { exact: true }).click();
  await page.getByLabel('From', { exact: true }).fill(newest);
  await expect(page.getByTestId('complaint-total')).not.toHaveText('140 matching');
  await expect(dates.first()).toHaveText(newest);
  expect((await dates.allTextContents()).every((date) => date === newest)).toBe(true);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByTestId('complaint-total')).toHaveText('140 matching');
  await expect(dates.first()).toHaveText(oldest);
});

test('walkthrough switches scenarios, opens evidence, and leaves requests unconfirmed', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start walkthrough' }).click();
  const guide = page.getByRole('region', { name: 'Guided walkthrough' });
  await expect(guide).toContainText('Find the leak pattern');
  await expect(page.getByTestId('investigation')).toHaveAttribute('data-scenario', 'balanced-crews');
  await guide.getByRole('button', { name: 'Next step' }).click();
  await expect(page.getByTestId('investigation')).toHaveAttribute('data-scenario', 'one-crew-dominates');
  await guide.getByRole('button', { name: 'Next step' }).click();
  await guide.getByRole('button', { name: 'Open complaint trace' }).click();
  const evidence = page.getByTestId('evidence-panel');
  await expect(evidence).toBeVisible();
  await expect(evidence.getByRole('button', { name: 'Close', exact: true })).toHaveText('×');
  await evidence.getByRole('button', { name: 'Close', exact: true }).click();
  await guide.getByRole('button', { name: 'Next step' }).click();
  await page.getByRole('button', { name: 'Preview installation check' }).click();
  await page.getByRole('button', { name: 'Open preview', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Preview: field-ops installation check' })).toBeVisible();
  await page.getByTestId('cancel-action').click();
  await guide.getByRole('button', { name: 'Finish' }).click();
  await expect(guide).toHaveCount(0);
  await page.getByTestId('tab-activity').click();
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('reads');
  await expect(page.getByTestId('audit-table')).toContainText('Viewed complaint evidence');
});
