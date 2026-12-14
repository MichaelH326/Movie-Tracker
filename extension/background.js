// Opens the full app in a tab, from the context menu or the IMDb button.
const appUrl = (path = '/') => chrome.runtime.getURL(`app/index.html#${path}`);

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'reeltrack-search', title: 'Search Reeltrack for “%s”', contexts: ['selection'] });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId === 'reeltrack-search' && info.selectionText) {
    chrome.tabs.create({ url: appUrl(`/search?q=${encodeURIComponent(info.selectionText.trim().slice(0, 100))}`) });
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'open' && typeof msg.path === 'string' && msg.path.startsWith('/')) {
    chrome.tabs.create({ url: appUrl(msg.path), index: sender.tab ? sender.tab.index + 1 : undefined });
  }
});
