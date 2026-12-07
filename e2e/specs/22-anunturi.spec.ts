/**
 * Anunțuri (Val 5): a coach writes to their team from the composer (only their
 * own team is offered), the parent finds it on Acasă and presses „Am citit”,
 * the coach sees the confirmation per player; an admin's club-wide
 * announcement reaches the accountant's menu and a player's phone home
 * without horizontal scroll, in both themes; the bell opens the announcement.
 */
import { test, expect, signIn, apiAs, seedIds, expectNoHorizontalScroll } from '../support/fixtures';

const unique = () => Math.random().toString(36).slice(2, 7);

test('a coach writes to their team; the parent confirms from Acasă; the coach sees it', async ({ page }) => {
  const title = `Antrenament mutat ${unique()}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, 'coach');
  await page.goto('/coach/announcements');
  await expect(page.getByRole('heading', { name: 'Anunțurile clubului' })).toBeVisible();
  await page.getByRole('button', { name: 'Anunț nou' }).first().click();

  const dialog = page.getByRole('dialog', { name: 'Anunț nou' });
  await expect(dialog).toBeVisible();
  // Only the coach's own team is offered, and it is already chosen.
  const teams = dialog.getByRole('group', { name: 'Echipe' });
  await expect(teams.getByRole('checkbox')).toHaveCount(1);
  await expect(teams.getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radio', { name: 'Doar staff' })).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Titlu' }).fill(title);
  await dialog.getByRole('textbox', { name: 'Mesaj' }).fill('Joi la 18:00, Sala Olimpia. Detalii: https://example.org/sala.');
  await dialog.getByRole('switch', { name: 'Cere „Am citit”' }).click();
  await expect(dialog.getByText(/Ajunge la/).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Trimite' }).click();
  await expect(dialog).toHaveCount(0);
  // The toast, not its copy in the screen-reader live region.
  await expect(page.locator('#continut').getByText('Anunțul a fost trimis.')).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  // The parent (Matei is on U12): the card on Acasă, „Am citit” right there.
  const parentPage = await page.context().browser()!.newPage({ viewport: { width: 375, height: 812 } });
  await signIn(parentPage, 'parent');
  await parentPage.goto('/myclub');
  const card = parentPage.getByRole('region', { name: 'Anunțuri' });
  await expect(card.getByRole('button', { name: title })).toBeVisible();
  await card.getByRole('button', { name: 'Am citit' }).first().click();
  await expect(card.getByText(/ai confirmat/)).toBeVisible();
  await expectNoHorizontalScroll(parentPage);

  // The announcement page on the phone: the link is a link, the confirmation stays.
  await card.getByRole('button', { name: title }).click();
  await expect(parentPage).toHaveURL(/\/announcements\?a=\d+/);
  await expect(parentPage.getByRole('link', { name: 'https://example.org/sala' })).toBeVisible();
  await expect(parentPage.getByText(/^Ai confirmat · /)).toBeVisible();
  await expectNoHorizontalScroll(parentPage);
  await parentPage.close();

  // The coach: Matei confirmed by a parent, in the receipts.
  await page.reload();
  await page.getByRole('button', { name: /^Confirmări · / }).click();
  const receipts = page.getByRole('list', { name: 'Confirmări' });
  await expect(receipts.getByRole('listitem').filter({ hasText: 'Matei' }).getByText('Confirmat')).toBeVisible();
  await expect(receipts.getByRole('listitem').filter({ hasText: 'Matei' })).toContainText('(părinte)');
});

test('a coach cannot write to another team; members of other teams do not see it', async () => {
  const { teams } = seedIds();
  const coach = await apiAs('coach');
  const refused = await coach.post('announcements', {
    data: { scope: 'teams', audience: 'everyone', teamIds: [teams.u14], title: 'Nu e echipa mea', body: 'x' },
  });
  expect(refused.status()).toBe(403);
  const clubWide = await coach.post('announcements', { data: { scope: 'club', audience: 'everyone', title: 'Tot clubul', body: 'x' } });
  expect(clubWide.status()).toBe(400);

  const title = `Doar U12 ${unique()}`;
  expect((await coach.post('announcements', { data: { scope: 'teams', audience: 'everyone', teamIds: [teams.u12], title, body: 'x' } })).status()).toBe(201);
  const coach2 = await apiAs('coach2');
  const theirs = await (await coach2.get('announcements')).json() as { items: Array<{ title: string }> };
  expect(theirs.items.map((item) => item.title)).not.toContain(title);
  const player = await apiAs('player');
  const mine = await (await player.get('announcements')).json() as { items: Array<{ title: string }> };
  expect(mine.items.map((item) => item.title)).toContain(title);
});

for (const theme of ['light', 'dark'] as const) {
  test(`an admin's club announcement: accountant's menu, a player's phone (${theme})`, async ({ page }) => {
    const title = `Vizele expiră ${unique()}`;
    const admin = await apiAs('admin');
    const created = await admin.post('announcements', {
      data: { scope: 'club', audience: 'everyone', title, body: 'Programați-vă din timp.', requiresAck: true },
    });
    expect(created.status()).toBe(201);
    const { id } = await created.json() as { id: number };

    // The accountant: an „Anunțuri” entry, the announcement readable, no composer.
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, 'accountant', { theme });
    await page.goto('/admin/finance');
    await page.getByRole('link', { name: /^Anunțuri/ }).first().click();
    await expect(page).toHaveURL(/\/admin\/announcements/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Anunț nou' })).toHaveCount(0);

    // A player on a phone: the bell opens it, „Am citit” at the bottom.
    const phone = await page.context().browser()!.newPage({ viewport: { width: 375, height: 812 } });
    await signIn(phone, 'player', { theme });
    await phone.goto('/myclub');
    await expect(phone.getByRole('region', { name: 'Anunțuri' }).getByRole('button', { name: title })).toBeVisible();
    await expectNoHorizontalScroll(phone);
    await phone.getByRole('button', { name: 'Notificări' }).first().click();
    await phone.getByText(`Anunț: ${title}`).first().click();
    await expect(phone).toHaveURL(new RegExp(`/announcements\\?a=${id}`));
    await expect(phone.getByRole('button', { name: 'Am citit' })).toBeVisible();
    await expectNoHorizontalScroll(phone);
    await phone.close();
  });
}
