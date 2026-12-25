'use strict';
// Shared helpers: a local web server, a browser, app actions, zip handling and a mock LMS.
const http = require('http');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'test-output');
const FIX = path.join(__dirname, 'fixtures');
const JSZIP_JS = require.resolve('jszip/dist/jszip.min.js');
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.xml': 'application/xml' };

// The local server must never go through an HTTP proxy.
process.env.NO_PROXY = [process.env.NO_PROXY, '127.0.0.1', 'localhost'].filter(Boolean).join(',');

function serve() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port }));
  });
}

async function launch() {
  const opts = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  return chromium.launch(opts);
}

// New context that works offline: JSZip comes from node_modules, web fonts are skipped.
async function context(browser, extra = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 1000 }, ...extra });
  await ctx.route(/cdnjs\.cloudflare\.com\/.*jszip/, r => r.fulfill({ body: fs.readFileSync(JSZIP_JS), contentType: 'application/javascript' }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  return ctx;
}

async function openApp(ctx, base) {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(base + '/index.html');
  await page.waitForFunction(() => document.querySelector('#pv .empty, #pv .cp'));
  return page;
}

async function upload(page, name) {
  await page.setInputFiles('#fileIn', path.join(FIX, name));
  await page.waitForFunction(() => document.querySelector('#pv .cp-screen') && document.querySelectorAll('.sl').length > 0);
  await page.waitForTimeout(300);
}

async function approveAll(page) {
  await page.click('[data-tab=quiz]');
  for (const c of await page.$$('#qlist [data-f=ok]:not(:checked)')) await c.check();
}

async function download(page, selector, name) {
  fs.mkdirSync(OUT, { recursive: true });
  const [d] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const file = path.join(OUT, name || d.suggestedFilename());
  await d.saveAs(file);
  return { file, suggested: d.suggestedFilename() };
}

async function readZip(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const files = Object.keys(zip.files).filter(f => !zip.files[f].dir).sort();
  const text = async f => zip.file(f).async('string');
  const course = async () => { const s = await text('course.js'); return JSON.parse(s.slice(s.indexOf('=') + 1).trim().replace(/;$/, '')); };
  return { zip, files, text, course };
}

async function extract(file, dirName) {
  const dir = path.join(OUT, dirName);
  fs.rmSync(dir, { recursive: true, force: true });
  const { zip } = await readZip(file);
  for (const f of Object.keys(zip.files)) {
    if (zip.files[f].dir) continue;
    const p = path.join(dir, f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, await zip.files[f].async('nodebuffer'));
  }
  return dir;
}

// A parent page that exposes a SCORM API to the course in an iframe, like an LMS does.
function writeHarness(dir, version) {
  const api12 = "window.API={LMSInitialize:A.init,LMSFinish:A.fin,LMSGetValue:A.get,LMSSetValue:A.set,LMSCommit:A.ok,LMSGetLastError:A.err,LMSGetErrorString:A.str,LMSGetDiagnostic:A.str};D['cmi.core.student_name']='Doe, Jane';";
  const api04 = "window.API_1484_11={Initialize:A.init,Terminate:A.fin,GetValue:A.get,SetValue:A.set,Commit:A.ok,GetLastError:A.err,GetErrorString:A.str,GetDiagnostic:A.str};D['cmi.learner_name']='Doe, Jane';";
  fs.writeFileSync(path.join(dir, 'lms.html'), `<!DOCTYPE html><html><body style="margin:0"><script>
window.D={};window.CALLS=[];
const count=()=>{let c=0;while(('cmi.interactions.'+c+'.id') in D)c++;return String(c)};
const A={init:()=>{CALLS.push('init');return 'true'},fin:()=>{CALLS.push('finish');return 'true'},
 get:k=>k==='cmi.interactions._count'?count():(D[k]??''),set:(k,v)=>{D[k]=String(v);return 'true'},ok:()=>'true',err:()=>'0',str:()=>''};
${version === '1.2' ? api12 : api04}
</script><iframe id="f" src="index.html" style="width:1100px;height:760px;border:0"></iframe></body></html>`);
}

async function answer(frame, q, wrong) {
  if (q.type === 'tf' || q.type === 'mc' || q.type === 'fib') {
    let k = q.type === 'tf' ? (q.ans ? 0 : 1) : q.ans;
    if (wrong) k = q.type === 'tf' ? 1 - k : (k + 1) % q.opts.length;
    await frame.click(`.cp-opt[data-k="${k}"]`);
  } else if (q.type === 'match') {
    const sels = await frame.$$('.cp-match select');
    for (let k = 0; k < sels.length; k++) await sels[k].selectOption(String(wrong ? (k + 1) % sels.length : k));
  } else {
    for (let pass = 0; pass < 12; pass++) {
      const shown = await frame.$$eval('.cp-ot', e => e.map(x => x.textContent));
      const idx = shown.map(t => q.items.indexOf(t));
      const j = idx.findIndex((v, i) => i > 0 && idx[i - 1] > v);
      if (j < 0) break;
      await frame.click(`.cp-order button[data-j="${j}"][data-d="-1"]`);
    }
  }
}

// Walk every screen: open every interactive item, answer checks, take the quiz.
async function completeCourse(frame, C, { wrongFirst = false } = {}) {
  for (let i = 0; i < C.screens.length; i++) {
    const s = C.screens[i];
    if (s.t === 'content') for (const sel of ['.cp-rc', '.cp-flip', '.cp-ah', '.cp-ts']) for (const el of await frame.$$(sel)) await el.click();
    if (s.t === 'kc') { await answer(frame, s.q); await frame.click('.cp-chk'); }
    if (s.t === 'quiz') {
      await frame.click('.cp-st');
      for (let k = 0; k < C.quiz.count; k++) {
        const qt = await frame.$eval('.cp-qt', e => e.textContent);
        const q = C.quiz.questions.find(x => x.q === qt);
        await answer(frame, q, wrongFirst && k === 0);
        await frame.click('.cp-chk');
        if (C.quiz.feedback) await frame.click('.cp-chk');
      }
      await frame.waitForSelector('.cp-res');
    }
    if (i < C.screens.length - 1) { await frame.click('.cp-next'); await frame.waitForTimeout(60); }
  }
}

module.exports = { ROOT, OUT, FIX, serve, launch, context, openApp, upload, approveAll, download, readZip, extract, writeHarness, answer, completeCourse };
