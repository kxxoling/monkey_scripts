// ==UserScript==
// @name         Twitter Ad Blocker
// @namespace    https://windrunner.me/
// @version      0.1.0
// @description  Hide the ads (promoted posts) in the X / Twitter timelines
// @author       Kane Blueriver
// @match        https://x.com/*
// @match        https://twitter.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=x.com
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  const LOG = (...args) => console.log('[Twitter Ad Blocker]', ...args);

  // One entry of a timeline: a row of the virtual list in X's web client
  const ROW = 'li[data-key]';
  // Rows are filled in after they are added to the list, the key is what tells one entry from another
  const PROMOTED_KEY = /^promoted-/i;
  // Set on a hidden element with the key of its row, picked up by the style rule below
  const MARK = 'data-x-ad-blocked';

  // Ads are collapsed instead of removed or displayed:none: the virtual list measures a row when it
  // mounts, a row that only shrinks afterwards leaves a hole of the ad's height
  // The key rule applies as soon as the row gets its key, and the observer below runs before the
  // first paint of a row, so neither the ad nor the hole is ever seen
  const style = document.createElement('style');
  style.textContent = `
    ${ROW}[data-key^="promoted-"], [${MARK}] {
      height: 1px !important;
      min-height: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      overflow: hidden !important;
      visibility: hidden !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  // The posts of a row, a quoted post inside another one is not judged on its own
  function getPosts(row) {
    return Array.from(row.querySelectorAll('article')).filter((article) => !article.parentElement.closest('article'));
  }

  // Whether a post is an ad, judged by structure only, so that it holds whatever the language of the
  // interface and whatever X does to its generated class names
  function isAd(article) {
    // The disclosure of the ad, the id of its element ends in "-promoted"
    if (article.querySelector('[id$="-promoted"]')) return true;

    const more = article.querySelector('button');
    const before = more && more.previousElementSibling;
    const avatar = article.querySelector('a[href]');

    // Organic posts only have the "more" button on the right of their header, ads also link to the
    // profile of the advertiser right before it, the place the avatar links to
    if (before && avatar && before.tagName === 'A' && before.getAttribute('href') === avatar.getAttribute('href')) {
      return true;
    }

    // Organic posts link to themselves through their timestamp, ads never do
    // Only trusted once the header holding that timestamp is there: a post still being rendered has
    // no timestamp either
    const permalink = article.parentElement.closest('[data-href]');
    return !!more && !!permalink && !!avatar && !Array.from(article.querySelectorAll('a[href]'))
      .some((link) => link.getAttribute('href') === permalink.getAttribute('data-href'));
  }

  function block(element, key) {
    if (element.getAttribute(MARK) === key) return;
    element.setAttribute(MARK, key);
    LOG('Hidden', key);
  }

  // Drop the marks set for another key: the list reuses its rows for other entries while scrolling.
  // No key drops them all
  function forget(row, key) {
    for (const element of [row, ...row.querySelectorAll(`[${MARK}]`)]) {
      if (element.getAttribute(MARK) !== key) element.removeAttribute(MARK);
    }
  }

  // A row is judged again on every change inside it, so a row judged while it was still being
  // rendered does not stay wrong
  function process(row) {
    const key = row.getAttribute('data-key');
    forget(row, key);
    // No key: the row is being emptied, or waiting to be filled
    if (!key) return;

    // The key of a row tells the kind of its entry in the timeline data, which covers every ad
    // format whatever the way it is labelled
    if (PROMOTED_KEY.test(key)) return block(row, key);

    const posts = getPosts(row);
    // Not a post at all (module, cursor, ...)
    if (!posts.length) return;

    const ads = posts.filter(isAd);
    if (!ads.length) return forget(row, null);

    // A row on its own is the ad unit, padding and divider included, a post among others is hidden alone
    if (ads.length === posts.length) return block(row, key);
    ads.forEach((article) => block(article.parentElement.closest('[data-href]') || article, key));
  }

  // Rows get their key in the same update as their content, so both kinds of mutations are watched
  const observer = new MutationObserver((mutations) => {
    const rows = new Set();
    for (const { type, target, addedNodes } of mutations) {
      if (type === 'attributes') {
        rows.add(target);
        continue;
      }
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        // A row, rows inside what was added (a whole batch of them comes in one subtree), or the row
        // that content was added to
        if (node.matches(ROW)) rows.add(node);
        node.querySelectorAll(ROW).forEach((row) => rows.add(row));
        const parent = node.closest(ROW);
        if (parent) rows.add(parent);
      }
    }
    rows.forEach(process);
  });

  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-key'] });
  document.querySelectorAll(ROW).forEach(process);
  LOG('Script loaded');
})();
