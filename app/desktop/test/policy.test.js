const test = require('node:test');
const assert = require('node:assert/strict');
const { externalOk, permissionOk } = require('../policy');

test('links out: only https pages of the listed sites', () => {
  assert.equal(externalOk('https://armagetronad.org/'), true);
  assert.equal(externalOk('https://wiki.armagetronad.org/index.php'), true);
  assert.equal(externalOk('http://armagetronad.org/'), false);
  assert.equal(externalOk('https://armagetronad.org.evil.test/'), false);
  assert.equal(externalOk('https://user@armagetronad.org/'), false);
  assert.equal(externalOk('https://armagetronad.org:8443/'), false);
  assert.equal(externalOk('file:///C:/Windows/system32/calc.exe'), false);
  assert.equal(externalOk('not a url'), false);
});

test('permissions: only what the game uses', () => {
  for (const p of ['fullscreen', 'pointerLock', 'keyboardLock']) assert.equal(permissionOk(p), true);
  for (const p of ['media', 'geolocation', 'notifications', 'midi', 'display-capture']) assert.equal(permissionOk(p), false);
});
