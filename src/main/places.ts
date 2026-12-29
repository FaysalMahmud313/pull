import { join } from 'node:path';
import { app, type Session } from 'electron';
import { BUILD_KIND } from '../shared/build-kind';
import { APP_NAME } from '../shared/config';
import type { DialerOptions } from './net/dialer';
import { systemUpstream } from './net/upstream';

export const toolsFolder = (): string =>
  BUILD_KIND === 'release' ? join(process.resourcesPath, 'tools') : join(__dirname, '..', '..', 'vendor', 'tools');

export const licencesFolder = (): string =>
  BUILD_KIND === 'release' ? join(process.resourcesPath, 'licences') : join(__dirname, '..', '..', 'licences');

export const browserFolder = (): string =>
  BUILD_KIND === 'release' ? join(process.resourcesPath, 'browser') : join(__dirname, '..', 'browser');

export function saveFolder(): string {
  if (BUILD_KIND === 'test' && process.env.PULL_TEST_FOLDER) return process.env.PULL_TEST_FOLDER;
  return join(app.getPath('downloads'), APP_NAME);
}

export function dialerOptions(session: Session): DialerOptions {
  if (BUILD_KIND === 'test') {
    const testPort = Number(process.env.PULL_TEST_PORT);
    return {
      resolve: async (host) => (host === 'media.test' ? ['127.0.0.1'] : host === 'inside.test' ? ['192.168.0.10'] : host === 'isp.test' ? ['127.0.0.2'] : []),
      isAllowed: (address, port) => address === '127.0.0.1' && port === testPort,
      isProvider: (address, port) => address === '127.0.0.2' && port === testPort,
    };
  }
  return { findUpstream: systemUpstream(session) };
}
