﻿import fs from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod/v4';
import { chromium } from 'playwright-core';

let context = null;
let launching = null;let idleBlankCleanupTimer = null;
const IDLE_BLANK_CONTEXT_MS = Math.max(30000, Number(process.env.TUNNEL_DASHBOARD_GHOST_BLANK_IDLE_MS) || 90000);

function scheduleBlankContextCleanup() {
  clearTimeout(idleBlankCleanupTimer);
  if (!context) return;
  const activeContext = context;
  idleBlankCleanupTimer = setTimeout(async () => {
    if (context !== activeContext) return;
    const pages = activeContext.pages().filter(page => !page.isClosed());
    if (pages.some(page => page.url() !== 'about:blank')) return;
    context = null;
    pagesById.clear();
    await activeContext.close().catch(() => {});
  }, IDLE_BLANK_CONTEXT_MS);
  idleBlankCleanupTimer.unref?.();
}
let nextPageId = 1;
const pageIds = new WeakMap();
const pagesById = new Map();

function idFor(page) {
  let id = pageIds.get(page);
  if (!id) {
    id = nextPageId++;
    pageIds.set(page, id);
    pagesById.set(id, page);
    page.on('close', () => pagesById.delete(id));
  }
  return id;
}

async function getContext(profileDir) {
  if (context) return context;
  if (launching) return launching;
  launching = (async () => {
    await fs.mkdir(profileDir, { recursive: true });
    const browserContext = await chromium.launchPersistentContext(profileDir, {
      channel: process.env.TUNNEL_DASHBOARD_GHOST_BROWSER_CHANNEL || 'msedge',
      headless: true,
      viewport: { width: 1440, height: 900 },
      acceptDownloads: false,
      args: ['--disable-sync', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-default-apps', '--disable-breakpad', '--metrics-recording-only', '--disable-gpu', '--renderer-process-limit=2', '--num-raster-threads=1']
    });
    context = browserContext;
    context.on('page', idFor);
    context.on('close', () => { context = null; pagesById.clear(); });
    for (const page of context.pages()) idFor(page);
    return context;
  })();
  try { return await launching; }
  finally { launching = null; }
}

function resolvePage(tabId) {
  if (Number.isInteger(tabId)) {
    const page = pagesById.get(tabId);
    if (!page || page.isClosed()) throw new Error('Ghost Browser tab not found. Call browser_list_tabs first.');
    return page;
  }
  const page = context?.pages().find(item => !item.isClosed());
  if (!page) throw new Error('No Ghost Browser page exists yet. Call browser_navigate first.');
  return page;
}

function register(server, name, description, schema, handler, annotations = { readOnlyHint: true, openWorldHint: false }) {
  server.registerTool(name, { description, inputSchema: schema, annotations }, async args => {
    try {
      const result = await handler(args || {});
      if (result?.image) return { content: [{ type: 'image', data: result.image, mimeType: 'image/png' }] };
      return { content: [{ type: 'text', text: JSON.stringify(result ?? {}, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error?.message || String(error) }] };
    }
  });
}

export async function registerEdgeBrowserTools(server, dataRoot) {
  const profileDir = path.join(dataRoot, 'ghost-browser-profile');
  const ensureContext = async () => { const browser = await getContext(profileDir); scheduleBlankContextCleanup(); return browser; };

  register(server, 'browser_pairing_info',
    'Show Ghost Browser configuration. AI browser work runs in a private headless Edge profile and never attaches to the user Edge session.',
    z.object({}), async () => ({
      mode: 'ghost',
      headless: true,
      isolatedProfile: true,
      profileDirectory: profileDir,
      browserChannel: process.env.TUNNEL_DASHBOARD_GHOST_BROWSER_CHANNEL || 'msedge',
      userEdgeControl: 'disabled'
    }));

  register(server, 'browser_status',
    'Check whether the isolated Ghost Browser is running. This does not inspect or control the user Edge windows.',
    z.object({}), async () => ({
      mode: 'ghost',
      connected: Boolean(context),
      running: Boolean(context),
      headless: true,
      isolatedProfile: true,
      openPages: context?.pages().filter(page => !page.isClosed()).length || 0
    }));

  register(server, 'browser_list_tabs', 'List pages in the isolated Ghost Browser only; personal Edge tabs are never listed.',
    z.object({}), async () => {
      const browser = await ensureContext();
      return browser.pages().filter(page => !page.isClosed()).map(page => ({
        id: idFor(page), title: page.url() === 'about:blank' ? 'New Ghost tab' : page.url(),
        url: page.url(), active: false, mode: 'ghost'
      }));
    });

  register(server, 'browser_get_page', 'Read title, URL and visible text from an isolated Ghost Browser page.',
    z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional(), maxChars: z.number().int().min(100).max(30000).default(12000) }),
    async ({ tabId, tab, maxChars = 12000 }) => {
      await ensureContext();
      const page = resolvePage(tabId ?? tab);
      return { tabId: idFor(page), title: await page.title(), url: page.url(), text: (await page.locator('body').innerText().catch(() => '')).slice(0, maxChars) };
    });

  register(server, 'browser_get_elements', 'Inspect interactive elements in an isolated Ghost Browser page.',
    z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional(), maxElements: z.number().int().min(1).max(200).default(80) }),
    async ({ tabId, tab, maxElements = 80 }) => {
      await ensureContext();
      const page = resolvePage(tabId ?? tab);
      return { tabId: idFor(page), elements: await page.locator('button,a,input,textarea,select,[role="button"],[contenteditable="true"]').evaluateAll((items, max) => items.slice(0, max).map((e, index) => ({
        index, tag: e.tagName.toLowerCase(), type: e.getAttribute('type'),
        text: (e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.value || '').trim().slice(0, 200),
        href: e.href || undefined, selector: e.id ? '#' + CSS.escape(e.id) : undefined, disabled: Boolean(e.disabled)
      })), maxElements) };
    });

  register(server, 'browser_navigate', 'Navigate only an isolated, headless Ghost Browser page. Does not navigate personal Edge.',
    z.object({ url: z.string().url(), tabId: z.number().int().optional(), tab: z.number().int().optional() }),
    async ({ url, tabId, tab }) => {
      if (!/^https?:\/\//i.test(url)) throw new Error('Only HTTP and HTTPS URLs are allowed.');
      const browser = await ensureContext();
      let page;
      try { page = resolvePage(tabId ?? tab); }
      catch { page = await browser.newPage(); idFor(page); }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      return { navigated: true, tabId: idFor(page), url: page.url(), mode: 'ghost' };
    }, { destructiveHint: true, openWorldHint: true });

  register(server, 'browser_click', 'Click an element in an isolated Ghost Browser page. Personal Edge is not affected. Sensitive external actions require confirmed=true.',
    z.object({ selector: z.string().min(1).max(1000), confirmed: z.boolean().default(false), tabId: z.number().int().optional(), tab: z.number().int().optional() }),
    async ({ selector, confirmed, tabId, tab }) => {
      await ensureContext();
      const page = resolvePage(tabId ?? tab);
      const target = page.locator(selector).first();
      if (!await target.count()) throw new Error('No element matches selector: ' + selector);
      const identity = await target.evaluate(e => [e.innerText, e.textContent, e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('href'), e.getAttribute('name')].filter(Boolean).join(' ').slice(0, 1000));
      if (/\b(post|publish|comment|share|message|send message|follow|purchase|buy|checkout|pay|payment|delete account|change password|account settings)\b/i.test(identity) && !confirmed) {
        throw new Error('This may publish, message, purchase, follow, or change an account. Obtain explicit user approval, then retry with confirmed=true.');
      }
      await target.click();
      return { clicked: selector, tabId: idFor(page), text: identity.slice(0, 200), mode: 'ghost' };
    }, { destructiveHint: true, openWorldHint: true });

  register(server, 'browser_type', 'Enter text into an editable field in the isolated Ghost Browser. Password, OTP/MFA, CAPTCHA and verification fields are blocked.',
    z.object({ selector: z.string().min(1).max(1000), text: z.string().max(10000), tabId: z.number().int().optional(), tab: z.number().int().optional() }),
    async ({ selector, text, tabId, tab }) => {
      await ensureContext();
      const page = resolvePage(tabId ?? tab);
      const target = page.locator(selector).first();
      if (!await target.count()) throw new Error('No element matches selector: ' + selector);
      const identity = await target.evaluate(e => [e.getAttribute('type'), e.getAttribute('name'), e.getAttribute('autocomplete'), e.getAttribute('placeholder'), e.getAttribute('aria-label'), e.id].filter(Boolean).join(' '));
      if (/password|passcode|one[- ]?time|otp|verification[- ]?code|captcha|two[- ]?factor|mfa/i.test(identity)) throw new Error('Ghost Browser tools never fill passwords, OTP/MFA, CAPTCHA, or verification fields. Complete sign-in manually.');
      const tag = await target.evaluate(e => e.tagName.toLowerCase());
      const editable = await target.evaluate(e => e.isContentEditable || ['input', 'textarea'].includes(e.tagName.toLowerCase()));
      if (!editable) throw new Error('Target is not an editable field.');
      if (tag === 'input' && (await target.getAttribute('type')) === 'password') throw new Error('Password fields are blocked.');
      await target.fill(text);
      return { typed: true, selector, length: text.length, tabId: idFor(page), mode: 'ghost' };
    }, { destructiveHint: true, openWorldHint: true });

  register(server, 'browser_screenshot', 'Capture a page screenshot from the isolated Ghost Browser, not from the personal Edge window.',
    z.object({ tabId: z.number().int().optional(), tab: z.number().int().optional() }),
    async ({ tabId, tab }) => {
      await ensureContext();
      const page = resolvePage(tabId ?? tab);
      return { image: (await page.screenshot({ type: 'png' })).toString('base64'), tabId: idFor(page), mode: 'ghost' };
    });

  register(server, 'browser_tabs', 'Deprecated compatibility alias: list pages in the isolated Ghost Browser.', z.object({}), async () => {
    const browser = await ensureContext();
    return browser.pages().filter(page => !page.isClosed()).map(page => ({ id: idFor(page), url: page.url(), mode: 'ghost' }));
  });
  register(server, 'browser_fill', 'Deprecated compatibility alias for browser_type in the isolated Ghost Browser.',
    z.object({ selector: z.string().min(1).max(1000), text: z.string().max(10000), tabId: z.number().int().optional(), tab: z.number().int().optional() }),
    async args => {
      await ensureContext();
      const page = resolvePage(args.tabId ?? args.tab);
      const target = page.locator(args.selector).first();
      const identity = await target.evaluate(e => [e.getAttribute('type'), e.getAttribute('name'), e.getAttribute('autocomplete'), e.getAttribute('placeholder'), e.getAttribute('aria-label'), e.id].filter(Boolean).join(' '));
      if (/password|passcode|one[- ]?time|otp|verification[- ]?code|captcha|two[- ]?factor|mfa/i.test(identity)) throw new Error('Password and verification fields are blocked.');
      await target.fill(args.text);
      return { typed: true, tabId: idFor(page), mode: 'ghost' };
    }, { destructiveHint: true, openWorldHint: true });

  return async () => {
    const active = context;
    context = null;
    pagesById.clear();
    if (active) await active.close().catch(() => {});
  };
}
