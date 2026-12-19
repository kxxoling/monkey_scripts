// ==UserScript==
// @name         Copy Clean URL
// @namespace    windrunner.me
// @version      0.3.0
// @description  Cmd+Shift+C to copy clean URL for Bilibili, Taobao, Tmall, JD. Also strips tracking params from every Bilibili link in the page
// @author       Kane Blueriver
// @match        *://*/*
// @grant        GM_setClipboard
// @grant        GM_addStyle
// ==/UserScript==

(function() {
    'use strict';
    // Toast logic
    function showToast(message) {
        let toast = document.createElement('div');
        toast.textContent = message;
        Object.assign(toast.style, {
            position: 'fixed',
            bottom: '20px',
            right: '20px',
            padding: '10px 20px',
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            color: 'white',
            borderRadius: '5px',
            zIndex: '99999',
            fontFamily: 'sans-serif',
            fontSize: '14px',
            pointerEvents: 'none',
            transition: 'opacity 0.5s',
            opacity: '1'
        });
        document.body.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 500);
        }, 2000);
    }
    function copyToClipboard(text) {
        if (typeof GM_setClipboard !== 'undefined') {
            GM_setClipboard(text, 'text');
            showToast(`Copied: ${text}`);
        } else {
            navigator.clipboard.writeText(text).then(() => {
                showToast(`Copied: ${text}`);
            }).catch(err => {
                showToast('Failed to copy');
                console.error('Failed to copy: ', err);
            });
        }
    }
    const isHost = (url, domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`);
    function cleanUrl(rawUrl) {
        const url = new URL(rawUrl);
        const hostname = url.hostname;
        // Bilibili
        if (isHost(url, 'bilibili.com')) {
            // Case 1: bvid in the path. Standard /video/BV..., or a list player:
            //   /medialist/play/watchlater/BV... (稍后再看), /medialist/play/<list id>/BV... (收藏夹/合集)
            const bvMatch = url.pathname.match(/\/(?:video|medialist\/play\/(?:watchlater|\d+))\/(BV[0-9A-Za-z]+|av\d+)/);
            if (bvMatch) {
                return `https://www.bilibili.com/video/${bvMatch[1]}`;
            }
            // Case 2: List page with bvid param
            const bvid = url.searchParams.get('bvid');
            if (bvid) {
                return `https://www.bilibili.com/video/${bvid}`;
            }
            // Case 3: Bangumi (番剧/国创), e.g. /bangumi/play/ep426074?spm_id_from=...
            const pgcMatch = url.pathname.match(/\/bangumi\/play\/((?:ep|ss)\d+)/);
            if (pgcMatch) {
                return `https://www.bilibili.com/bangumi/play/${pgcMatch[1]}`;
            }
            // Case 4: Dynamic detail, e.g. t.bilibili.com/741359479772393517?spm_id_from=...
            const dynamicMatch = hostname === 't.bilibili.com' && url.pathname.match(/^\/(\d+)\/?$/);
            if (dynamicMatch) {
                return `https://t.bilibili.com/${dynamicMatch[1]}`;
            }
            // Case 5: anything else (search, live, space, …): drop the tracking params, keep the rest
            return stripBiliTracking(rawUrl) || rawUrl;
        }
        // Taobao
        if (hostname.includes('taobao.com')) {
            const id = url.searchParams.get('id');
            if (id) {
                return `https://item.taobao.com/item.htm?id=${id}`;
            }
        }
        // Tmall
        if (hostname.includes('tmall.com')) {
            const id = url.searchParams.get('id');
            if (id) {
                return `https://detail.tmall.com/item.htm?id=${id}`;
            }
        }
        // JD
        if (hostname.includes('jd.com')) {
            // Usually item.jd.com/123456.html
            // Just strip all params
            if (url.pathname.match(/\.html$/)) {
                return `${url.origin}${url.pathname}`;
            }
        }
        // Default or Fallback: Cleaned URL without current params if we customized,
        // but for generic sites we probably just want the full href?
        // User request: "copy website url" generally implies the full URL,
        // but user specifically requested cleaning for the above sites.
        // For others, let's keep it simple and just do href.
        return rawUrl;
    }
    // Bilibili tags links all over the site with tracking params: ?spm_id_from=… and ?trackid=… on video
    // cards, ?hotRank=…&live_from=…&session_id=… on live cards, ?from_source=… on search / space cards;
    // the top-bar 动态 / 历史 dropdowns get theirs rendered on demand. The browser's own "Copy Link
    // Address" hands out whatever the href says, so strip them from every link as it shows up in the DOM.
    const BILI_TRACKING_PARAM = /^(?:spm|from_|share_)|^(?:from|trackid|track_id|live_from|hotRank|session_id|visit_id|launch_id|seid|vd_source|msource|csource|query_from|search_id|search_query|bsource|unique_k|bbid)$/;
    function isBiliTrackingParam(part) {
        const eq = part.indexOf('=');
        const name = eq === -1 ? part : part.slice(0, eq);
        // p=1 is the first part of a multi-part video, i.e. the default.
        return BILI_TRACKING_PARAM.test(name) || (name === 'p' && part === 'p=1');
    }
    // Drops the tracking params from the query. Path, the other params and #hash stay exactly as written.
    // Returns null when there is nothing to strip.
    function stripBiliTracking(rawUrl) {
        let url;
        try {
            url = new URL(rawUrl, location.href);
        } catch (e) {
            return null;
        }
        // API endpoints carry a real payload in the query, never touch those.
        if (!/^https?:$/.test(url.protocol) || !isHost(url, 'bilibili.com') || /\/(api|x)\//.test(url.pathname)) {
            return null;
        }
        const hashAt = rawUrl.indexOf('#');
        const queryAt = rawUrl.indexOf('?');
        if (queryAt === -1 || (hashAt !== -1 && hashAt < queryAt)) {
            return null;
        }
        const queryEnd = hashAt === -1 ? rawUrl.length : hashAt;
        const kept = rawUrl.slice(queryAt + 1, queryEnd).split('&').filter(part => part && !isBiliTrackingParam(part));
        const clean = rawUrl.slice(0, queryAt) + (kept.length ? `?${kept.join('&')}` : '') + rawUrl.slice(queryEnd);
        return clean === rawUrl ? null : clean;
    }
    function cleanLinkHrefs(root) {
        const anchors = root.matches('a[href]') ? [root] : root.querySelectorAll('a[href]');
        for (const a of anchors) {
            const clean = stripBiliTracking(a.getAttribute('href'));
            if (clean) {
                a.setAttribute('href', clean);
            }
        }
    }
    function watchBiliLinks() {
        // Setting href fires the observer again; the second pass finds a clean href and stops there.
        new MutationObserver(records => {
            const roots = new Set();
            for (const r of records) {
                if (r.type === 'attributes') {
                    roots.add(r.target);
                } else {
                    for (const n of r.addedNodes) {
                        if (n.nodeType === 1) {
                            roots.add(n);
                        }
                    }
                }
            }
            roots.forEach(cleanLinkHrefs);
        }).observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['href']
        });
        cleanLinkHrefs(document.documentElement);
    }
    document.addEventListener('keydown', function(e) {
        // Cmd+Shift+C (Mac) or Ctrl+Shift+C (Windows/Linux)
        // e.metaKey is Cmd, e.ctrlKey is Ctrl
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.code === 'KeyC')) {
            e.preventDefault();
            copyToClipboard(cleanUrl(window.location.href));
        }
    });
    if (isHost(location, 'bilibili.com')) {
        watchBiliLinks();
    }
})();
