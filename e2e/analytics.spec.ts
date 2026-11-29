import { test, expect, type Page } from '@playwright/test';

// Runs against the real app (npm run dev). Counts come from the synthetic fixtures.

async function openAnalytics(page: Page, scenario: 'balanced-crews' | 'one-crew-dominates' = 'balanced-crews') {
  await page.goto('/');
  await page.getByTestId(`scenario-option-${scenario}`).click();
  await page.getByTestId('tab-analytics').click();
  await expect(page.getByTestId('crew-bubble-chart')).toBeVisible();
}

test('evidence quality: coverage, missing build/revision links and last sync, labelled synthetic', async ({ page }) => {
  await openAnalytics(page);
  await expect(page.getByTestId('analytics-synthetic-note')).toContainText('Synthetic demo data');
  await expect(page.getByTestId('kpi-verified-coverage')).toContainText('84 of 140');
  await expect(page.getByTestId('kpi-missing-build')).toContainText('47');
  await expect(page.getByTestId('kpi-missing-revision')).toContainText('25');
  await expect(page.getByTestId('source-coverage')).toContainText('93 of 140');
  await expect(page.getByTestId('kpi-verified-coverage')).toContainText('80% pilot target');
  await page.getByText('See missing, inferred and conflicting links').click();
  await expect(page.getByTestId('funnel-panel_to_build_record')).toContainText('93 linked, 47 missing');
  for (const s of ['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets']) {
    await expect(page.getByTestId(`analytics-sync-${s}`)).toContainText('Synced');
  }
  // an example opens the same evidence chain the Complaints page shows
  await page.getByTestId('missing-build-example').first().click();
  await expect(page.getByTestId('link-panel_to_build_record')).toHaveAttribute('data-status', 'missing');
  await page.keyboard.press('Escape');
});

test('crew chart: switch scenarios, same headline, different decision; inspect exact counts; table view', async ({ page }) => {
  await openAnalytics(page);
  for (const id of ['balanced-crews', 'one-crew-dominates']) {
    await expect(page.getByTestId(`compare-headline-${id}`)).toContainText('41 of 180');
    await expect(page.getByTestId(`compare-headline-${id}`)).toContainText('9 of 210');
  }
  await expect(page.getByTestId('compare-outcome-balanced-crews')).toContainText(/engineering review/i);
  await expect(page.getByTestId('compare-outcome-one-crew-dominates')).toContainText(/inconclusive/i);
  await expect(page.getByTestId('analytics-decision')).toContainText('all checks pass');

  // switching in the chart switches the whole app's scenario
  await page.getByTestId('analytics-scenario-one-crew-dominates').click();
  await expect(page.getByTestId('scenario-option-one-crew-dominates')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('analytics-decision')).toContainText('Crew 3 installed 83%');
  await expect(page.getByTestId('crew-inspect')).toHaveAttribute('data-crew', 'crew-3'); // dominant crew selected
  await expect(page.getByTestId('inspect-revC')).toHaveText('40 of 150');
  await expect(page.getByTestId('inspect-revB')).toHaveText('7 of 30');
  await expect(page.getByTestId('inspect-share')).toHaveText('83.3%');

  // keyboard: Tab to a bubble, tooltip appears, Enter inspects it
  await page.getByTestId('crew-view-table').focus();
  await page.keyboard.press('Tab'); // first crew chip
  await page.getByTestId('bubble-crew-1').focus();
  await expect(page.getByTestId('bubble-tooltip')).toContainText('Crew 1');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('crew-inspect')).toHaveAttribute('data-crew', 'crew-1');
  await expect(page.getByTestId('inspect-revC')).toHaveText('0 of 15');
  await expect(page.getByTestId('bubble-crew-1')).toHaveClass(/not-comparable/);
  await page.screenshot({ path: 'e2e/.results/analytics-chart.png', fullPage: true });

  // table for anyone who prefers it
  await page.getByTestId('crew-view-table').click();
  await expect(page.getByTestId('crew-table-view')).toBeVisible();
  await expect(page.getByTestId('crew-bubble-chart')).toHaveCount(0);
  await expect(page.getByTestId('analytics-crew-table')).toContainText('Crew 3');
});

test('ROI calculator updates when an assumption changes, and is labelled as an estimate', async ({ page }) => {
  await openAnalytics(page);
  await expect(page.getByTestId('roi-assumptions')).toContainText('Assumptions, not measurements');
  await expect(page.getByTestId('roi-hours')).toHaveText('30'); // 20 x 90 / 60
  await expect(page.getByTestId('roi-net')).toHaveText('$1,050'); // 30 x 85 - 1500
  await page.getByTestId('roi-investigations').fill('40');
  await expect(page.getByTestId('roi-hours')).toHaveText('60');
  await expect(page.getByTestId('roi-net')).toHaveText('$3,600');
  await page.getByTestId('roi-opcost').fill('6000');
  await expect(page.getByTestId('roi-net')).toHaveText('−$900');
  await expect(page.getByTestId('roi-breakeven')).toContainText('48 investigations');
  await expect(page.getByTestId('roi-results')).toContainText('not a measured Veev result');
  await page.getByText('How we measure these KPIs').click();
  const kpis = page.getByTestId('kpi-table');
  await expect(kpis.getByRole('rowheader')).toHaveText([
    'Time to answer a complaint question',
    'Verified revision coverage',
    'Sheet reconciliation time',
    'Adoption',
    'Answer quality',
    'Net capacity value',
    'Safety',
  ]);
  await expect(page.getByTestId('kpi-row-time')).toContainText('Under 1 hour (median)');
  await expect(page.getByTestId('kpi-row-coverage')).toContainText('At least 80%');
  await expect(page.getByTestId('kpi-row-coverage')).toContainText('60% (84 of 140 synthetic complaints)');
  await expect(page.getByTestId('kpi-row-reconciliation')).toContainText('Not measured');
  await expect(page.getByTestId('kpi-row-adoption')).toContainText('at least 80%');
  await expect(page.getByTestId('kpi-row-quality')).toContainText('9 in 10 sampled claims');
  await expect(page.getByTestId('kpi-row-value')).toContainText('Estimated +$1,050');
  await expect(page.getByTestId('kpi-row-safety')).toContainText('Zero agent writes');
});

test('Analytics at mobile width: no horizontal scroll, chart and ROI usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  await page.getByTestId('tab-analytics').click();
  await expect(page.getByTestId('crew-bubble-chart')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByTestId('crew-chip-crew-2').click(); // crews 1-3 overlap in this scenario: the legend chips reach each one
  await expect(page.getByTestId('crew-inspect')).toHaveAttribute('data-crew', 'crew-2');
  await page.getByTestId('roi-minutes').fill('30');
  await expect(page.getByTestId('roi-hours')).toHaveText('10');
  await page.screenshot({ path: 'e2e/.results/analytics-mobile.png', fullPage: true });
});
