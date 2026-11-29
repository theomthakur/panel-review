import { expect, test, type Page } from '@playwright/test';

async function expectAlignedShell(page: Page) {
  const header = await page.locator('.header-row').first().boundingBox();
  const heading = await page.locator('.page-heading').boundingBox();
  expect(header).not.toBeNull();
  expect(heading).not.toBeNull();
  expect(Math.abs(header!.x - heading!.x)).toBeLessThan(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('desktop rail preserves the active page, labels, tooltips, and remembered width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page).toHaveTitle('Panel Review');
  await expectAlignedShell(page);
  await page.getByTestId('tab-complaints').click();
  const active = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Complaints', exact: true });
  await expect(active).toHaveAttribute('aria-current', 'page');
  const expanded = await page.locator('.sidebar').boundingBox();
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
  await expect(active).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('h1')).toHaveText('Complaints');
  expect((await page.locator('.sidebar').boundingBox())!.width).toBeLessThan(expanded!.width);
  await expectAlignedShell(page);
  for (const name of ['Investigation', 'Complaints', 'Ask AI', 'Analytics', 'Sources', 'Activity', 'Demo controls']) {
    const button = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });
    await expect(button).toHaveAttribute('title', name);
    await button.focus();
    await expect(button.locator('.shell-tooltip')).toBeVisible();
  }
  await page.screenshot({ path: 'e2e/.results/shell-desktop-rail.png' });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Expand sidebar', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Collapse sidebar', exact: true })).toBeVisible();
  await page.screenshot({ path: 'e2e/.results/shell-desktop-expanded.png' });
  const favicon = await page.locator('link[rel="icon"]').getAttribute('href');
  await expect(page.locator('.sidebar .shell-mark')).toHaveAttribute('src', favicon!);
  expect((await page.request.get(favicon!)).ok()).toBe(true);
});

test('desktop rail supports Tab and Enter navigation without losing the current page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeFocused();
  await page.getByTestId('tab-investigation').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('tab-complaints')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('tab-ask')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('tab-analytics')).toBeFocused(); // Reporting
  await page.keyboard.press('Enter');
  await expect(page.locator('h1')).toHaveText('Analytics');
  await expect(page.getByTestId('tab-analytics')).toHaveAttribute('aria-current', 'page');
  // the settings area follows the navigation, and works from the keyboard while collapsed
  await page.getByTestId('tab-demo').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('theme-light')).toBeFocused();
  await expect(page.getByTestId('theme-light').locator('.shell-tooltip')).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'e2e/.results/shell-collapsed-settings-dark.png' });
  await page.getByTestId('theme-light').click();
});

test('mobile drawer traps focus, closes on Escape and selection, and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Open navigation menu', exact: true });
  const drawer = page.getByRole('dialog', { name: 'Workspace navigation' });
  await expect(page.getByTestId('tab-investigation')).toBeHidden();
  await expectAlignedShell(page);
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Close navigation menu' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('theme-dark')).toBeFocused(); // settings are the last stop in the drawer
  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('tab-demo')).toBeFocused(); // last item of the secondary section
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Close navigation menu' })).toBeFocused();
  await page.screenshot({ path: 'e2e/.results/shell-mobile-drawer.png' });
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page.getByTestId('tab-analytics').press('Enter');
  await expect(drawer).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(page.locator('h1')).toHaveText('Analytics');
  await expect(page.locator('.shell-current-page')).toHaveText('Analytics');
  await menu.click();
  await expect(page.getByTestId('tab-analytics')).toHaveAttribute('aria-current', 'page');
  await page.locator('.shell-backdrop').click({ position: { x: 370, y: 300 } });
  await expect(menu).toBeFocused();
  await expectAlignedShell(page);
  await page.screenshot({ path: 'e2e/.results/shell-mobile-closed.png' });
});

test('resizing keeps the desktop preference separate from the mobile drawer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
  await page.setViewportSize({ width: 600, height: 900 });
  await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  await expect(page.locator('.shell-nav-label').first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible();
  await expect(page.locator('.workspace')).not.toHaveAttribute('inert');
  await page.getByTestId('tab-activity').click();
  await expect(page.locator('h1')).toHaveText('Activity');
  await page.setViewportSize({ width: 600, height: 900 });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.shell-current-page')).toHaveText('Activity');
});

test('sidebar still works when browser storage is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.getItem = () => { throw new Error('Storage unavailable'); };
    Storage.prototype.setItem = () => { throw new Error('Storage unavailable'); };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
  await page.getByTestId('tab-activity').click();
  await expect(page.locator('h1')).toHaveText('Activity');
});

test('expanded sidebar: primary pages first, Reporting, a secondary section, then appearance and the demo user', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByTestId('tab-investigation')).toBeVisible();
  const order = await page.locator('.sidebar-nav .nav-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['tab-investigation', 'tab-complaints', 'tab-ask', 'tab-analytics', 'tab-walkthrough', 'tab-architecture', 'tab-presentation', 'tab-sources', 'tab-activity', 'tab-demo']);
  await expect(page.locator('.nav-group-label').nth(1)).toHaveText('Reporting');
  await expect(page.locator('.nav-group.secondary')).toContainText('Demo controls');
  const user = page.getByTestId('simulated-identity');
  await expect(user).toContainText('pm.alex');
  await expect(user).toContainText('Simulated demo user');
  const userBox = (await user.boundingBox())!;
  const themeBox = (await page.getByTestId('theme-switch').boundingBox())!;
  expect(userBox.y).toBeGreaterThan(500); // at the bottom of the sidebar
  expect(userBox.y).toBeGreaterThan(themeBox.y);
  await expect(page.getByTestId('theme-switch')).toBeVisible();
  const switcher = page.getByTestId('scenario-switcher');
  await expect(switcher).toContainText('Demo scenario');
  await expect(switcher).toContainText('spread across three crews');
  const balanced = page.getByTestId('scenario-option-balanced-crews');
  await balanced.focus();
  await balanced.press('ArrowRight');
  const concentrated = page.getByTestId('scenario-option-one-crew-dominates');
  await expect(concentrated).toBeFocused();
  await expect(concentrated).toHaveAttribute('aria-checked', 'true');
  await expect(switcher).toContainText('hard to separate design from installation');
});

test('shows the Panel Review mark while initial data loads and respects reduced motion', async ({ page }) => {
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/scenarios', async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto('/');
  const status = page.getByRole('status').filter({ hasText: 'Loading workspace' });
  try {
    await expect(status).toContainText('Panel Review');
    await expect(status.locator('img')).toHaveAttribute('src', '/panel-review-mark.svg');
    await expect(status.locator('img')).toHaveCSS('animation-name', 'none');
  } finally {
    release();
  }
  await expect(status).toHaveCount(0);
  await expect(page.getByTestId('tab-investigation')).toBeVisible();
});

test('the animated startup mark appears with a warm API and only runs on page load', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const startup = page.getByTestId('workspace-startup');
  await expect(startup.locator('img')).toHaveCSS('animation-name', 'startup-mark');
  await expect(page.getByTestId('tab-investigation')).toBeVisible();
  await page.getByTestId('scenario-option-one-crew-dominates').click();
  await expect(startup).toHaveCount(0);
});

test('reviewer resources open from the sidebar and the deck follows the submission', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('button', { name: 'Start walkthrough' })).toBeVisible();
  await expect(page.getByTestId('scenario-switcher').getByRole('button', { name: 'Start walkthrough' })).toHaveCount(0);
  await nav.getByRole('button', { name: 'System diagram' }).click();
  await expect(page.getByRole('heading', { name: 'System diagram', exact: true })).toBeVisible();
  const diagram = page.getByRole('list', { name: 'Proposed system architecture' });
  await expect(diagram.getByRole('heading', { name: 'Read-only MCP gateway' })).toBeVisible();
  await expect(diagram.getByRole('heading', { name: 'Engineering review', exact: true })).toBeVisible();
  expect(await diagram.locator('img').evaluateAll((logos) => logos.every((logo) => (logo as HTMLImageElement).complete && (logo as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await nav.getByRole('button', { name: 'Presentation' }).click();
  const deck = page.getByRole('region', { name: 'Veev submission presentation' });
  await expect(deck).toContainText('Slide 1 of 5');
  await expect(deck).not.toContainText(/min 20 sec|suggested/);
  await deck.getByRole('button', { name: 'Next slide' }).click();
  await expect(deck).toContainText('Same leak rates, two next steps');
  await page.keyboard.press('ArrowRight');
  await expect(deck).toContainText('Keep, connect, replace and KPIs');
  await page.keyboard.press('ArrowRight');
  await expect(deck).toContainText('Deploying in a live organization');
  await page.keyboard.press('ArrowRight');
  await expect(deck).toContainText('How I used AI');
  await expect(deck.getByRole('button', { name: 'Next slide' })).toBeDisabled();
  await deck.getByRole('button', { name: 'Open walkthrough' }).click();
  await expect(page.getByRole('region', { name: 'Guided walkthrough' })).toBeVisible();
});

test('fullscreen centers the slide and keeps navigation within the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/');
  await page.getByTestId('tab-presentation').click();
  const deck = page.getByRole('region', { name: 'Veev submission presentation' });
  const title = deck.getByRole('heading', { level: 2 });
  const inlineSize = parseFloat(await title.evaluate((el) => getComputedStyle(el).fontSize));
  await deck.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await expect(deck.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();
  expect(await deck.evaluate((el) => document.fullscreenElement === el)).toBe(true);
  const slide = (await deck.locator('.deck-slide').boundingBox())!;
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(Math.abs(slide.y + slide.height / 2 - view.height / 2)).toBeLessThan(0.1 * view.height);
  expect(slide.width).toBeLessThan(view.width);
  expect(parseFloat(await title.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThan(inlineSize);
  await page.keyboard.press('ArrowRight');
  await expect(deck).toContainText('Slide 2 of 5');
  await expect(deck.getByRole('button', { name: 'Next slide' })).toBeInViewport();
  await deck.getByRole('button', { name: 'Exit fullscreen' }).click();
  await expect(deck.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible();
});

test('the home greeting follows browser time and stays on Investigation', async ({ browser }) => {
  const date = new Date('2026-11-29T16:00:00Z');
  for (const [timezoneId, greeting] of [
    ['America/New_York', 'Good morning'],
    ['Europe/Paris', 'Good afternoon'],
    ['Asia/Kolkata', 'Good evening'],
  ]) {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    await page.clock.setFixedTime(date);
    await page.goto('http://localhost:5173/');
    const title = page.getByRole('heading', { level: 1, name: greeting });
    await expect(title).toBeVisible();
    expect(parseFloat(await title.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(32);
    await page.getByTestId('tab-complaints').click();
    await expect(page.getByText(greeting, { exact: true })).toHaveCount(0);
    await context.close();
  }
});
