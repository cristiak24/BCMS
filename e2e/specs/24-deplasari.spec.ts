/**
 * Deplasări (Val 6): the U12 coach starts transport for an away match and asks
 * for help; Matei's parent offers a car on a phone, in the dark theme, seats
 * Matei and signs up for the task; Luca (the player) sees Matei as initials
 * and books the next seat; the coach's overview counts both; another team's
 * coach and the accountant can't read it.
 */
import { test, expect, signIn, apiAs, seedIds, expectNoHorizontalScroll } from '../support/fixtures';

const TITLE = `Deplasare U12 E2E ${Date.now() % 100000}`;
let eventId: number;

test.beforeAll(async () => {
  const { teams } = seedIds();
  const admin = await apiAs('admin');
  const start = new Date(Date.now() + 3 * 24 * 3_600_000);
  start.setHours(11, 0, 0, 0);
  const response = await admin.post('events', {
    data: { title: TITLE, type: 'match', teamId: teams.u12, location: 'Sala Sporturilor Cluj', startTime: start.toISOString(), endTime: new Date(start.getTime() + 2 * 3_600_000).toISOString() },
  });
  expect(response.ok()).toBe(true);
  eventId = (await response.json()).id;
});

test('coach starts transport, a parent offers a car, a player books a seat', async ({ page }) => {
  // The coach, at desktop width.
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach');
  await page.goto(`/coach/transport/${eventId}`);
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
  await expect(page.getByText('Transportul nu e pornit pentru acest eveniment')).toBeVisible();
  await page.getByRole('button', { name: 'Pornește transportul' }).click();
  await expect(page.getByText('Transportul e pornit. Familiile au primit o notificare.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Cine are transport' })).toBeVisible();

  await page.getByRole('button', { name: 'Cere ajutor' }).click();
  await page.getByRole('textbox', { name: 'Sarcina' }).fill('Masa oficială');
  await page.getByRole('dialog').getByRole('button', { name: 'Adaugă' }).click();
  await expect(page.getByText('Masa oficială')).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Matei's parent, on a phone, in the dark theme: the notice, then a car with Matei in it.
  const parentPage = await page.context().browser()!.newPage({ viewport: { width: 375, height: 812 } });
  await signIn(parentPage, 'parent', { theme: 'dark' });
  await parentPage.goto(`/transport/${eventId}`);
  await expect(parentPage.getByText('Matei nu are încă transport.')).toBeVisible();
  await parentPage.getByRole('button', { name: 'Ofer locuri' }).click();
  const dialog = parentPage.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Pleacă din' }).fill('Sala Polivalentă');
  await expect(dialog.getByRole('checkbox', { name: 'Iau și pe Matei (ocupă un loc)' })).toBeChecked();
  await expect(dialog.getByText(/Transportul e o înțelegere între familii/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Oferă locurile' }).click();
  await expect(parentPage.getByText('Matei are loc în „Ioana Popescu”.')).toBeVisible();
  await expect(parentPage.getByText('2 locuri libere', { exact: true })).toBeVisible();

  await parentPage.getByRole('button', { name: 'Mă înscriu la: Masa oficială' }).click();
  await expect(parentPage.getByText('1 din 1 · tu')).toBeVisible();
  await expectNoHorizontalScroll(parentPage);
  await parentPage.close();

  // Luca: Matei shows as initials; Luca takes a seat.
  const playerPage = await page.context().browser()!.newPage({ viewport: { width: 375, height: 812 } });
  await signIn(playerPage, 'player');
  await playerPage.goto(`/transport/${eventId}`);
  await expect(playerPage.getByText('M. P.')).toBeVisible();
  await expect(playerPage.getByText('Matei Popescu')).toHaveCount(0);
  await playerPage.getByRole('button', { name: 'Rezervă pentru Luca' }).click();
  await expect(playerPage.getByText('Luca are loc în „Ioana Popescu”.')).toBeVisible();
  // The task is full and players don't sign up.
  await expect(playerPage.getByRole('button', { name: /Mă înscriu/ })).toHaveCount(0);
  await expectNoHorizontalScroll(playerPage);
  await playerPage.close();

  // The coach's overview counts both, with full names.
  await page.reload();
  const filters = page.getByRole('group', { name: 'Arată' });
  await filters.getByRole('button', { name: /În mașini/ }).click();
  await expect(filters.getByRole('button', { name: /În mașini/ })).toContainText('2');
  await expect(page.getByRole('listitem').filter({ hasText: 'Matei Popescu' }).first()).toBeVisible();

  // Another team's coach and the accountant read nothing.
  expect((await (await apiAs('coach2')).get(`logistics/events/${eventId}`)).status()).toBe(403);
  expect((await (await apiAs('accountant')).get(`logistics/events/${eventId}`)).status()).toBe(403);
});
