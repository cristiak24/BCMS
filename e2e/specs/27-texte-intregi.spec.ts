/**
 * Texte întregi (audit 2026-12-08): on a phone the role screens wrap their
 * meta lines instead of cutting them with „…”, days carry no leading zero
 * („mie., 9 dec.”), the child's team sits on the switcher's label line and
 * the payments table says „Stare”, not „Status”.
 */
import { test, expect, signIn, expectNoHorizontalScroll } from '../support/fixtures';
import type { Page } from '@playwright/test';

/**
 * Meta and hint lines in the page body that are cut (wider than their box,
 * overflow hidden). Titles alone may still end in „…” (other specs create
 * long ones), so only lines with a „·” / „:” or the rate's period count.
 */
async function clippedTexts(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll('#continut *').forEach((el) => {
      const h = el as HTMLElement;
      const box = h.getBoundingClientRect();
      if (!box.width || !box.height) return;
      if (![...h.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) return;
      if (!/[·:]|ultimele/.test(h.textContent ?? '')) return;
      const style = getComputedStyle(h);
      if (h.scrollWidth > h.clientWidth + 1 && (style.overflow.includes('hidden') || style.textOverflow === 'ellipsis')) out.push(h.textContent!.trim());
    });
    return out;
  });
}

test('coach screens at 375 show their meta lines whole', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'coach', { theme: 'dark' });
  for (const url of ['/coach/dashboard', '/coach/teams', '/coach/requests']) {
    await page.goto(url);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/Se încarcă/)).toHaveCount(0);
    expect(await clippedTexts(page), url).toEqual([]);
    await expectNoHorizontalScroll(page);
  }
});

test('player team card: one short day format, whole line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player');
  await page.goto('/team');
  const next = page.getByText(/^Urmează: /).first();
  await expect(next).toBeVisible();
  await expect(next).not.toHaveText(/ 0\d /);
  expect(await clippedTexts(page)).toEqual([]);
});

test('parent: the child switcher keeps the team on its label line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'parent', { theme: 'dark' });
  await page.goto('/documents');
  await expect(page.getByText(/^Copilul tău · U\d+/).first()).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test('payments table says „Stare”', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'player');
  await page.goto('/payments');
  await expect(page.getByText('Stare', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Status', { exact: true })).toHaveCount(0);
});
