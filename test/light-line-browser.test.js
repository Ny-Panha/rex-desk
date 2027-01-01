import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { stepOf } from '../src/doing-line.js';
import { activityDesk, openActivity } from './activity-desk.js';
import { becomes } from './becomes.js';

// Antigravity-style working flow: live "Working…" + timer + real step checklist while working,
// collapsing to "Worked for X · N steps" when finished, with zero overlap over the composer or Stop button.
const DOES = [
  ['Read', { file_path: '/work/clock.ts' }, 'read'],
  ['WebSearch', { query: 'odd time zones' }, 'web'],
  ['Edit', { file_path: '/work/clock.test.ts' }, 'write'],
  ['Bash', { command: 'npm test', description: 'Runs the clock in 12 countries' }, 'run'],
  ['desk_team_task', { agent: 'Code Reviewer' }, 'talk'],
  ['Read', { file_path: '/work/phone.png' }, 'look'],
];
const CHANGE = { change: { file: '/work/clock.test.ts', created: false, added: 24, removed: 3, diff: ['+test("Nepal")', '-test("Old")'], more: 0, hidden: false } };
const NO_DIFF_CHANGE = { change: { file: '/work/readme.md', created: false, added: 4, removed: 1, diff: [], more: 0, hidden: false } };

async function run(work, options) {
  const app = await activityDesk(), browser = await chromium.launch();
  const ask = () => {
    app.event('app', 1.2, 'human-message', { text: 'Is it right in every country?' });
    app.run({ state: 'running', turnStartedAt: new Date(Date.now() - 67000).toISOString() });
  };
  const does = (at, { failed = false, out = 'all 12 are right' } = {}) => {
    const [tool, input] = DOES[at];
    app.desk.setActivity('run-app', stepOf(tool, input).verb, tool, { call: { tool, input } });
    app.step('app', 0, tool, input, { ...(tool === 'Edit' ? CHANGE : {}), ...(tool === 'Bash' ? { out, failed } : {}) });
  };
  const ends = () => {
    app.event('app', 0, 'agent-text', { text: 'Yes. All 12 countries turn at their own midnight.' });
    app.event('app', 0, 'agent-result', {});
    app.desk.activity.delete('run-app');
    app.run({ state: 'finished' });
  };
  try {
    ask();
    const { page, errors } = await openActivity(browser, app, options);
    await work({ app, page, does, ends, errors });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await app.close();
  }
}

test('working turn shows Working... + timer + live checklist with spinner/checkmarks, file counts, Stop button, and collapses on finish', () => run(async ({ app, page, does, ends }) => {
  const live = page.locator('.feed .wl.live'), done = page.locator('.feed .wl.did');
  await becomes(() => live.locator('.wl-head-t').innerText(), /Working…/);
  await becomes(() => live.locator('time').innerText(), /^1m \d+s$/);
  await becomes(() => page.locator('.feed .wl-list li.step.is-active').count(), 1);
  await becomes(() => page.locator('.feed .wl-list li.step.is-active .wl-spin').count(), 1);

  // Stop button stays visible and clickable while working, and live panel never overlaps the composer.
  const stopBtn = page.locator('.ch-stop');
  await stopBtn.waitFor({ state: 'visible', timeout: 10000 });
  const boxes = await page.evaluate(() => ({
    steps: document.querySelector('.feed .steps.live')?.getBoundingClientRect().toJSON(),
    composer: document.querySelector('.composer .box2')?.getBoundingClientRect().toJSON(),
    stop: document.querySelector('.ch-stop')?.getBoundingClientRect().toJSON(),
  }));
  assert.ok(boxes.steps && boxes.composer && boxes.steps.bottom <= boxes.composer.top + 2, 'working block sits above composer without overlap');
  assert.ok(boxes.stop && boxes.stop.width > 0 && boxes.stop.height > 0, 'Stop button is visible');

  // Append real steps: previous steps switch from spinner to dimmed checkmarks while active step keeps spinner + shimmer.
  does(0); does(1); does(2);
  // Also add an edit with no diff lines to verify filename/counts render without fake expandable diff.
  app.step('app', 0, 'Edit', { file_path: '/work/readme.md' }, NO_DIFF_CHANGE);
  // Add a real thinking event if present in state to verify collapsible "Thought for Xs" (collapsed by default).
  app.event('app', 0, 'agent-thinking', { id: 'th-1', text: 'Checking timezone edge cases.', durationMs: 12000 });
  does(3);

  await becomes(() => page.locator('.feed .wl-list li.step.is-done').count(), 5);
  await becomes(() => page.locator('.feed .wl-list li.step.is-active').count(), 1);
  await becomes(() => page.locator('.feed .wl-list li.step.is-done .wl-st.is-done').count(), 5);

  // Only the active step has shimmer animation (wl-lit).
  assert.equal(await page.locator('.feed .wl-list li.step.is-done .wl-lit').count(), 0);
  assert.equal(await page.locator('.feed .wl-list li.step.is-active .wl-lit').count(), 1);

  // File edit with diff data shows filename + counts and expands diff on click.
  const editWithDiff = page.locator('.feed .wl-list li.step', { hasText: 'clock.test.ts' });
  await becomes(() => editWithDiff.locator('.wl-chg').innerText(), /\+24\s*-3/);
  await editWithDiff.locator('button.wl-row').click();
  await becomes(() => editWithDiff.locator('.wl-open').innerText(), /\+test\("Nepal"\)/);

  // File edit WITHOUT diff data shows filename + counts as a static non-expandable row (no invented diff).
  const editNoDiff = page.locator('.feed .wl-list li.step', { hasText: 'readme.md' });
  await becomes(() => editNoDiff.locator('.wl-chg').innerText(), /\+4\s*-1/);
  assert.equal(await editNoDiff.locator('button.wl-row').count(), 0);
  assert.equal(await editNoDiff.locator('.wl-row.is-static').count(), 1);

  // Reasoning row renders as collapsed "Thought for 12s" and expands on click.
  const thought = page.locator('.feed .wl-list li.step', { hasText: 'Thought for 12s' });
  assert.equal(await thought.locator('.wl-open').count(), 0);
  await thought.locator('button.wl-row').click();
  await becomes(() => thought.locator('.wl-open').innerText(), /Checking timezone edge cases\./);

  // When work finishes: timer stops and the whole block collapses to "Worked for X · 6 steps" that can be expanded.
  ends();
  await page.locator('.feed').getByText('All 12 countries turn at their own midnight').waitFor({ timeout: 15000 });
  await becomes(() => live.count(), 0, 'live working block is replaced on finish');
  await becomes(() => done.locator('.count').innerText(), /^Worked for .* · 6 steps$/);
  assert.equal(await page.locator('.feed .steps.done .wl-list').count(), 0, 'collapsed by default on finish');

  // Expanding finished summary shows all steps, diffs, and terminal link.
  await done.click();
  await becomes(() => page.locator('.feed .steps.done li.step').count(), 6);
  const ran = page.locator('.feed .steps.done li.step', { hasText: 'Runs the clock' });
  await ran.locator('button.wl-row').click();
  await becomes(() => ran.locator('.wl-open').innerText(), /\$ npm test\s+all 12 are right/);
  await ran.getByRole('button', { name: 'view' }).click();
  await page.locator('#side-page .tl').first().waitFor({ timeout: 10000 });
  await done.click();
  await becomes(() => page.locator('.feed .steps.done li.step').count(), 0);
}));

test('failed step is marked red both live and in the collapsed summary', () => run(async ({ page, does, ends }) => {
  does(0); does(3, { failed: true, out: 'Nepal is wrong' }); does(1);
  await becomes(() => page.locator('.feed .wl-list li.step.bad').count(), 1);
  assert.match(await page.locator('.feed .wl-list li.step.bad').innerText(), /Runs the clock[\s\S]*failed/);
  ends();
  await becomes(() => page.locator('.feed .wl.did .count').innerText(), /3 steps, 1 failed/);
  await becomes(() => page.locator('.feed .wl.did .wl-st.is-bad').count(), 1);
}));

test('reduced motion stops spinner and shimmer animations while updating labels', () => run(async ({ page, does }) => {
  does(0);
  const live = page.locator('.feed .steps.live');
  await becomes(() => live.locator('.wl-list').innerText(), /clock\.ts/);
  does(1);
  await becomes(() => live.locator('.wl-list').innerText(), /odd time zones/);
  assert.equal(await live.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
}, { still: true }));

test('group chat shows agent name in Working header and only its room steps', () => run(async ({ app, page }) => {
  const { store, desk } = app, room = desk.rooms.create('Clock team', ['app', 'review']), agent = store.get('specialist', 'app'), began = new Date(Date.now() - 67000).toISOString();
  store.put('run', 'room-app', { ...store.get('run', 'run-app'), id: 'room-app', roomAgent: 'app', roomOf: room.id, state: 'running', turnStartedAt: began });
  store.put('specialist', 'app', { ...agent, roomRuns: { [room.id]: 'room-app' } });
  const task = await desk.localTasks.create({ title: 'Its own task', assignee: 'app' });
  store.put('run', 'task-app', { ...store.get('run', 'run-app'), id: 'task-app', role: 'worker', taskId: task.id, taskIds: [task.id], state: 'running', turnStartedAt: new Date().toISOString() });
  store.event('room-app', 'agent-tool', { id: 'r1', tool: 'Grep', input: { pattern: 'midnight' } }, true);
  desk.setActivity('room-app', stepOf('WebSearch', { query: 'odd time zones' }).verb, 'WebSearch', { call: { tool: 'WebSearch', input: { query: 'odd time zones' } } });
  desk.setActivity('task-app', stepOf('Read', { file_path: '/work/own.ts' }).verb, 'Read', { call: { tool: 'Read', input: { file_path: '/work/own.ts' } } });
  await page.goto(`${app.address}/#/room/${room.id}`);
  const live = page.locator('.steps.live');
  await becomes(() => live.locator('.wl-head-t').innerText(), /^App Agent: Working…$/);
  await becomes(() => live.locator('time').innerText(), /^1m \d+s$/);
  await becomes(() => live.locator('.wl-list').innerText(), /odd time zones/);
  assert.doesNotMatch(await live.locator('.wl-list').innerText(), /own\.ts/);
}));
