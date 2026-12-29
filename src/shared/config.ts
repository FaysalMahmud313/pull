import config from '../../app.config.json';

export const APP_NAME = config.name;
export const APP_SLUG = config.slug;
export const APP_ID = config.appId;
export const APP_SCHEME = 'app';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_SLUG}`;
export const MAX_LINK_LENGTH = 4096;
