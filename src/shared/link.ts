import { MAX_LINK_LENGTH } from './config';

export type LinkCheck = { ok: true; url: string } | { ok: false; message: string };

const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

const no = (message: string): LinkCheck => ({ ok: false, message });

export function checkLink(link: string): LinkCheck {
  if (link.length === 0) return no('Paste a link first.');
  if (link.length > MAX_LINK_LENGTH) return no('This link is too long. Copy it again from the website.');
  if (/[\r\n\u2028\u2029]/.test(link)) return no('Paste one link at a time.');
  if (UNSAFE.test(link)) return no('This link contains hidden characters. Copy it again from the website.');
  if (/\s/.test(link)) return no('This link contains a space. Paste one complete link.');
  if (link.includes('\\')) return no('This does not look like a web link.');

  if (!/^https?:\/\//i.test(link)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(link)) return no('Only links that start with http or https work.');
    return no('Add https:// to the start of the link.');
  }

  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return no('This does not look like a complete link.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return no('Only links that start with http or https work.');
  }
  if (url.username || url.password) return no('Links that contain a user name or password are not allowed.');
  if (!url.hostname) return no('This does not look like a complete link.');
  return { ok: true, url: url.href };
}
