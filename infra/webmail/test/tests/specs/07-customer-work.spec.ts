import { randomUUID } from 'node:crypto';
import type {Page} from '@playwright/test';
import { expect, ok, openMailbox, ORBIT, raw, rcmailReady, signedIn, sql, test, unique } from '../lib/stack';
import { folderUids } from '../lib/imap';

async function checkWidths(page: Page) {
    for (const width of [320, 390, 760, 761, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await page.setViewportSize({width: 1400, height: 860});
}

test('private capture, team handoff, pinned customer evidence and editable replies in both editors', async ({ browser, world }) => {
    const base = '/api/projects/' + world.projectId;
    const work = ORBIT + '/p/' + world.projectId + '/work/tasks';
    await ok('owner', 'PUT', base + '/modules/work', { enabled: true });
    const owner = (await ok('owner', 'GET', '/api/me')).user;
    const { settings, version } = await ok('owner', 'GET', base + '/work/settings');
    const team = { key: 'pilot', name: 'Pilot team', memberUserIds: [owner.id] };
    await ok('owner', 'PUT', base + '/work/settings', { version, settings: {
        ...settings, teams: [...settings.teams.filter((t: {key: string}) => t.key !== team.key), team],
    } });

    const writer = await signedIn(browser, 'member', world);
    const reviewer = await signedIn(browser, 'owner', world);
    const page = await writer.newPage();
    const read = await reviewer.newPage();
    const privateTitle = unique('Internal note');
    const shareTitle = unique('Check Nordlicht customer documents');
    await page.goto(work);
    await page.getByRole('button', { name: 'Private task', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Title', { exact: true }).fill(privateTitle);
    await dialog.getByLabel('Private note').fill('Do not distribute this background note.');
    const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/work/personal-tasks'));
    await dialog.getByRole('button', { name: 'Save privately' }).click();
    const note = await (await created).json();
    await expect(page.getByRole('heading', { name: privateTitle })).toBeVisible();
    await read.goto(work);
    await expect(read.getByRole('button', { name: 'Private task', exact: true })).toBeVisible();
    expect((await raw('owner', 'GET', base + '/work/tasks/' + note.id)).status).toBe(404);
    const delegation = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Hand off to a team' }) });
    await delegation.getByRole('combobox', { name: 'Team', exact: true }).selectOption(team.key);
    await delegation.getByRole('combobox', { name: 'Assignee', exact: true }).selectOption(owner.id);
    await delegation.getByLabel('Title to share').fill(shareTitle);
    const released = page.waitForResponse(r => r.url().endsWith('/handoff'));
    await delegation.getByRole('button', { name: 'Confirm handoff of these fields' }).click();
    const shared = await (await released).json();
    await read.goto(work + '?task=' + shared.id);
    await expect(read.getByRole('heading', { name: shareTitle })).toBeVisible();
    await expect(read.getByText('Do not distribute this background note.')).toHaveCount(0);
    expect((await raw('owner', 'GET', base + '/work/tasks/' + note.id)).status).toBe(404);
    await checkWidths(read);
    const status = read.locator('article.work-task').getByRole('combobox', {name:'Status'});
    await status.selectOption('done');
    await expect(status).toHaveValue('done');

    const key = randomUUID();
    const company = 'Nordlicht ' + key.slice(0, 8) + ' GmbH';
    const person = 'Nora Winter';
    const email = 'nora@example.invalid';
    const partner = await ok('owner', 'POST', base + '/finance/counterparties', { name: company });
    const csv = 'externalKey,company,counterpartyId,contact,email\n' + [key, company, partner.id, person, email].join(',');
    const recordsUrl = ORBIT + '/p/' + world.projectId + '/finance/clients';
    await page.goto(recordsUrl);
    await page.getByText('Import companies and contacts', { exact: true }).click();
    await page.getByLabel(/^CSV/).fill(csv);
    await page.getByRole('button', {name: 'Preview', exact:true}).click();
    await page.getByRole('button', {name: 'Confirm import'}).click();
    const record = page.locator('section').filter({has: page.getByRole('heading', { name: company })});
    await expect(record.getByText(person + ' · ' + email)).toBeVisible();
    expect((await ok('member', 'POST', base + '/finance/clients/import', {csv, confirm: true})).items[0]).toMatchObject({ existingCompany: true, existingContact: true });
    await record.getByLabel('Document title').fill('Signed evidence');
    await record.getByRole('button', {name: 'Create document'}).click();
    const upload = async (text: string) => {
        await record.getByLabel('New file version').setInputFiles({ name: 'evidence.txt', mimeType: 'text/plain', buffer: Buffer.from(text) });
        const response = page.waitForResponse(r => r.url().endsWith('/versions') && r.request().method() === 'POST');
        await record.getByRole('button', {name:'Upload version'}).click();
        expect((await response).status()).toBe(201);
    };
    await upload('Released original');
    await record.getByRole('button', {name:'Release',exact:true}).click();
    await read.goto(recordsUrl);
    const customer = read.locator('section').filter({has: read.getByRole('heading', {name: company})});
    await checkWidths(read);
    const originalLink = await customer.getByRole('link', {name:'Evidence link · V1'}).getAttribute('href');
    expect(originalLink).toBeTruthy();
    await upload('Second revision');
    const original = await reviewer.request.get(ORBIT + originalLink);
    expect(original.status()).toBe(200);
    expect(await original.text()).toBe('Released original');
    await read.reload();
    await expect(customer.getByRole('link', {name:'Evidence link · V1'})).toBeVisible();
    await expect(customer.getByRole('link', {name:'Evidence link · V2'})).toHaveCount(0);

    const sentBefore = await folderUids(world.address.sales, 'Sent');
    const frame = await openMailbox(read, world, world.mailboxId.sales);
    await frame.evaluate(() => (window as any).rcmail.command('compose', ''));
    await expect.poll(() => frame.url()).toContain('_action=compose');
    await rcmailReady(frame);
    await frame.getByText('Reply template', {exact:true}).click();
    await expect(frame.getByRole('button', {name:'Insert into draft'})).toBeDisabled();
    const recipientInput = frame.locator('#compose_to .recipient-input input');
    await recipientInput.fill(person + ' <' + email + '>');
    await recipientInput.press('Enter');
    await frame.getByLabel('Language', {exact:true}).selectOption('de');
    await frame.getByRole('button', {name:'Insert into draft'}).click();
    await expect(frame.locator('input[name=_subject]')).toHaveValue('Ihre Unterlagen');
    await expect(frame.locator('#composebody')).toHaveValue(new RegExp(person));
    await expect(frame.locator('#composebody')).toHaveValue(/nora@example\.invalid/);
    await frame.locator('#composebody').fill('Edited locally');
    expect(await folderUids(world.address.sales, 'Sent')).toEqual(sentBefore);

    // A separate Support-enabled project resolves only its own ticket contact.
    const support = await ok('owner', 'POST', '/api/projects', { name: unique('Support pilot'), timezone: 'Europe/Berlin', language: 'en' });
    const supportApi = '/api/projects/' + support.id + '/support';
    await ok('owner', 'PUT', '/api/projects/' + support.id + '/modules/support', { enabled: true });
    const {inbox} = await ok('owner', 'POST', supportApi + '/inboxes', { name: 'Customer service', channels:['widget'], allowedOrigins:[ORBIT] });
    const contact = randomUUID(), ticket = randomUUID();
    await sql('INSERT INTO "SupportContact" (id,"workspaceId","projectId",name,email) VALUES ($1,$2,$3,$4,$5)', [contact, world.workspaceId, support.id, person, email]);
    await sql('INSERT INTO "SupportTicket" (id,"workspaceId","projectId",number,"inboxId","contactId",subject,channel) VALUES ($1,$2,$3,1,$4,$5,$6,$7)', [ticket, world.workspaceId, support.id, inbox.id, contact, 'Customer documents', 'widget']);
    await read.goto(ORBIT + '/p/' + support.id + '/support/tickets?ticket=' + ticket);
    await read.getByText('Reply template', {exact:true}).click();
    await read.locator('.support-composer').getByRole('combobox', {name:'Language',exact:true}).selectOption('en');
    await read.getByRole('button', {name:'Insert into draft'}).click();
    await expect(read.getByLabel('Subject', {exact:true})).toHaveValue('Your documents');
    const reply = read.locator('.support-composer textarea');
    await expect(reply).toHaveValue(/Hello Nora Winter,/);
    await expect(reply).toHaveValue(/nora@example\.invalid/);
    await read.getByText('Reply template', {exact:true}).click();
    await read.locator('.support-composer').getByRole('combobox', {name:'Language',exact:true}).selectOption('de');
    await expect(read.getByText('Ihre Unterlagen', {exact:true})).toBeVisible();
    await expect(reply).toHaveValue(/Hello Nora Winter,/);
    await reply.fill('Edited in Support');
    expect(await sql('SELECT id FROM "SupportMessage" WHERE "ticketId"=$1', [ticket])).toEqual([]);
    await writer.close(); await reviewer.close();
});
