/**
 * Fișa de evoluție: the coach rates a U12 player for a new period, sets a goal
 * and publishes; the parent (Matei's) finds the sheet and the goal under
 * „Evoluție” on a phone, in the dark theme; a player with nothing published
 * sees the empty state; another team's coach and families can't write.
 */
import { test, expect, signIn, apiAs, seedIds, expectNoHorizontalScroll } from '../support/fixtures';

const unique = () => Math.random().toString(36).slice(2, 6);

test('a coach publishes a sheet; the parent reads it with the goal', async ({ page }) => {
  const period = `Test ${unique()}`;
  const goal = `Layup cu stânga ${unique()}`;
  const { players, teams } = seedIds();

  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach');
  await page.goto('/coach/evaluations');
  await expect(page.getByRole('heading', { name: 'Fișe de evoluție' })).toBeVisible();

  // A new period, typed in.
  await page.getByRole('combobox', { name: 'Perioada' }).selectOption({ label: 'Altă perioadă…' });
  await page.getByRole('textbox', { name: 'Perioada nouă' }).fill(period);
  await page.getByRole('button', { name: 'Folosește' }).click();
  await expect(page.getByRole('combobox', { name: 'Perioada' })).toHaveValue(period);

  await page.getByRole('button', { name: /^Matei Popescu, / }).click();
  await expect(page.getByRole('heading', { name: 'Matei Popescu · #7' })).toBeVisible();
  await page.getByRole('radiogroup', { name: 'Dribling' }).getByRole('radio', { name: 'Sigur' }).click();
  await page.getByRole('radiogroup', { name: 'Aruncare' }).getByRole('radio', { name: 'În lucru' }).click();
  await page.getByRole('textbox', { name: 'Mesaj pentru jucător și familie' }).fill('Mai sigur pe mâna stângă.');
  await expect(page.getByText('Salvat', { exact: true })).toBeVisible();

  await page.getByRole('textbox', { name: 'Obiectiv nou' }).fill(goal);
  await page.getByRole('button', { name: 'Adaugă' }).click();
  await expect(page.getByText(goal)).toBeVisible();

  await page.getByRole('button', { name: 'Publică 1 fișă' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publică' }).click();
  await expect(page.getByText('Am publicat 1 fișă. Familiile au primit o notificare.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Matei Popescu, Publicată' })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Matei's parent, on a phone, in the dark theme.
  const parentPage = await page.context().browser()!.newPage({ viewport: { width: 375, height: 812 } });
  await signIn(parentPage, 'parent', { theme: 'dark' });
  await parentPage.addInitScript((id) => window.localStorage.setItem('bcms.child-id', String(id)), players.matei);
  await parentPage.goto('/evolution');
  await expect(parentPage.getByRole('heading', { name: `Evaluarea „${period}”` })).toBeVisible();
  await expect(parentPage.getByRole('listitem', { name: 'Dribling: Sigur' })).toBeVisible();
  await expect(parentPage.getByText('„Mai sigur pe mâna stângă.”')).toBeVisible();
  await expect(parentPage.getByText(goal)).toBeVisible();
  await expectNoHorizontalScroll(parentPage);
  await parentPage.close();

  // Another team's coach can't open U12; a parent can't write.
  const coach2 = await apiAs('coach2');
  expect((await coach2.get(`evaluations/teams/${teams.u12}`, { params: { period } })).status()).toBe(403);
  const parent = await apiAs('parent');
  expect((await parent.put(`evaluations/teams/${teams.u12}/players/${players.matei}`, { data: { period, scores: {} } })).status()).toBe(403);
});

test('a player with nothing published sees the empty state', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player');
  await page.goto('/evolution');
  await expect(page.getByRole('heading', { name: 'Evoluția mea' })).toBeVisible();
  await expect(page.getByText('Nicio fișă publicată încă')).toBeVisible();
  await expectNoHorizontalScroll(page);
});
