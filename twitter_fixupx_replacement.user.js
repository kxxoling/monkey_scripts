// ==UserScript==
// @name         X FixupX Replacement
// @namespace    https:/windrunner.me
// @version      1.4.0
// @description  Link a post to fixupx.com instead of x.com when it mixes a video with photos, or has no media of its own but quotes a post with multiple images or a video
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const LOG = (...args) => console.log('[FixupX]', ...args);

  const FIXUPX = 'https://fixupx.com';
  // From this many photos on a post counts as having media, a video or GIF is enough on its own
  const MIN_PHOTOS = 2;

  // /{user}/status/{id}, the address of a post itself
  const POST_PATH = /^\/[^/]+\/status(?:es)?\/(\d+)\/?$/;
  // The link of one piece of media of a post, to /photo/1, /video/1, ... of its address: it carries the id of
  // the post the media is part of
  const MEDIA_PATH = /^\/[^/]+\/status(?:es)?\/(\d+)\/(photo|video)\/\d+\/?$/;
  // Photos are hosted under /media/ and avatars under /profile_images/. This is where X keeps its files rather
  // than structure of the page, so photos are counted this way only when there are no links to them to count
  const PHOTO_IMAGE = 'img[src*="pbs.twimg.com/media/"]';
  // A video or GIF plays in a video element. Until the player is there, a quoted post shows its video as an image
  // in a timeline: the name of that image is a convention of X's servers as well, so it is the lesser sign
  const VIDEO = 'video, img[src*="video_thumb"], img[srcset*="video_thumb"]';
  // Set on a replaced link, with the address it had before
  const MARK = 'data-fixupx';

  const inside = (element, elements) => elements.some((other) => other.contains(element));

  // The path of a link, without the origin and the query: X writes its links relative to the site
  function pathOf(link) {
    return (link.getAttribute('href') || '').replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '');
  }

  // The links inside an element that lead to a post itself
  function getPostLinks(element) {
    return Array.from(element.querySelectorAll('a[href]')).filter((link) => POST_PATH.test(pathOf(link)));
  }

  // An entry of a timeline, or the opened post and each of its replies on the page of a post: an article that is
  // not part of a larger one. A retweet wraps its post in a second article below its "reposted" line, a quoted
  // post is an article nested inside the post quoting it
  function getEntries() {
    return Array.from(document.querySelectorAll('article'))
      .filter((article) => !article.parentElement || !article.parentElement.closest('article'));
  }

  // The quoted posts of an entry, each with the card linking to it. The card is what acts as a link around the
  // article of the quoted post, or failing that the closest thing around it holding a link to a post. A retweet
  // wraps its post in an article as well, but that one holds every link of the entry, a quoted post never does
  function getQuotes(entry, links) {
    const quotes = [];
    for (const article of entry.querySelectorAll('article')) {
      let card = article.parentElement && article.parentElement.closest('[role="link"]');
      if (!card || card === entry || !entry.contains(card)) {
        card = article;
        while (card !== entry && !getPostLinks(card).length) card = card.parentElement;
      }
      // Nothing is judged before the post of the entry has a link of its own outside of the card
      if (card === entry || !links.some((link) => !card.contains(link))) continue;
      const link = getPostLinks(card)[0];
      if (link && !quotes.some((quote) => quote.card === card)) quotes.push({ card, link });
    }
    return quotes;
  }

  // The link to the post of the entry itself, among the ones outside the cards of its quoted posts. There is
  // usually one, the timestamp. Should there be more, the media of the post tell it apart, or the address of the
  // page on the page of a post
  function getPostLink(entry, links, cards) {
    if (links.length < 2) return links[0] || null;
    const ids = new Set();
    const opened = POST_PATH.exec(location.pathname);
    if (opened) ids.add(opened[1]);
    for (const link of entry.querySelectorAll('a[href]')) {
      const match = MEDIA_PATH.exec(pathOf(link));
      if (match && !inside(link, cards)) ids.add(match[1]);
    }
    return links.find((link) => ids.has(POST_PATH.exec(pathOf(link))[1])) || links[0];
  }

  // The elements inside a scope that are not part of the posts nested in it
  function getOwn(scope, excluded, selector) {
    return Array.from(scope.querySelectorAll(selector)).filter((element) => !inside(element, excluded));
  }

  // The avatar of an author with an animated one plays in a video element too, inside the link to the profile
  function isAvatar(media) {
    const link = media.closest('a[href]');
    return !!link && !/\/status/.test(link.getAttribute('href'));
  }

  // The media of the post shown in a scope: how many photos it has, whether they are linked, and whether it has
  // a video. The links to the media carry the id of the post they belong to, which keeps the media of a post
  // apart from that of the posts shown inside it
  function getMedia(scope, excluded, post) {
    const id = POST_PATH.exec(pathOf(post))[1];
    const links = new Set();
    let linkedVideo = false;
    for (const link of getOwn(scope, excluded, 'a[href]')) {
      const match = MEDIA_PATH.exec(pathOf(link));
      if (!match || match[1] !== id) continue;
      if (match[2] === 'photo') links.add(pathOf(link));
      else linkedVideo = true;
    }
    // Without a link for each photo to count, count the photos themselves
    const photos = links.size || getOwn(scope, excluded, PHOTO_IMAGE).length;
    const shown = getOwn(scope, excluded, VIDEO).some((media) => !isAvatar(media));
    return { photos, linked: links.size > 0, video: linkedVideo || shown };
  }

  // Several photos or a video: the media a quoted post needs for the post quoting it to be linked to fixupx
  const hasMedia = ({ photos, video }) => photos >= MIN_PHOTOS || video;

  // Points a link at fixupx. The mark keeps the address the link had, and tells a link of this script from one on
  // a node that X reuses for another entry, whose link X has changed on its own already
  function setReplaced(link) {
    const path = pathOf(link);
    if (link.getAttribute(MARK) !== path) link.setAttribute(MARK, path);
    if (link.getAttribute('href') !== FIXUPX + path) {
      link.setAttribute('href', FIXUPX + path);
      LOG('Replaced →', FIXUPX + path);
    }
  }

  // The fixupx address of a replaced link, or null once a reused node shows another post: X has changed its link
  // by then, so the mark is dropped and the node is left to be judged anew
  function getTarget(link) {
    const path = link.getAttribute(MARK);
    if (path !== null && link.getAttribute('href') === FIXUPX + path) return FIXUPX + path;
    link.removeAttribute(MARK);
    return null;
  }

  // Links the post of an entry to fixupx in two cases: a video next to photos of its own, or no media of its own
  // but a quoted post with some, which fixupx shows on the address of the post quoting it. A post with photos
  // only, or a video only, is left to x.com
  function process(entry) {
    const links = getPostLinks(entry);
    const quotes = getQuotes(entry, links);
    const cards = quotes.map((quote) => quote.card);
    const post = getPostLink(entry, links.filter((link) => !inside(link, cards)), cards);
    // Not rendered far enough to tell the post from the posts quoted in it
    if (!post) return;

    // Only photos have links to them, the image a video is shown through has none
    const own = getMedia(entry, cards, post);
    const mixed = own.video && own.linked;
    const quoting = !hasMedia(own) &&
      quotes.some(({ card, link }) => hasMedia(getMedia(card, cards.filter((other) => other !== card), link)));
    if (mixed || quoting) {
      setReplaced(post);
      return;
    }

    // The mark of a link that is not replaced anymore, the node showing another post now or the quoted post
    // having lost its media: the mark goes, and the link goes back to where it led
    for (const link of entry.querySelectorAll(`a[${MARK}]`)) {
      const path = link.getAttribute(MARK);
      link.removeAttribute(MARK);
      if (link.getAttribute('href') === FIXUPX + path) link.setAttribute('href', path);
    }
  }

  // A replaced link opens through fixupx whatever X would do with the click itself, its own handling would open
  // the post inside the page. The middle button and the modifier keys are left to the browser, which opens the
  // link the way the user asked for
  document.addEventListener('click', (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest(`a[${MARK}]`);
    const target = link && getTarget(link);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    window.open(target, '_self');
  }, true);

  function scan() {
    getEntries().forEach(process);
  }

  let scheduled = false;
  // X reuses the nodes of a timeline for the entries scrolled into view, changing their links as it does: both
  // kinds of change are watched, and one pass over the page deals with a whole batch of them
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
    });
  });

  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] });
  scan();
  // Goes over the page again now and then as well, for what X changes without adding or moving a node
  setInterval(scan, 2500);
  LOG('Script loaded');
})();
