'use strict';
// Exported packages running inside a mock LMS frame, as a real LMS would launch them.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

let srv, browser, ctx;
before(async () => { srv = await H.serve(); browser = await H.launch(); ctx = await H.context(browser); });
after(async () => { await browser?.close(); srv?.server.close(); });

async function build(name, { version = '1.2', button = '#dl', setup } = {}) {
  const page = await H.openApp(ctx, srv.url);
  await H.upload(page, 'sample.pptx');
  await page.click(`.ver[data-v="${version}"]`);
  if (setup) await setup(page);
  await page.waitForTimeout(400);
  await H.approveAll(page);
  const { file } = await H.download(page, button, name + '.zip');
  await page.close();
  return H.extract(file, name);
}
async function launchInLms(dir, version) {
  H.writeHarness(dir, version);
  const page = await ctx.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(`${srv.url}/test-output/${dir.split('/').pop()}/lms.html`);
  const frame = await (await page.waitForSelector('#f')).contentFrame();
  await frame.waitForSelector('.cp-screen');
  return { page, frame, C: await frame.evaluate(() => window.COURSE) };
}
const data = page => page.evaluate(() => window.D);

describe('LMS', () => {
  it('SCORM 1.2: passes, reports score and every answer, then resumes', async () => {
    const dir = await build('lms12');
    const { page, frame, C } = await launchInLms(dir, '1.2');
    await completeAndCheck(frame, C);
    const D = await data(page);
    assert.equal(D['cmi.core.lesson_status'], 'passed');
    assert.ok(+D['cmi.core.score.raw'] >= C.quiz.pass);
    assert.equal(D['cmi.core.score.min'], '0'); assert.equal(D['cmi.core.score.max'], '100');
    for (let i = 0; i < C.quiz.count; i++) {
      assert.match(D[`cmi.interactions.${i}.type`], /^(choice|true-false|matching|sequencing)$/);
      assert.match(D[`cmi.interactions.${i}.result`], /^(correct|wrong)$/);
      assert.ok(D[`cmi.interactions.${i}.student_response`]);
    }
    // exit, then relaunch: the course resumes where it was left
    await frame.click('.cp-next');
    await page.evaluate(() => { D['cmi.core.entry'] = 'resume'; document.getElementById('f').src = 'index.html?again'; });
    const f2 = await (await page.waitForSelector('#f')).contentFrame();
    await f2.waitForSelector('.cp-screen');
    assert.equal(await f2.$eval('.cp-count', e => e.textContent), `${C.screens.length} / ${C.screens.length}`);
    assert.deepEqual(await page.evaluate(() => CALLS), ['init', 'finish', 'init']);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('SCORM 2004: completed and passed, scaled score and progress reported', async () => {
    const dir = await build('lms2004', { version: '2004-4' });
    const { page, frame, C } = await launchInLms(dir, '2004');
    await completeAndCheck(frame, C);
    const D = await data(page);
    assert.equal(D['cmi.completion_status'], 'completed');
    assert.equal(D['cmi.success_status'], 'passed');
    assert.equal(D['cmi.progress_measure'], '1.00');
    assert.equal(D['cmi.score.scaled'], (+D['cmi.score.raw'] / 100).toFixed(2));
    assert.match(D['cmi.interactions.0.result'], /^(correct|incorrect)$/);
    assert.deepEqual(page.errors, []);
    await page.close();
  });

  it('SCORM 1.2: reports failed when the last attempt is below the pass mark', async () => {
    const dir = await build('lmsfail', {
      setup: async page => {
        await page.click('[data-tab=quiz]');
        await page.selectOption('#o-att', '1');
        await page.$eval('#o-pass', e => { e.value = 100; e.dispatchEvent(new Event('input', { bubbles: true })); });
      }
    });
    const { page, frame, C } = await launchInLms(dir, '1.2');
    assert.equal(C.quiz.attempts, 1); assert.equal(C.quiz.pass, 100);
    await H.completeCourse(frame, C, { wrongFirst: true });
    const D = await data(page);
    assert.equal(D['cmi.core.lesson_status'], 'failed');
    assert.ok(+D['cmi.core.score.raw'] < 100);
    await page.close();
  });

  it('linear navigation locks Next on a knowledge check until it is answered', async () => {
    const dir = await build('lmslinear', { setup: async page => { await page.click('[data-tab=learn]'); await page.click('[data-seg=nav] [data-v=linear]'); } });
    const { page, frame, C } = await launchInLms(dir, '1.2');
    assert.equal(C.nav, 'linear');
    const kcAt = C.screens.findIndex(s => s.t === 'kc');
    for (let i = 0; i < kcAt; i++) { await frame.click('.cp-next'); await frame.waitForTimeout(60); }
    assert.equal(await frame.$eval('.cp-next', e => e.getAttribute('aria-disabled')), 'true');
    await frame.click('.cp-next', { force: true }); await frame.waitForTimeout(100);
    assert.equal(await frame.$eval('.cp-count', e => e.textContent), `${kcAt + 1} / ${C.screens.length}`, 'did not move past the check');
    await H.answer(frame, C.screens[kcAt].q); await frame.click('.cp-chk');
    assert.equal(await frame.$eval('.cp-next', e => e.getAttribute('aria-disabled')), 'false');
    await page.close();
  });

  it('HTML5 website keeps progress in the browser across a reload', async () => {
    const dir = await build('html5run', { button: '#dlh' });
    const page = await ctx.newPage();
    await page.goto(`${srv.url}/test-output/html5run/index.html`);
    await page.waitForSelector('.cp-screen');
    for (let i = 0; i < 3; i++) { await page.click('.cp-next'); await page.waitForTimeout(80); }
    const at = await page.$eval('.cp-count', e => e.textContent);
    await page.reload(); await page.waitForSelector('.cp-screen');
    assert.equal(await page.$eval('.cp-count', e => e.textContent), at);
    await page.close();
  });
});

async function completeAndCheck(frame, C) {
  assert.ok(C.quiz.questions.length > 0);
  await H.completeCourse(frame, C);
  assert.match(await frame.$eval('.cp-h', e => e.textContent), /Course complete/);
}
