const API = 'http://127.0.0.1:38471';
let polling = false;
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('td-browser-poll', { periodInMinutes: 0.5 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('td-browser-poll', { periodInMinutes: 0.5 }));
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'td-browser-poll') void poll(); });
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'td-status') { void status().then(sendResponse); return true; }
  if (message?.type === 'td-save-token') {
    chrome.storage.local.set({ token: String(message.token || '').trim() }).then(() => { void poll(); sendResponse({ saved: true }); });
    return true;
  }
});
async function token() { const value = await chrome.storage.local.get('token'); return value.token || ''; }
async function call(path, options = {}) {
  const key = await token();
  if (!key) throw new Error('Pairing token is not configured.');
  const response = await fetch(API + path + '?token=' + encodeURIComponent(key), {
    ...options, headers: { 'content-type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('Local MCP Bridge returned HTTP ' + response.status + (data.reason ? ' (' + data.reason + ')' : ''));
  return data;
}
async function status() { try { return await call('/status'); } catch (error) { return { connected: false, error: error.message }; } }
async function poll() {
  if (polling) return;
  polling = true;
  try {
    while (true) {
      const data = await call('/poll');
      if (!data.task) continue;
      let result;
      try { result = await execute(data.task.action, data.task.args || {}); }
      catch (error) { result = { error: error.message || String(error) }; }
      await call('/complete', { method: 'POST', body: JSON.stringify({ id: data.task.id, result }) });
    }
  } catch {
    setTimeout(() => void poll(), 2000);
  } finally { polling = false; }
}
async function targetTab(tabId) {
  const tab = Number.isInteger(tabId) ? await chrome.tabs.get(tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('No active, scriptable HTTP/HTTPS tab.');
  return tab;
}
async function inject(tab, func, args = []) {
  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
  return results?.[0]?.result;
}
async function execute(action, args) {
  if (action === 'list_tabs') return (await chrome.tabs.query({})).map(({ id, title, url, active, windowId }) => ({ id, title, url, active, windowId }));
  if (action === 'navigate') {
    if (!/^https?:\/\//i.test(args.url)) throw new Error('Only HTTP and HTTPS URLs are allowed.');
    const tab = Number.isInteger(args.tabId ?? args.tab) ? await chrome.tabs.get(args.tabId ?? args.tab) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab?.id) throw new Error('No target Edge tab.');
    await chrome.tabs.update(tab.id, { url: args.url });
    return { navigated: true, tabId: tab.id, url: args.url };
  }
  const tab = await targetTab(args.tabId ?? args.tab);
  if (action === 'get_page') return await inject(tab, max => ({ title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, max) }), [args.maxChars || 12000]);
  if (action === 'get_elements') return await inject(tab, max => Array.from(document.querySelectorAll('button,a,input,textarea,select,[role="button"],[contenteditable="true"]')).slice(0,max).map((e,i) => ({ index:i, tag:e.tagName.toLowerCase(), type:e.getAttribute('type'), text:(e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.value || '').trim().slice(0,200), href:e.href || undefined, selector:e.id ? '#'+CSS.escape(e.id) : e.getAttribute('name') ? e.tagName.toLowerCase()+'[name="'+CSS.escape(e.getAttribute('name'))+'"]' : undefined, disabled:!!e.disabled })), [args.maxElements || 80]);
  if (action === 'click') return { tabId: tab.id, ...(await inject(tab, (selector, confirmed) => {
    const e = document.querySelector(selector);
    if (!e) throw new Error('No element matches selector: ' + selector);
    const identity = [e.innerText, e.textContent, e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('href'), e.getAttribute('name')].filter(Boolean).join(' ').slice(0, 1000);
    if (/\b(post|publish|comment|share|message|send message|follow|purchase|buy|checkout|pay|payment|delete account|change password|account settings)\b/i.test(identity) && !confirmed) {
      throw new Error('This may publish, message, purchase, follow, or change an account. Obtain explicit user approval, then retry with confirmed=true.');
    }
    e.click();
    return { clicked: selector, text: (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0,200), confirmationRequired: false };
  }, [args.selector, args.confirmed === true])) };
  if (action === 'type') return { tabId: tab.id, ...(await inject(tab, (selector, value) => {
    const e = document.querySelector(selector);
    if (!e) throw new Error('No element matches selector: ' + selector);
    if (!(e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e.isContentEditable)) throw new Error('Target is not an editable field.');
    const identity = [e.getAttribute('type'), e.getAttribute('name'), e.getAttribute('autocomplete'), e.getAttribute('placeholder'), e.getAttribute('aria-label'), e.id].filter(Boolean).join(' ');
    if ((e instanceof HTMLInputElement && e.type.toLowerCase() === 'password') || /password|passcode|one[- ]?time|otp|verification[- ]?code|captcha|two[- ]factor|mfa/i.test(identity)) {
      throw new Error('Remote browser tools never fill passwords, OTP/MFA, CAPTCHA, or verification fields. Complete sign-in manually.');
    }
    e.focus();
    if (e.isContentEditable) e.textContent = value;
    else {
      const proto = e instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, value);
    }
    e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return { typed: true, selector, length: value.length };
  }, [args.selector, args.text])) };
  if (action === 'screenshot') {
    const [visible] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (visible?.id !== tab.id) throw new Error('Select the target tab before capturing its screenshot.');
    return { image: (await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })).split(',')[1] };
  }
  throw new Error('Unsupported browser action: ' + action);
}
