import { test, expect, type Page } from '@playwright/test';

// Runs via playwright.ask.config.ts: server with ASK_MODEL=scripted on :3101, web on :5273.
// Both questions x both scenarios: tools shown, citations resolve and open the right
// evidence, and the follow-up stays in the leave-read-only -> preview -> confirm flow.

const QUESTIONS = ['Why is this inconclusive?', 'Why are we sending rev C to engineering?'];
const SCENARIOS = ['balanced-crews', 'one-crew-dominates'] as const;

async function openScenario(page: Page, id: (typeof SCENARIOS)[number]) {
  await page.request.post('/api/reset', { headers: { 'X-Demo-User': 'pm.alex' } });
  await page.goto('/');
  await page.getByTestId(`scenario-option-${id}`).click();
  await expect(page.getByTestId('investigation')).toHaveAttribute('data-scenario', id);
  await page.getByTestId('tab-ask').click();
  await expect(page.getByTestId('ask-panel')).toBeVisible();
  await expect(page.getByTestId('ask-scenario')).toHaveAttribute('data-scenario', id);
  await expect(page.getByTestId('ask-model-status')).toContainText('Scripted demo'); // scripted model is labelled
  await expect(page.getByTestId('ask-identity')).toContainText('Simulated demo identity: pm.alex');
  await expect(page.getByTestId('simulated-identity')).toContainText('Simulated demo user');
}

async function ask(page: Page, question: string) {
  await page.getByTestId('ask-input').fill(question);
  await page.getByTestId('ask-input').press('Enter');
}

for (const scenario of SCENARIOS) {
  for (const [qi, question] of QUESTIONS.entries()) {
    test(`${scenario}: "${question}"`, async ({ page }) => {
      await openScenario(page, scenario);
      await ask(page, question);
      const answer = page.getByTestId('ask-answer');
      await expect(answer).toBeVisible();
      await expect(answer).toHaveAttribute('data-citations', 'passed');
      await expect(answer).toHaveAttribute('data-live', 'false');
      await expect(page.locator('[data-testid^="ask-unresolved-"]')).toHaveCount(0);

      // Model, tools and gaps sit in the evidence panel under the reply.
      await page.getByTestId('ask-view-evidence').click();
      await expect(page.getByTestId('ask-answer-model')).toContainText('scripted test model, not live');
      for (const tool of ['get_decision_checks', 'get_crew_breakdown', 'search_complaints']) {
        await expect(page.getByTestId(`ask-tool-${tool}`)).toHaveAttribute('data-status', 'ok');
      }
      await expect(page.getByTestId('ask-gaps')).toContainText('not verified');

      // The answer matches the server's decision.
      const text = page.getByTestId('ask-answer-text');
      if (scenario === 'one-crew-dominates') {
        await expect(text).toContainText('inconclusive');
        await expect(text).not.toContainText(/candidate for engineering review/i);
        await expect(page.getByTestId('ask-gaps')).toContainText('one crew');
        await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'field_ops_check');
        // the server's figure is in the panel, with its denominator and sources
        const card = page.getByTestId('ask-evidence-figure:concentration');
        await expect(card.getByTestId('ask-evidence-figure')).toContainText('83%');
        await expect(card.getByTestId('ask-evidence-figure')).toContainText('150 of 180');
        await expect(card).toContainText('limit 50%');
        await expect(card).toContainText('Procore install records');
        await card.click();
        await expect(page.getByTestId('citation-record-id')).toHaveText('figure:concentration');
        await expect(page.getByTestId('citation-field-statement')).toHaveAttribute('data-supporting', 'true');
        await page.getByTestId('citation-all').click();
      } else {
        await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'draft_change_request');
      }
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('ask-view-evidence')).toBeFocused(); // back in the conversation

      // Every citation opens the exact record, with the supporting field and its version/timestamp,
      // and can then be opened in context (evidence chain, check row or crew row).
      const markers = (await page.locator('[data-testid^="ask-cite-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('ask-cite-'.length))))
        .filter((m) => !m.startsWith('figure:') && !m.startsWith('comparison:')); // checked through their cards above
      expect(markers.length).toBeGreaterThan(2);
      expect(markers.some((k) => k.startsWith('complaint:'))).toBe(true);
      expect(markers.some((k) => k.startsWith('check:'))).toBe(true);
      for (const marker of [...new Set(markers)]) {
        const [key, field] = marker.split('|');
        const [type, id] = key.split(':');
        await page.getByTestId(`ask-cite-${marker}`).first().click();
        const insp = page.getByTestId('citation-inspector');
        await expect(insp).toBeVisible();
        await expect(page.getByTestId('citation-record-id')).toHaveText(type === 'complaint' ? id : key);
        await expect(page.getByTestId('citation-support')).toHaveAttribute('data-status', 'matched');
        await expect(page.getByTestId(`citation-field-${field}`)).toHaveAttribute('data-supporting', 'true');
        const fieldValue = (await page.getByTestId(`citation-field-${field}`).locator('td').nth(1).innerText()).trim();
        await expect(page.getByTestId('citation-excerpt')).toHaveText(fieldValue);
        await expect(page.getByTestId('citation-version')).not.toHaveText('not available');
        await expect(page.getByTestId('citation-timestamp')).toHaveText(/^2026-|^20\d\d-/);
        await page.getByTestId('citation-open-context').click();
        await expect(insp).toHaveCount(0);
        if (type === 'complaint') {
          const drawer = page.getByTestId('evidence-drawer');
          await expect(drawer).toHaveAttribute('aria-label', `Evidence chain · ${id}`);
          await expect(page.getByTestId('evidence-customer')).toContainText('[restricted]');
          await page.keyboard.press('Escape');
          await expect(drawer).toHaveCount(0);
          await expect(page.getByTestId('ask-answer')).toBeVisible(); // still on Ask AI, answer kept
        } else {
          // where each kind of record lives in Investigation: the evidence panel, or a card on the page
          const place: Record<string, [string | null, string]> = {
            check: ['checks', `check-${id}`],
            crew: ['crews', `crew-table-${id}`],
            source: ['coverage', `source-${id}`],
            decision: [null, 'decision'],
            headline: [null, 'headline'],
          };
          const [section, rowId] = place[type];
          if (section) await expect(page.getByTestId(`detail-${section}`)).toHaveAttribute('aria-current', 'true');
          else await expect(page.getByTestId('evidence-panel')).toHaveCount(0);
          await expect(page.getByTestId(rowId)).toHaveAttribute('data-cited', 'true');
          await page.getByTestId('back-to-ask').click();
          await expect(page.getByTestId('ask-answer')).toHaveCount(1); // the same answer, not re-asked
        }
      }
      await expect(page.getByTestId('ask-support')).toHaveCount(0); // fully supported: no warning

      // Follow-up goes through the existing flow: leave read-only first, nothing created yet.
      await page.getByTestId('ask-start-action').click();
      await expect(page.getByTestId('tab-investigation')).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('leave-read-only-dialog')).toBeVisible();
      await expect(page.getByTestId('start-session')).toHaveText('Open preview');
      await expect(page.getByTestId('leave-read-only-dialog')).toContainText(scenario === 'balanced-crews' ? 'draft for engineering review' : 'field operations to inspect');
      await expect(page.getByTestId('preview-payload')).toHaveCount(0);
      await page.getByTestId('stay-read-only').click();
      await expect(page.getByTestId('session-mode')).toContainText(/read-only/i);

      await page.screenshot({ path: `e2e/.results-ask/${scenario}-q${qi + 1}.png`, fullPage: true });
    });
  }
}

test('Ask AI follows the selected scenario and keeps each scenario\'s answers', async ({ page }) => {
  await openScenario(page, 'balanced-crews');
  await expect(page.getByTestId('ask-suggest-1')).toHaveText('Why are we sending rev C to engineering?'); // starters fit the scenario
  await page.getByTestId('ask-suggest-1').click();
  await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'draft_change_request');
  await page.getByTestId('scenario-option-one-crew-dominates').click();
  await expect(page.getByTestId('ask-scenario')).toHaveAttribute('data-scenario', 'one-crew-dominates');
  await expect(page.getByTestId('ask-entry')).toHaveCount(0); // its own thread
  await expect(page.getByTestId('ask-suggest-1')).toHaveText('Why is this inconclusive?');
  await page.getByTestId('ask-suggest-1').click();
  await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'field_ops_check');
  await page.getByTestId('scenario-option-balanced-crews').click();
  await expect(page.getByTestId('ask-entry')).toHaveCount(1);
  await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'draft_change_request');
});

test('asking is audited as read-only, and nothing is created', async ({ page, request }) => {
  await openScenario(page, 'one-crew-dominates');
  await page.getByTestId('ask-suggest-0').click();
  await expect(page.getByTestId('ask-answer')).toBeVisible();
  const audit = await (await request.get('/api/audit')).json();
  expect(audit.entries[0]).toMatchObject({ action: 'ask_investigation', decision: 'allowed', mode: 'read_only_investigation' });
  expect((await (await request.get('/api/change-requests')).json()).length).toBe(0);
  expect((await (await request.get('/api/field-ops-requests')).json()).length).toBe(0);
});

test('an unsupported answer says what is missing, and flags the unretrieved citation', async ({ page }) => {
  await openScenario(page, 'one-crew-dominates');
  await page.getByTestId('ask-input').fill('unsupported test: what is crew 3 leak rate?');
  await page.getByTestId('ask-submit').click();
  // the invented 31% is left out of the reply, and listed under View evidence
  await expect(page.getByTestId('ask-answer-text')).not.toContainText('31%');
  await expect(page.getByTestId('ask-answer')).toContainText('1 unverified sentence left out');
  const support = page.getByTestId('ask-support');
  await expect(support).toHaveAttribute('data-status', 'partially_supported');
  await expect(page.getByTestId('ask-support-missing')).toContainText('Cites complaint:CMP-48999, but no tool retrieved that record');
  await expect(page.getByTestId('ask-support-missing')).toContainText('has no such field');
  await expect(page.getByTestId('ask-unresolved-complaint:CMP-48999')).toContainText('not retrieved');
  await page.getByTestId('ask-view-evidence').click();
  await expect(page.getByTestId('ask-omitted')).toContainText('Crew 3 leaks at 31% on rev C.');
  await expect(page.getByTestId('ask-omitted')).toContainText("couldn't verify 31%");
  await page.keyboard.press('Escape');
  await page.getByTestId('ask-cite-crew:crew-3|leakRate').click();
  await expect(page.getByTestId('citation-support')).toHaveAttribute('data-status', 'field_not_found');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ask-evidence-panel')).toHaveCount(0);
  // the real figure is one click away, from the server's record
  await page.getByTestId('ask-cite-crew:crew-3|revC').click();
  await expect(page.getByTestId('citation-excerpt')).toHaveText('40/150 (27%)');
  await expect(page.getByTestId('ask-server-action')).toHaveAttribute('data-action', 'field_ops_check');
});

test('changed evidence asks for a fresh preview; a double-click creates one record', async ({ page, request }) => {
  await openScenario(page, 'balanced-crews');
  await page.getByTestId('tab-investigation').click();
  await page.getByTestId('prepare-change-request').click();
  await page.getByTestId('start-session').click();
  await expect(page.getByTestId('preview-meta')).toContainText('created by pm.alex (simulated identity)');
  // new source records arrive while the preview is open
  await request.post('/api/demo/scenarios/balanced-crews/simulate-sync');
  await page.getByTestId('confirm-action').click();
  await expect(page.getByTestId('action-error')).toContainText('evidence changed');
  await expect(page.getByTestId('action-error')).toContainText('Review a fresh preview');
  expect((await (await request.get('/api/change-requests')).json()).length).toBe(0);
  await page.getByTestId('refresh-preview').click();
  await expect(page.getByTestId('preview-payload')).toBeVisible();
  await page.getByTestId('confirm-action').dblclick();
  await expect(page.getByTestId('created-id')).toHaveText('ECR-DRAFT-0001');
  const drafts = await (await request.get('/api/change-requests')).json();
  expect(drafts.length).toBe(1);
});

test('chat: a follow-up uses the conversation, and a citation round trip returns to the same answer', async ({ page }) => {
  await openScenario(page, 'one-crew-dominates');
  await page.getByTestId('ask-suggest-1').click();
  await expect(page.getByTestId('ask-answer')).toHaveCount(1);
  await expect(page.getByTestId('ask-user-message')).toHaveText(/Why is this inconclusive\?/);
  // the reply is plain text with reference numbers; records and tool details are in the panel
  await expect(page.getByTestId('ask-answer-text')).not.toContainText('[[');
  await expect(page.getByTestId('ask-tools')).toHaveCount(0);

  // follow-up typed in the composer and sent with Enter
  await page.getByTestId('ask-input').fill('Which crew is that, and what is its rev C result?');
  await page.getByTestId('ask-input').press('Enter');
  await expect(page.getByTestId('ask-answer')).toHaveCount(2);
  const second = page.getByTestId('ask-answer').nth(1);
  await expect(second).toHaveAttribute('data-follow-up', 'true');
  await expect(second).toHaveAttribute('data-citations', 'passed');
  await expect(second.getByTestId('ask-answer-text')).toContainText('Crew 3');
  await expect(page.getByTestId('ask-server-action')).toHaveCount(1); // only under the latest answer
  await expect(page.getByTestId('ask-input')).toBeFocused();

  // open a crew citation in the second answer, go to Investigation, come back
  await second.locator('[data-testid="ask-cite-crew:crew-3|revC"]').click();
  await page.getByTestId('citation-open-context').click();
  await expect(page.getByTestId('crew-table-crew-3')).toHaveAttribute('data-cited', 'true');
  await page.getByTestId('back-to-ask').click();
  await expect(page.getByTestId('ask-answer')).toHaveCount(2); // the conversation is intact
  await expect(page.getByTestId('ask-answer').nth(1)).toBeFocused(); // back on the same answer
  await expect(page.getByTestId('ask-answer').nth(1)).toBeInViewport();

  // keyboard: the inspector closes back to the citation that opened it
  const cite = page.getByTestId('ask-answer').nth(1).locator('[data-testid="ask-cite-crew:crew-3|revC"]');
  await cite.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('citation-inspector')).toBeVisible();
  await page.getByTestId('citation-back').press('Enter');
  await expect(page.getByTestId('ask-evidence-panel')).toHaveCount(0);
  await expect(cite).toBeFocused();

  // each scenario keeps its own conversation
  await page.getByTestId('scenario-option-balanced-crews').click();
  await expect(page.getByTestId('ask-entry')).toHaveCount(0);
  await page.getByTestId('scenario-option-one-crew-dominates').click();
  await expect(page.getByTestId('ask-entry')).toHaveCount(2);
  await page.screenshot({ path: 'e2e/.results-ask/chat-follow-up.png', fullPage: true });
});

test('chat at mobile width: bubbles stack, composer stays reachable, no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post('/api/reset', { headers: { 'X-Demo-User': 'pm.alex' } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
  await page.getByTestId('tab-ask').click();
  await page.getByTestId('ask-suggest-1').click();
  await expect(page.getByTestId('ask-answer')).toBeVisible();
  await page.getByTestId('ask-followup-0').click();
  await expect(page.getByTestId('ask-answer')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByTestId('ask-input')).toBeInViewport();
  await page.screenshot({ path: 'e2e/.results-ask/chat-mobile.png', fullPage: false });
});

for (const scenario of SCENARIOS) {
  test(`${scenario}: "Tell me about the complaints" gets a short plain answer, and View evidence keeps you in the chat`, async ({ page }) => {
    await openScenario(page, scenario);
    await expect(page.getByTestId('ask-suggest-0')).toHaveText('Tell me about the complaints');
    await page.getByTestId('ask-suggest-0').click();
    const answer = page.getByTestId('ask-answer');
    await expect(answer).toHaveAttribute('data-citations', 'passed');
    const text = answer.getByTestId('ask-answer-text');
    await expect(text).toContainText('There are 140 leak complaints, and 84 of them (60%)');
    await expect(text).toContainText('41 of 180 rev C homes (23%) vs 9 of 210 rev B homes (4%)');
    await expect(text).toContainText(scenario === 'one-crew-dominates' ? "can't yet say the design is the cause" : 'candidate for engineering review');
    expect((await text.innerText()).split(/\s+/).length).toBeLessThan(80); // short and conversational
    await expect(answer.getByTestId('ask-caveat')).toHaveCount(0); // nothing material is wrong with the data

    // one View evidence button under the reply opens a side panel
    const view = answer.getByTestId('ask-view-evidence');
    await view.click();
    const panel = page.getByTestId('ask-evidence-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('ask-count-complaints')).toContainText('140 after removing duplicates: 84 traced to the installed revision');
    // the reply's numbers, with count, denominator and sources, from the server's records
    const fig = page.getByTestId('ask-evidence-figure:complaints');
    await expect(fig.getByTestId('ask-evidence-figure')).toContainText('60%');
    await expect(fig.getByTestId('ask-evidence-figure')).toContainText('84 of 140');
    await expect(fig).toContainText('Sources:');
    const cmp = page.getByTestId('ask-evidence-comparison:overall');
    await expect(cmp).toContainText('41 of 180');
    await expect(cmp).toContainText('9 of 210');
    await expect(page.getByTestId('ask-omitted')).toHaveCount(0);
    await expect(panel).toContainText('41 of 180 verified homes had a leak');
    await expect(page.locator('[data-testid^="ask-record-"]').first()).toBeVisible();
    await expect(page.getByTestId('ask-sources')).toContainText('Server');
    await page.screenshot({ path: `e2e/.results-ask/${scenario}-complaints-evidence.png` });
    // a record opens in place, and closing returns to the conversation
    await page.locator('[data-testid^="ask-record-"]').first().click();
    await expect(page.getByTestId('citation-inspector')).toBeVisible();
    await page.getByTestId('citation-all').click();
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expect(view).toBeFocused();
    await expect(page.getByTestId('ask-panel')).toBeVisible();
    await expect(page.getByTestId('ask-entry')).toHaveCount(1);
  });
}

test('a source outage that changes the answer is mentioned in the reply', async ({ page, request }) => {
  await openScenario(page, 'one-crew-dominates');
  await request.post('/api/demo/sources/outage', { data: { system: 'netsuite', down: true } });
  await request.post('/api/sources/sync', { data: {} });
  try {
    await ask(page, 'Tell me about the complaints');
    await expect(page.getByTestId('ask-caveat')).toContainText("NetSuite couldn't be synced just now");
  } finally {
    await request.post('/api/demo/sources/outage', { data: { system: 'netsuite', down: false } });
    await request.post('/api/sources/sync', { data: {} });
  }
});

test('trace one complaint: a short answer for the clean trace, the conflict and the missing drawing; evidence opens on request', async ({ page, request }) => {
  const setCase = async (caseId: string, active: boolean) => {
    await request.post('/api/demo/sources/case', { data: { caseId, active } });
    await request.post('/api/sources/sync', { data: {} });
  };
  await setCase('revision-conflict', false);
  await setCase('missing-drawing', false);
  try {
    await openScenario(page, 'balanced-crews');
    // The starter question is offered on an empty chat.
    await page.getByRole('button', { name: 'Trace CMP-48213 back to its drawing' }).click();
    let answer = page.getByTestId('ask-answer').last();
    await expect(answer).toHaveAttribute('data-citations', 'passed');
    let text = page.getByTestId('ask-answer-text').last();
    await expect(text).toContainText('CMP-48213 traces cleanly');
    await expect(text).toContainText('View evidence');
    expect((await text.innerText()).split(/(?<=\.)\s+/).filter(Boolean).length).toBeLessThanOrEqual(4);

    // More detail only when asked: View evidence -> the complaint record -> the full chain.
    await page.getByTestId('ask-view-evidence').last().click();
    await expect(page.getByTestId('ask-tool-get_complaint_evidence')).toHaveAttribute('data-status', 'ok');
    await page.locator('[data-testid^="ask-record-complaint"]').first().click();
    await expect(page.getByTestId('citation-inspector')).toContainText('release_to_drawing');
    await page.getByTestId('citation-open-context').click();
    await expect(page.getByTestId('trace-result')).toHaveAttribute('data-status', 'verified');
    await expect(page.getByTestId('link-release_to_drawing')).toHaveAttribute('data-status', 'linked');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ask-panel')).toBeVisible();

    // Conflict: says the revision can't be verified, which link disagrees, and who checks.
    await setCase('revision-conflict', true);
    await ask(page, 'Trace CMP-48213 back to its drawing');
    answer = page.getByTestId('ask-answer').last();
    await expect(answer).toHaveAttribute('data-citations', 'passed');
    text = page.getByTestId('ask-answer-text').last();
    await expect(text).toContainText("can't verify the revision");
    await expect(text).toContainText('before Arena released rev C');
    await expect(text).toContainText('Manufacturing engineering');
    await page.getByTestId('ask-view-evidence').last().click();
    await expect(page.getByTestId('ask-gaps')).toContainText('conflicting');
    await page.getByRole('button', { name: 'Close' }).click();

    // Missing drawing only: the revision is still verified; the drawing is a separate gap.
    await setCase('revision-conflict', false);
    await setCase('missing-drawing', true);
    await ask(page, 'Trace CMP-48213 back to its drawing');
    text = page.getByTestId('ask-answer-text').last();
    await expect(page.getByTestId('ask-answer').last()).toHaveAttribute('data-citations', 'passed');
    await expect(text).toContainText('still verified');
    await expect(text).toContainText('Only the SolidWorks drawing link is missing');
    await expect(text).toContainText('Design engineering');
  } finally {
    await setCase('revision-conflict', false);
    await setCase('missing-drawing', false);
  }
});

test('greetings and unclear input stay in chat without evidence warnings', async ({ page }) => {
  await openScenario(page, 'balanced-crews');
  await ask(page, 'Good morning');
  const replies = page.getByTestId('ask-conversation-reply');
  await expect(replies.last()).toHaveAttribute('data-kind', 'greeting');
  await expect(replies.last()).toContainText('Good morning!');
  await ask(page, 'banana pizza');
  await expect(replies.last()).toHaveAttribute('data-kind', 'clarification');
  await expect(page.getByTestId('ask-support')).toHaveCount(0);
  await expect(page.getByTestId('ask-view-evidence')).toHaveCount(0);
  await expect(page.getByTestId('ask-start-action')).toHaveCount(0);
  await page.getByTestId('ask-suggest-0').click();
  await expect(page.getByTestId('ask-answer')).toBeVisible();
  await expect(page.getByTestId('ask-view-evidence')).toBeVisible();
});
