// ==UserScript==
// @name         Jellyfin Video Snapshot
// @namespace    https://windrunner.me/
// @version      0.4.0
// @description  Jellyfin Video Snapshot
// @author       Kane Blueriver
// @match        https://*/*
// @match        http://*/*
// @icon         https://www.google.com/s2/favicons?domain=jellyfin.org
// ==/UserScript==

(function() {
    'use strict';

    const BTN_CLASS = 'jf-screenshot-btn';

    function createCameraIcon() {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('height', '24px');
        svg.setAttribute('version', '1.1');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '24px');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M14.12,4l1.83,2H20v12H4V6h4.05l1.83-2H14.12 M15,2H9L7.17,4H4C2.9,4,2,4.9,2,6v12c0,1.1,0.9,2,2,2h16c1.1,0,2-0.9,2-2V6c0-1.1-0.9-2-2-2h-3.17L15,2L15,2z M12,9c1.65,0,3,1.35,3,3s-1.35,3-3,3s-3-1.35-3-3S10.35,9,12,9 M12,7c-2.76,0-5,2.24-5,5s2.24,5,5,5s5-2.24,5-5S14.76,7,12,7L12,7z');
        path.setAttribute('fill', 'currentColor');
        svg.appendChild(path);
        return svg;
    }

    function notify(text, timeout = 3000) {
        console.log('[jellyfin-snapshot]', text);
        // Prefer the player OSD so the message stays visible in fullscreen.
        const host = getActiveOsd() || document.body;
        if (!host) return;
        const toast = document.createElement('div');
        toast.className = 'jf-snapshot-toast';
        toast.textContent = text;
        toast.style.cssText = 'position:fixed;left:50%;top:12%;transform:translateX(-50%);padding:0.6em 1.2em;border-radius:0.4em;background:rgba(0,0,0,0.85);color:#fff;font-size:1.1em;z-index:99999;pointer-events:none;white-space:nowrap';
        host.appendChild(toast);
        setTimeout(() => toast.remove(), timeout);
    }

    function getVideo() {
        const videos = Array.from(document.querySelectorAll('video'));
        return videos.find(video => video.classList.contains('htmlvideoplayer'))
            || videos.find(video => video.videoWidth > 0)
            || null;
    }

    function getFilename() {
        // Allow Chinese characters, word characters, spaces, and hyphens
        const title = document.title.replace(/[^\u4e00-\u9fa5\w\s-]/gi, '_').trim() || 'jellyfin_screenshot';
        return `${title}.png`;
    }

    function toBlob(canvas) {
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error('PNG encoding failed'));
                }
            }, 'image/png');
        });
    }

    function isAllBlack(source) {
        // Read one shrunken copy instead of thousands of single pixels from the GPU.
        const sample = document.createElement('canvas');
        sample.width = 64;
        sample.height = 36;
        const ctx = sample.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(source, 0, 0, sample.width, sample.height);
        const data = ctx.getImageData(0, 0, sample.width, sample.height).data;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] || data[i + 1] || data[i + 2]) return false;
        }
        return true;
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', filename);
        document.body.appendChild(link);
        link.click();
        link.remove();
        // Keep the URL alive long enough for slow downloads to pick it up.
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    function hasDecodableFrame(video) {
        return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
    }

    function waitForFrame(video, timeout = 5000) {
        return new Promise((resolve) => {
            if (hasDecodableFrame(video)) return resolve(true);
            const timer = setTimeout(done, timeout);
            function done() {
                clearTimeout(timer);
                video.removeEventListener('loadeddata', done);
                video.removeEventListener('playing', done);
                resolve(hasDecodableFrame(video));
            }
            video.addEventListener('loadeddata', done);
            video.addEventListener('playing', done);
        });
    }

    async function captureVideo(video) {
        if (!hasDecodableFrame(video) && !await waitForFrame(video)) {
            notify('Screenshot failed: video has no decodable frame yet');
            return;
        }

        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

        let blob;
        try {
            blob = await toBlob(canvas);
        } catch (e) {
            // Typically a tainted canvas: the video is cross-origin without CORS.
            notify(`Screenshot failed: ${e.message || e}`, 5000);
            return;
        }

        downloadBlob(blob, getFilename());

        if (isAllBlack(canvas)) {
            notify('Snapshot saved, but the frame is completely black (HDR or protected video cannot be captured)', 5000);
        }
    }

    function capture() {
        const video = getVideo();
        if (video) {
            captureVideo(video);
        } else {
            notify('No video element found to capture');
        }
    }

    // Jellyfin caches up to three page views in the DOM, so several #videoOsdPage
    // elements can exist at once. Only the one that is not hidden is the live OSD.
    function getOsdCandidates() {
        const pages = Array.from(document.querySelectorAll('#videoOsdPage'));
        if (pages.length) return pages;
        // Fallback in case the page id goes away: the page holding the OSD bottom bar.
        return Array.from(document.querySelectorAll('.videoOsdBottom')).map(bar => bar.parentElement);
    }

    function getActiveOsd() {
        const visible = getOsdCandidates().filter(osd => !osd.classList.contains('hide'));
        // During a page swap both the old and the new page can be unhidden for a
        // moment; the new one is always the last one in document order.
        return visible.length ? visible[visible.length - 1] : null;
    }

    function addControl(osd) {
        if (osd.querySelector(`.${BTN_CLASS}`)) return;

        const fullscreenBtn = osd.querySelector('.btnFullscreen, button[data-action="toggleFullscreen"], button[title*="ullscreen" i]');
        const container = fullscreenBtn ? fullscreenBtn.parentNode : osd.querySelector('.osdControls .buttons');
        if (!container) return;

        const captureBtn = document.createElement('button');
        captureBtn.setAttribute('is', 'paper-icon-button-light');

        // Reuse the neighbouring button's classes so the new button matches the skin.
        let baseClass = (fullscreenBtn ? fullscreenBtn.className : 'autoSize')
            .replace(/\b(btnFullscreen|hide|show-focus)\b/g, '')
            .trim();
        if (!baseClass.includes('paper-icon-button-light')) {
            baseClass += ' paper-icon-button-light autoSize';
        }
        captureBtn.className = `${BTN_CLASS} ${baseClass}`;
        captureBtn.setAttribute('title', 'Screenshot (F8/Shift+S)');

        const iconSpan = document.createElement('span');
        iconSpan.className = 'xlargePaperIconButton material-icons';
        iconSpan.setAttribute('aria-hidden', 'true');

        const svg = createCameraIcon();
        svg.style.width = '100%';
        svg.style.height = '100%';
        iconSpan.appendChild(svg);

        captureBtn.appendChild(iconSpan);
        captureBtn.onclick = capture;

        container.insertBefore(captureBtn, fullscreenBtn);
    }

    function update() {
        update.scheduled = false;

        const osd = getActiveOsd();
        const hasVideo = !!document.querySelector('video');
        // Buttons outside the live OSD are leftovers of a cached page: drop them so
        // they never block a fresh button from being added to the live OSD.
        document.querySelectorAll(`.${BTN_CLASS}`).forEach((btn) => {
            if (!hasVideo || !osd || !osd.contains(btn)) btn.remove();
        });

        if (hasVideo && osd) addControl(osd);
    }

    function scheduleUpdate() {
        if (update.scheduled) return;
        update.scheduled = true;
        // Coalesce bursts of DOM changes into a single check.
        setTimeout(update, 50);
    }

    function init() {
        // Observe body for video element additions/removals to dynamically show/hide button
        const observer = new MutationObserver(scheduleUpdate);
        observer.observe(document.body, { childList: true, subtree: true });

        update();

        const keyF8 = 119;
        document.addEventListener('keydown', (event) => {
            if (event.repeat) return;
            const target = event.target;
            if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
            if (event.keyCode === keyF8 || (event.shiftKey && (event.code === 'KeyS' || event.keyCode === 83))) {
                capture();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
