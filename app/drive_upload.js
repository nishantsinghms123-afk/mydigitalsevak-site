/* ==========================================================================
 * drive_upload.js — "Upload final" on a post (migration 195, Edge Function drive-upload).
 *
 * window.AMS_DRIVE_UPLOAD.buildDriveUpload(deps) → registers into window.AMS_EXT:
 *   postMediaTools    upload   the button under the post's preview in TaskPanel (tasks.js PostThumb)
 *   settingsSections  drive_upload  connect the Google account that owns the brand folders (admin)
 *   taskPanelSections upload_work   "Upload work" on any task linked to a client → brand folder/Tasks (migration 224)
 *
 * The editor never names a file: the server names it from the post (brand + POSTING date) and files it the
 * team's way: a graphic straight in the brand folder, a reel in Reels, a carousel in Carousel/<DD.MM.YY>/
 * with numbered slides. The bytes go from the browser straight to Google (resumable session URLs from the
 * function's `prepare`); `finish` links the post, moves it to In Review and builds the preview.
 *
 * Fails closed and quiet: no migration / not connected → editors see nothing new; an admin sees a hint.
 * ==========================================================================*/
(function () {
  function buildDriveUpload(deps) {
    const d = deps || {};
    const React = d.React, h = d.h;
    const useState = d.useState, useEffect = d.useEffect, useRef = d.useRef, useCallback = d.useCallback;
    const rpcCall = d.rpcCall, SB_URL = d.SB_URL, SB_KEY = d.SB_KEY;
    const getSessionToken = d.getSessionToken || (() => localStorage.getItem('ams_session_token') || '');
    const CLIENT_ID = d.GOOGLE_LOGIN_CLIENT_ID;
    const taskBus = d.taskBus;
    if (!React || !h || !rpcCall || !SB_URL) return {};

    const EXT = (window.AMS_EXT = window.AMS_EXT || {});
    const reg = (key, item) => {
      const k = item.id || item.key;
      EXT[key] = (EXT[key] || []).filter(x => (x.id || x.key) !== k).concat(item);
    };
    const toast = (m) => { if (window.showToast) window.showToast(m); };

    // ---- styles --------------------------------------------------------------
    if (!document.getElementById('ams-drive-upload-styles')) {
      const st = document.createElement('style');
      st.id = 'ams-drive-upload-styles';
      st.textContent = `
      .du-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid var(--cu-bd,#e3e3e8);border-radius:6px;background:var(--cu-bg,#fff);color:var(--cu-t1,#1a1a1f);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
      .du-btn:hover{background:var(--cu-bg3,#f2f2f5)}
      .du-btn:focus-visible{outline:2px solid var(--cu-accent,#ff00ee);outline-offset:2px}
      .du-btn[disabled]{opacity:.55;cursor:default}
      .du-btn.pri{background:var(--cu-accent,#ff00ee);border-color:var(--cu-accent,#ff00ee);color:#fff}
      .du-btn.pri:hover{background:#A8009C;border-color:#A8009C}
      .du-btn.danger{color:#b42318}
      .du-btn.wide{width:100%}
      .du-drop{display:flex;flex-direction:column;gap:6px;min-width:0}
      .du-drop.over .du-btn{border-style:dashed;border-color:var(--cu-accent,#ff00ee);background:rgba(255,0,238,.12)}
      .du-bar{height:6px;border-radius:3px;background:var(--cu-bg3,#ececf0);overflow:hidden}
      .du-bar i{display:block;height:100%;background:var(--cu-accent,#ff00ee);transition:width .2s}
      .du-note{font-size:11.5px;line-height:1.4;color:var(--cu-t3,#8b8b93);overflow-wrap:anywhere}
      .du-note.err{color:#b42318}
      .du-note.ok{color:#067647}
      html.dark .du-note.err{color:#ff8a80}
      html.dark .du-note.ok{color:#75e0a7}
      .du-modal{position:fixed;inset:0;z-index:2147483000;background:rgba(10,10,14,.45);display:flex;align-items:center;justify-content:center;padding:16px}
      .du-card{width:min(640px,100%);max-height:90vh;overflow:auto;background:var(--cu-bg,#fff);color:var(--cu-t1,#1a1a1f);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.25);padding:18px}
      .du-card h3{margin:0 0 4px;font-size:16px}
      .du-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px;margin:14px 0}
      .du-slide{position:relative;border:1px solid var(--cu-bd,#e3e3e8);border-radius:8px;overflow:hidden;background:var(--cu-bg3,#f2f2f5)}
      .du-slide img,.du-slide video{display:block;width:100%;aspect-ratio:4/5;object-fit:cover}
      .du-slide .n{position:absolute;top:6px;left:6px;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:rgba(0,0,0,.65);color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
      .du-slide .ctl{display:flex;justify-content:space-between;padding:4px}
      .du-slide .ctl button{width:30px;height:28px;border:none;border-radius:6px;background:transparent;color:var(--cu-t2,#55555e);cursor:pointer}
      .du-slide .ctl button:hover{background:var(--cu-bg,#fff);color:var(--cu-t1,#1a1a1f)}
      .du-slide .ctl button[disabled]{opacity:.3;cursor:default}
      .du-sort .du-slide{cursor:grab;user-select:none;-webkit-user-select:none}
      .du-sort .du-slide img,.du-sort .du-slide video{pointer-events:none;-webkit-user-drag:none}
      .du-sort .du-slide .grip{position:absolute;top:4px;right:4px;width:32px;height:32px;border-radius:8px;background:rgba(0,0,0,.65);color:#fff;font-size:16px;display:flex;align-items:center;justify-content:center;touch-action:none}
      .du-sort .du-slide.drag{opacity:.35;outline:2px dashed var(--cu-accent,#ff00ee);outline-offset:1px}
      .du-sort.off .du-slide{cursor:default}
      .du-ghost{position:fixed;left:0;top:0;z-index:2147483001;margin:0;pointer-events:none;border-radius:8px;overflow:hidden;background:#f2f2f5;box-shadow:0 14px 34px rgba(0,0,0,.35)}
      .du-ghost img,.du-ghost video{display:block;width:100%;aspect-ratio:4/5;object-fit:cover}
      .du-ghost .ctl,.du-ghost .grip,.du-ghost .n{display:none}
      .du-pic{aspect-ratio:4/5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:8px;text-align:center}
      .du-pic i{font-size:22px;color:var(--cu-t3,#8b8b93)}
      .du-kind{position:absolute;left:6px;bottom:44px;width:24px;height:24px;border-radius:12px;background:rgba(0,0,0,.65);color:#fff;font-size:13px;display:flex;align-items:center;justify-content:center}
      .du-row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
      .du-set{display:flex;flex-direction:column;gap:14px;max-width:760px}
      .du-box{border:1px solid var(--cu-bd,#e3e3e8);border-radius:10px;padding:16px;background:var(--cu-bg,#fff)}
      .du-box h4{margin:0 0 6px;font-size:14px;display:flex;align-items:center;gap:8px}
      .du-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .du-dot{width:9px;height:9px;border-radius:50%;background:#98a2b3;flex-shrink:0}
      .du-dot.on{background:#12b76a}.du-dot.warn{background:#f79009}
      .du-list{margin:10px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
      .du-list li{display:flex;gap:8px;align-items:flex-start;font-size:13px}
      .du-list i{margin-top:2px}
      .du-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
      `;
      document.head.appendChild(st);
    }

    // ---- server --------------------------------------------------------------
    async function edge(action, body) {
      const res = await fetch(SB_URL + '/functions/v1/drive-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + SB_KEY, apikey: SB_KEY, 'x-ams-session': getSessionToken() || '' },
        body: JSON.stringify(Object.assign({ action }, body || {})),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || out.ok === false) throw new Error(out.error || ('The upload service answered ' + res.status + '.'));
      return out;
    }

    // One status for the whole page: the panel and Settings both read it.
    const store = { status: null, inflight: null, subs: new Set() };
    function loadStatus(force) {
      if (store.inflight) return store.inflight;
      if (store.status && !force) return Promise.resolve(store.status);
      // silentAuth: never pop the "signed out" prompt from here. Only a missing migration is remembered;
      // any other failure (not signed in yet, a role without content access, offline) is asked again later.
      store.inflight = rpcCall('drive_upload_status', {}, { silentAuth: true })
        .then(s => s || { connected: false })
        .catch(e => ({ connected: false, transient: true,
          missing: /PGRST202|could not find the function|forbidden/i.test(String((e && (e.message || e.code)) || e)) }))
        .then(s => {
          store.status = s.transient && !s.missing ? null : s;
          store.inflight = null; store.subs.forEach(fn => fn(s)); return s;
        });
      return store.inflight;
    }
    function useStatus() {
      const [s, setS] = useState(store.status);
      useEffect(() => { store.subs.add(setS); loadStatus(false); return () => { store.subs.delete(setS); }; }, []);
      return [s, () => loadStatus(true)];
    }

    // PUT one file to its Google session URL in 8 MB pieces, reporting bytes sent. A dropped connection
    // no longer loses the upload: it waits, asks Google how much arrived (`bytes */total`) and carries on
    // from there. Only after ~5 minutes of failed tries in a row does it give up.
    const CHUNK = 8 * 1024 * 1024;                  // Google wants pieces in multiples of 256 KB
    const MAX_TRIES = 12;
    const cancelErr = () => Object.assign(new Error('Upload cancelled.'), { cancelled: true });
    function sendPiece(url, body, range, type, onLoaded, setXhr) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        setXhr(xhr);
        xhr.open('PUT', url);
        xhr.setRequestHeader('Content-Range', range);
        if (type && body) xhr.setRequestHeader('Content-Type', type);
        if (body && onLoaded) xhr.upload.onprogress = (e) => { onLoaded(e.loaded); };
        xhr.onload = () => resolve({ status: xhr.status, range: xhr.getResponseHeader('Range'), text: xhr.responseText });
        xhr.onerror = () => reject(new Error('dropped'));
        xhr.ontimeout = () => reject(new Error('dropped'));
        xhr.onabort = () => reject(cancelErr());
        xhr.send(body || null);
      });
    }
    // "bytes=0-1234" → 1235: the next byte Google wants.
    const nextFrom = (range, fallback) => { const m = /(\d+)\s*$/.exec(range || ''); return m ? Number(m[1]) + 1 : fallback; };
    function pause(ms, isCancelled) {
      return new Promise((resolve) => {
        const until = Date.now() + ms;
        const tick = () => {
          if (isCancelled()) return resolve();
          // Offline: keep waiting (up to 2 minutes) for the network to come back.
          if (Date.now() >= until && (navigator.onLine !== false || Date.now() >= until + 120000)) return resolve();
          setTimeout(tick, 500);
        };
        tick();
      });
    }
    async function putFile(url, file, onBytes, signal, onState) {
      const total = file.size;
      let offset = 0, fails = 0, cancelled = false, cur = null;
      if (signal) signal.onabort = () => { cancelled = true; if (cur) cur.abort(); };
      const setXhr = (x) => { cur = x; };
      const done = (r) => { try { return JSON.parse(r.text); } catch (_) { throw new Error('Google did not confirm the upload.'); } };
      const fatal = (r) => r && r.status && r.status !== 308 && r.status < 500 && r.status !== 408 && r.status !== 429;
      while (true) {
        if (cancelled) throw cancelErr();
        const end = Math.min(offset + CHUNK, total);
        let r = null;
        try {
          r = await sendPiece(url, file.slice(offset, end), 'bytes ' + offset + '-' + (end - 1) + '/' + total, file.type,
            (n) => onBytes(offset + n), setXhr);
        } catch (e) { if (cancelled || (e && e.cancelled)) throw cancelErr(); }
        if (r && (r.status === 200 || r.status === 201)) return done(r);
        if (r && r.status === 308) {
          offset = nextFrom(r.range, end); fails = 0; onBytes(offset);
          if (onState) onState(null);
          continue;
        }
        if (fatal(r)) throw new Error(r.status === 404 || r.status === 410
          ? 'The upload link from Google expired.' : 'Google stopped the upload (' + r.status + ').');

        // Dropped (or Google busy): wait, then ask Google how much it already has and resume from there.
        while (true) {
          if (++fails > MAX_TRIES) throw new Error('The internet kept dropping, so the upload stopped.');
          if (onState) onState({ retry: fails });
          await pause(Math.min(30000, 1000 * 2 ** Math.min(fails, 5)), () => cancelled);
          if (cancelled) throw cancelErr();
          let s = null;
          try { s = await sendPiece(url, null, 'bytes */' + total, '', null, setXhr); }
          catch (e) { if (cancelled || (e && e.cancelled)) throw cancelErr(); continue; }
          if (s.status === 200 || s.status === 201) { onBytes(total); if (onState) onState(null); return done(s); }
          if (s.status === 308) { offset = nextFrom(s.range, 0); onBytes(offset); if (onState) onState(null); break; }
          if (fatal(s)) throw new Error(s.status === 404 || s.status === 410
            ? 'The upload link from Google expired.' : 'Google stopped the upload (' + s.status + ').');
        }
      }
    }

    const MAX_SLIDES = 20;                          // Instagram's carousel limit (was 10)
    const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const mb = (n) => n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(1) + ' GB' : Math.max(0.1, n / 1024 ** 2).toFixed(1) + ' MB';
    const ACCEPT = { reel: 'video/*,.mp4,.mov', carousel: 'image/jpeg,image/png,image/webp,video/*,.mp4,.mov', creative: 'image/jpeg,image/png,image/webp', story: 'image/jpeg,image/png,image/webp,video/*,.mp4,.mov' };

    // ---- carousel order --------------------------------------------------------
    // The slides as a grid that is sorted by dragging: a mouse takes a slide anywhere on its picture, a finger by the
    // grip in its corner (the rest of the picture still scrolls the window). The arrows do the same from the keyboard.
    // items: [{ key, name }] · picture(item, i) → what the slide shows · onRemove(i) optional
    // onMove(key, to): by key, not by place, because two pointer moves can come before the next render
    function SortGrid({ items, picture, onMove, onRemove, disabled }) {
      const [drag, setDrag] = useState(null);         // key of the slide being dragged
      const live = useRef(null); live.current = { items, onMove };
      const stop = useRef(null);
      const [said, setSaid] = useState('');           // read out after a move
      useEffect(() => () => { if (stop.current) stop.current(); }, []);
      const step = (i, by) => {
        const j = i + by;
        if (disabled || j < 0 || j >= items.length) return;
        onMove(items[i].key, j); setSaid('Slide ' + (i + 1) + ' is now slide ' + (j + 1));
      };
      const start = (e, key) => {
        const onGrip = !!e.target.closest('.grip');
        if (disabled || stop.current || e.button > 0 || e.target.closest('button') || (e.pointerType === 'touch' && !onGrip)) return;
        e.preventDefault();
        const tile = e.currentTarget, grid = tile.parentNode, card = tile.closest('.du-card');
        const box = tile.getBoundingClientRect();
        const dx = e.clientX - box.left, dy = e.clientY - box.top, x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
        let x = x0, y = y0, ghost = null, timer = 0;
        const place = () => {
          ghost.style.transform = 'translate(' + (x - dx) + 'px,' + (y - dy) + 'px)';
          const over = Array.from(grid.children).findIndex(el => {
            const r = el.getBoundingClientRect();
            return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
          });
          const from = live.current.items.findIndex(it => it.key === key);
          if (over >= 0 && from >= 0 && over !== from) live.current.onMove(key, over);
        };
        const move = (ev) => {
          if (ev.pointerId !== id) return;
          x = ev.clientX; y = ev.clientY;
          if (!ghost) {
            if (Math.hypot(x - x0, y - y0) < 5) return;                 // a click, not a drag
            ghost = tile.cloneNode(true);
            ghost.className = 'du-ghost'; ghost.style.width = box.width + 'px'; ghost.setAttribute('aria-hidden', 'true');
            document.body.appendChild(ghost);
            setDrag(key);
            timer = setInterval(() => {                                  // near the top or bottom: scroll the window
              const r = card && card.getBoundingClientRect();
              const by = !r ? 0 : y < r.top + 50 ? -10 : y > r.bottom - 50 ? 10 : 0;
              if (by) { card.scrollTop += by; place(); }
            }, 25);
          }
          place();
        };
        const end = (ev) => {
          if (ev && ev.pointerId !== undefined && ev.pointerId !== id) return;
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', end);
          window.removeEventListener('pointercancel', end);
          clearInterval(timer); stop.current = null;
          if (!ghost) return;
          ghost.remove(); setDrag(null);
          if (!ev) return;
          // Letting go outside the window must not count as a click on the backdrop, which closes it.
          const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
          window.addEventListener('click', eat, true);
          setTimeout(() => window.removeEventListener('click', eat, true), 0);
        };
        stop.current = () => end(null);
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
      };
      return h`<${React.Fragment}>
        <div class=${'du-grid du-sort' + (disabled ? ' off' : '')}>
          ${items.map((it, i) => h`<div class=${'du-slide' + (drag === it.key ? ' drag' : '')} key=${it.key} title=${it.name}
              onPointerDown=${(e) => start(e, it.key)} onDragStart=${(e) => e.preventDefault()}>
            ${picture(it, i)}
            <span class="n">${i + 1}</span>
            ${disabled ? null : h`<span class="grip" aria-hidden="true"><i class="ti ti-grip-vertical"></i></span>`}
            <div class="ctl">
              <button type="button" aria-label=${'Move slide ' + (i + 1) + ' earlier'} disabled=${disabled || i === 0} onClick=${() => step(i, -1)}><i class="ti ti-arrow-left"></i></button>
              ${onRemove ? h`<button type="button" aria-label=${'Remove slide ' + (i + 1)} disabled=${disabled} onClick=${() => onRemove(i)}><i class="ti ti-x"></i></button>` : null}
              <button type="button" aria-label=${'Move slide ' + (i + 1) + ' later'} disabled=${disabled || i === items.length - 1} onClick=${() => step(i, 1)}><i class="ti ti-arrow-right"></i></button>
            </div>
          </div>`)}
        </div>
        <div class="du-sr" role="status">${said}</div>
      <//>`;
    }
    const moved = (list, from, to) => {
      if (from < 0 || from === to) return list;
      const next = list.slice(); next.splice(to, 0, next.splice(from, 1)[0]); return next;
    };
    const fileKey = (f) => f.name + f.size + f.lastModified;

    // The picture of a slide that is already in Drive: Drive's own small picture of that very file, else its name.
    function SlidePic({ slide, n, fallback }) {
      const [bad, setBad] = useState(0);
      const src = [slide.thumb, fallback].filter(Boolean)[bad];
      if (!src) return h`<div class="du-pic"><i class=${'ti ' + (slide.kind === 'video' ? 'ti-movie' : 'ti-photo')} aria-hidden="true"></i><span class="du-note">${slide.name}</span></div>`;
      return h`<${React.Fragment}><img src=${src} alt=${'Slide ' + n + (slide.kind === 'video' ? ' (video)' : '')} referrerPolicy="no-referrer" draggable=${false} onError=${() => setBad(b => b + 1)}/>
        ${slide.kind === 'video' ? h`<span class="du-kind" aria-hidden="true"><i class="ti ti-movie"></i></span>` : null}<//>`;
    }
    // The saved preview pictures, when they are surely the same slides in the same order (a video slide's preview
    // carries its Drive file id); otherwise none.
    const previewsOf = (slides, images) => slides && Array.isArray(images) && images.length === slides.length
      && slides.every((x, i) => {
        const m = /#video=([\w-]+)/.exec(images[i] || '');
        return x.kind === 'video' ? !!m && m[1] === x.id : !m;
      }) ? images : null;

    function SlideOrder({ files, onCancel, onGo }) {
      const [list, setList] = useState(files);
      const [urls, setUrls] = useState(() => new Map());    // one address per file, kept while the order changes
      useEffect(() => {
        const u = new Map(files.map(f => [f, URL.createObjectURL(f)]));
        setUrls(u);
        return () => u.forEach(x => URL.revokeObjectURL(x));
      }, [files]);
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, []);
      const drop = (i) => setList(list.filter((_, k) => k !== i));
      const tooMany = list.length > MAX_SLIDES, tooFew = list.length < 2;
      return h`<div class="du-modal" role="dialog" aria-modal="true" aria-labelledby="du-order-t" onClick=${(e) => { if (e.target === e.currentTarget) onCancel(); }}>
        <div class="du-card">
          <h3 id="du-order-t">Slide order</h3>
          <div class="du-note">Slide 1 is the cover. Drag the slides into the right order, or use the arrows. The files are renamed 1, 2, 3 … in this order.</div>
          <${SortGrid} items=${list.map(f => ({ key: fileKey(f), name: f.name, f }))}
            onMove=${(key, to) => setList(l => moved(l, l.findIndex(f => fileKey(f) === key), to))} onRemove=${drop}
            picture=${({ f }, i) => !urls.get(f) ? h`<div class="du-pic"></div>`
              : /^video\//.test(f.type || '') || /\.(mp4|mov|m4v|webm)$/i.test(f.name)
                ? h`<video src=${urls.get(f)} muted playsInline preload="metadata" aria-label=${'Slide ' + (i + 1) + ' (video): ' + f.name}></video>`
                : h`<img src=${urls.get(f)} alt=${'Slide ' + (i + 1) + ': ' + f.name} draggable=${false}/>`}/>
          ${tooMany ? h`<div class="du-note err" role="alert">Instagram allows ${MAX_SLIDES} slides. Remove ${list.length - MAX_SLIDES}.</div>` : null}
          ${tooFew ? h`<div class="du-note err" role="alert">A carousel needs at least 2 slides.</div>` : null}
          ${!tooMany && list.length > 10 ? h`<div class="du-note">Posting from the dashboard takes up to 10 slides. With more, post this one from the Instagram app.</div>` : null}
          <div class="du-row" style=${{ marginTop: 12 }}>
            <button type="button" class="du-btn" onClick=${onCancel}>Cancel</button>
            <button type="button" class="du-btn pri" disabled=${tooMany || tooFew} onClick=${() => onGo(list)}>
              <i class="ti ti-cloud-upload"></i>Upload ${list.length} slides</button>
          </div>
        </div>
      </div>`;
    }

    // ---- one slide of a carousel (11 Dec 2026) ------------------------------------
    // A mistake on one slide: pick that slide, pick its new file. It takes the old one's name (its place), the old
    // one goes to Drive's trash, the post goes to In Review and the preview + spelling check run again.
    function SlideSwap({ contentId, images, onClose, onReplaced }) {
      const [slides, setSlides] = useState(null);
      const [err, setErr] = useState(null);
      const [busy, setBusy] = useState(null);          // { n, pct, finishing }
      const pick = useRef(null);
      const target = useRef(null);
      useEffect(() => {
        let alive = true;
        edge('slides', { content_id: contentId })
          .then(o => { if (alive) setSlides(o.slides || []); })
          .catch(e => { if (alive) setErr((e && e.message) || 'Could not read the slides.'); });
        return () => { alive = false; };
      }, [contentId]);
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [busy]);
      useEffect(() => {
        if (!busy) return undefined;
        const warn = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
      }, [!!busy]);
      const thumbs = previewsOf(slides, images);

      const go = async (file) => {
        const sl = target.current;
        if (!sl || !file || busy) return;
        setErr(null); setBusy({ n: sl.n, pct: 0 });
        let fileId = null;
        try {
          const prep = await edge('slide_prepare', { content_id: contentId, slide_id: sl.id, file: { name: file.name, size: file.size, type: file.type } });
          const res = await putFile(prep.upload.url, file, (b) => setBusy({ n: sl.n, pct: Math.min(99, Math.round(b * 100 / (file.size || 1))) }), {}, null);
          fileId = res.id;
          setBusy({ n: sl.n, pct: 100, finishing: true });
          const out = await edge('slide_finish', { content_id: contentId, slide_id: sl.id, file_id: fileId });
          setBusy(null);
          onReplaced(sl.n, out);
        } catch (e) {
          if (fileId) edge('abort', { content_id: contentId, file_ids: [fileId] }).catch(() => { });
          setBusy(null);
          setErr(((e && e.message) || 'The upload failed.') + ' The old slide is still there.');
        }
      };

      return h`<div class="du-modal" role="dialog" aria-modal="true" aria-labelledby="du-swap-t" onClick=${(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
        <div class="du-card">
          <h3 id="du-swap-t">Replace one slide</h3>
          <div class="du-note">Pick the slide to change, then its new file. It keeps the same place; the other slides stay as they are.</div>
          <input ref=${pick} type="file" class="du-sr" tabIndex="-1" aria-hidden="true" accept=${ACCEPT.carousel}
            onChange=${(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; go(f); }}/>
          ${slides === null && !err ? h`<div class="du-note" role="status" style=${{ margin: '14px 0' }}>Reading the slides…</div>` : null}
          ${slides && slides.length ? h`<div class="du-grid">
            ${slides.map((sl, i) => h`<div class="du-slide" key=${sl.id}>
              <${SlidePic} slide=${sl} n=${sl.n} fallback=${thumbs && thumbs[i]}/>
              <span class="n">${sl.n}</span>
              <div class="ctl" style=${{ justifyContent: 'center' }}>
                ${busy && busy.n === sl.n
                  ? h`<span class="du-note" role="status" style=${{ padding: '6px 0' }}>${busy.finishing ? 'Saving…' : busy.pct + '%'}</span>`
                  : h`<button type="button" class="du-btn" style=${{ width: '100%', height: 30 }} disabled=${!!busy}
                      aria-label=${'Replace slide ' + sl.n}
                      onClick=${() => { target.current = sl; if (pick.current) pick.current.click(); }}>
                      <i class="ti ti-replace" aria-hidden="true"></i>Replace</button>`}
              </div>
            </div>`)}
          </div>` : null}
          ${slides && !slides.length ? h`<div class="du-note err" role="alert" style=${{ margin: '14px 0' }}>No slides found in this carousel's folder. Upload all the slides instead.</div>` : null}
          ${err ? h`<div class="du-note err" role="alert" style=${{ margin: '10px 0' }}>${err}</div>` : null}
          <div class="du-row" style=${{ marginTop: 12 }}>
            <button type="button" class="du-btn" disabled=${!!busy} onClick=${onClose}>Close</button>
          </div>
        </div>
      </div>`;
    }

    // ---- the order of an uploaded carousel (15 Dec 2026) ----------------------------
    // Nothing is uploaded again: the server renumbers the files in Drive, and the preview, the client's portal, the
    // approval link and publishing all follow those numbers. The post keeps its status.
    function SlideReorder({ contentId, images, onClose, onSaved }) {
      const [slides, setSlides] = useState(null);      // as saved in Drive
      const [list, setList] = useState([]);            // as dragged
      const [err, setErr] = useState(null);
      const [busy, setBusy] = useState(false);
      useEffect(() => {
        let alive = true;
        edge('slides', { content_id: contentId })
          .then(o => { if (alive) { setSlides(o.slides || []); setList(o.slides || []); } })
          .catch(e => { if (alive) setErr((e && e.message) || 'Could not read the slides.'); });
        return () => { alive = false; };
      }, [contentId]);
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [busy]);
      const thumbs = previewsOf(slides, images);
      const changed = !!slides && list.some((x, i) => x.id !== slides[i].id);
      const save = async () => {
        if (busy || !changed) return;
        setErr(null); setBusy(true);
        try {
          const out = await edge('slides_order', { content_id: contentId, order: list.map(x => x.id) });
          setBusy(false);
          onSaved(out);
        } catch (e) {
          setBusy(false);
          setErr((e && e.message) || 'The new order was not saved. Try again.');
        }
      };
      return h`<div class="du-modal" role="dialog" aria-modal="true" aria-labelledby="du-reorder-t" onClick=${(e) => { if (e.target === e.currentTarget && !busy && !changed) onClose(); }}>
        <div class="du-card">
          <h3 id="du-reorder-t">Change slide order</h3>
          <div class="du-note">Drag the slides into the right order, or use the arrows. Slide 1 is the cover. Nothing is uploaded again.</div>
          ${slides === null && !err ? h`<div class="du-note" role="status" style=${{ margin: '14px 0' }}>Reading the slides…</div>` : null}
          ${list.length ? h`<${SortGrid} items=${list.map(x => ({ key: x.id, name: x.name, slide: x }))} disabled=${busy}
            onMove=${(key, to) => setList(l => moved(l, l.findIndex(x => x.id === key), to))}
            picture=${({ slide }, i) => h`<${SlidePic} slide=${slide} n=${i + 1} fallback=${thumbs && thumbs[slides.indexOf(slide)]}/>`}/>` : null}
          ${slides && !slides.length ? h`<div class="du-note err" role="alert" style=${{ margin: '14px 0' }}>No slides found in this carousel's folder.</div>` : null}
          ${err ? h`<div class="du-note err" role="alert" style=${{ margin: '10px 0' }}>${err}</div>` : null}
          ${busy ? h`<div class="du-note" role="status" style=${{ margin: '10px 0' }}>Saving the order and updating the preview…</div>` : null}
          <div class="du-row" style=${{ marginTop: 12 }}>
            ${changed && !busy ? h`<button type="button" class="du-btn" style=${{ marginRight: 'auto' }} onClick=${() => setList(slides)}>Undo changes</button>` : null}
            <button type="button" class="du-btn" disabled=${busy} onClick=${onClose}>Cancel</button>
            <button type="button" class="du-btn pri" disabled=${busy || !changed} onClick=${save}><i class="ti ti-check" aria-hidden="true"></i>${busy ? 'Saving…' : 'Save order'}</button>
          </div>
        </div>
      </div>`;
    }

    // ---- the button on a post ---------------------------------------------------
    function UploadFinal({ task, row, link, onUploaded }) {
      const [status] = useStatus();
      const [phase, setPhase] = useState('idle');     // idle | order | preparing | uploading | finishing
      const [pct, setPct] = useState(0);
      const [msg, setMsg] = useState(null);            // { kind: 'err'|'ok', text }
      const [pending, setPending] = useState(null);    // carousel files waiting for their order
      const [over, setOver] = useState(false);
      const [retry, setRetry] = useState(0);           // >0 while waiting for the connection to come back
      const [swap, setSwap] = useState(false);         // "Replace one slide" open
      const [sort, setSort] = useState(false);         // "Change slide order" open
      const input = useRef(null);
      const ctl = useRef(null);
      const contentId = task && task.content_id;
      const type = (row && row.type) || (task && task.post && task.post.type) || 'creative';
      const busy = phase === 'preparing' || phase === 'uploading' || phase === 'finishing';

      // Leaving mid-upload loses it: ask first.
      useEffect(() => {
        if (!busy) return undefined;
        const warn = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
      }, [busy]);

      const upload = useCallback(async (files) => {
        setMsg(null); setPct(0); setRetry(0); setPhase('preparing');
        const total = files.reduce((n, f) => n + f.size, 0) || 1;
        const sent = files.map(() => 0);
        let prep = null; const ids = [];
        ctl.current = { cancelled: false, xhr: {} };
        try {
          prep = await edge('prepare', { content_id: contentId, files: files.map(f => ({ name: f.name, size: f.size, type: f.type })) });
          setPhase('uploading');
          for (let i = 0; i < files.length; i++) {
            if (ctl.current.cancelled) throw Object.assign(new Error('Upload cancelled.'), { cancelled: true });
            const sig = {};
            ctl.current.xhr = sig;
            const res = await putFile(prep.uploads[i].url, files[i], (b) => {
              sent[i] = b; setPct(Math.min(99, Math.round(sent.reduce((a, x) => a + x, 0) * 100 / total)));
            }, sig, (st) => setRetry(st && st.retry ? st.retry : 0));
            sent[i] = files[i].size;
            ids.push(res.id);
          }
          setPhase('finishing'); setPct(100);
          const out = await edge('finish', { content_id: contentId, file_ids: ids, folder_id: prep.folder_id });
          const where = prep.path + (prep.folder_id ? '' : ' / ' + out.name);
          setMsg({ kind: 'ok', text: 'Saved as ' + where + (out.moved_to_review ? '. Moved to In Review.' : '.') });
          toast(out.moved_to_review ? 'Uploaded to Drive · moved to In Review' : 'Uploaded to Drive');
          if (taskBus && task && task.id) taskBus.emit('task:changed', { id: task.id });
          if (onUploaded) await onUploaded(out);
        } catch (e) {
          if (prep && (ids.length || prep.folder_id)) edge('abort', { content_id: contentId, file_ids: ids, folder_id: prep.folder_id }).catch(() => { });
          setMsg({ kind: 'err', text: e && e.cancelled ? 'Upload cancelled. Nothing was saved.' : ((e && e.message) || 'The upload failed.') + ' Nothing was linked. Try again.' });
        } finally {
          setPhase('idle'); setRetry(0); ctl.current = null;
        }
      }, [contentId, task && task.id, onUploaded]);

      const take = (list) => {
        const files = Array.from(list || []).filter(f => f && f.size >= 0);
        if (!files.length || busy) return;
        if (type === 'carousel') {
          if (files.length < 2) { setMsg({ kind: 'err', text: 'Pick all the slides together (2 to ' + MAX_SLIDES + ' pictures or videos).' }); return; }
          setPending(files.slice().sort(natural)); setPhase('order'); return;
        }
        if (files.length > 1) { setMsg({ kind: 'err', text: type === 'story' ? 'A story takes one photo or video.' : type === 'reel' ? 'A reel takes one video.' : 'This post takes one image. For several slides, change the post type to Carousel.' }); return; }
        upload(files);
      };
      const cancel = () => {
        if (!ctl.current) return;
        ctl.current.cancelled = true;
        if (ctl.current.xhr && ctl.current.xhr.onabort) ctl.current.xhr.onabort();
      };

      if (!contentId || !status || status.missing) return null;
      if (!status.connected) {
        return status.can_connect
          ? h`<div class="du-note">Upload from here: connect Google Drive in Settings → Connections → Drive uploads.</div>`
          : null;
      }

      const label = type === 'carousel' ? (link ? 'Replace slides' : 'Upload slides') : type === 'story' ? (link ? 'Replace story file' : 'Upload story') : (link ? 'Replace file' : 'Upload final');
      return h`<div class=${'du-drop' + (over ? ' over' : '')}
          onDragOver=${(e) => { if (busy) return; e.preventDefault(); setOver(true); }}
          onDragLeave=${() => setOver(false)}
          onDrop=${(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer && e.dataTransfer.files); }}>
        <input ref=${input} type="file" class="du-sr" tabIndex="-1" aria-hidden="true"
          accept=${ACCEPT[type] || 'image/jpeg,image/png,image/webp,video/*'} multiple=${type === 'carousel'}
          onChange=${(e) => { take(e.target.files); e.target.value = ''; }}/>
        ${busy ? h`<${React.Fragment}>
            <div class="du-bar" role="progressbar" aria-label="Upload progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${pct}><i style=${{ width: pct + '%' }}></i></div>
            <div class="du-note" role="status">${phase === 'preparing' ? 'Getting the Drive folder ready…' : phase === 'finishing' ? 'Linking and making the preview…' : retry ? 'Internet dropped at ' + pct + '%. Reconnecting and carrying on… (try ' + retry + ')' : 'Uploading… ' + pct + '%'}</div>
            ${phase === 'uploading' ? h`<button type="button" class="du-btn wide" onClick=${cancel}>Cancel</button>` : null}
          <//>`
          : h`<button type="button" class=${'du-btn wide' + (link ? '' : ' pri')} onClick=${() => input.current && input.current.click()}
              title="The file is named and filed in the brand’s Drive folder automatically">
              <i class="ti ti-cloud-upload"></i>${label}</button>`}
        ${!busy && type === 'carousel' && /\/folders\//.test(link || '') ? h`<button type="button" class="du-btn wide" onClick=${() => { setMsg(null); setSwap(true); }}
              title="A mistake on one slide: change only that slide, the others stay in place">
              <i class="ti ti-replace"></i>Replace one slide</button>` : null}
        ${!busy && type === 'carousel' && /\/folders\//.test(link || '') && !(row && row.workflow_status === 'posted') ? h`<button type="button" class="du-btn wide" onClick=${() => { setMsg(null); setSort(true); }}
              title="Drag the slides into another order. Nothing is uploaded again">
              <i class="ti ti-arrows-sort"></i>Change slide order</button>` : null}
        ${sort ? h`<${SlideReorder} contentId=${contentId} images=${row && row.preview_urls}
            onClose=${() => setSort(false)}
            onSaved=${async (out) => {
              setSort(false);
              setMsg({ kind: 'ok', text: 'New slide order saved.' + (out.preview === false ? ' The preview follows in a minute.' : '') });
              toast('Slide order saved');
              if (taskBus && task && task.id) taskBus.emit('task:changed', { id: task.id });
              if (onUploaded) await onUploaded(out);
            }}/>` : null}
        ${swap ? h`<${SlideSwap} contentId=${contentId} images=${row && row.preview_urls}
            onClose=${() => setSwap(false)}
            onReplaced=${async (n, out) => {
              setSwap(false);
              setMsg({ kind: 'ok', text: 'Slide ' + n + ' replaced' + (out.moved_to_review ? '. Moved to In Review.' : '.') + ' The spelling check reads it again.' });
              toast('Slide ' + n + ' replaced' + (out.moved_to_review ? ' · moved to In Review' : ''));
              if (taskBus && task && task.id) taskBus.emit('task:changed', { id: task.id });
              if (onUploaded) await onUploaded(out);
            }}/>` : null}
        ${!busy && !msg && !link ? h`<div class="du-note">${type === 'carousel' ? 'Pick all slides at once, or drop them here.' : 'Or drop the file here.'} It is named and filed in Drive for you.</div>` : null}
        ${msg ? h`<div class=${'du-note ' + msg.kind} role=${msg.kind === 'err' ? 'alert' : 'status'}>${msg.text}</div>` : null}
        ${phase === 'order' && pending ? h`<${SlideOrder} files=${pending}
            onCancel=${() => { setPending(null); setPhase('idle'); }}
            onGo=${(list) => { setPending(null); upload(list); }}/>` : null}
      </div>`;
    }

    // ---- Settings → Drive uploads ------------------------------------------------
    const DRIVE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/drive'];
    function googleCode() {
      return new Promise((resolve, reject) => {
        const oauth2 = window.google && window.google.accounts && window.google.accounts.oauth2;
        if (!CLIENT_ID || !oauth2 || !oauth2.initCodeClient) return reject(new Error('Google sign-in is still loading. Try again in a moment.'));
        let done = false;
        const client = oauth2.initCodeClient({
          client_id: CLIENT_ID, scope: DRIVE_SCOPES.join(' '), ux_mode: 'popup', redirect_uri: 'postmessage',
          include_granted_scopes: false,
          callback: (r) => { if (done) return; done = true; (r && r.code) ? resolve(r.code) : reject(new Error((r && r.error_description) || 'Google sign-in was cancelled.')); },
          error_callback: (e) => { if (done) return; done = true; reject(new Error(e && e.type === 'popup_failed_to_open' ? 'Allow pop-ups for this site, then try again.' : 'Google sign-in was cancelled.')); },
        });
        client.requestCode();
      });
    }

    function DriveUploadSettings({ showToast }) {
      const say = showToast || toast;
      const [status, refresh] = useStatus();
      const [busy, setBusy] = useState('');
      const [check, setCheck] = useState(null);
      const [err, setErr] = useState('');

      const runCheck = async () => {
        setBusy('check'); setErr('');
        try { const r = await edge('check', {}); setCheck(r.brands || []); }
        catch (e) { setErr(e.message || String(e)); }
        finally { setBusy(''); }
      };
      const connect = async () => {
        setBusy('connect'); setErr('');
        try {
          const code = await googleCode();
          const r = await edge('connect', { code });
          setCheck(r.brands || null);
          say('Drive connected as ' + (r.email || '…'));
          await refresh();
        } catch (e) { setErr(e.message || String(e)); }
        finally { setBusy(''); }
      };
      const disconnect = async () => {
        if (!window.confirm('Disconnect Google Drive? The Upload button disappears from posts until it is connected again. Files already in Drive stay.')) return;
        setBusy('off');
        try { await rpcCall('drive_upload_disconnect', {}); setCheck(null); await refresh(); say('Drive disconnected'); }
        catch (e) { setErr(e.message || String(e)); }
        finally { setBusy(''); }
      };

      if (!status) return h`<div class="du-set"><div class="du-box"><div class="du-note">Loading…</div></div></div>`;
      if (status.missing) return h`<div class="du-set"><div class="du-box"><div class="du-note">Drive uploads become available once migration 195 is applied.</div></div></div>`;
      const admin = !!status.can_connect;
      const expired = status.last_error === 'reauth_required';
      const bad = (check || []).filter(b => !b.ok);

      return h`<div class="du-set">
        <div class="du-box">
          <h4><i class="ti ti-brand-google-drive" style=${{ color: '#1a73e8' }}></i>Upload finals from the dashboard</h4>
          <div class="du-note" style=${{ marginBottom: 12 }}>
            Editors open a post and tap <b>Upload final</b>. The file is named with the brand and the <b>posting date</b>, saved in the brand's Drive folder (graphics in the folder, reels in Reels, carousels in Carousel / date), linked to the post, and the post moves to In Review. Nobody types a file name.
          </div>
          ${status.connected ? h`<div class="du-line">
              <span class=${'du-dot ' + (expired || status.last_error ? 'warn' : 'on')}></span>
              <div style=${{ flex: 1, minWidth: 200 }}>
                <div style=${{ fontWeight: 600, fontSize: 13.5 }}>Saving as ${status.email || 'the connected account'}</div>
                <div class="du-note">${expired ? 'The sign-in has expired. Reconnect to keep uploads working.'
                  : status.last_error ? 'Last problem: ' + status.last_error
                  : 'Connected by ' + (status.connected_by || '—') + (status.last_used_at ? ' · last upload ' + new Date(status.last_used_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')}</div>
              </div>
              <button type="button" class="du-btn" disabled=${!!busy} onClick=${runCheck}><i class=${'ti ' + (busy === 'check' ? 'ti-loader-2' : 'ti-folder-check')}></i>Check brand folders</button>
              ${admin ? h`<${React.Fragment}><button type="button" class=${'du-btn' + (expired ? ' pri' : '')} disabled=${!!busy} onClick=${connect}>${expired ? 'Reconnect' : 'Change account'}</button>
                <button type="button" class="du-btn danger" disabled=${!!busy} onClick=${disconnect}>Disconnect</button><//>` : null}
            </div>`
            : admin ? h`<${React.Fragment}>
              <div class="du-note" style=${{ marginBottom: 10 }}>Sign in once with the Google account that <b>owns</b> the brand folders, and tick the Drive box on Google's screen. If Google warns that the app isn't verified, choose Advanced → Continue: it is our own app.</div>
              <button type="button" class="du-btn pri" disabled=${!!busy} onClick=${connect}>
                <i class=${'ti ' + (busy === 'connect' ? 'ti-loader-2' : 'ti-brand-google')}></i>${busy === 'connect' ? 'Waiting for Google…' : 'Connect Google Drive'}</button>
            <//>`
            : h`<div class="du-note">Not switched on yet. An admin connects it here.</div>`}
          ${err ? h`<div class="du-note err" role="alert" style=${{ marginTop: 10 }}>${err}</div>` : null}
        </div>
        ${check ? h`<div class="du-box">
          <h4><i class="ti ti-folders"></i>Brand folders ${bad.length ? h`<span class="du-note err">· ${bad.length} need attention</span>` : h`<span class="du-note ok">· all ready</span>`}</h4>
          <ul class="du-list">
            ${check.map(b => h`<li key=${b.name}>
              <i class=${'ti ' + (b.ok ? 'ti-circle-check' : 'ti-alert-triangle')} style=${{ color: b.ok ? '#12b76a' : '#f79009' }}></i>
              <div><b>${b.name}</b>${b.ok ? h`<span class="du-note"> · ${b.folder}</span>` : h`<div class="du-note err">${b.problem}</div>`}</div>
            </li>`)}
          </ul>
        </div>` : null}
      </div>`;
    }

    // ---- "Send back for changes" (admin / manager) ------------------------------
    // A maker's post leaves their To Do once it is In Review (migration 199). When it needs changes,
    // this moves it to Revision with a note: it goes back to the top of the maker's To Do, the note is
    // posted as a comment on the post, and the maker is notified (migration 204). The maker fixes it and
    // uses "Replace file", which moves it back to In Review.
    const SEND_BACK_FROM = ['in_review', 'review', 'sent_to_client', 'approved', 'completed', 'scheduled'];
    const myRole = () => { try { return (JSON.parse(localStorage.getItem('ams_user') || 'null') || {}).role_level || ''; } catch (_) { return ''; } };
    function SendBack({ task, row }) {
      const [open, setOpen] = useState(false);
      const [note, setNote] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const contentId = task && task.content_id;
      const st = (row && row.workflow_status) || (task && task.status) || '';
      const maker = (row && (row.assigned_to || row.planned_assignee)) || (task && task.post && (task.post.assigned_to || task.post.planned_assignee)) || '';
      const role = myRole();
      if (!contentId || !(role === 'admin' || role === 'manager') || !SEND_BACK_FROM.includes(st)) return null;
      if (!open) {
        return h`<button type="button" class="du-btn wide" onClick=${() => { setOpen(true); setErr(''); }}
            title="Moves the post to Revision and puts it back in the maker's To Do">
          <i class="ti ti-arrow-back-up"></i>Send back for changes</button>`;
      }
      const send = async () => {
        const text = note.trim();
        if (!text) { setErr('Write what should change.'); return; }
        setBusy(true); setErr('');
        try {
          if (task && task.id) await rpcCall('task_comment_add', { p_task_id: task.id, p_body: 'Changes needed: ' + text });
          await rpcCall('content_update', { p_id: contentId, p_patch: { workflow_status: 'revision' } });
          if (taskBus && task && task.id) taskBus.emit('task:changed', { id: task.id });
          toast(maker ? 'Sent back to ' + maker : 'Sent back for changes');
          setOpen(false); setNote('');
        } catch (e) {
          setErr((e && e.message) || 'Could not send it back. Try again.');
        } finally { setBusy(false); }
      };
      return h`<div class="du-drop">
        <label class="du-note" for=${'du-sb-' + contentId}>What should ${maker || 'the maker'} change?</label>
        <textarea id=${'du-sb-' + contentId} class="fi" rows="3" value=${note} disabled=${busy}
          placeholder="e.g. Make the logo bigger and change the date to 12 Dec"
          onInput=${(e) => setNote(e.target.value)}></textarea>
        <div style=${{ display: 'flex', gap: 6 }}>
          <button type="button" class="du-btn pri" disabled=${busy} onClick=${send}><i class="ti ti-arrow-back-up"></i>${busy ? 'Sending…' : 'Send back'}</button>
          <button type="button" class="du-btn" disabled=${busy} onClick=${() => { setOpen(false); setErr(''); }}>Cancel</button>
        </div>
        ${err ? h`<div class="du-note err" role="alert">${err}</div>` : h`<div class="du-note">It goes back to the top of their To Do with this note.</div>`}
      </div>`;
    }

    // ---- "Upload work" on any task linked to a client (migration 224) -------------------------
    // Brand folder / Tasks / "<task title> DD.MM.YY.ext", shown in the task's Attachments, with a comment so
    // whoever gave the work sees it. A brand with no Drive folder (or Drive not connected): the files are kept
    // in the dashboard as plain attachments, so the button always works. Posts keep their own Upload final.
    function UploadWork({ task, reload }) {
      const [phase, setPhase] = useState('idle');      // idle | preparing | uploading | finishing
      const [pct, setPct] = useState(0);
      const [msg, setMsg] = useState(null);
      const [over, setOver] = useState(false);
      const [retry, setRetry] = useState(0);
      const input = useRef(null);
      const ctl = useRef(null);
      const busy = phase !== 'idle';
      const TaskAPI = d.TaskAPI;

      useEffect(() => {
        if (!busy) return undefined;
        const warn = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
      }, [busy]);

      const keepHere = async (files, why) => {
        if (!TaskAPI || !TaskAPI.uploadAttachment) throw new Error(why || 'Uploads are not available here.');
        setPhase('uploading');
        for (let i = 0; i < files.length; i++) {
          await TaskAPI.uploadAttachment(task.id, files[i]);
          setPct(Math.round((i + 1) * 100 / files.length));
        }
        return { kept: true, why };
      };

      const upload = useCallback(async (files) => {
        setMsg(null); setPct(0); setRetry(0); setPhase('preparing');
        const total = files.reduce((n, f) => n + f.size, 0) || 1;
        const sent = files.map(() => 0);
        const ids = [];
        ctl.current = { cancelled: false, xhr: {} };
        try {
          const prep = await edge('task_prepare', { task_id: task.id, files: files.map(f => ({ name: f.name, size: f.size, type: f.type })) });
          if (prep.fallback) {
            await keepHere(files, prep.reason);
            setMsg({ kind: 'ok', text: 'Uploaded. ' + (prep.reason ? prep.reason + ' The file is kept in the dashboard under Attachments.' : '') });
            toast('Uploaded');
          } else {
            setPhase('uploading');
            for (let i = 0; i < files.length; i++) {
              if (ctl.current.cancelled) throw Object.assign(new Error('Upload cancelled.'), { cancelled: true });
              const sig = {};
              ctl.current.xhr = sig;
              const res = await putFile(prep.uploads[i].url, files[i], (b) => {
                sent[i] = b; setPct(Math.min(99, Math.round(sent.reduce((a, x) => a + x, 0) * 100 / total)));
              }, sig, (st) => setRetry(st && st.retry ? st.retry : 0));
              sent[i] = files[i].size;
              ids.push(res.id);
            }
            setPhase('finishing'); setPct(100);
            const out = await edge('task_finish', { task_id: task.id, file_ids: ids });
            setMsg({ kind: 'ok', text: 'Saved in ' + prep.path + ': ' + (out.names || []).join(', ') });
            toast('Uploaded to Drive');
          }
          if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
          if (reload) await reload();
        } catch (e) {
          if (ids.length) edge('task_abort', { task_id: task.id, file_ids: ids }).catch(() => { });
          setMsg({ kind: 'err', text: e && e.cancelled ? 'Upload cancelled. Nothing was saved.' : ((e && e.message) || 'The upload failed.') + ' Try again.' });
        } finally {
          setPhase('idle'); setRetry(0); ctl.current = null;
        }
      }, [task && task.id, reload]);

      const take = (list) => {
        const files = Array.from(list || []).filter(f => f && f.size > 0);
        if (!files.length || busy) return;
        if (files.length > 20) { setMsg({ kind: 'err', text: 'Up to 20 files at a time.' }); return; }
        upload(files);
      };
      const cancel = () => {
        if (!ctl.current) return;
        ctl.current.cancelled = true;
        if (ctl.current.xhr && ctl.current.xhr.onabort) ctl.current.xhr.onabort();
      };

      return h`<div class=${'du-drop' + (over ? ' over' : '')} style=${{ margin: '10px 0' }}
          onDragOver=${(e) => { if (busy) return; e.preventDefault(); setOver(true); }}
          onDragLeave=${() => setOver(false)}
          onDrop=${(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer && e.dataTransfer.files); }}>
        <input ref=${input} type="file" class="du-sr" tabIndex="-1" aria-hidden="true" multiple=${true}
          onChange=${(e) => { take(e.target.files); e.target.value = ''; }}/>
        ${busy ? h`<${React.Fragment}>
            <div class="du-bar" role="progressbar" aria-label="Upload progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow=${pct}><i style=${{ width: pct + '%' }}></i></div>
            <div class="du-note" role="status">${phase === 'preparing' ? 'Getting the brand folder ready…' : phase === 'finishing' ? 'Adding it to the task…' : retry ? 'Internet dropped at ' + pct + '%. Reconnecting… (try ' + retry + ')' : 'Uploading… ' + pct + '%'}</div>
            ${phase === 'uploading' ? h`<button type="button" class="du-btn wide" onClick=${cancel}>Cancel</button>` : null}
          <//>`
          : h`<button type="button" class="du-btn pri wide" onClick=${() => input.current && input.current.click()}
              title="Saved in the brand’s Drive folder (Tasks) and added to this task">
              <i class="ti ti-cloud-upload"></i>Upload work</button>`}
        ${!busy && !msg ? h`<div class="du-note">Or drop files here. They go to the brand’s Drive folder (Tasks) and show under Attachments.</div>` : null}
        ${msg ? h`<div class=${'du-note ' + msg.kind} role=${msg.kind === 'err' ? 'alert' : 'status'}>${msg.text}</div>` : null}
      </div>`;
    }
    reg('taskPanelSections', {
      id: 'upload_work', title: 'Upload work', icon: 'ti-cloud-upload', order: 4, placement: 'top',
      when: (t) => !!(t && t.client_id && !t.content_id && t.type !== 'post'),
      Component: UploadWork,
    });

    reg('postMediaTools', { id: 'upload', order: 10, Component: UploadFinal });
    reg('postMediaTools', { id: 'send-back', order: 20, Component: SendBack });
    reg('settingsSections', {
      id: 'drive_upload', label: 'Drive uploads', icon: 'ti-cloud-upload', order: 63,
      roles: (r) => r === 'admin' || r === 'manager', Component: DriveUploadSettings,
    });

    return { UploadFinal, UploadWork, DriveUploadSettings, SlideOrder, SlideSwap, SlideReorder };
  }

  window.AMS_DRIVE_UPLOAD = { buildDriveUpload };
})();
