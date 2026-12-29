const HOST = '@HOST@';
const NAME = '@NAME@';
const TITLE = `Download with ${NAME}`;
const MESSAGES = {
  ok: `Sent to ${NAME}. Choose the quality there.`,
  refused: `${NAME} cannot use this link.`,
  closed: `${NAME} did not answer. Open it, then turn on the Chrome button in its settings.`,
  missing: `Open ${NAME} and turn on the Chrome button in its settings.`,
  page: 'This page has no web link to send.',
};

const isWeb = (link) => /^https?:\/\//i.test(link ?? '');

async function show(status) {
  const good = status === 'ok';
  await chrome.action.setBadgeBackgroundColor({ color: good ? '#3B6D11' : '#A32D2D' });
  await chrome.action.setBadgeText({ text: good ? '✓' : '!' });
  await chrome.action.setTitle({ title: MESSAGES[status] ?? MESSAGES.closed });
  setTimeout(() => {
    void chrome.action.setBadgeText({ text: '' });
    if (good) void chrome.action.setTitle({ title: TITLE });
  }, 5000);
}

async function send(link) {
  if (!isWeb(link)) return show('page');
  try {
    const answer = await chrome.runtime.sendNativeMessage(HOST, { type: 'link', link });
    await show(answer?.status);
  } catch {
    await show('missing');
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'download',
      title: TITLE,
      contexts: ['page', 'link', 'video', 'audio'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    });
  });
});

chrome.contextMenus.onClicked.addListener(({ mediaType, srcUrl, linkUrl, pageUrl }) => {
  const media = mediaType === 'video' || mediaType === 'audio' ? srcUrl : undefined;
  void send([media, linkUrl, pageUrl].find(isWeb));
});

chrome.action.onClicked.addListener((tab) => void send(tab.url));
