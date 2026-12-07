/**
 * Player and coach sides (audit 2026-12-07): below 3 sessions the player's own
 * rate is „—” on Prezență and on the team card, as on Acasă; a coach's team
 * page is titled „Echipă” and sits under „Echipe” in the menu.
 */
import { test, expect, signIn, seedIds } from '../support/fixtures';

test('the player rate is „—” below the session threshold', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player');
  await page.goto('/attendance');
  await expect(page.getByText(/Prea puține sesiuni pentru o concluzie/)).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Rată prezență indisponibilă' })).toBeVisible();
  await page.goto('/team');
  await expect(page.getByText('100%')).toHaveCount(0);
});

test('a coach team page is under „Echipe”', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach', { theme: 'dark' });
  await page.goto(`/coach/team/${seedIds().teams.u12}`);
  await expect(page.getByRole('heading', { name: 'U12 Masculin' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(nav.getByRole('link', { name: 'Echipe' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Acasă' })).not.toHaveAttribute('aria-current', 'page');
});

test('a session on the coach Acasă opens it in Prezență', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'coach');
  await page.goto('/coach/dashboard');
  const first = page.getByRole('list', { name: 'Sesiuni următoare' }).getByRole('button').first();
  const title = (await first.getAttribute('aria-label'))!.split(',')[0];
  await first.click();
  await expect(page).toHaveURL(/\/coach\/attendance\?event=\d+/);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
});

test('a fee that is only due is not shown in red', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'parent');
  await page.goto('/payments');
  const badge = page.getByText(/^Scadent în \d+ zile$/);
  await expect(badge).toBeVisible();
  const color = await badge.evaluate((el) => getComputedStyle(el).color);
  const danger = await page.evaluate(() => { const probe = document.createElement('span'); probe.style.color = 'var(--c-danger-fg)'; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; });
  expect(color).not.toBe(danger);
});

test('a match’s stats page sits under „Program”, not „Acasă”', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'player');
  await page.goto(`/stats/${seedIds().events.u12Match}`);
  await expect(page.getByText(/^Statistică meci · /)).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(nav.getByRole('link', { name: 'Program' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Acasă' })).not.toHaveAttribute('aria-current', 'page');
});
