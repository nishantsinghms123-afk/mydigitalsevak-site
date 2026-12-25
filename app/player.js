/* player.js — the one video player (23 Dec 2026): post preview in the dashboard, client portal, approval page.
 *
 *   AMS_PLAYER.skin(root, video, { fit, poster, label })   our own controls over a <video> that sits directly in `root`
 *        fit 'float' = the video stands free, sized to its own shape, never cropped (dashboard viewer)
 *        fit 'fill'  = the video keeps the size its page gives it (portal, approval page)
 *        → { destroy, key(event) }
 *   AMS_PLAYER.component({ h, useState, useEffect, useRef })   React: <Video drive copies poster title fit autoPlay onMissing/>
 *        Plays our own copies (content.video_copies, migration 288): 720p, or 1080p on a fast connection, back to
 *        720p when it has to wait. Renders `children` when there is no copy (or its file is gone).
 *
 * No framework inside skin(): the approval page (post-review) loads this same file. Without it that page keeps the
 * browser's own controls.
 */
(function () {
  if (window.AMS_PLAYER) return;
  const svg = (d, s) => '<svg viewBox="0 0 24 24" width="' + (s || 22) + '" height="' + (s || 22) + '" aria-hidden="true" focusable="false">' + d + '</svg>';
  const line = (d) => '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</g>';
  const ten = '<text x="12" y="15.6" text-anchor="middle" font-size="7.4" font-weight="700" fill="currentColor" font-family="-apple-system,Inter,system-ui,sans-serif">10</text>';
  const I = {
    play: '<path fill="currentColor" d="M7.2 4.3c0-1 1.1-1.6 2-1.1l11 6.9c.8.5.8 1.7 0 2.2l-11 6.9c-.9.5-2-.1-2-1.1z" transform="translate(-.6 .8)"/>',
    pause: '<rect x="5.6" y="4" width="4.4" height="16" rx="1.5" fill="currentColor"/><rect x="14" y="4" width="4.4" height="16" rx="1.5" fill="currentColor"/>',
    back: line('<path d="M12 3.6a8.9 8.9 0 1 1-8.2 5.5"/><path d="M12.4 1 9.4 3.7l3 2.7"/>') + ten,
    fwd: line('<path d="M12 3.6a8.9 8.9 0 1 0 8.2 5.5"/><path d="m11.6 1 3 2.7-3 2.7"/>') + ten,
    sound: '<path fill="currentColor" d="M3 9.6v4.8c0 .6.4 1 1 1h3l4 3.5c.6.5 1.5.1 1.5-.7V5.8c0-.8-.9-1.2-1.5-.7L7 8.6H4c-.6 0-1 .4-1 1z"/>' + line('<path d="M15.6 9.2a4 4 0 0 1 0 5.6"/><path d="M18.3 6.6a7.6 7.6 0 0 1 0 10.8"/>'),
    muted: '<path fill="currentColor" d="M3 9.6v4.8c0 .6.4 1 1 1h3l4 3.5c.6.5 1.5.1 1.5-.7V5.8c0-.8-.9-1.2-1.5-.7L7 8.6H4c-.6 0-1 .4-1 1z"/>' + line('<path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/>'),
    full: line('<path d="M14 4h6v6"/><path d="M10 20H4v-6"/><path d="m20 4-6.5 6.5"/><path d="m4 20 6.5-6.5"/>'),
    small: line('<path d="M20 10h-6V4"/><path d="M4 14h6v6"/><path d="m14 10 6.5-6.5"/><path d="m10 14-6.5 6.5"/>'),
  };
  const CSS = `
.amp{position:relative;overflow:hidden;isolation:isolate}
.amp.float{overflow:visible;width:100%;height:100%}
.amp-amb{position:absolute;inset:-12%;z-index:-1;background-position:center;background-size:cover;filter:blur(38px) brightness(.5) saturate(1.3);pointer-events:none}
.amp.float .amp-amb{display:none}
.amp>video{outline:none}
.amp.float>video{position:absolute;object-fit:contain;border-radius:20px;background:#000;box-shadow:0 0 0 .5px rgba(255,255,255,.16),0 24px 70px rgba(0,0,0,.55)}
.amp-ui{position:absolute;z-index:2;overflow:hidden;color:#fff;font:500 13px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,"Segoe UI",system-ui,sans-serif;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.amp.float .amp-ui{border-radius:20px}
.amp-ui *{box-sizing:border-box}
.amp-shade{position:absolute;left:0;right:0;bottom:0;height:150px;max-height:45%;background:linear-gradient(to top,rgba(0,0,0,.55),rgba(0,0,0,0));pointer-events:none}
.amp-shade,.amp-mid,.amp-bar{transition:opacity .28s ease,transform .28s cubic-bezier(.2,.8,.2,1)}
.amp-ui button{appearance:none;-webkit-appearance:none;margin:0;border:0;padding:0;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;flex:none;color:#fff;background:none;font:inherit;cursor:pointer;transition:transform .16s ease,background-color .16s ease}
.amp-ui button:active{transform:scale(.9)}
.amp-ui button:focus-visible,.amp-track:focus-visible{outline:2px solid #fff;outline-offset:2px}
.amp-ui svg{display:block;flex:none}
.amp-glass{background:rgba(28,28,32,.44);-webkit-backdrop-filter:blur(22px) saturate(1.7);backdrop-filter:blur(22px) saturate(1.7);box-shadow:inset 0 0 0 .5px rgba(255,255,255,.2)}
.amp-mid{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:clamp(14px,8%,34px);pointer-events:none}
.amp-mid button{pointer-events:auto;border-radius:50%;width:48px;height:48px}
.amp-mid .amp-play{width:70px;height:70px}
.amp-mid button:hover{background-color:rgba(60,60,66,.6)}
.amp-bar{position:absolute;left:10px;right:10px;bottom:10px;display:flex;align-items:center;gap:2px;height:46px;padding:0 5px 0 14px;border-radius:23px}
.amp-bar button{width:36px;height:44px;border-radius:18px}
.amp-t{flex:none;min-width:30px;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:.01em}
.amp-t.r{text-align:right;opacity:.75}
.amp-track{position:relative;flex:1;min-width:36px;height:44px;margin:0 9px;cursor:pointer;touch-action:none;border-radius:8px}
.amp-rail{position:absolute;left:0;right:0;top:50%;height:5px;margin-top:-2.5px;border-radius:5px;overflow:hidden;background:rgba(255,255,255,.26);transition:height .18s ease,margin .18s ease}
.amp-rail i{position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(255,255,255,.28)}
.amp-rail i+i{background:#fff}
.amp-ui.drag .amp-rail,.amp-track:hover .amp-rail{height:9px;margin-top:-4.5px}
.amp-ui.narrow .amp-t.r,.amp-ui.tiny .amp-t{display:none}
.amp-spin{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px;border-radius:50%;border:3px solid rgba(255,255,255,.25);border-top-color:#fff;opacity:0;pointer-events:none}
.amp-ui.wait .amp-spin{opacity:1;animation:amp-r .8s linear infinite}
.amp-ui.wait .amp-play{visibility:hidden}
.amp-ui.off{cursor:none}
.amp-ui.off .amp-shade,.amp-ui.off .amp-mid,.amp-ui.off .amp-bar{opacity:0}
.amp-ui.off .amp-mid button,.amp-ui.off .amp-bar{pointer-events:none}
.amp-ui.off .amp-bar{transform:translateY(8px)}
.amp-ui.new .amp-bar,.amp-ui.new .amp-side,.amp-ui.drag .amp-mid{opacity:0;pointer-events:none}
.amp:fullscreen{background:#000;width:100vw;height:100vh;border-radius:0}
.amp:fullscreen>video{position:absolute!important;border-radius:0;box-shadow:none;max-height:none!important}
.amp:fullscreen .amp-ui{border-radius:0}
@keyframes amp-r{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.amp-shade,.amp-mid,.amp-bar,.amp-ui button,.amp-rail{transition:none}.amp-ui.wait .amp-spin{animation-duration:2.4s}}
`;
  function css() {
    if (document.getElementById('amp-css')) return;
    const s = document.createElement('style'); s.id = 'amp-css'; s.textContent = CSS; document.head.appendChild(s);
  }
  const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0'); };

  function skin(root, v, o) {
    o = o || {};
    if (root.__amp) root.__amp.destroy();
    css();
    const float = o.fit === 'float';
    const off = [], on = (t, e, f, x) => { t.addEventListener(e, f, x); off.push(() => t.removeEventListener(e, f, x)); };
    const hadControls = v.hasAttribute('controls'), style = v.getAttribute('style');
    v.controls = false; v.removeAttribute('controls');
    root.classList.add('amp'); if (float) root.classList.add('float');
    const amb = document.createElement('div'); amb.className = 'amp-amb';
    if (o.poster) amb.style.backgroundImage = 'url("' + String(o.poster).replace(/["\\\n]/g, '') + '")';
    const ui = document.createElement('div'); ui.className = 'amp-ui new';
    ui.setAttribute('role', 'group'); ui.setAttribute('aria-label', o.label || 'Video');
    ui.innerHTML = '<div class="amp-shade"></div><div class="amp-spin"></div>'
      + '<div class="amp-mid"><button type="button" class="amp-glass amp-side" data-a="back" aria-label="Back 10 seconds">' + svg(I.back, 26) + '</button>'
      + '<button type="button" class="amp-glass amp-play" data-a="play" aria-label="Play">' + svg(I.play, 32) + '</button>'
      + '<button type="button" class="amp-glass amp-side" data-a="fwd" aria-label="Forward 10 seconds">' + svg(I.fwd, 26) + '</button></div>'
      + '<div class="amp-bar amp-glass"><span class="amp-t">0:00</span>'
      + '<div class="amp-track" role="slider" tabindex="0" aria-label="Position" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><div class="amp-rail"><i></i><i></i></div></div>'
      + '<span class="amp-t r"></span>'
      + '<button type="button" data-a="mute" aria-label="Mute">' + svg(I.sound, 21) + '</button>'
      + '<button type="button" data-a="full" aria-label="Full screen">' + svg(I.full, 19) + '</button></div>';
    root.appendChild(amb); root.appendChild(ui);
    const q = (s) => ui.querySelector(s), times = ui.querySelectorAll('.amp-t'), bars = ui.querySelectorAll('.amp-rail i');
    const track = q('.amp-track'), bPlay = q('.amp-play'), bMute = q('[data-a=mute]'), bFull = q('[data-a=full]');
    const isFull = () => (document.fullscreenElement || document.webkitFullscreenElement) === root;
    let hideT = null, waitT = null, drag = false, wasOn = false, touch = false;

    // The controls sit on the picture itself, also when the page leaves room beside it.
    function layout() {
      const W = root.clientWidth, H = root.clientHeight; if (!W || !H) return;
      const free = float || isFull();
      const bw = free ? W : v.offsetWidth, bh = free ? H : v.offsetHeight, x0 = free ? 0 : v.offsetLeft, y0 = free ? 0 : v.offsetTop;
      const a = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : (o.ratio || 9 / 16);
      const w = Math.min(bw, bh * a), hh = w / a, x = x0 + (bw - w) / 2, y = y0 + (bh - hh) / 2;
      const put = (el) => { el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.width = w + 'px'; el.style.height = hh + 'px'; };
      put(ui); if (free) put(v);
      ui.classList.toggle('narrow', w < 330); ui.classList.toggle('tiny', w < 230);
    }
    function show(stay) {
      ui.classList.remove('off'); clearTimeout(hideT);
      if (!stay && !v.paused && !drag) hideT = setTimeout(() => { if (!v.paused && !drag && !ui.contains(kb())) ui.classList.add('off'); }, 2600);
    }
    // a control reached with the keyboard keeps the controls on screen
    const kb = () => { const a = document.activeElement; try { return a && a !== document.body && ui.contains(a) && a.matches(':focus-visible') ? a : null; } catch (_) { return null; } };
    function paint() {
      const d = isFinite(v.duration) ? v.duration : 0, t = v.currentTime || 0, p = d ? Math.min(100, t / d * 100) : 0;
      times[0].textContent = clock(t); times[1].textContent = d ? '-' + clock(d - t) : '';
      bars[1].style.width = p + '%';
      let b = 0; try { for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + 0.3) b = Math.max(b, v.buffered.end(i)); } catch (_) { }
      bars[0].style.width = d ? Math.min(100, b / d * 100) + '%' : '0';
      track.setAttribute('aria-valuemax', String(Math.round(d))); track.setAttribute('aria-valuenow', String(Math.round(t)));
      track.setAttribute('aria-valuetext', clock(t) + ' of ' + clock(d));
    }
    function state() {
      const p = v.paused; bPlay.innerHTML = svg(p ? I.play : I.pause, p ? 32 : 30); bPlay.setAttribute('aria-label', p ? 'Play' : 'Pause');
      bMute.innerHTML = svg(v.muted ? I.muted : I.sound, 21); bMute.setAttribute('aria-label', v.muted ? 'Turn sound on' : 'Mute');
      show(p);
    }
    const busy = (yes) => { clearTimeout(waitT); if (yes) waitT = setTimeout(() => ui.classList.add('wait'), 250); else ui.classList.remove('wait'); };
    const toggle = () => { if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => { busy(false); state(); }); } else v.pause(); };
    const seek = (t) => { const d = isFinite(v.duration) ? v.duration : 0; if (!d) return; v.currentTime = Math.max(0, Math.min(d - 0.05, t)); paint(); show(); };
    function full() {
      if (isFull()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      const f = root.requestFullscreen || root.webkitRequestFullscreen;
      if (f) { const p = f.call(root); if (p && p.catch) p.catch(() => { }); }
      else if (v.webkitEnterFullscreen) { try { v.webkitEnterFullscreen(); } catch (_) { } }      // iPhone: its own player
    }
    const act = { play: toggle, back: () => seek(v.currentTime - 10), fwd: () => seek(v.currentTime + 10), mute: () => { v.muted = !v.muted; }, full };

    on(ui, 'pointerdown', (e) => { touch = e.pointerType !== 'mouse'; });
    on(ui, 'pointermove', (e) => { if (e.pointerType === 'mouse') show(); });
    on(ui, 'pointerleave', (e) => { if (e.pointerType === 'mouse' && !v.paused && !drag) ui.classList.add('off'); });
    on(ui, 'click', (e) => {
      const b = e.target.closest('button');
      if (b) { act[b.dataset.a](); show(v.paused); return; }
      if (e.target.closest('.amp-bar')) return;
      if (ui.classList.contains('new') || !touch) { toggle(); return; }
      if (ui.classList.contains('off')) show(); else if (!v.paused) { clearTimeout(hideT); ui.classList.add('off'); }
    });
    const at = (e) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (v.duration || 0); };
    on(track, 'pointerdown', (e) => {
      if (!isFinite(v.duration) || (e.pointerType === 'mouse' && e.button)) return;
      drag = true; wasOn = !v.paused; v.pause(); ui.classList.add('drag');
      try { track.setPointerCapture(e.pointerId); } catch (_) { }
      seek(at(e));
    });
    on(track, 'pointermove', (e) => { if (drag) seek(at(e)); });
    const drop = () => { if (!drag) return; drag = false; ui.classList.remove('drag'); if (wasOn) toggle(); show(v.paused); };
    on(track, 'pointerup', drop); on(track, 'pointercancel', drop);
    function key(e) {
      const k = e.key, inBtn = e.target && e.target.closest && e.target.closest('button,a');
      if ((k === ' ' && !inBtn) || k === 'k') toggle();
      else if (k === 'ArrowLeft') seek(v.currentTime - 5);
      else if (k === 'ArrowRight') seek(v.currentTime + 5);
      else if (k === 'm') v.muted = !v.muted;
      else if (k === 'f') full();
      else return false;
      e.preventDefault(); return true;
    }
    on(ui, 'keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey) return; if (key(e)) e.stopPropagation(); });
    on(ui, 'focusin', () => show());

    ['timeupdate', 'progress', 'seeked', 'durationchange'].forEach(n => on(v, n, paint));
    ['play', 'pause', 'volumechange', 'ended'].forEach(n => on(v, n, state));
    on(v, 'playing', () => { ui.classList.remove('new'); busy(false); show(); });
    on(v, 'waiting', () => busy(true)); on(v, 'canplay', () => busy(false)); on(v, 'pause', () => busy(false)); on(v, 'error', () => busy(false));
    on(v, 'loadedmetadata', () => { layout(); paint(); });
    const fs = () => { const f = isFull(); if (!f && !float) ['left', 'top', 'width', 'height'].forEach(p => { v.style[p] = ''; }); bFull.innerHTML = svg(f ? I.small : I.full, 19); bFull.setAttribute('aria-label', f ? 'Leave full screen' : 'Full screen'); layout(); };
    on(document, 'fullscreenchange', fs); on(document, 'webkitfullscreenchange', fs);
    const ro = window.ResizeObserver ? new ResizeObserver(layout) : null;
    if (ro) { ro.observe(root); if (!float) ro.observe(v); } else on(window, 'resize', layout);
    layout(); paint(); state();
    if (!v.paused) ui.classList.remove('new');

    const api = {
      key,
      destroy() {
        clearTimeout(hideT); clearTimeout(waitT); off.forEach(f => f()); if (ro) ro.disconnect();
        ui.remove(); amb.remove(); root.classList.remove('amp', 'float'); delete root.__amp;
        if (hadControls) v.controls = true;
        if (style === null) v.removeAttribute('style'); else v.setAttribute('style', style);
      },
    };
    root.__amp = api;
    return api;
  }

  const fileId = (u) => { const m = /\/file\/d\/([A-Za-z0-9_-]+)/.exec(String(u || '')); return m ? m[1] : ''; };
  const netFast = () => { const n = navigator.connection || {}; return !n.saveData && (n.downlink ? n.downlink >= 6 && n.effectiveType === '4g' : !(navigator.maxTouchPoints > 0)); };

  let Comp = null;
  function component({ h, useState, useEffect, useRef }) {
    if (Comp) return Comp;
    Comp = function AmsVideo({ drive, copies, poster, title, fit, autoPlay, onMissing, children }) {
      const c = (copies && copies[fileId(drive)]) || {};
      const [bad, setBad] = useState({});
      const [slow, setSlow] = useState(false);
      const root = useRef(null), ref = useRef(null), keep = useRef(null), timer = useRef(null), cur = useRef(null);
      const sd = c.sd && !bad[c.sd] ? c.sd : null, hd = c.hd && !bad[c.hd] ? c.hd : null;
      // a copy that lands while another one is on screen never interrupts it
      if (!cur.current || bad[cur.current] || (slow && sd) || (cur.current !== c.sd && cur.current !== c.hd)) cur.current = (!slow && netFast() && hd) || sd || hd;
      const src = cur.current, pic = poster ? String(poster).split('#')[0] : '';
      useEffect(() => {
        if (!src || !root.current || !ref.current) return undefined;
        const a = skin(root.current, ref.current, { fit, poster: pic, label: title });
        return () => a.destroy();
      }, [!src, fit, pic]);
      useEffect(() => { if (!src && onMissing) onMissing(); }, [!src, drive]);
      useEffect(() => () => clearTimeout(timer.current), []);
      useEffect(() => {
        const v = ref.current, k = keep.current;
        if (!v) return;
        keep.current = null;
        if (k) v.addEventListener('loadedmetadata', () => { try { v.currentTime = k.at; } catch (_) { } if (k.on) v.play().catch(() => { }); }, { once: true });
        else if (autoPlay) v.play().catch(() => { });
      }, [src]);
      if (!src) return children || null;
      const hold = () => { const v = ref.current; if (v && v.currentTime > 0) keep.current = { at: v.currentTime, on: !v.paused }; };
      return h`<div ref=${root} class="amp-root" style=${{ position: 'absolute', inset: 0 }}><video ref=${ref} src=${src} poster=${pic || undefined} playsInline preload=${(navigator.connection || {}).saveData ? 'metadata' : 'auto'}
        style=${fit === 'float' ? null : { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} aria-label=${title}
        onError=${() => { hold(); setBad(b => ({ ...b, [src]: true })); }}
        onPlaying=${() => clearTimeout(timer.current)}
        onWaiting=${() => { clearTimeout(timer.current); if (src === c.hd && sd && ref.current && ref.current.currentTime > 0) timer.current = setTimeout(() => { const v = ref.current; if (v && !v.paused && v.readyState < 3) { hold(); setSlow(true); } }, 1500); }}></video></div>`;
    };
    return Comp;
  }

  window.AMS_PLAYER = { skin, component, fileId };
})();
