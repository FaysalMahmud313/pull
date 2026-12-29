import { readFileSync } from 'node:fs';
import { toolsAreVerified } from './scripts/fetch-tools.mjs';

const app = JSON.parse(readFileSync(new URL('./app.config.json', import.meta.url), 'utf8'));

export default {
  appId: app.appId,
  productName: app.name,
  directories: { output: 'dist', buildResources: 'build' },
  files: ['out/release/**', 'package.json', '!node_modules/**'],
  extraResources: [
    { from: 'vendor/tools', to: 'tools', filter: ['*.exe'] },
    { from: 'out/browser', to: 'browser' },
    { from: 'licences', to: 'licences', filter: ['*.txt'] },
  ],
  asar: true,
  npmRebuild: false,
  publish: null,
  electronLanguages: ['en-US'],
  win: { target: 'nsis' },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    packElevateHelper: false,
    differentialPackage: false,
    deleteAppDataOnUninstall: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    artifactName: '${productName}-Setup-${version}.${ext}',
  },
  electronFuses: {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: false,
  },
  async beforePack() {
    const { kind } = JSON.parse(readFileSync(new URL('./out/release/build.json', import.meta.url), 'utf8'));
    if (kind !== 'release') throw new Error('Only the release build can be packaged.');
    if (!(await toolsAreVerified())) throw new Error('A bundled tool does not match its checksum. Run npm run fetch:tools.');
  },
};
