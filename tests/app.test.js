'use strict';
// The authoring app: parsing, layouts, comments, safety, review gate, layout.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let srv, browser, ctx;
before(async () => { srv = await H.serve(); browser = await H.launch(); ctx = await H.context(browser); });
after(async () => { await browser?.close(); srv?.server.close(); });

const layouts = page => page.$$eval('.sl select', s => s.map(x => x.value === 'auto' ? x.selectedOptions[0].text.replace('Auto: ', '') : x.value));

describe('app', () => {
  it('opens with the empty state and no script errors', async () => {
    const page = await H.openApp(ctx, srv.url);
    assert.ok(await page.$('#pv .empty'));
    assert.equal(await page.$eval('#dl', e => e.disabled), true);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('loads the built-in sample as a cover plus lessons', async () => {
    const page = await H.openApp(ctx, srv.url);
    await page.click('#sampleBtn');
    await page.waitForSelector('#pv .cp-hero');
    assert.match(await page.$eval('#pv .cp-h1', e => e.textContent), /Cyber security essentials/);
    assert.equal(await page.$$eval('.sl', r => r.length), 9);
    assert.deepEqual(await page.$$eval('.cmts p', p => p.map(x => x.textContent)), ['Please show these as a numbered sequence, one step at a time.']);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('parses a PowerPoint: slides, image, notes, comment and auto layouts', async () => {
    const page = await H.openApp(ctx, srv.url);
    await H.upload(page, 'sample.pptx');
    assert.match(await page.$eval('#fileCard', e => e.innerText), /6 slides · 1 images/);
    assert.deepEqual(await layouts(page), ['Flashcards', 'Timeline', 'Big numbers', 'Accordion', 'Sortable table']);
    assert.deepEqual(await page.$$eval('.cmts p', p => p.map(x => x.textContent)), ['Animate these steps sequentially, one at a time.']);
    assert.ok(await page.$$eval('.sl .tag', t => t.some(x => x.textContent === 'notes')));
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('parses a Word document: headings to sections, numbered list to timeline, comment', async () => {
    const page = await H.openApp(ctx, srv.url);
    await H.upload(page, 'sample.docx');
    assert.match(await page.$eval('#fileCard', e => e.innerText), /5 sections · 1 images/);
    assert.deepEqual(await page.$$eval('.sl input[type=text]', i => i.map(x => x.value)), ['Workplace Safety Basics', 'Fire safety', 'Key terms', 'Reporting an accident', 'PPE requirements']);
    const l = await layouts(page);
    assert.equal(l[2], 'Flashcards'); assert.equal(l[3], 'Timeline'); assert.equal(l[4], 'Sortable table');
    assert.deepEqual(await page.$$eval('.cmts p', p => p.map(x => x.textContent)), ['Check this order with the safety officer.']);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('shows markup in slide text as plain text and never runs it', async () => {
    const page = await H.openApp(ctx, srv.url);
    await H.upload(page, 'xss.pptx');
    for (let i = 0; i < 3; i++) { await page.click('#pv .cp-next'); await page.waitForTimeout(150); }
    await page.click('#pv .cp-menu');
    await page.hover('#pv .cp-screen').catch(() => {});
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.$('#pv img[src="x"]'), null);
    assert.match(await page.$eval('.sl input[type=text]', e => e.value), /^<img src=x/);
    await page.close();
  });

  it('locks both downloads until every question is reviewed, and re-locks on edit', async () => {
    const page = await H.openApp(ctx, srv.url);
    await H.upload(page, 'sample.pptx');
    const state = () => page.evaluate(() => ({
      locked: document.querySelector('#dl').classList.contains('locked'),
      h5locked: document.querySelector('#dlh').classList.contains('locked'),
      label: document.querySelector('#dl').textContent,
      gate: !document.querySelector('#gate').hidden,
      badge: document.querySelector('[data-tab=quiz] .cnt')?.textContent || ''
    }));
    let s = await state();
    assert.equal(s.locked, true); assert.equal(s.h5locked, true); assert.equal(s.gate, true);
    assert.match(s.label, /review \d+ questions? first/);
    assert.match(s.badge, /^\d+$/);
    // clicking a locked button downloads nothing and opens the review list
    let downloaded = false; page.once('download', () => { downloaded = true; });
    await page.click('#dl', { force: true }); await page.waitForTimeout(500);
    assert.equal(downloaded, false);
    assert.equal(await page.$eval('[data-tab=quiz]', e => e.getAttribute('aria-selected')), 'true');
    await H.approveAll(page);
    s = await state();
    assert.equal(s.locked, false); assert.equal(s.gate, false); assert.equal(s.badge, ''); assert.equal(s.label, 'Download SCORM package');
    await page.fill('#qlist .qi[data-g=f] [data-f=q]', 'Edited question text?');
    s = await state();
    assert.equal(s.locked, true); assert.match(s.label, /review 1 question first/);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('fits a phone screen without sideways scrolling', async () => {
    const phone = await H.context(browser, { viewport: { width: 390, height: 844 } });
    const page = await H.openApp(phone, srv.url);
    await page.click('#sampleBtn'); await page.waitForSelector('#pv .cp-hero');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
    await phone.close();
  });
});
