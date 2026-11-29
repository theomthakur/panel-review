import { test, expect, type Page } from '@playwright/test';

// Runs against the real app (npm run dev): API server pulling from the mock source server over HTTP.

async function healthy(request: import('@playwright/test').APIRequestContext) {
  for (const system of ['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets']) {
    await request.post('/api/demo/sources/outage', { data: { system, down: false } });
  }
  await request.post('/api/demo/sources/missing-build', { data: { removed: false } });
  for (const caseId of ['revision-conflict', 'missing-drawing']) await request.post('/api/demo/sources/case', { data: { caseId, active: false } });
  await request.post('/api/sources/sync', { data: {} });
}

test.beforeEach(async ({ request }) => healthy(request));
test.afterEach(async ({ request }) => healthy(request));

async function openSources(page: Page, scenario: 'balanced-crews' | 'one-crew-dominates' = 'balanced-crews', tab: 'sources' | 'demo' = 'sources') {
  await page.goto('/');
  await page.getByTestId(`scenario-option-${scenario}`).click();
  await page.getByTestId(`tab-${tab}`).click();
  await expect(page.getByTestId('sources-table')).toBeVisible();
  await expect(page.getByTestId('sources-transport')).toContainText('Last checked');
  if (tab === 'sources') await expect(page.getByTestId('sources-transport')).toContainText('Sources sync on startup');
}

test('Sources page: every source shows its last successful sync, record count, and no error', async ({ page }) => {
  await openSources(page);
  for (const system of ['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets']) {
    const row = page.getByTestId(`source-row-${system}`);
    await expect(row).toBeVisible();
    await expect(page.getByTestId(`source-count-${system}`)).toHaveText(/^\d+$/);
    await expect(page.getByTestId(`source-age-${system}`)).toContainText('ago');
    await expect(page.getByTestId(`source-error-${system}`)).toHaveCount(0);
  }
  await expect(page.getByTestId('source-row-sheets')).toHaveAttribute('data-state', 'stale'); // fixture: Sheet data is old
  await expect(page.getByTestId('source-row-netsuite')).toHaveAttribute('data-state', 'ok');
});

test('Sources page holds the table only; demo controls are on their own page', async ({ page }) => {
  await openSources(page);
  await expect(page.getByTestId('demo-missing-build')).toHaveCount(0);
  await page.getByTestId('open-demo-controls').click();
  await expect(page.getByTestId('tab-demo')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('demo-missing-build')).toBeVisible();
  await expect(page.getByTestId('demo-outage')).toBeVisible();
  await expect(page.getByTestId('reset-demo')).toBeVisible();
});

test('demo 1: a missing NetSuite build breaks the chain; restore + Sync now makes it verified', async ({ page }) => {
  await openSources(page, 'balanced-crews', 'demo');
  const demo = page.getByTestId('demo-missing-build');
  await expect(page.getByTestId('demo-build-in-app')).toContainText('verified');

  await page.getByTestId('demo-build-toggle').click();
  await expect(page.getByTestId('demo-build-at-source')).toHaveText('Record missing');
  await expect(page.getByTestId('demo-build-in-app')).toContainText('verified'); // not until the next sync
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-result')).toContainText('all 6 sources pulled successfully');
  await expect(page.getByTestId('demo-build-in-app')).toContainText('unknown · build link missing');
  await page.getByTestId('demo-open-chain').click();
  await expect(page.getByTestId('evidence-grade')).toContainText(/unknown/i);
  await expect(page.getByTestId('link-panel_to_build_record')).toHaveAttribute('data-status', 'missing');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: 'e2e/.results/sources-missing-build.png', fullPage: true });

  // the dashboard reloads from the new snapshot: one fewer verified complaint
  await page.getByTestId('tab-investigation').click();
  await page.getByTestId('view-evidence').click();
  await expect(page.getByTestId('coverage-verified')).toContainText('83');
  await page.keyboard.press('Escape');

  await page.getByTestId('tab-demo').click();
  await expect(demo).toBeVisible();
  await page.getByTestId('demo-build-toggle').click();
  await expect(page.getByTestId('demo-build-at-source')).toHaveText('Record present');
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('demo-build-in-app')).toContainText('verified · build link linked');
  await page.getByTestId('demo-open-chain').click();
  await expect(page.getByTestId('evidence-grade')).toContainText(/verified/i);
  for (const step of ['complaint_to_home', 'home_to_installed_panel', 'panel_to_build_record', 'build_to_plm_revision']) {
    await expect(page.getByTestId(`link-${step}`)).toHaveAttribute('data-status', 'linked');
  }
});

test('demo 2: a source outage keeps the last good snapshot and shows its age and the error', async ({ page }) => {
  await openSources(page, 'balanced-crews', 'demo');
  const countBefore = await page.getByTestId('source-count-procore').innerText();
  await page.getByTestId('demo-outage-system').selectOption('procore');
  await page.getByTestId('demo-outage-toggle').click();
  await expect(page.getByTestId('demo-outages')).toContainText('Procore');
  await page.getByTestId('sync-now').click();

  await expect(page.getByTestId('sync-result')).toContainText('Procore failed');
  await expect(page.getByTestId('source-row-procore')).toHaveAttribute('data-state', 'failed');
  await expect(page.getByTestId('source-status-procore')).toContainText('Sync failed');
  await expect(page.getByTestId('source-error-procore')).toContainText('HTTP 503');
  await expect(page.getByTestId('source-age-procore')).toContainText(/snapshot \d+ s ago/);
  await expect(page.getByTestId('source-count-procore')).toHaveText(countBefore); // last good snapshot kept
  await expect(page.getByTestId('snapshot-warning')).toContainText('Using last good snapshot for Procore');
  await expect(page.getByTestId('source-row-netsuite')).toHaveAttribute('data-state', 'ok');
  await page.screenshot({ path: 'e2e/.results/sources-outage.png', fullPage: true });

  // the investigation still works from the snapshot, and says Procore is failing
  await page.getByTestId('tab-investigation').click();
  await expect(page.getByTestId('headline-revC')).toContainText('41');
  await expect(page.getByTestId('decision-sync-warning')).toContainText("Procore couldn't be synced");
  await page.getByTestId('view-evidence').click();
  await expect(page.getByTestId('source-procore-sync-error')).toContainText('Showing the last good snapshot');
  await page.keyboard.press('Escape');

  await page.getByTestId('tab-demo').click();
  await page.getByTestId('demo-outage-system').selectOption('procore');
  await page.getByTestId('demo-outage-toggle').click();
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('source-row-procore')).toHaveAttribute('data-state', 'ok');
  await expect(page.getByTestId('source-error-procore')).toHaveCount(0);
});

// ---- themes ----

/** WCAG contrast of an element's text (or its fill, for bars) against the first opaque background behind it. */
async function contrast(page: Page, selector: string, mode: 'text' | 'fill' = 'text'): Promise<number> {
  return page.evaluate(
    ([sel, m]) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      if (!el) return -1;
      const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const bgOf = (start: HTMLElement | null) => {
        let n = start;
        while (n) {
          const c = parse(getComputedStyle(n).backgroundColor);
          if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) return c;
          n = n.parentElement;
        }
        return parse(getComputedStyle(document.body).backgroundColor);
      };
      const fg = m === 'fill' ? parse(getComputedStyle(el).backgroundColor) : parse(getComputedStyle(el).color);
      const bg = bgOf(m === 'fill' ? el.parentElement : el);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    },
    [selector, mode] as const,
  );
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} theme: Sources page, tables, warnings and charts stay readable`, async ({ page }) => {
    await page.goto('/');
    await page.getByTestId(`theme-${theme}`).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    // remembered across a reload
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.getByTestId(`theme-${theme}`)).toHaveAttribute('aria-pressed', 'true');

    // put a failure on screen so the warning states are measured too
    await page.request.post('/api/demo/sources/outage', { data: { system: 'netsuite', down: true } });
    await openSources(page, 'one-crew-dominates');
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('source-row-netsuite')).toHaveAttribute('data-state', 'failed');
    await page.screenshot({ path: `e2e/.results/sources-${theme}.png`, fullPage: true });

    const checks: [string, string, 'text' | 'fill', number][] = [
      ['table header', '[data-testid="sources-table"] th', 'text', 4.5],
      ['table cell', '[data-testid="source-row-procore"] strong', 'text', 4.5],
      ['status: synced', '[data-testid="source-status-procore"]', 'text', 4.5],
      ['status: failed', '[data-testid="source-status-netsuite"]', 'text', 4.5],
      ['status: stale', '[data-testid="source-status-sheets"]', 'text', 4.5],
      ['sync error text', '[data-testid="source-error-netsuite"]', 'text', 4.5],
      ['snapshot warning', '[data-testid="snapshot-warning"]', 'text', 4.5],
      ['Sync now button', '[data-testid="sync-now"]', 'text', 4.5],
      ['nav item', '[data-testid="tab-sources"]', 'text', 4.5],
    ];
    const results: Record<string, number> = {};
    for (const [label, sel, mode, min] of checks) {
      const c = await contrast(page, sel, mode);
      results[label] = Number(c.toFixed(2));
      expect(c, `${theme}: ${label} contrast ${c.toFixed(2)}`).toBeGreaterThanOrEqual(min);
    }

    // charts and finding states on the investigation page
    await page.getByTestId('tab-investigation').click();
    await expect(page.locator('.finding.inconclusive h2')).toBeVisible();
    for (const [label, sel, mode, min] of [
      ['inconclusive finding title', '.finding.inconclusive h2', 'text', 4.5],
      ['outcome badge', '[data-testid="decision-outcome"]', 'text', 4.5],
      ['rev C headline rate', '.rate-pair .rate-c', 'text', 3],
      ['scenario picker help', '.scenario-row .so-help', 'text', 4.5],
      ['step number', '.summary-card .step-num', 'text', 4.5],
      ['View evidence button', '[data-testid="view-evidence"]', 'text', 4.5],
      ['sidebar demo user', '[data-testid="simulated-identity"] .shell-profile-label span', 'text', 4.5],
    ] as const) {
      const c = await contrast(page, sel, mode);
      results[label] = Number(c.toFixed(2));
      expect(c, `${theme}: ${label}`).toBeGreaterThanOrEqual(min);
    }
    await page.getByTestId('view-evidence').click();
    for (const g of ['verified', 'inferred', 'modified', 'unknown']) {
      const c = await contrast(page, `[data-testid="coverage"] .bar-${g}`, 'fill');
      results[`bar ${g} vs track`] = Number(c.toFixed(2));
      expect(c, `${theme}: coverage bar ${g}`).toBeGreaterThanOrEqual(3); // non-text graphics: 3:1
    }
    await page.getByTestId('detail-crews').click();
    results['crew table header'] = Number((await contrast(page, '[data-testid="crew-table"] th')).toFixed(2));
    expect(results['crew table header']).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: `e2e/.results/investigation-${theme}.png`, fullPage: true });
    console.log(`${theme} contrast:`, JSON.stringify(results));
  });
}

test('Light is the default and legacy System settings fall back to it', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('theme-light')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('theme-switch').getByRole('button')).toHaveCount(2);
  await page.evaluate(() => localStorage.setItem('panel-review.theme', 'system'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('panel-review.theme'))).toBe('light');
  await page.getByTestId('theme-dark').click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
});
