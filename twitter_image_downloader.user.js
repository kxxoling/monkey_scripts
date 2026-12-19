// ==UserScript==
// @name         Twitter Image Downloader
// @namespace    https://windrunner.me/
// @version      0.3.0
// @description  Add a download button to a post's action bar and to the media viewer to save images in original quality
// @author       Kane Blueriver
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const LOG = (...args) => console.log('[Twitter Image Downloader]', ...args);

  // Post page URL: /{user}/status/{id}, optionally followed by /photo/{n} (media viewer)
  const POST_URL = /^\/([^/]+)\/status(?:es)?\/(\d+)(?:\/photo\/(\d+))?/;
  const VIEWER_URL = /\/photo\/\d+\/?$/;
  // X marks the opened post with tabindex="-1", it gets focused on navigation
  const FOCAL_POST = '[tabindex="-1"] > article, article[tabindex="-1"]';
  // The row of reply, repost, like... buttons under a post
  const ACTION_BAR = '[role="group"]:has(> div > button)';
  const PHOTO_LINK = 'a[href*="/photo/"]';
  const MEDIA_IMAGE = 'img[src*="pbs.twimg.com/media/"]';
  const POST_TEXT =
    '[data-testid="tweetText"], [lang][class~="whitespace-pre-wrap"]';
  const BUTTON_CLASS = 'tid-download';
  const FLOATING_CLASS = 'tid-download-floating';
  const POST_LABEL = 'Download all images of this post';
  const VIEWER_LABEL =
    'Download this image (Alt+click for all images of this post)';
  const DOWNLOAD_ICON = 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z';

  function findPost(id) {
    const linksToPost = `a[href*="/status/${id}"]`;
    const focal = document.querySelector(FOCAL_POST);
    if (focal && focal.querySelector(linksToPost)) return focal;
    // Fallback for when the focus marker is missing
    return Array.from(document.querySelectorAll('article')).find((post) =>
      post.querySelector(linksToPost)
    );
  }

  // Only the post's own photos link to its own /photo/N routes, which skips quoted posts.
  // A link either wraps the image or sits above it, and its depth varies between renders
  function findPhotos(post, id) {
    const linkOf = (img) => {
      const wrapping = img.closest(PHOTO_LINK);
      if (wrapping) return wrapping;
      for (let el = img; el && post.contains(el); el = el.parentElement) {
        const links = el.querySelectorAll(PHOTO_LINK);
        // A wrapper holding more than one of either mixes in other photos
        if (links.length > 1 || el.querySelectorAll(MEDIA_IMAGE).length > 1)
          return null;
        if (links.length === 1) return links[0];
      }
      return null;
    };
    const images = post.querySelectorAll(MEDIA_IMAGE);
    return Array.from(images).filter((img) =>
      linkOf(img)?.getAttribute('href').includes(`/status/${id}/photo/`)
    );
  }

  // The image the media viewer is showing, assumed to be the largest one on screen
  function findCurrentImage(dialog) {
    let best = null;
    let bestArea = 0;
    for (const img of dialog.querySelectorAll(MEDIA_IMAGE)) {
      const rect = img.getBoundingClientRect();
      const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
      const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
      if (width * height > bestArea) {
        best = img;
        bestArea = width * height;
      }
    }
    return bestArea >= 10000 ? best : null;
  }

  // First 20 characters of the post text, made safe for file names
  function getExcerpt(scope) {
    const text = (scope?.querySelector(POST_TEXT)?.innerText || '')
      .replace(/\s+/g, ' ')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim();
    // Slice by code points so that emoji are not cut in half
    return Array.from(text).slice(0, 20).join('').trim();
  }

  // Types look like "image/png"; jpeg is the only one named differently from its extension
  function getExtension(type) {
    return type.startsWith('image/')
      ? type.slice(6).replace('jpeg', 'jpg')
      : 'jpg';
  }

  async function download(url, filename) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${filename}.${getExtension(blob.type)}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return link.download;
  }

  async function downloadImages(images, post, button) {
    const excerpt = getExcerpt(post.text);
    const failures = [];
    button.disabled = true;
    for (const img of images) {
      const url = new URL(img.src);
      const mediaId = url.pathname.split('/').pop();
      url.searchParams.set('name', 'orig');
      const filename = [`[${post.username}]`, post.id, excerpt, mediaId]
        .filter(Boolean)
        .join('_');
      try {
        LOG('Downloaded', await download(url, filename));
      } catch (error) {
        failures.push(mediaId);
        LOG('Failed to download', mediaId, error);
      }
    }
    button.disabled = false;
    if (failures.length) alert(`Failed to download: ${failures.join(', ')}`);
  }

  function onPostClick(event) {
    event.preventDefault();
    event.stopPropagation();
    const [, username, id] = location.pathname.match(POST_URL) || [];
    const post = findPost(id);
    const photos = (post && findPhotos(post, id)) || [];
    if (!photos.length) return alert('No images found for this post.');
    return downloadImages(
      photos,
      { username, id, text: post },
      event.currentTarget
    );
  }

  function onViewerClick(event) {
    event.preventDefault();
    event.stopPropagation();
    const [, username, id, index] = location.pathname.match(POST_URL) || [];
    const dialog = event.currentTarget.closest('[role="dialog"]');
    // The post is on the page behind the viewer, /photo/{n} says which of its images is shown
    const post = findPost(id);
    const photos = (post && findPhotos(post, id)) || [];
    let images = event.altKey ? photos : [photos[index - 1]].filter(Boolean);
    // Without the post on the page, fall back to the largest image on screen
    if (!images.length)
      images = [dialog && findCurrentImage(dialog)].filter(Boolean);
    if (!images.length) return alert('No images found in the media viewer.');
    return downloadImages(
      images,
      { username, id, text: post || dialog },
      event.currentTarget
    );
  }

  // A copy of the last button in the bar (share), with its icon and label swapped out
  function createButton(bar, label, onClick) {
    const buttons = bar.querySelectorAll('button');
    const donor = buttons[buttons.length - 1];
    const wrapper = donor.parentElement;
    const source =
      wrapper !== bar && wrapper.childElementCount === 1 ? wrapper : donor;
    const clone = source.cloneNode(true);
    const button = clone.matches('button')
      ? clone
      : clone.querySelector('button');

    for (const { name } of [...button.attributes]) {
      if (!['type', 'class', 'tabindex'].includes(name))
        button.removeAttribute(name);
    }
    for (const el of clone.querySelectorAll('*')) {
      if (!el.childElementCount && el.textContent.trim()) el.remove();
    }
    button.type = 'button';
    button.classList.add(BUTTON_CLASS);
    button.setAttribute('aria-label', label);
    button.title = label;

    const svg = clone.querySelector('svg');
    if (svg) {
      const path = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'path'
      );
      path.setAttribute('d', DOWNLOAD_ICON);
      path.setAttribute('fill', 'currentColor');
      svg.replaceChildren(path);
    } else {
      button.textContent = 'Download';
    }
    button.addEventListener('click', onClick);
    source.after(clone);
    return button;
  }

  // Only used when the media viewer has no action bar to host the button
  const seenWithoutBar = new WeakMap();
  function addFloatingButtons() {
    for (const dialog of document.querySelectorAll('[role="dialog"]')) {
      if (!findCurrentImage(dialog) || dialog.querySelector(ACTION_BAR))
        continue;
      const seen = (seenWithoutBar.get(dialog) || 0) + 1;
      seenWithoutBar.set(dialog, seen);
      if (seen < 4 || dialog.querySelector(`.${FLOATING_CLASS}`)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = FLOATING_CLASS;
      button.textContent = 'Download';
      button.title = VIEWER_LABEL;
      button.addEventListener('click', onViewerClick);
      dialog.appendChild(button);
    }
  }

  function enhance() {
    const [, , id] = location.pathname.match(POST_URL) || [];
    const focal = id && findPost(id);
    const viewerOpen = VIEWER_URL.test(location.pathname);
    for (const bar of document.querySelectorAll(ACTION_BAR)) {
      if (
        bar.querySelector(`.${BUTTON_CLASS}`) ||
        bar.querySelectorAll('button').length < 3
      )
        continue;
      const dialog = bar.closest('[role="dialog"]');
      if (!dialog) {
        if (focal && focal.contains(bar) && findPhotos(focal, id).length) {
          createButton(bar, POST_LABEL, onPostClick);
        }
      } else if (viewerOpen && findCurrentImage(dialog)) {
        dialog.querySelector(`.${FLOATING_CLASS}`)?.remove();
        createButton(bar, VIEWER_LABEL, onViewerClick);
      }
    }
    if (viewerOpen) addFloatingButtons();
  }

  function init() {
    const style = document.createElement('style');
    style.textContent = `
      .${FLOATING_CLASS} {
        position: fixed;
        left: 50%;
        bottom: 1.25rem;
        z-index: 100000;
        padding: 10px 18px;
        border: 0;
        border-radius: 9999px;
        transform: translateX(-50%);
        background: #1d9bf0;
        color: #fff;
        font: 700 14px/1 'Helvetica Neue', Helvetica, Arial, sans-serif;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);

    // X is a single page app, so rescan whenever it adds something to the page
    let timer = null;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        enhance();
      }, 250);
    };
    new MutationObserver(schedule).observe(document.body, {
      childList: true,
      subtree: true
    });
    // A loaded image changes no node, but the viewer's button waits for its size
    window.addEventListener('load', schedule, true);
    enhance();
    LOG('Script loaded');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
