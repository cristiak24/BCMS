/**
 * Texte întregi (audit 2026-12-08): on a phone the role screens wrap their
 * meta lines instead of cutting them with „…”, days carry no leading zero
 * („mie., 9 dec.”), the child's team sits on the switcher's label line and
 * the payments table says „Stare”, not „Status”; an empty attendance note
 * is not „Salvat”.
 */
import { test, expect, signIn, seedIds, apiAs, expectNoHorizontalScroll } from '../support/fixtures';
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

test('an empty attendance note does not say „Salvat”', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'coach', { theme: 'dark' });
  await page.goto('/coach/attendance');
  const toggle = page.getByRole('button', { name: /^Adaugă notă: / }).first();
  // Read before the click: the label then becomes „Ascunde nota: …”.
  const name = (await toggle.getAttribute('aria-label'))!.replace(/^Adaugă notă: /, '');
  await toggle.click();
  await expect(page.getByRole('textbox', { name: `Notă pentru ${name}` })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Salvat', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Salvează nota' })).toBeDisabled();
});

test('the accountant reads first that fees are the admin’s to change', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'accountant', { theme: 'dark' });
  await page.goto('/admin/finance');
  await page.getByRole('tab', { name: 'Setări' }).or(page.getByRole('button', { name: 'Setări' })).first().click();
  const notice = page.getByText(/^Doar administratorul clubului poate modifica cotizația și taxele/);
  await expect(notice).toBeVisible();
  const noticeTop = (await notice.boundingBox())!.y;
  const feeTop = (await page.getByText('Cotizație lunară').first().boundingBox())!.y;
  expect(noticeTop).toBeLessThan(feeTop);
  await expectNoHorizontalScroll(page);
});

test('player team detail: the squad is one list and the tile labels are whole', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player', { theme: 'dark' });
  await page.goto(`/team/${seedIds().teams.u12}`);
  const squad = page.getByRole('list', { name: 'Lot' });
  await expect(squad).toBeVisible();
  await expect(squad.getByRole('listitem')).toHaveCount(6);
  await expect(squad.getByRole('listitem').filter({ hasText: 'Luca Marin' })).toContainText('Tu');
  const label = page.getByText(/^Evenimente viitoare$|^Eveniment viitor$/).first();
  await expect(label).toBeVisible();
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.getByRole('tab', { name: /Evenimente/ }).click();
  await expect(page.getByRole('list', { name: 'Urmează' })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test('desktop: the attendance badge ends its row; a phone-less contact says so once', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'player');
  await page.goto('/attendance');
  const row = page.getByRole('listitem').filter({ hasText: 'Antrenament U12' }).first();
  const badge = row.getByText('Prezent', { exact: true });
  await expect(badge).toBeVisible();
  const [rowBox, badgeBox] = [await row.boundingBox(), await badge.boundingBox()];
  expect(rowBox!.x + rowBox!.width - (badgeBox!.x + badgeBox!.width)).toBeLessThan(40);

  await signIn(page, 'accountant');
  await page.goto('/admin/contacts');
  const andrei = page.getByRole('listitem').filter({ hasText: 'Andrei Vasile' }).first();
  await expect(andrei.getByText('Fără număr', { exact: true })).toBeVisible();
  await expect(andrei.getByText('Niciun număr de telefon încă.')).toBeHidden();
});

test('phone: the schedule keeps a time range on one line; home says „Antrenament · Mâine” with even spaces', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'parent');
  await page.goto('/schedule');
  const range = page.getByText('20:00 - 21:00', { exact: true }).first();
  await expect(range).toBeVisible();
  expect(await range.evaluate((el) => el.getClientRects().length)).toBe(1);

  await page.goto('/');
  const typeLine = page.getByText(/^Antrenament · /).first();
  await expect(typeLine).toBeVisible();
  await expect(typeLine).not.toHaveText(/ {2}/);
});

test('a focused profile field shows one frame, not a second one inside it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player', { theme: 'dark' });
  await page.goto('/account');
  const tel = page.locator('input[inputmode="tel"]').first();
  await tel.click();
  await page.keyboard.type('0712');
  await expect(tel).toHaveValue('0712');
  expect(await tel.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  // The frame around it still says where focus is.
  expect(await tel.evaluate((el) => getComputedStyle(el.parentElement!).borderTopColor)).not.toBe(
    await page.locator('input').first().evaluate(() => getComputedStyle(document.body).color),
  );
  await expect(page.getByText('Ai modificări nesalvate')).toBeVisible();
});

test('search rows light their own frame on focus, with no second frame inside', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'accountant');
  await page.goto('/admin/finance');
  const field = page.getByPlaceholder('Caută jucător sau echipă');
  const idle = await field.evaluate((el) => getComputedStyle(el.parentElement!).borderTopColor);
  await field.click();
  expect(await field.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  expect(await field.evaluate((el) => getComputedStyle(el.parentElement!).borderTopColor)).not.toBe(idle);

  await signIn(page, 'parent');
  await page.goto('/');
  const header = page.getByPlaceholder(/Caută/).first();
  await header.click();
  expect(await header.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
});

test('server away: screens say so in Romanian, and a parent is not told to link a child', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'parent');
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.route('**/api/**', (route) => (/\/api\/(auth|e2e|legal|consent)/.test(route.request().url())
    ? route.continue()
    : route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Service Unavailable"}' })));
  await page.goto('/attendance');
  await expect(page.getByText('Nu am putut încărca prezența')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Service Unavailable/)).toHaveCount(0);
  await expect(page.getByText('Contul nu e legat încă de un copil')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reîncearcă' }).first()).toBeVisible();
  // The failed loads are the scenario itself.
  consoleErrors.splice(0, consoleErrors.length);
});

test('server away: coach attendance shows no „0/0” or „Nicio sesiune”, Program offers „Reîncearcă”', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'coach');
  await page.goto('/coach/dashboard');
  await page.waitForLoadState('networkidle');
  await page.route('**/api/**', (route) => (/\/api\/(auth|e2e|legal|consent)/.test(route.request().url())
    ? route.continue()
    : route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Service Unavailable"}' })));
  await page.goto('/coach/attendance');
  await expect(page.getByText('Nu am putut încărca sesiunile')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('0/0')).toHaveCount(0);
  await expect(page.getByText('Nicio sesiune', { exact: true })).toHaveCount(0);
  await page.goto('/schedule');
  await expect(page.getByText(/Programul nu a putut fi încărcat\. A apărut o problemă pe server/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Reîncearcă' })).toBeVisible();
  consoleErrors.splice(0, consoleErrors.length);
});

test('slow server: no „0/0”, „0 evenimente” or „Nicio sesiune selectată” before the answer', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'coach');
  await page.goto('/coach/dashboard');
  await page.waitForLoadState('networkidle');
  await page.route('**/api/**', async (route) => {
    if (!/\/api\/(auth|e2e|legal|consent)/.test(route.request().url())) await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue().catch(() => undefined);
  });
  await page.goto('/coach/attendance');
  await expect(page.getByRole('progressbar', { name: 'Se încarcă sesiunile' })).toBeVisible();
  await expect(page.getByText('0/0')).toHaveCount(0);
  await expect(page.getByText('Nicio sesiune selectată')).toHaveCount(0);
  await page.goto('/schedule');
  await expect(page.getByText('Se încarcă…').first()).toBeVisible();
  await expect(page.getByText('0 evenimente')).toHaveCount(0);
  await expect(page.getByText(/\d+ evenimente?$/).first()).toBeVisible({ timeout: 15_000 });
});

test('a long email in the profile header wraps inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'player');
  const email = 'maria.alexandra.constantinescu.hohenzollern@exemplu-foarte-lung.ro';
  await page.route('**/api/profile/me', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, body: JSON.stringify({ ...(await res.json()), email }) });
  });
  await page.goto('/account');
  const line = page.getByText(email, { exact: true }).first();
  await expect(line).toBeVisible();
  // A spilled line keeps its box narrow and overflows it: compare the text's width to the box.
  expect(await line.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('no signal: a notice at the top, the page waits instead of a blank reload, errors say so at once', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach', { theme: 'light' });
  await page.goto('/coach/dashboard');
  await page.waitForLoadState('networkidle');
  // Offline before the other pages' code is warmed: no reload to the browser's offline page.
  await page.context().setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'Fără conexiune la internet.' })).toBeVisible();
  await page.getByRole('navigation').first().getByRole('link', { name: 'Program', exact: true }).click();
  await page.waitForTimeout(1500);
  await expect(page.locator('#continut')).toBeVisible();
  await expect(page.getByText('Fără conexiune la internet.')).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByRole('heading', { name: 'Programul echipelor' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Fără conexiune la internet.')).toHaveCount(0);

  // Program keeps what it already had (the notice says it may be out of date).
  // A page with nothing loaded yet fails at once with the reason (no 14 s of retries).
  const nav = page.getByRole('navigation').first();
  await nav.getByRole('link', { name: 'Cereri', exact: true }).click(); // its code, loaded while online
  await expect(page.getByRole('heading', { name: 'Cereri' })).toBeVisible();
  await nav.getByRole('link', { name: 'Program', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Programul echipelor' })).toBeVisible();
  await page.context().setOffline(true);
  await nav.getByRole('link', { name: 'Cereri', exact: true }).click();
  await expect(page.getByText(/Nu ești conectat la internet\. Verifică conexiunea/)).toBeVisible({ timeout: 5_000 });
  await page.context().setOffline(false);
  consoleErrors.splice(0, consoleErrors.length);
});

test('keyboard: a new period and „Publică” keep focus on the controls; Escape closes the period field', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach');
  await page.goto('/coach/evaluations');
  await page.getByRole('combobox', { name: 'Perioada' }).selectOption({ label: 'Altă perioadă…' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Perioada' })).toBeFocused();
  await page.getByRole('combobox', { name: 'Perioada' }).selectOption({ label: 'Altă perioadă…' });
  await page.getByRole('textbox', { name: 'Perioada nouă' }).fill(`Tastatură ${Math.random().toString(36).slice(2, 6)}`);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Perioada' })).toBeFocused();
  await page.getByRole('button', { name: /^Matei Popescu, / }).click();
  await page.getByRole('radiogroup', { name: 'Dribling' }).getByRole('radio', { name: 'Sigur' }).click();
  await expect(page.getByText('Salvat', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Publică \d/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publică' }).click();
  await expect(page.getByText(/^Publicate: 1 · Ciorne: 0/)).toBeFocused();
});

/**
 * Field edges (WCAG 1.4.11): a text field or select stands out ≥3:1 from what
 * is around it, in both themes; the card that holds one keeps its hairline.
 */
async function fieldEdges(page: Page) {
  return page.evaluate(() => {
    const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
    const lum = (c: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const bgOf = (el: Element | null): number[] => {
      for (let n = el; n; n = n.parentElement) {
        const c = rgb(getComputedStyle(n).backgroundColor);
        if (c.length >= 3 && (c[3] ?? 1) === 1) return c;
      }
      return rgb(getComputedStyle(document.documentElement).backgroundColor);
    };
    const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const out: { name: string; ratio: number }[] = [];
    document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]), select, textarea').forEach((node) => {
      const el = node as HTMLElement;
      if (!el.getBoundingClientRect().width) return;
      let box: HTMLElement | null = el;
      while (box && !parseFloat(getComputedStyle(box).borderTopWidth)) box = box.parentElement;
      if (!box) return;
      out.push({ name: el.getAttribute('aria-label') ?? '', ratio: Math.round(ratio(rgb(getComputedStyle(box).borderTopColor), bgOf(box.parentElement)) * 100) / 100 });
    });
    return out;
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`fields have a visible edge (${theme})`, async ({ page }) => {
    // A match of its own: other specs set up (and finish) the seeded ones.
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const created = await (await apiAs('admin')).post('events', { data: { title: `Margini ${theme}`, type: 'match', teamId: seedIds().teams.u12, startTime: start, endTime: start } });
    expect(created.ok()).toBe(true);
    const { id } = await created.json();
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, 'coach', { theme });
    for (const url of ['/account', '/coach/evaluations', `/coach/stats/${id}`]) {
      await page.goto(url);
      await expect(page.getByText(/Se încarcă/)).toHaveCount(0);
      await expect(page.locator('input:visible, select:visible, textarea:visible').first()).toBeVisible();
      const edges = await fieldEdges(page);
      expect(edges.length, url).toBeGreaterThan(0);
      for (const e of edges) expect(e.ratio, `${url} ${e.name}`).toBeGreaterThanOrEqual(3);
    }
    // The opponent card keeps its hairline: only the field inside takes the edge colour.
    const card = page.getByText('Adversarul', { exact: true }).locator('xpath=ancestor::div[contains(@class,"border")][1]');
    const [cardBorder, hairline] = await card.evaluate((el) => {
      const probe = document.createElement('div');
      probe.style.color = 'var(--c-border)';
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).borderTopColor, c];
    });
    expect(cardBorder).toBe(hairline);
  });
}
