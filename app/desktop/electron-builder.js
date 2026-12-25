// electron-builder's configuration for Armagetron_HTML5 for desktop.
//
//   node app/tools/stage-web.mjs                    (app/build/web/ first)
//   npx electron-builder --dir --publish never      (app/dist/desktop/win-unpacked/, quick)
//   npm run dist                                    (installer + zip for this OS)
//
// Unsigned for now. Windows signing turns on with WIN_CSC_LINK +
// WIN_CSC_KEY_PASSWORD (or CSC_LINK), as in ShareDoom; a build that fails to
// sign then stops instead of shipping unsigned (forceCodeSigning).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const site = path.join(ROOT, 'build', 'web');
const icon = path.join(site, 'icon-512.png');
if (!fs.existsSync(icon)) throw new Error('app/build/web is missing: run app/tools/stage-web.mjs first');

const env = process.env;
const winCert = !!(env.WIN_CSC_LINK || env.CSC_LINK);
const macCert = !!env.CSC_LINK;

module.exports = {
  appId: 'xyz.viosarcade.armagetronhtml5',
  productName: 'Armagetron_HTML5',
  artifactName: 'Armagetron_HTML5-${version}-${os}-${arch}.${ext}',
  directories: { output: path.join(ROOT, 'dist', 'desktop') },
  files: ['main.js', 'preload.js', 'policy.js', 'lan-udp.js', 'package.json'],
  extraResources: [{ from: site, to: 'game', filter: ['**/*'] }],
  icon,
  publish: null,
  forceCodeSigning: (process.platform === 'win32' && winCert) || (process.platform === 'darwin' && macCert),
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
  },
  nsis: { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false },
  mac: {
    target: [{ target: 'dmg', arch: ['universal'] }, { target: 'zip', arch: ['universal'] }],
    category: 'public.app-category.games',
  },
  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }],
    category: 'Game',
    maintainer: 'Vio',
  },
};
