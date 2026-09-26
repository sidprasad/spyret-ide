'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const {createStaticServer} = require('../../src/scripts/serve-static');
const {openIde} = require('./browser');
const {publicConfig} = require('../../src/scripts/build-static');

describe('static client-only IDE', function() {
  this.timeout(300000);
  let server, ide, origin;
  const requests = [], errors = [];
  before(async function() {
    const directory = path.resolve(__dirname, '../../build/static');
    const {basePath} = JSON.parse(fs.readFileSync(path.join(directory, 'static-config.json'), 'utf8'));
    server = createStaticServer(directory, basePath);
    server.on('request', req => requests.push({url: req.url, method: req.method}));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port + basePath;
    console.log('    Static test origin: ' + origin);
    ide = await openIde(origin, 1, {configurePage: async page => {
      await page.setRequestInterception(true);
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin === 'https://imports.test') {
          const name = path.basename(url.pathname);
          const fixture = path.resolve(__dirname, '../..',
            'test-util/pyret-programs/url-imports/lib', name);
          if (['mini-context.arr', 'nested-context.arr', 'provided.arr'].includes(name)) {
            return request.respond({status: 200, contentType: 'text/plain',
              headers: {'access-control-allow-origin': '*'},
              body: fs.readFileSync(fixture, 'utf8').replaceAll('{{FIXTURE_ORIGIN}}', url.origin)});
          }
          return request.respond({status: 404});
        }
        return request.continue();
      });
      // The offline tests must remain deterministic when testing an artifact
      // built with real deployment credentials (for example in Pages CI).
      // Ignore the HTML's initial client ID; the Google simulation sets it later.
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(window, 'GOOGLE_CLIENT_ID', {configurable: true, set() {
          Object.defineProperty(window, 'GOOGLE_CLIENT_ID', {configurable: true, writable: true, value: ''});
        }});
      });
      page.on('pageerror', error => console.error('    Browser error:', String(error)));
      page.on('requestfailed', request => console.error('    Request failed:', request.url(), request.failure().errorText));
      page.on('console', msg => { if (msg.type() === 'error') { console.error('    Browser console:', msg.text().slice(0, 300)); } });
    }});
    ide.page.on('pageerror', error => errors.push(String(error)));
    ide.page.on('dialog', dialog => dialog.accept());
  });
  after(async function() {
    if (ide) { await ide.browser.close(); }
    if (server) { await new Promise(resolve => server.close(resolve)); }
  });
  it('runs ordinary Pyret without bundled visualization or application endpoints', async function() {
    assert.strictEqual(await ide.page.evaluate(() => window.CLIENT_SIDE), true);
    const globals = await ide.page.evaluate(() => [typeof window.Spyret, typeof window.spytialcore]);
    assert.deepStrictEqual(globals, ['undefined', 'undefined']);
    assert.ok(!requests.some(r => /spytial|spyret-browser/.test(r.url)), 'No visualization assets should be loaded');
    await ide.page.evaluate(() => CPO.editor.cm.setValue('21 * 2'));
    await ide.page.click('#runButton');
    await ide.page.waitForFunction(() => !document.querySelector('#runButton').disabled &&
      document.querySelector('#output').textContent.includes('42'));
    const forbidden = /\/(getAccessToken|login|logout|oauth2callback|current-version|shared-file|shared-program-contents|downloadImg|create-shared-program)(?:[/?]|$)/;
    assert.deepStrictEqual(requests.filter(r => forbidden.test(r.url) || r.method !== 'GET'), []);
  });
  it('recovers unsaved edits after a reload without Google', async function() {
    await ide.page.evaluate(() => CPO.editor.cm.setValue('answer = 12345\nanswer'));
    const before = await ide.page.evaluate(() => ({hash: location.hash, status: document.querySelector('#save-status').textContent}));
    assert.match(before.hash, /draft=/);
    assert.match(before.status, /not saved to Drive/);
    await ide.page.reload({waitUntil: 'domcontentloaded'});
    await ide.page.waitForFunction(() => window.CPO && CPO.editor && !CPO.editor.cm.getOption('readOnly'));
    assert.strictEqual(await ide.page.evaluate(() => CPO.editor.cm.getValue()), 'answer = 12345\nanswer');
    assert.deepStrictEqual(errors, []);
    await ide.page.evaluate(() => CPO.editor.cm.setValue(''));
    await ide.page.reload({waitUntil: 'domcontentloaded'});
    await ide.page.waitForFunction(() => window.CPO && CPO.editor && !CPO.editor.cm.getOption('readOnly'));
    assert.strictEqual(await ide.page.evaluate(() => CPO.editor.cm.getValue()), '', 'An intentionally empty draft must stay empty');
  });

  it('renders standard numeric and collection output after the backend switch', async function() {
    await ide.page.waitForFunction(() => !document.querySelector('#runButton').disabled);
    await ide.page.evaluate(() => CPO.editor.cm.setValue('[list: 1/3, ~1.5, 12345678901234567890, {1; 2}, nothing]'));
    await ide.page.click('#runButton');
    await ide.page.waitForFunction(() => document.querySelector('#output').textContent.includes('12345678901234567890'));
    // Rationals initially show a repeating decimal; clicking exposes the exact fraction.
    await ide.page.click('#output .rationalNumber');
    const output = await ide.page.$eval('#output', el => el.textContent);
    assert.match(output, /1\/3/);
    assert.match(output, /~1\.5/);
    assert.match(output, /nothing/);
    assert.ok(!output.includes('error displaying'), output);
  });

  it('resolves the latest upstream nested url-file contexts', async function() {
    await ide.page.evaluate(() => CPO.editor.cm.setValue(`
use context url-file("https://imports.test/pyret-programs/url-imports/app", "../lib/mini-context.arr")
include url-file("https://imports.test/pyret-programs/url-imports/app", "../lib/nested-context.arr")
context-marker + nested-context-marker
`));
    await ide.page.click('#runButton');
    await ide.page.waitForFunction(() => !document.querySelector('#runButton').disabled &&
      document.querySelector('#output').textContent.includes('85'));
  });

  it('loads an explicitly imported native module through the ordinary gdrive-js loader', async function() {
    await ide.page.evaluate(async () => {
      const api = await storageAPI;
      window.restoreTestDriveLoader = () => { api.getFileById = original; };
      const original = api.getFileById;
      api.getFileById = function(id) {
        if (id !== 'native-test-module') return original.apply(this, arguments);
        return Q({getName: () => 'native-test.js', getUniqueId: () => id,
          getContents: () => Q(`({requires: [], nativeRequires: [],
            provides: {values: {answer: "Number"}},
            theModule: function(runtime) {return runtime.makeModuleReturn({answer: 2468}, {});}
          })`)});
      };
    });
    try {
      await ide.page.evaluate(() => CPO.editor.cm.setValue(
        'import gdrive-js("native-test.js", "native-test-module") as Library\nLibrary.answer'));
      await ide.page.click('#runButton');
      await ide.page.waitForFunction(() => !document.querySelector('#runButton').disabled &&
        document.querySelector('#output').textContent.includes('2468'));
    } finally {
      await ide.page.evaluate(() => { window.restoreTestDriveLoader(); delete window.restoreTestDriveLoader; });
    }
  });

  it('imports a local file as a separate recoverable draft', async function() {
    const filename = path.resolve(__dirname, '../../build/local-import-test.arr');
    fs.writeFileSync(filename, 'use context starter2024\nlocal-answer = 42\n');
    const previous = await ide.page.evaluate(() => location.hash);
    await (await ide.page.$('#local-file-input')).uploadFile(filename);
    await ide.page.waitForFunction(() => CPO.editor.cm.getValue().includes('local-answer = 42'));
    assert.notStrictEqual(await ide.page.evaluate(() => location.hash), previous);
    assert.match(await ide.page.title(), /local-import-test.arr/);
    await ide.page.screenshot({path: path.resolve(__dirname, '../../build/static-smoke.png')});
  });
  it('contains only public deployment configuration', function() {
    const config = publicConfig({GOOGLE_CLIENT_SECRET: 'SECRET_MUST_NOT_SHIP', SESSION_SECRET: 'SESSION_MUST_NOT_SHIP',
      GOOGLE_CLIENT_ID: 'public-client', GOOGLE_API_KEY: 'public-key', STATIC_BASE_PATH: '/spyret'});
    assert.strictEqual(config.PYRET, '/spyret/js/cpo-main.jarr.gz.js');
    assert.strictEqual(config.PYRET_GZIPPED, 'true');
    assert.ok(!JSON.stringify(config).includes('MUST_NOT_SHIP'));
    const html = fs.readFileSync(path.resolve(__dirname, '../../build/static/editor/index.html'), 'utf8');
    assert.ok(!html.includes('{{'), 'All HTML configuration is resolved at build time');
  });
  it('ships the upstream TypeScript compiler as an opt-in static editor', async function() {
    const tsIde = await openIde(origin, 1, {compiler: 'ts'});
    try {
      assert.strictEqual(await tsIde.page.evaluate(() => window.CPO_COMPILER), 'ts');
      assert.strictEqual(await tsIde.page.evaluate(() => typeof window.spytialcore), 'undefined');
      await tsIde.page.evaluate(() => CPO.editor.cm.setValue('data Box: box(n) end\nb = box(42)\nb.n + 1'));
      await tsIde.page.click('#runButton');
      await tsIde.page.waitForFunction(() => !document.querySelector('#runButton').disabled &&
        document.querySelector('#output').textContent.includes('43'));
    } finally {
      await tsIde.browser.close();
    }
  });
  it('saves through the real client adapter and reconnects without overwriting edits (simulated Google)', async function() {
    await ide.page.evaluate(async () => {
      // Emulate Google's discovery/request and GIS interfaces, not Spyret's
      // storage adapter. This exercises the full UI -> wrapper -> Drive path.
      window.GOOGLE_CLIENT_ID = 'test-client';
      window.apiKey = 'test-api-key';
      const state = window.fakeGoogle = {file: null, uploads: [], creates: 0, token: null, failUpload: true};
      function request(result) { return {execute(callback) { setTimeout(() => callback(typeof result === 'function' ? result() : result), 0); }}; }
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (url.startsWith('https://www.googleapis.com/drive/v2/files/saved-file?')) {
          return Promise.resolve(new Response(JSON.stringify(state.file), {status: 200}));
        }
        return realFetch(url, options);
      };
      const drive = {
        files: {
          list: () => request({items: [{id: 'folder'}]}),
          get: () => request(() => state.file),
          update: args => request(() => Object.assign(state.file, args.resource))
        }
      };
      window.gapi = {
        load: (_, options) => options.callback(),
        client: {
          setApiKey() {}, setToken: token => { state.token = token; }, getToken: () => state.token,
          load: name => { gapi.client[name] = drive; return Promise.resolve(); },
          request: args => request(() => {
            if (args.method === 'POST') {
              state.creates++;
              state.file = {id: 'saved-file', title: args.body.title, mimeType: 'text/plain'};
              return state.file;
            }
            if (args.method === 'PUT') {
              if (state.failUpload) { return {code: 500, message: 'Simulated upload failure'}; }
              state.uploads.push(args.body.split('Content-Type: text/plain\r\n\r\n')[1].split('\r\n--')[0]);
              return state.file;
            }
            throw new Error('Unexpected request: ' + args.method + ' ' + args.path);
          })
        }
      };
      window.google = {picker: {}, accounts: {oauth2: {
        initTokenClient: config => ({requestAccessToken() {
          config.callback({access_token: 'simulated-token', expires_in: 3600, scope: config.scope});
        }})
      }}};
      await BrowserGoogleAuth.load();
    });
    await ide.page.click('#connectButton');
    await ide.page.waitForFunction(() => BrowserGoogleAuth.current() && !document.querySelector('#connectButton').disabled);
    const failed = await ide.page.evaluate(async () => {
      CPO.editor.cm.setValue('local edit before upload');
      try { await CPO.save(); return false; } catch (_) { return true; }
    });
    assert.strictEqual(failed, true);
    assert.strictEqual(await ide.page.evaluate(() => fakeGoogle.creates), 1);
    await ide.page.evaluate(async () => { fakeGoogle.failUpload = false; await CPO.save(); });
    assert.strictEqual(await ide.page.evaluate(() => fakeGoogle.creates), 1, 'Retry must not create a duplicate file');
    await ide.page.evaluate(() => {
      BrowserGoogleAuth.clear();
      CPO.editor.cm.setValue('edited while disconnected');
    });
    await ide.page.click('#connectButton');
    await ide.page.waitForFunction(() => BrowserGoogleAuth.current() && !document.querySelector('#connectButton').disabled);
    assert.strictEqual(await ide.page.evaluate(() => CPO.editor.cm.getValue()), 'edited while disconnected');
    await ide.page.evaluate(() => CPO.save());
    assert.strictEqual(await ide.page.evaluate(() => fakeGoogle.uploads.at(-1)), 'edited while disconnected');
    assert.strictEqual(await ide.page.$eval('#save-status', el => el.textContent), 'Saved to Drive');
    const persisted = await ide.page.evaluate(() => JSON.stringify({...localStorage, ...sessionStorage}));
    assert.ok(!persisted.includes('simulated-token'));
    await ide.page.click('#shareContainer button');
    await ide.page.waitForFunction(() => document.querySelector('#promptModal').style.display !== 'none' &&
      document.querySelector('#promptModal .auto-highlight'));
    const links = await ide.page.$$eval('#promptModal .auto-highlight', inputs => inputs.map(input => input.value));
    assert.strictEqual(links[0], origin + '/editor/#share=saved-file');
    assert.strictEqual(links[1], 'https://drive.google.com/file/d/saved-file/view');
    assert.match(await ide.page.$eval('#promptModal', el => el.textContent), /Recipients need access/);
    await ide.page.click('#promptModal .submit');
  });
});
