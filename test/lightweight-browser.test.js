'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { LightweightBrowser } = require('../tools/lightweight_browser');

function fixture() {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=fixture; Path=/' });
      res.end('<html><head><title>Fixture</title></head><body><h1>Fixture</h1><a href="/next">Next page</a><form action="/submit" method="post"><input name="email"><button type="submit" name="send" value="1">Send</button></form></body></html>');
      return;
    }
    if (req.url === '/next') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><head><title>Next</title></head><body><p>next page</p></body></html>');
      return;
    }
    if (req.url === '/submit') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<html><head><title>Posted</title></head><body><p>${body}</p><p>${req.headers.cookie || ''}</p></body></html>`);
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<title>Missing</title><p>missing</p>');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('lightweight browser opens, indexes, clicks, goes back, and submits a form', async () => {
  const server = await fixture();
  const browser = new LightweightBrowser();
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const home = await browser.open({ url: `${base}/` });
    assert.equal(home.title, 'Fixture');
    assert.deepEqual(home.interactiveElements.map((item) => item.id), [1, 2, 3]);
    assert.equal(home.interactiveElements[0].href, `${base}/next`);

    const next = await browser.click({ elementId: 1 });
    assert.equal(next.url, `${base}/next`);
    assert.equal(next.title, 'Next');

    const back = await browser.back();
    assert.equal(back.url, `${base}/`);
    assert.equal(back.title, 'Fixture');

    const posted = await browser.fillAndSubmit({ email: 'a@b.c' }, 3);
    assert.equal(posted.url, `${base}/submit`);
    assert.equal(posted.title, 'Posted');
    assert.match(posted.textSummary, /email=a%40b\.c/);
    assert.match(posted.textSummary, /sid=fixture/);
  } finally {
    browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
