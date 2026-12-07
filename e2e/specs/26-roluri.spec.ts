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
