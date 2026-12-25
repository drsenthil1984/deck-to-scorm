'use strict';
// Exported packages: files, manifests per SCORM version, HTML5 export, edits carried through.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let srv, browser, ctx;
before(async () => { srv = await H.serve(); browser = await H.launch(); ctx = await H.context(browser); });
after(async () => { await browser?.close(); srv?.server.close(); });

async function exportWith(version, button = '#dl', name) {
  const page = await H.openApp(ctx, srv.url);
  await H.upload(page, 'sample.pptx');
  await page.click(`.ver[data-v="${version}"]`);
  await page.waitForTimeout(300);
  await H.approveAll(page);
  const r = await H.download(page, button, name);
  assert.deepEqual(page.errors, []);
  await page.close();
  return { ...r, z: await H.readZip(r.file) };
}

describe('export', () => {
  it('SCORM 1.2: manifest lists exactly the packaged files', async () => {
    const { suggested, z } = await exportWith('1.2', '#dl', 'e12.zip');
    assert.equal(suggested, 'customer-service-excellence_scorm1.2.zip');
    assert.deepEqual(z.files.filter(f => !f.startsWith('assets/')), ['course.js', 'imsmanifest.xml', 'index.html', 'player.css', 'runtime.js']);
    assert.equal(z.files.filter(f => f.startsWith('assets/')).length, 1);
    const m = await z.text('imsmanifest.xml');
    assert.match(m, /<schemaversion>1\.2<\/schemaversion>/);
    assert.match(m, /adlcp:scormtype="sco"/);
    assert.match(m, /<adlcp:masteryscore>80<\/adlcp:masteryscore>/);
    const listed = [...m.matchAll(/<file href="([^"]+)"/g)].map(x => x[1]).sort();
    assert.deepEqual(listed, z.files.filter(f => f !== 'imsmanifest.xml'));
    assert.equal((await z.course()).scorm, '1.2');
  });

  for (const [v, ed] of [['2004-4', '2004 4th Edition'], ['2004-3', '2004 3rd Edition'], ['2004-2', 'CAM 1.3']]) {
    it(`SCORM ${v}: manifest declares "${ed}"`, async () => {
      const { z } = await exportWith(v, '#dl', `e${v}.zip`);
      const m = await z.text('imsmanifest.xml');
      assert.ok(m.includes(`<schemaversion>${ed}</schemaversion>`));
      assert.match(m, /adlcp:scormType="sco"/);
      assert.match(m, /completionSetByContent="true"/);
      assert.equal((await z.course()).scorm, '2004');
    });
  }

  it('HTML5 website: no manifest, standalone mode on', async () => {
    const { suggested, z } = await exportWith('1.2', '#dlh', 'h5.zip');
    assert.equal(suggested, 'customer-service-excellence_html5.zip');
    assert.ok(!z.files.includes('imsmanifest.xml'));
    assert.ok(z.files.includes('index.html'));
    assert.equal((await z.course()).standalone, true);
  });

  it('carries question edits into the package and strips review fields', async () => {
    const page = await H.openApp(ctx, srv.url);
    await H.upload(page, 'sample.pptx');
    await page.click('[data-tab=quiz]');
    const card = '#qlist .qi[data-g=f]';
    await page.fill(`${card} [data-f=q]`, 'Which value is about understanding feelings?');
    await page.fill(`${card} [data-f=wrong]`, 'Look again at the core values.');
    await page.fill(`${card} [data-f=why]`, 'Empathy is about feelings.');
    await H.approveAll(page);
    const { file } = await H.download(page, '#dl', 'edits.zip');
    const C = await (await H.readZip(file)).course();
    const q = C.quiz.questions.find(x => x.q === 'Which value is about understanding feelings?');
    assert.ok(q, 'edited question is in the package');
    assert.equal(q.wrong, 'Look again at the core values.');
    assert.equal(q.why, 'Empathy is about feelings.');
    for (const x of [...C.quiz.questions, ...C.screens.filter(s => s.t === 'kc').map(s => s.q)]) {
      assert.ok(!('ok' in x) && !('key' in x), 'review fields are not exported');
    }
    await page.close();
  });
});
