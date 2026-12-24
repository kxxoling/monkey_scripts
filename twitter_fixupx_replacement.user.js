// ==UserScript==
// @name         X FixupX Replacement
// @namespace    https:/windrunner.me
// @version      1.6.0
// @description  Link a post to fixupx.com instead of x.com when it has multiple photos or a video, or shows a quoted post with any photo or video
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const LOG = (...args) => console.log('[FixupX]', ...args);

  const FIXUPX = 'https://fixupx.com';
  // From this many photos on a post, it is worth linking to fixupx. A video or GIF is enough on its own
  const MIN_PHOTOS = 2;

  // /{user}/status/{id}, the address of a post itself
  const POST_PATH = /^\/[^/]+\/status(?:es)?\/(\d+)\/?$/;
  // The link of one piece of media of a post, to /photo/1, /video/1, ... of its address: it carries the id of
  // the post the media is part of
  const MEDIA_PATH = /^\/[^/]+\/status(?:es)?\/(\d+)\/(photo|video)\/\d+\/?$/;
  // Photos are hosted under /media/ and avatars under /profile_images/. This is where X keeps its files rather
  // than structure of the page, so photos are counted this way only when there are no links to them to count
  const PHOTO_IMAGE = 'img[src*="pbs.twimg.com/media/"]';
  // A video or GIF plays in a video element. Until the player is there, X shows a video as an image in a
  // timeline: the name of that image is a convention of X's servers as well, so it is the lesser sign
  const VIDEO = 'video, img[src*="video_thumb"], img[srcset*="video_thumb"]';
  // Anything showing a photo or a video of a quoted post
  const QUOTED_MEDIA = 'video, img[src*="pbs.twimg.com/media/"], img[src*="video_thumb"], img[srcset*="video_thumb"]';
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

  // The post shown in an entry, with the article holding it and the articles quoted in it. Everything the post
  // has itself lies outside the articles nested in the one holding it: a quoted post is an article nested in the
  // post quoting it, and a post may quote one that quotes another. A retweet the other way round wraps its post
  // in an article of its own, below its "reposted" line, so the post of a retweet is looked for one level in
  function getPost(entry) {
    const opened = POST_PATH.exec(location.pathname);
    for (const scope of [entry, ...entry.querySelectorAll('article')]) {
      // The outermost of the nested articles comes first, so a retweet is found before the posts quoted in it
      const nested = Array.from(scope.querySelectorAll('article'));
      const links = getPostLinks(scope).filter((link) => !inside(link, nested));
      if (!links.length) continue;
      // Usually there is the timestamp alone. Should a post link to another post, the one of the page open is
      // the post itself
      const post = links.find((link) => opened && POST_PATH.exec(pathOf(link))[1] === opened[1]) || links[0];
      return { scope, nested, post };
    }
    return null;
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

  // The media of the post itself: how many photos it has and whether it has a video. The links to the media
  // carry the id of the post they belong to, which keeps them apart from the media of the posts quoted in it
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
    return { photos, video: linkedVideo || shown };
  }

  // Several photos or a video: what the media of a post itself needs to be linked to fixupx, x.com shows them
  // only one by one. A single photo is left to x.com, which shows it whole
  const needsFixupx = ({ photos, video }) => photos >= MIN_PHOTOS || video;

  // Whether a post shows a quoted post with a photo or a video: the links to the media of another post, or an
  // image or a player inside the quoted articles on any depth. x.com shows the photo of a quoted post only as a
  // small preview and its video not at all
  function hasQuotedMedia(scope, nested, post) {
    const id = POST_PATH.exec(pathOf(post))[1];
    const linked = Array.from(scope.querySelectorAll('a[href]')).some((link) => {
      const match = MEDIA_PATH.exec(pathOf(link));
      return match && match[1] !== id;
    });
    return linked || nested.some((article) =>
      Array.from(article.querySelectorAll(QUOTED_MEDIA)).some((media) => !isAvatar(media)));
  }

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

  // Links the post of an entry to fixupx when it has several photos or a video of its own, or shows a quoted
  // post with a photo or a video, which fixupx shows on the address of the post quoting it. A post with a single
  // photo, or none, and nothing quoted is left to x.com. A retweet is judged as the post retweeted
  function process(entry) {
    // Not rendered far enough to tell the post from the posts quoted in it
    const found = getPost(entry);
    if (!found) return;
    const { scope, nested, post } = found;

    // Only photos have links to them, the image a video is shown through has none
    if (needsFixupx(getMedia(scope, nested, post)) || hasQuotedMedia(scope, nested, post)) {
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
