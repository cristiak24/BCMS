/**
 * Răspuns rapid din rând (audit P3-11): on Acasă, an event still waiting for
 * an answer shows „Vin / Nu vin / Poate” under its row. A parent answers for
 * Matei on a phone in the dark theme; Luca (the player) answers at desktop
 * width. Once saved the buttons go and the row says the answer.
 */
import { test, expect, signIn, apiAs, seedIds, expectNoHorizontalScroll } from '../support/fixtures';

const TITLE = `Antrenament rapid E2E ${Date.now() % 100000}`;

test.beforeAll(async () => {
  const { teams } = seedIds();
  const admin = await apiAs('admin');
  // Soon, so it is the first row of „Urmează”.
  const start = new Date(Date.now() + 2 * 3_600_000);
  const response = await admin.post('events', {
    data: { title: TITLE, type: 'training', teamId: teams.u12, location: 'Sala Sporturilor Cluj', startTime: start.toISOString(), endTime: new Date(start.getTime() + 90 * 60_000).toISOString() },
  });
  expect(response.ok()).toBe(true);
});

test('a parent and a player answer from the Acasă row', async ({ page }) => {
  // The parent, for Matei, on a phone in the dark theme.
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'parent', { theme: 'dark' });
  await page.goto('/myclub');
  const parentGroup = page.getByRole('group', { name: `Participă Matei? ${TITLE}` });
  await expect(parentGroup).toBeVisible();
  await parentGroup.getByRole('button', { name: `Vine: ${TITLE}`, exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(`${TITLE}.*, Vine$`) })).toBeVisible();
  await expect(parentGroup).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Luca, at desktop width: „Poate”.
  const playerPage = await page.context().browser()!.newPage({ viewport: { width: 1280, height: 900 } });
  await signIn(playerPage, 'player');
  await playerPage.goto('/myclub');
  const playerGroup = playerPage.getByRole('group', { name: `Participi? ${TITLE}` });
  await playerGroup.getByRole('button', { name: `Poate: ${TITLE}`, exact: true }).click();
  await expect(playerPage.getByRole('button', { name: new RegExp(`${TITLE}.*, Poate$`) })).toBeVisible();
  await expectNoHorizontalScroll(playerPage);
  await playerPage.close();

  // Saved on the server, for the right child.
  const { players } = seedIds();
  const parent = await apiAs('parent', { 'X-BCMS-Child': String(players.matei) });
  const from = new Date(Date.now() - 3_600_000).toISOString();
  const to = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const mine = await (await parent.get('events/responses/mine', { params: { from, to } })).json() as Array<{ status: string }>;
  expect(mine.some((row) => row.status === 'going')).toBe(true);
});
