/*
 * wa_reader.js — WhatsApp chats, READ ONLY (migration 266).
 *
 * window.AMS_WA_READER.buildWaReader(deps)
 *
 * The owner links the office WhatsApp Business number to a reader on our server with WhatsApp's
 * "Linked devices" QR. The reader stores the messages of the chats the owner ticks. This module only
 * SHOWS them. There is no send box and no compose control anywhere in this file, and there must never be.
 * (whatsapp.js is a different thing: outgoing task reminders.)
 *
 * Registers (window.AMS_EXT, read at render time):
 *   settingsSections 'wa_reader'  — Settings → "WhatsApp chats (read only)" (admin): link / QR / unlink, chat list
 *   pages            'wa-changes'  — More → "Client changes" (admin + manager, migration 277): a client's change request
 *                                  waits here for a Yes, then the post goes to Revision with the client's words. Undo.
 *   pages            'wa-chats'   — More → "WhatsApp" (admin + manager): watched chats, thread, search
 * Exposes for clients.js:
 *   window.AMS_WA_READER.ClientTab            — the "WhatsApp" tab on a client page
 *   window.AMS_WA_READER.clientHasChats(id)   — one cached wa_chats_list call (60 s), never rejects
 *
 * RPCs (all through rpcCall, which adds the session): wa_link_status, wa_link_set, wa_chats_list,
 * wa_chat_set, wa_chat_clear, wa_messages_list, wa_search, wa_media_url, wa_changes_list, wa_change_decide.
 * Live tables: wa_link, wa_chats, wa_messages. Without migration 266 every screen says "not set up yet".
 */
(function () {
  'use strict';

  function buildWaReader(deps) {
    const d = deps || {};
    const React = d.React, h = d.h, useState = d.useState, useEffect = d.useEffect, useRef = d.useRef,
      useCallback = d.useCallback, useMemo = d.useMemo;
    const rpcCall = d.rpcCall, db = d.db;
    if (!React || !h || !rpcCall) return {};

    const EXT = (window.AMS_EXT = window.AMS_EXT || {});
    const reg = (key, item) => {
      const k = item.id || item.key;
      EXT[key] = (EXT[key] || []).filter(x => (x.id || x.key) !== k).concat(item);
    };

    // ---- styles ---------------------------------------------------------------------------------------
    if (!document.getElementById('ams-wa-reader-styles')) {
      const st = document.createElement('style');
      st.id = 'ams-wa-reader-styles';
      st.textContent = `
      .war-card{border:1px solid var(--bd,#e3e3e8);border-radius:12px;background:var(--surface,#fff);padding:18px;margin-bottom:16px;color:var(--t1,#1a1a1f)}
      .war-h{font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px;margin:0 0 6px}
      .war-p{font-size:13.5px;line-height:1.55;color:var(--t2,#55555e);margin:0 0 10px;max-width:760px}
      .war-ul{margin:0 0 14px;padding-left:20px;font-size:13.5px;line-height:1.6;color:var(--t2,#55555e);max-width:760px}
      .war-btn{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 14px;border-radius:8px;border:1px solid var(--bd,#e3e3e8);background:var(--surface,#fff);color:var(--t1,#1a1a1f);font:inherit;font-size:13px;cursor:pointer}
      .war-btn:hover{border-color:var(--t3,#8b8b93)}
      .war-btn.pri{background:#ff00ee;border-color:#ff00ee;color:#fff;font-weight:600}
      .war-btn.pri:hover{background:#A8009C;border-color:#A8009C}
      .war-btn.danger{color:#b42318}
      .war-btn.sm{min-height:30px;padding:0 10px;font-size:12.5px}
      .war-btn[disabled]{opacity:.55;cursor:default}
      .war-btn:focus-visible,.war-in:focus-visible,.war-sel:focus-visible,.war-row:focus-visible,.war-tile:focus-visible,.war-img:focus-visible{outline:2px solid #ff00ee;outline-offset:2px}
      .war-in,.war-sel{min-height:36px;border:1px solid var(--bd,#e3e3e8);border-radius:8px;padding:0 10px;background:var(--bg,#fff);color:var(--t1,#1a1a1f);font:inherit;font-size:13.5px;min-width:0}
      .war-sel{max-width:220px}
      .war-note{font-size:12.5px;color:var(--t3,#77777f);line-height:1.5}
      .war-warn{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:8px;background:#FEF3C7;color:#92400E;font-size:13px;line-height:1.45;margin:10px 0}
      .war-err{font-size:13px;color:#b42318;line-height:1.45;margin:8px 0}
      .war-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}
      .war-fact{border:1px solid var(--bd,#e3e3e8);border-radius:10px;padding:10px 12px}
      .war-fact b{display:block;font-size:15px;font-weight:600;overflow-wrap:anywhere}
      .war-fact span{font-size:12px;color:var(--t3,#77777f)}
      .war-dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#16a34a}
      .war-dot.off{background:#9ca3af}.war-dot.bad{background:#dc2626}.war-dot.wait{background:#f59e0b}
      .war-qr{display:flex;flex-wrap:wrap;gap:22px;align-items:flex-start;margin-top:8px}
      .war-qrbox{background:#fff;padding:10px;border-radius:12px;border:1px solid #e3e3e8;line-height:0;min-width:260px;min-height:260px;display:flex;align-items:center;justify-content:center;color:#55555e;font-size:13px}
      .war-steps{margin:0;padding-left:20px;font-size:14px;line-height:1.8;color:var(--t1,#1a1a1f)}
      .war-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
      .war-list{border:1px solid var(--bd,#e3e3e8);border-radius:10px;overflow:hidden}
      .war-crow{display:grid;grid-template-columns:minmax(0,1.6fr) auto minmax(0,1fr) auto;gap:10px 14px;align-items:center;padding:10px 12px;border-top:1px solid var(--bd,#e3e3e8)}
      .war-crow:first-child{border-top:0}
      .war-crow.on{background:rgba(255,0,238,.05)}
      .war-cname{font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-csub{font-size:12px;color:var(--t3,#77777f);margin-top:2px}
      .war-tick{display:inline-flex;align-items:center;gap:7px;font-size:13px;cursor:pointer;white-space:nowrap;min-height:32px}
      .war-tick input{width:17px;height:17px;accent-color:#ff00ee}
      .war-sug{font-size:11.5px;color:#A8009C;margin-top:3px}
      @media(max-width:860px){.war-crow{grid-template-columns:1fr 1fr}.war-crow>:first-child{grid-column:1/-1}}

      .war-reader{display:flex;flex-direction:column;min-height:0;flex:1}
      .war-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid var(--bd,#e3e3e8)}
      .war-bar .war-in{flex:1 1 180px}
      .war-title{font-size:14px;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-seg{display:inline-flex;border:1px solid var(--bd,#e3e3e8);border-radius:8px;overflow:hidden}
      .war-seg button{border:0;background:transparent;color:var(--t2,#55555e);font:inherit;font-size:12.5px;padding:0 12px;min-height:32px;cursor:pointer}
      .war-seg button.on{background:rgba(255,0,238,.12);color:#A8009C;font-weight:600}
      html.dark .war-seg button.on{color:#FF66F5}
      .war-thread{flex:1;min-height:0;overflow-y:auto;padding:14px 14px 18px;background:var(--bg,#f7f7f9);display:flex;flex-direction:column;gap:3px}
      .war-day{align-self:center;font-size:11.5px;color:var(--t2,#55555e);background:var(--surface,#fff);border:1px solid var(--bd,#e3e3e8);border-radius:99px;padding:3px 12px;margin:10px 0 6px}
      .war-b{max-width:min(78%,560px);align-self:flex-start;background:var(--surface,#fff);border:1px solid var(--bd,#e3e3e8);border-radius:4px 12px 12px 12px;padding:6px 9px 5px;font-size:14px;line-height:1.45;color:var(--t1,#1a1a1f);overflow-wrap:anywhere}
      .war-b.me{align-self:flex-end;background:rgba(255,0,238,.10);border-color:rgba(255,0,238,.22);border-radius:12px 4px 12px 12px}
      .war-b.gap{margin-top:7px}
      .war-who{font-size:12px;font-weight:600;margin-bottom:2px}
      .war-q{border-left:3px solid #ff00ee;background:rgba(0,0,0,.05);border-radius:6px;padding:4px 8px;font-size:12.5px;color:var(--t2,#55555e);margin-bottom:4px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}
      html.dark .war-q{background:rgba(255,255,255,.07)}
      .war-txt{white-space:pre-wrap}
      .war-txt a{color:#A8009C}
      html.dark .war-txt a{color:#FF66F5}
      .war-lab{color:var(--t2,#55555e);font-style:italic}
      .war-t{font-size:10.5px;color:var(--t3,#8b8b93);text-align:right;margin-top:2px}
      .war-empty{margin:auto;text-align:center;color:var(--t3,#77777f);font-size:13.5px;line-height:1.6;padding:30px 16px;max-width:460px}
      .war-empty i{font-size:30px;display:block;margin-bottom:8px;color:var(--t3,#8b8b93)}
      .war-older{align-self:center;margin-bottom:8px}

      .war-img{position:relative;display:block;border:0;padding:0;margin:0 0 4px;border-radius:8px;overflow:hidden;background:#d9d9de center/cover no-repeat;cursor:pointer;max-width:100%}
      .war-img img{display:block;width:100%;height:100%;object-fit:cover}
      .war-img .blur{position:absolute;inset:0;background:center/cover no-repeat;filter:blur(8px);transform:scale(1.1)}
      .war-img .real{position:relative}
      .war-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:15px;gap:6px;background:rgba(0,0,0,.28)}
      .war-play i{font-size:38px}
      .war-play span{position:absolute;right:8px;bottom:6px;font-size:11.5px;background:rgba(0,0,0,.55);border-radius:6px;padding:1px 6px}
      .war-vid{display:block;max-width:100%;max-height:380px;border-radius:8px;background:#000;margin-bottom:4px}
      .war-file{display:flex;align-items:center;gap:10px;border:1px solid var(--bd,#e3e3e8);border-radius:8px;padding:8px 10px;margin-bottom:4px;background:var(--bg,#fafafb);min-width:200px}
      .war-file>i{font-size:24px;color:#A8009C;flex:none}
      .war-file div{min-width:0;flex:1}
      .war-file b{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-file span{font-size:11.5px;color:var(--t3,#77777f)}
      .war-file audio{display:block;width:240px;max-width:100%;margin-top:4px}
      .war-skip{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--t3,#77777f);font-style:italic;margin-bottom:3px}
      .war-grid{flex:1;min-height:0;overflow-y:auto;padding:14px;background:var(--bg,#f7f7f9)}
      .war-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
      .war-tile{position:relative;border:0;padding:0;aspect-ratio:1;border-radius:8px;overflow:hidden;background:#d9d9de;cursor:pointer}
      .war-tile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
      .war-tile img.blur{filter:blur(6px);transform:scale(1.1)}
      .war-tile em{position:absolute;left:0;right:0;bottom:0;font-style:normal;font-size:11px;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.65));padding:14px 6px 4px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .war-lb{position:fixed;inset:0;z-index:4000;background:rgba(0,0,0,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:56px 16px 16px}
      .war-lb img,.war-lb video{max-width:100%;max-height:100%;border-radius:6px;min-height:0}
      .war-lbbar{position:absolute;top:10px;left:14px;right:14px;display:flex;align-items:center;gap:8px;color:#fff;font-size:13px}
      .war-lbbar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-lbbar .war-btn{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.3);color:#fff}

      .war-res{flex:1;min-height:0;overflow-y:auto;padding:8px 12px 16px}
      .war-hit{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--bd,#e3e3e8);background:transparent;color:inherit;font:inherit;padding:10px 4px;cursor:pointer}
      .war-hit:hover{background:rgba(255,0,238,.05)}
      .war-hit small{display:block;font-size:11.5px;color:var(--t3,#77777f);margin-bottom:2px}
      .war-hit div{font-size:13.5px;line-height:1.45;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}

      .war-page{display:flex;flex:1;min-height:0;color:var(--t1,#1a1a1f)}
      .war-side{width:320px;flex:none;border-right:1px solid var(--bd,#e3e3e8);display:flex;flex-direction:column;min-height:0;background:var(--surface,#fff)}
      .war-side-h{padding:14px 12px 10px;border-bottom:1px solid var(--bd,#e3e3e8)}
      .war-side-h h1{font-size:17px;font-weight:600;margin:0 0 3px;display:flex;align-items:center;gap:8px}
      .war-ro{font-size:10.5px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;border-radius:99px;padding:2px 8px;background:rgba(255,0,238,.12);color:#A8009C}
      html.dark .war-ro{color:#FF66F5}
      .war-rows{flex:1;min-height:0;overflow-y:auto}
      .war-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;border:0;border-bottom:1px solid var(--bd,#e3e3e8);background:transparent;color:inherit;font:inherit;padding:10px 12px;cursor:pointer}
      .war-row:hover{background:rgba(255,0,238,.05)}
      .war-row.on{background:rgba(255,0,238,.10)}
      .war-row>i{font-size:20px;color:var(--t3,#8b8b93);flex:none}
      .war-row div{flex:1;min-width:0}
      .war-row b{display:block;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-row span{display:block;font-size:12px;color:var(--t3,#77777f);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .war-new{flex:none;min-width:20px;height:20px;border-radius:99px;background:#ff00ee;color:#fff;font-size:11.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;padding:0 6px}
      .war-main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
      .war-back{display:none}
      @media(max-width:820px){
        .war-side{width:100%;border-right:0}
        .war-page.open .war-side{display:none}
        .war-page:not(.open) .war-main{display:none}
        .war-back{display:inline-flex}
        .war-b{max-width:90%}
      }
      .war-tab{display:flex;flex-direction:column;height:min(72vh,680px);min-height:380px;border:1px solid var(--bd,#e3e3e8);border-radius:12px;overflow:hidden;margin-top:14px;background:var(--surface,#fff);color:var(--t1,#1a1a1f)}
      `;
      document.head.appendChild(st);
    }

    // ---- helpers ----------------------------------------------------------------------------------------
    const isMissing = (e) => /PGRST202|could not find the function|does not exist|42883|42P01|404/i
      .test(String((e && (e.code || '')) + ' ' + ((e && (e.message || e.details)) || '')));
    const errText = (e) => {
      const m = String((e && (e.message || e.code)) || e || '');
      if (/auth\.|forbidden|not allowed|permission/i.test(m)) return 'You can’t see this with your login.';
      if (/Failed to fetch|NetworkError|timeout/i.test(m)) return 'No answer from the server. Check the internet and try again.';
      return m ? 'Something went wrong: ' + m : 'Something went wrong. Try again.';
    };
    const say = (showToast, m) => { if (typeof showToast === 'function') showToast(m); else if (window.showToast) window.showToast(m); };
    const pad = (n) => String(n).padStart(2, '0');
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dayKey = (dt) => dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
    const fmtClock = (dt) => (((dt.getHours() + 11) % 12) + 1) + ':' + pad(dt.getMinutes()) + ' ' + (dt.getHours() < 12 ? 'AM' : 'PM');
    const fmtDate = (dt) => dt.getDate() + ' ' + MON[dt.getMonth()] + (dt.getFullYear() !== new Date().getFullYear() ? ' ' + dt.getFullYear() : '');
    const dayLabel = (dt) => {
      const now = new Date(), k = dayKey(dt);
      if (k === dayKey(now)) return 'Today';
      const y = new Date(now); y.setDate(y.getDate() - 1);
      if (k === dayKey(y)) return 'Yesterday';
      return fmtDate(dt);
    };
    const fmtWhen = (iso) => {
      if (!iso) return '';
      const dt = new Date(iso); if (isNaN(dt)) return '';
      const lb = dayLabel(dt);
      return lb === 'Today' ? fmtClock(dt) : lb === 'Yesterday' ? 'Yesterday' : lb;
    };
    const fmtFull = (iso) => { if (!iso) return 'never'; const dt = new Date(iso); return isNaN(dt) ? 'never' : dayLabel(dt) + ', ' + fmtClock(dt); };
    const fmtSize = (n) => { n = Number(n) || 0; if (!n) return ''; return n >= 1048576 ? (n / 1048576).toFixed(1).replace(/\.0$/, '') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
    const fmtDur = (s) => { s = Math.round(Number(s) || 0); if (!s) return ''; return Math.floor(s / 60) + ':' + pad(s % 60); };
    const num = (n) => (Number(n) || 0).toLocaleString('en-IN');
    const thumbSrc = (t) => !t ? '' : /^data:/.test(t) ? t : 'data:image/jpeg;base64,' + t;
    const quotedText = (q) => !q ? '' : typeof q === 'string' ? q : String(q.body || q.text || q.caption || '');
    const WHO_COLORS = ['#A8009C', '#1d4ed8', '#067647', '#b45309', '#7c3aed', '#be123c', '#0e7490', '#4d7c0f'];
    const whoColor = (name) => { let x = 0; const s = String(name || ''); for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return WHO_COLORS[x % WHO_COLORS.length]; };

    // What a message is, for showing it: 'text' | 'image' | 'video' | 'audio' | 'file'.
    const kindOf = (m) => {
      const k = String((m && m.kind) || '').toLowerCase(), mime = String((m && m.media_mime) || '').toLowerCase();
      if (/^image\//.test(mime) || k === 'image' || k === 'sticker' || k === 'photo') return 'image';
      if (/^video\//.test(mime) || k === 'video' || k === 'gif') return 'video';
      if (/^audio\//.test(mime) || k === 'audio' || k === 'ptt' || k === 'voice') return 'audio';
      if (m && (m.has_media || m.media_skipped) || k === 'document' || k === 'file') return 'file';
      return 'text';
    };
    const kindWord = (m) => { const k = String((m && m.kind) || '').toLowerCase(); return k && k !== 'text' && k !== 'chat' ? k : ''; };
    const SKIP_TEXT = { too_large: 'Too large to keep', failed: 'Could not be fetched', expired: 'No longer available on WhatsApp' };
    const KIND_NAME = { image: 'Photo', video: 'Video', audio: 'Voice note', file: 'File' };
    // One line for lists and search results: "[image] caption".
    const oneLine = (m) => { const w = kindWord(m); const b = String((m && m.body) || '').trim(); return (w ? '[' + w + '] ' : '') + (b || (w ? '' : '')); };

    // Text with plain web links made clickable (http/https only).
    const richText = (s) => {
      const parts = String(s || '').split(/(https?:\/\/[^\s<>"]+)/g);
      return parts.map((p, i) => i % 2 ? h`<a key=${i} href=${p} target="_blank" rel="noopener noreferrer">${p}</a>` : p);
    };

    // ---- media links: short-lived, kept in memory until they run out --------------------------------------
    const urlCache = new Map();   // message id → { url, mime, name, size, exp }
    const urlFlight = new Map();  // message id → promise
    const cachedUrl = (id) => { const c = urlCache.get(id); if (c && c.exp > Date.now()) return c; if (c) urlCache.delete(id); return null; };
    const mediaUrl = (id, force) => {
      if (!force) { const c = cachedUrl(id); if (c) return Promise.resolve(c); }
      else urlCache.delete(id);
      if (urlFlight.has(id)) return urlFlight.get(id);
      const p = Promise.resolve(rpcCall('wa_media_url', { p_message_id: id })).then(r => {
        if (!r || !r.url) throw new Error('no_url');
        const ttl = Math.max(20, (Number(r.expires_in) || 300) - 30);
        const x = { url: r.url, mime: r.mime || '', name: r.name || '', size: r.size || 0, exp: Date.now() + ttl * 1000 };
        urlCache.set(id, x); return x;
      }).finally(() => urlFlight.delete(id));
      urlFlight.set(id, p);
      return p;
    };
    const mediaErr = (e) => isMissing(e) ? 'Photos and videos are not set up yet.' : 'Could not be opened. Tap to try again.';

    function useMediaUrl(m, want) {
      const [st, setSt] = useState(() => { const c = cachedUrl(m.id); return { url: c ? c.url : '', err: '', busy: false }; });
      const tries = useRef(0), alive = useRef(true);
      useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
      const fetchIt = useCallback((force) => {
        setSt(s => ({ ...s, busy: true, err: '' }));
        return mediaUrl(m.id, force)
          .then(x => { if (alive.current) setSt({ url: x.url, err: '', busy: false }); return x; })
          .catch(e => { if (alive.current) setSt({ url: '', err: mediaErr(e), busy: false }); return null; });
      }, [m.id]);
      useEffect(() => { if (want && !st.url && !st.busy && !st.err) fetchIt(false); }, [want]);
      // The link ran out (or the file moved): ask for a fresh one once, then give up quietly.
      const onError = useCallback(() => {
        if (tries.current++ < 1) fetchIt(true);
        else if (alive.current) setSt({ url: '', err: 'Could not be shown. Tap to try again.', busy: false });
      }, [fetchIt]);
      const retry = useCallback(() => { tries.current = 0; return fetchIt(true); }, [fetchIt]);
      return { url: st.url, err: st.err, busy: st.busy, fetchIt, onError, retry };
    }
    // True once the element has come near the screen (one way: it never goes back to false).
    function useSeen(ref) {
      const [seen, setSeen] = useState(false);
      useEffect(() => {
        const el = ref.current;
        if (seen || !el) return;
        if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
        const io = new IntersectionObserver((en) => { if (en.some(x => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: '200px' });
        io.observe(el);
        return () => io.disconnect();
      }, [seen]);
      return seen;
    }
    const saveFile = (x, m) => {
      try {
        const a = document.createElement('a');
        a.href = x.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.download = x.name || m.media_name || 'whatsapp-file';
        document.body.appendChild(a); a.click(); a.remove();
      } catch (_) { }
    };
    const boxSize = (m, max) => {
      const w = Number(m.media_w) || 0, hh = Number(m.media_h) || 0;
      if (!w || !hh) return { width: max, height: Math.round(max * 0.75) };
      const r = Math.min(Math.max(hh / w, 0.5), 1.6);
      const width = r > 1 ? Math.round(max * 0.8) : max;
      return { width, height: Math.round(width * r) };
    };

    // ---- media inside a bubble ------------------------------------------------------------------------------
    function BubbleImage({ m, onOpen }) {
      const ref = useRef(null);
      const seen = useSeen(ref);
      const mu = useMediaUrl(m, seen);
      const t = thumbSrc(m.thumb);
      const sz = boxSize(m, 260);
      return h`<button type="button" ref=${ref} class="war-img" style=${{ width: sz.width, height: sz.height }}
        aria-label=${'Open photo' + (m.sender_name ? ' from ' + m.sender_name : '')}
        onClick=${() => { if (mu.err) mu.retry(); else onOpen(m); }}>
        ${t ? h`<span class="blur" style=${{ backgroundImage: 'url("' + t + '")' }}></span>` : null}
        ${mu.url ? h`<img class="real" src=${mu.url} alt="" loading="lazy" onError=${mu.onError}/>` : null}
        ${mu.err ? h`<span class="war-play" style=${{ fontSize: 12.5, padding: 10, textAlign: 'center' }}>${mu.err}</span>` : null}
      </button>`;
    }
    function BubbleVideo({ m }) {
      const [open, setOpen] = useState(false);
      const mu = useMediaUrl(m, open);
      const t = thumbSrc(m.thumb);
      const sz = boxSize(m, 260);
      if (open && mu.url) return h`<video class="war-vid" src=${mu.url} controls autoPlay playsInline preload="none" poster=${t || undefined}
        style=${{ width: sz.width }} onError=${mu.onError}></video>`;
      return h`<button type="button" class="war-img" style=${{ width: sz.width, height: sz.height, backgroundImage: t ? 'url("' + t + '")' : undefined }}
        aria-label="Play video" onClick=${() => { if (mu.err) mu.retry(); setOpen(true); }}>
        <span class="war-play">${mu.err ? h`<b style=${{ fontSize: 12.5, fontWeight: 500, padding: 10, textAlign: 'center' }}>${mu.err}</b>`
          : h`<i class=${'ti ' + (open && mu.busy ? 'ti-loader-2 spinner' : 'ti-player-play-filled')}></i>`}
          ${m.media_seconds ? h`<span>${fmtDur(m.media_seconds)}</span>` : null}</span>
      </button>`;
    }
    function BubbleAudio({ m }) {
      const [open, setOpen] = useState(false);
      const mu = useMediaUrl(m, open);
      const len = fmtDur(m.media_seconds);
      return h`<div class="war-file">
        <i class="ti ti-microphone"></i>
        <div>
          <b>${String(m.kind || '').toLowerCase() === 'audio' && m.media_name ? m.media_name : 'Voice note'}</b>
          <span>${[len, fmtSize(m.media_size)].filter(Boolean).join(' · ')}</span>
          ${open && mu.url ? h`<audio src=${mu.url} controls autoPlay preload="none" onError=${mu.onError}></audio>` : null}
          ${mu.err ? h`<span style=${{ display: 'block', color: '#b42318' }}>${mu.err}</span>` : null}
        </div>
        ${open && mu.url ? null : h`<button type="button" class="war-btn sm" disabled=${open && mu.busy}
          onClick=${() => { if (mu.err) mu.retry(); setOpen(true); }}><i class=${'ti ' + (open && mu.busy ? 'ti-loader-2 spinner' : 'ti-player-play')}></i>${'Play' + (len ? ' ' + len : '')}</button>`}
      </div>`;
    }
    function BubbleFile({ m }) {
      const [busy, setBusy] = useState(false);
      const [link, setLink] = useState(() => cachedUrl(m.id));
      const [err, setErr] = useState('');
      const get = async () => {
        setBusy(true); setErr('');
        try { const x = await mediaUrl(m.id, !!link); setLink(x); saveFile(x, m); }
        catch (e) { setErr(mediaErr(e)); }
        finally { setBusy(false); }
      };
      return h`<div class="war-file">
        <i class="ti ti-file-text"></i>
        <div>
          <b title=${m.media_name || ''}>${m.media_name || 'File'}</b>
          <span>${[fmtSize(m.media_size), String(m.media_mime || '').split('/').pop()].filter(Boolean).join(' · ')}</span>
          ${err ? h`<span style=${{ display: 'block', color: '#b42318' }}>${err}</span>` : null}
        </div>
        <button type="button" class="war-btn sm" disabled=${busy} onClick=${get}><i class=${'ti ' + (busy ? 'ti-loader-2 spinner' : 'ti-download')}></i>Download</button>
      </div>`;
    }
    function BubbleMedia({ m, onOpen }) {
      const k = kindOf(m);
      if (m.media_skipped) return h`<div class="war-skip"><i class="ti ti-photo-off"></i>${(KIND_NAME[k] || 'File') + ': ' + (SKIP_TEXT[m.media_skipped] || 'Not kept')}</div>`;
      if (!m.has_media) return null;
      if (k === 'image') return h`<${BubbleImage} m=${m} onOpen=${onOpen}/>`;
      if (k === 'video') return h`<${BubbleVideo} m=${m}/>`;
      if (k === 'audio') return h`<${BubbleAudio} m=${m}/>`;
      return h`<${BubbleFile} m=${m}/>`;
    }

    // A photo or video opened large, with Download. Videos start only here or on a tap in the bubble.
    function Lightbox({ m, onClose }) {
      const k = kindOf(m);
      const mu = useMediaUrl(m, true);
      useEffect(() => {
        const f = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', f);
        return () => window.removeEventListener('keydown', f);
      }, [onClose]);
      const dl = async () => { const x = (await mediaUrl(m.id, false).catch(() => null)); if (x) saveFile(x, m); };
      const t = thumbSrc(m.thumb);
      return h`<div class="war-lb" role="dialog" aria-modal="true" aria-label=${k === 'video' ? 'Video' : 'Photo'}
        onClick=${e => { if (e.target === e.currentTarget) onClose(); }}>
        <div class="war-lbbar">
          <span>${[m.sender_name, fmtFull(m.sent_at)].filter(Boolean).join(' · ')}</span>
          <button type="button" class="war-btn sm" onClick=${dl} disabled=${!mu.url}><i class="ti ti-download"></i>Download</button>
          <button type="button" class="war-btn sm" onClick=${onClose} aria-label="Close"><i class="ti ti-x"></i></button>
        </div>
        ${mu.err ? h`<button type="button" class="war-btn" onClick=${mu.retry}>${mu.err}</button>`
          : !mu.url ? (t ? h`<img src=${t} alt="" style=${{ filter: 'blur(10px)', minWidth: 200 }}/>` : h`<div style=${{ color: '#fff' }}>Opening…</div>`)
          : k === 'video' ? h`<video src=${mu.url} controls autoPlay playsInline poster=${t || undefined} onError=${mu.onError}></video>`
          : h`<img src=${mu.url} alt="" onError=${mu.onError}/>`}
        ${m.body ? h`<div style=${{ color: '#fff', fontSize: 13.5, marginTop: 10, maxWidth: 700, textAlign: 'center', whiteSpace: 'pre-wrap' }}>${m.body}</div>` : null}
      </div>`;
    }

    // ---- one bubble -----------------------------------------------------------------------------------------
    function Bubble({ m, showWho, gap, onOpen }) {
      const dt = new Date(m.sent_at);
      const q = quotedText(m.quoted);
      const k = kindOf(m);
      const hasBox = !!(m.has_media || m.media_skipped);
      const label = !hasBox && k !== 'text' ? '[' + (kindWord(m) || k) + ']' : '';
      const who = m.sender_name || (m.from_me ? 'Office number' : 'Unknown');
      return h`<div class=${'war-b' + (m.from_me ? ' me' : '') + (gap ? ' gap' : '')}>
        ${showWho ? h`<div class="war-who" style=${{ color: whoColor(who) }}>${who}</div>` : null}
        ${q ? h`<div class="war-q">${q}</div>` : null}
        ${hasBox ? h`<${BubbleMedia} m=${m} onOpen=${onOpen}/>` : null}
        ${(label || m.body) ? h`<div class="war-txt">${label ? h`<span class="war-lab">${label + (m.body ? ' ' : '')}</span>` : null}${richText(m.body)}</div>` : null}
        <div class="war-t">${isNaN(dt) ? '' : fmtClock(dt)}</div>
      </div>`;
    }

    function NotSetUp({ admin }) {
      return h`<div class="war-empty"><i class="ti ti-brand-whatsapp"></i>
        <b style=${{ color: 'var(--t1)' }}>WhatsApp chats are not set up yet.</b><br/>
        ${admin ? 'Once the server part is in place, link the office number in Settings → WhatsApp chats (read only).' : 'An admin has to link the office number first.'}
      </div>`;
    }

    function Hits({ results, busy, err, q, onPick, showChat }) {
      if (busy) return h`<div class="war-res"><div class="war-empty">Searching…</div></div>`;
      if (err) return h`<div class="war-res"><div class="war-err" role="alert">${err}</div></div>`;
      if (!results.length) return h`<div class="war-res"><div class="war-empty"><i class="ti ti-search-off"></i>${'Nothing found for “' + q + '”.'}</div></div>`;
      return h`<div class="war-res">
        <div class="war-note" style=${{ padding: '4px 4px 6px' }}>${results.length + ' message' + (results.length === 1 ? '' : 's') + ' found. Press one to open its chat.'}</div>
        ${results.map(m => h`<button type="button" class="war-hit" key=${m.id} onClick=${() => onPick(m)}>
          <small>${[showChat ? (m.chat_name || '') : '', showChat ? (m.client_name || '') : '', m.sender_name || (m.from_me ? 'Office number' : ''), fmtFull(m.sent_at)].filter(Boolean).join(' · ')}</small>
          <div>${oneLine(m) || (KIND_NAME[kindOf(m)] || '')}</div>
        </button>`)}
      </div>`;
    }

    // ---- Reader: one chat's messages (read only) --------------------------------------------------------------
    // clientId: only that client's chats (the client tab). chatId: the chat to open (the page passes one).
    // There is deliberately nothing to type a message into.
    const PAGE = 60;
    function Reader({ clientId, chatId, switcher, search, onBack, onLoaded, admin }) {
      const [sel, setSel] = useState(chatId || null);
      const [chats, setChats] = useState([]);
      const [chat, setChat] = useState(null);
      const [msgs, setMsgs] = useState([]);       // oldest first
      const [state, setState] = useState('loading'); // loading | ok | missing | error
      const [err, setErr] = useState('');
      const [more, setMore] = useState(false);
      const [olderBusy, setOlderBusy] = useState(false);
      const [view, setView] = useState('chat');   // chat | media
      const [big, setBig] = useState(null);
      const [q, setQ] = useState(''), [days, setDays] = useState(90);
      const [found, setFound] = useState(null);   // null = not searching; { q, busy, err, results }
      const box = useRef(null), cur = useRef({ sel: null, msgs: [], resolved: null }), stick = useRef(true);
      cur.current.sel = sel; cur.current.msgs = msgs;

      const merge = (old, add) => {
        const by = new Map(old.map(m => [m.id, m]));
        add.forEach(m => by.set(m.id, m));
        return Array.from(by.values()).sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
      };
      const load = useCallback(async (mode) => {
        const want = cur.current.sel;
        const target = want || (mode === 'first' ? null : cur.current.resolved);
        if (mode !== 'first' && !target) return;
        if (mode === 'first') { setState('loading'); setErr(''); }
        if (mode === 'older') setOlderBusy(true);
        try {
          const first = cur.current.msgs[0];
          const r = await rpcCall('wa_messages_list', { p_chat_id: target, p_client_id: clientId || null,
            p_before: mode === 'older' && first ? first.sent_at : null, p_limit: PAGE }) || {};
          if (cur.current.sel !== want) return;                 // another chat was opened meanwhile
          const list = Array.isArray(r.messages) ? r.messages : [];
          const cl = Array.isArray(r.chats) ? r.chats : [];
          if (cl.length || mode === 'first') setChats(cl);
          const c = r.chat || cl.find(x => x.id === target) || null;
          if (c) { setChat(c); cur.current.resolved = c.id; }
          else if (mode === 'first' && !target && cl.length) { setSel(cl[0].id); return; }   // no chat picked by the server: open the first
          if (mode === 'first') { stick.current = true; setMsgs(merge([], list)); setMore(list.length >= PAGE); }
          else if (mode === 'older') { setMsgs(o => merge(o, list)); setMore(list.length >= PAGE); }
          else setMsgs(o => merge(o, list));
          setState('ok');
          if (onLoaded) onLoaded(c, list);
        } catch (e) {
          if (cur.current.sel !== want) return;
          if (isMissing(e)) setState('missing');
          else if (mode === 'first') { setState('error'); setErr(errText(e)); }
        } finally { if (mode === 'older') setOlderBusy(false); }
      }, [clientId]);

      useEffect(() => { cur.current.resolved = null; setMsgs([]); cur.current.msgs = []; setChat(null); load('first'); }, [sel, load]);
      if (window.amsUseLive) window.amsUseLive(['wa_messages', 'wa_chats'], () => load('quiet')); // live (212); nothing is typed here

      // Stay at the newest message unless the reader has scrolled up to read.
      const last = msgs.length ? msgs[msgs.length - 1].id : null;
      useEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [last, view, state]);
      const onScroll = (e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
      const older = async () => {
        const el = box.current, before = el ? el.scrollHeight - el.scrollTop : 0;
        stick.current = false;
        await load('older');
        requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before; });
      };

      const runSearch = async () => {
        const s = q.trim();
        if (s.length < 2) { setFound(null); return; }
        setFound({ q: s, busy: true, err: '', results: [] });
        try {
          const r = await rpcCall('wa_search', { p_q: s, p_days: days, p_client_id: clientId || null, p_limit: 100 });
          const list = Array.isArray(r) ? r : (r && Array.isArray(r.messages) ? r.messages : []);
          setFound({ q: s, busy: false, err: '', results: list });
        } catch (e) { setFound({ q: s, busy: false, err: isMissing(e) ? 'Search is not set up yet.' : errText(e), results: [] }); }
      };
      const clearSearch = () => { setQ(''); setFound(null); };
      const pickHit = (m) => { clearSearch(); setView('chat'); if (m.chat_id && m.chat_id !== (sel || cur.current.resolved)) setSel(m.chat_id); };

      const active = sel || (chat && chat.id) || null;
      const media = useMemo(() => msgs.filter(m => m.has_media && !m.media_skipped && (kindOf(m) === 'image' || kindOf(m) === 'video')).reverse(), [msgs]);
      const isGroup = chat ? chat.is_group !== false : true;

      if (state === 'missing') return h`<div class="war-reader"><${NotSetUp} admin=${admin}/></div>`;

      const rows = [];
      let prevDay = '', prevWho = null;
      msgs.forEach(m => {
        const dt = new Date(m.sent_at), dk = isNaN(dt) ? '' : dayKey(dt);
        if (dk && dk !== prevDay) { rows.push(h`<div class="war-day" key=${'d' + dk}>${dayLabel(dt)}</div>`); prevDay = dk; prevWho = null; }
        const who = m.from_me ? '\u0000me' : (m.sender_name || '');
        const changed = who !== prevWho;
        rows.push(h`<${Bubble} key=${m.id} m=${m} gap=${changed} showWho=${changed && !m.from_me && isGroup} onOpen=${setBig}/>`);
        prevWho = who;
      });

      return h`<div class="war-reader">
        <div class="war-bar">
          ${onBack ? h`<button type="button" class="war-btn sm war-back" onClick=${onBack} aria-label="Back to the chat list"><i class="ti ti-arrow-left"></i></button>` : null}
          ${switcher && chats.length > 1
            ? h`<select class="war-sel" aria-label="Chat" value=${active || ''} onChange=${e => { clearSearch(); setSel(e.target.value); }}>
                ${chats.map(c => h`<option key=${c.id} value=${c.id}>${c.name || 'Chat'}</option>`)}</select>`
            : h`<div class="war-title"><i class=${'ti ' + (isGroup ? 'ti-users' : 'ti-user')} style=${{ marginRight: 6, color: 'var(--t3)' }}></i>${(chat && chat.name) || 'WhatsApp'}${chat && chat.client_name && !clientId ? h`<span class="war-note" style=${{ fontWeight: 400 }}>${' · ' + chat.client_name}</span>` : null}</div>`}
          <div class="war-seg" role="tablist" aria-label="What to show">
            <button type="button" role="tab" aria-selected=${view === 'chat'} class=${view === 'chat' ? 'on' : ''} onClick=${() => { stick.current = true; setView('chat'); }}>Chat</button>
            <button type="button" role="tab" aria-selected=${view === 'media'} class=${view === 'media' ? 'on' : ''} onClick=${() => { clearSearch(); setView('media'); }}>Photos and videos</button>
          </div>
          <span class="war-ro" title="Nothing can be sent from here">Read only</span>
          ${search ? h`<span style=${{ display: 'flex', gap: 6, flex: '1 1 240px', minWidth: 0, justifyContent: 'flex-end' }}>
            <input class="war-in" type="search" placeholder=${clientId ? 'Search this client’s chats' : 'Search'} aria-label="Search stored messages" value=${q}
              style=${{ flex: 1 }} onInput=${e => { setQ(e.target.value); if (!e.target.value) setFound(null); }} onKeyDown=${e => { if (e.key === 'Enter') runSearch(); }}/>
            <select class="war-sel" aria-label="How far back to search" value=${days} onChange=${e => setDays(Number(e.target.value))} style=${{ maxWidth: 120 }}>
              <option value=${30}>30 days</option><option value=${90}>90 days</option><option value=${365}>1 year</option>
            </select>
            ${found ? h`<button type="button" class="war-btn sm" onClick=${clearSearch}><i class="ti ti-x"></i>Clear</button>`
              : h`<button type="button" class="war-btn sm" onClick=${runSearch} disabled=${q.trim().length < 2}><i class="ti ti-search"></i>Search</button>`}
          </span>` : null}
        </div>
        ${found ? h`<${Hits} results=${found.results} busy=${found.busy} err=${found.err} q=${found.q} onPick=${pickHit} showChat=${chats.length > 1 || !clientId}/>`
          : state === 'loading' ? h`<div class="war-thread"><div class="war-empty">Loading…</div></div>`
          : state === 'error' ? h`<div class="war-thread"><div class="war-empty"><i class="ti ti-alert-circle"></i>${err}<br/><button type="button" class="war-btn sm" style=${{ marginTop: 10 }} onClick=${() => load('first')}>Try again</button></div></div>`
          : !active && !msgs.length ? h`<div class="war-thread"><div class="war-empty"><i class="ti ti-brand-whatsapp"></i>
              ${clientId ? 'No WhatsApp chat is linked to this client yet.' : 'Pick a chat.'}
              ${clientId && admin ? h`<br/>${'Link one in Settings → WhatsApp chats (read only): tick the group and pick this client.'}` : null}</div></div>`
          : view === 'media' ? h`<div class="war-grid">
              ${media.length ? h`<div class="war-tiles">${media.map(m => h`<${MediaTile} key=${m.id} m=${m} onOpen=${setBig}/>`)}</div>`
                : h`<div class="war-empty"><i class="ti ti-photo"></i>No photos or videos in the messages loaded so far.</div>`}
              ${more ? h`<div style=${{ textAlign: 'center', marginTop: 14 }}><button type="button" class="war-btn sm" disabled=${olderBusy} onClick=${() => load('older')}>${olderBusy ? 'Loading…' : 'Load older'}</button></div>` : null}
            </div>`
          : h`<div class="war-thread" ref=${box} onScroll=${onScroll}>
              ${more ? h`<button type="button" class="war-btn sm war-older" disabled=${olderBusy} onClick=${older}>${olderBusy ? 'Loading…' : 'Load older'}</button>` : null}
              ${rows.length ? rows : h`<div class="war-empty"><i class="ti ti-message-off"></i>No messages stored for this chat yet. New messages show up here as they arrive.</div>`}
            </div>`}
        ${big ? h`<${Lightbox} key=${big.id} m=${big} onClose=${() => setBig(null)}/>` : null}
      </div>`;
    }

    function MediaTile({ m, onOpen }) {
      const ref = useRef(null);
      const seen = useSeen(ref);
      const isVid = kindOf(m) === 'video';
      const mu = useMediaUrl(m, seen && !isVid);     // a video is never fetched before a tap
      const t = thumbSrc(m.thumb);
      const dt = new Date(m.sent_at);
      return h`<button type="button" class="war-tile" ref=${ref} onClick=${() => onOpen(m)}
        aria-label=${(isVid ? 'Video' : 'Photo') + (m.sender_name ? ' from ' + m.sender_name : '')}>
        ${t ? h`<img class=${isVid ? '' : 'blur'} src=${t} alt=""/>` : null}
        ${mu.url && !isVid ? h`<img src=${mu.url} alt="" loading="lazy" onError=${mu.onError}/>` : null}
        ${isVid ? h`<span class="war-play"><i class="ti ti-player-play-filled"></i>${m.media_seconds ? h`<span>${fmtDur(m.media_seconds)}</span>` : null}</span>` : null}
        <em>${[m.sender_name, isNaN(dt) ? '' : fmtDate(dt)].filter(Boolean).join(' · ')}</em>
      </button>`;
    }

    // ---- shared chat list (cached for the client page) ----------------------------------------------------------
    let chatsCache = { at: 0, p: null };
    const chatsCached = () => {
      if (!chatsCache.p || Date.now() - chatsCache.at > 60000) {
        chatsCache = { at: Date.now(), p: Promise.resolve(rpcCall('wa_chats_list', {})).then(r => Array.isArray(r) ? r : []).catch(() => { chatsCache.at = 0; return []; }) };
      }
      return chatsCache.p;
    };
    const dropChatsCache = () => { chatsCache = { at: 0, p: null }; };
    // One cheap call for the client page (answered from memory for a minute). Never rejects.
    const clientHasChats = (clientId) => chatsCached().then(list => list.some(c => c && c.watch !== false && (String(c.client_id) === String(clientId) || (c.also_client_ids || []).some(x => String(x) === String(clientId))))).catch(() => false);

    // ---- client page tab ---------------------------------------------------------------------------------------
    function ClientTab({ client, currentUser }) {
      const role = currentUser && currentUser.role_level;
      if (!client) return null;
      return h`<div class="war-tab"><${Reader} key=${client.id} clientId=${client.id} switcher=${true} search=${true} admin=${role === 'admin'}/></div>`;
    }

    // ---- More → WhatsApp page -------------------------------------------------------------------------------------
    function WaPage({ currentUser }) {
      const role = currentUser && currentUser.role_level, admin = role === 'admin';
      const seenKey = 'ams_wa_seen_' + ((currentUser && currentUser.id) || 'me');
      const readSeen = () => { try { const v = JSON.parse(localStorage.getItem(seenKey) || 'null'); return v && typeof v === 'object' ? v : null; } catch (_) { return null; } };
      const [chats, setChats] = useState(null);
      const [state, setState] = useState('loading');
      const [err, setErr] = useState('');
      const [sel, setSel] = useState(null);
      const [seen, setSeen] = useState(() => readSeen() || {});
      const [f, setF] = useState('');
      const [q, setQ] = useState(''), [found, setFound] = useState(null);
      const selRef = useRef(null); selRef.current = sel;

      const saveSeen = (next) => { setSeen(next); try { localStorage.setItem(seenKey, JSON.stringify(next)); } catch (_) { } };
      const load = useCallback(async (quiet) => {
        if (quiet !== true) { setState('loading'); setErr(''); }
        try {
          const r = await rpcCall('wa_chats_list', {});
          const list = (Array.isArray(r) ? r : []).filter(c => c && c.watch);
          setChats(list); setState('ok');
          // First visit on this browser: everything counts as looked at, so the list does not open full of numbers.
          let cur = readSeen(); const fresh = !cur; cur = cur || {};
          let changed = fresh;
          list.forEach(c => {
            if (fresh || c.id === selRef.current) { if (cur[c.id] !== (Number(c.messages) || 0)) { cur[c.id] = Number(c.messages) || 0; changed = true; } }
          });
          if (changed) saveSeen({ ...cur });
        } catch (e) {
          if (isMissing(e)) setState('missing');
          else if (quiet !== true) { setState('error'); setErr(errText(e)); }
        }
      }, []);
      useEffect(() => { load(); }, [load]);
      if (window.amsUseLive) window.amsUseLive(['wa_chats', 'wa_messages'], () => load(true)); // live (212)

      const open = (id) => {
        setSel(id); setFound(null);
        const c = (chats || []).find(x => x.id === id);
        if (c) saveSeen({ ...(readSeen() || seen), [id]: Number(c.messages) || 0 });
      };
      const runSearch = async () => {
        const s = q.trim();
        if (s.length < 2) { setFound(null); return; }
        setFound({ q: s, busy: true, err: '', results: [] });
        try {
          const r = await rpcCall('wa_search', { p_q: s, p_days: 90, p_client_id: null, p_limit: 100 });
          setFound({ q: s, busy: false, err: '', results: Array.isArray(r) ? r : (r && Array.isArray(r.messages) ? r.messages : []) });
        } catch (e) { setFound({ q: s, busy: false, err: isMissing(e) ? 'Search is not set up yet.' : errText(e), results: [] }); }
      };

      const list = useMemo(() => {
        const s = f.trim().toLowerCase();
        return (chats || []).filter(c => !s || String(c.name || '').toLowerCase().includes(s) || String(c.client_name || '').toLowerCase().includes(s))
          .slice().sort((a, b) => String(b.last_message_at || '').localeCompare(String(a.last_message_at || '')));
      }, [chats, f]);

      if (state === 'missing') return h`<div class="war-page"><${NotSetUp} admin=${admin}/></div>`;
      const showMain = !!sel || !!found;
      return h`<div class=${'war-page' + (showMain ? ' open' : '')}>
        <div class="war-side">
          <div class="war-side-h">
            <h1><i class="ti ti-brand-whatsapp"></i>WhatsApp<span class="war-ro">Read only</span></h1>
            <div class="war-note" style=${{ marginBottom: 8 }}>Client chats from the office number. Nothing can be sent from here.</div>
            <div style=${{ display: 'flex', gap: 6, marginBottom: 6 }}>
              <input class="war-in" type="search" style=${{ flex: 1 }} placeholder="Search all messages (last 90 days)" aria-label="Search all stored messages" value=${q}
                onInput=${e => { setQ(e.target.value); if (!e.target.value) setFound(null); }} onKeyDown=${e => { if (e.key === 'Enter') runSearch(); }}/>
              <button type="button" class="war-btn sm" onClick=${runSearch} disabled=${q.trim().length < 2} aria-label="Search"><i class="ti ti-search"></i></button>
            </div>
            <input class="war-in" type="search" style=${{ width: '100%' }} placeholder="Find a chat or client" aria-label="Find a chat" value=${f} onInput=${e => setF(e.target.value)}/>
          </div>
          <div class="war-rows">
            ${state === 'loading' ? h`<div class="war-empty">Loading…</div>`
              : state === 'error' ? h`<div class="war-empty"><i class="ti ti-alert-circle"></i>${err}<br/><button type="button" class="war-btn sm" style=${{ marginTop: 10 }} onClick=${() => load()}>Try again</button></div>`
              : !list.length ? h`<div class="war-empty"><i class="ti ti-message-off"></i>${(chats || []).length ? 'No chat matches.'
                  : admin ? 'No chats are being read yet. Tick the groups to read in Settings → WhatsApp chats (read only).'
                  : 'No client chats to show yet. An admin picks which groups are read.'}</div>`
              : list.map(c => {
                  const n = Math.max(0, (Number(c.messages) || 0) - (Number(seen[c.id]) || 0));
                  return h`<button type="button" class=${'war-row' + (sel === c.id ? ' on' : '')} key=${c.id} onClick=${() => open(c.id)}>
                    <i class=${'ti ' + (c.is_group === false ? 'ti-user' : 'ti-users')}></i>
                    <div><b>${c.name || 'Chat'}</b><span>${[c.client_name, fmtWhen(c.last_message_at)].filter(Boolean).join(' · ') || 'No messages yet'}</span></div>
                    ${n > 0 && sel !== c.id ? h`<span class="war-new" aria-label=${n + ' new since you last looked'} title="New since you last looked">${n > 99 ? '99+' : n}</span>` : null}
                  </button>`;
                })}
          </div>
        </div>
        <div class="war-main">
          ${found ? h`<div class="war-reader">
              <div class="war-bar"><button type="button" class="war-btn sm" onClick=${() => { setFound(null); setQ(''); }}><i class="ti ti-arrow-left"></i>Back</button>
                <div class="war-title">${'Search: ' + found.q}</div></div>
              <${Hits} results=${found.results} busy=${found.busy} err=${found.err} q=${found.q} showChat=${true} onPick=${m => { setQ(''); if (m.chat_id) open(m.chat_id); else setFound(null); }}/>
            </div>`
            : sel ? h`<${Reader} key=${sel} chatId=${sel} admin=${admin} onBack=${() => setSel(null)}/>`
            : h`<div class="war-empty"><i class="ti ti-brand-whatsapp"></i>Pick a chat on the left to read it.</div>`}
        </div>
      </div>`;
    }

    // ---- Settings → WhatsApp chats (read only) ------------------------------------------------------------------------
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    // The client whose name is inside the group's name (longest name wins). Only a suggestion: saved when the owner ticks.
    const suggestClient = (chatName, clients) => {
      const n = ' ' + norm(chatName) + ' ', tight = n.replace(/ /g, '');
      let best = null, len = 0;
      clients.forEach(c => {
        const cn = norm(c.name);
        if (cn.length < 3) return;
        if ((n.includes(' ' + cn + ' ') || (cn.length >= 5 && tight.includes(cn.replace(/ /g, '')))) && cn.length > len) { best = c; len = cn.length; }
      });
      return best;
    };

    function LinkCard({ showToast, onState }) {
      const [st, setSt] = useState(null);
      const [state, setState] = useState('loading');   // loading | ok | missing | error
      const [err, setErr] = useState('');
      const [busy, setBusy] = useState(false);
      const [, tick] = useState(0);
      const load = useCallback(async (quiet) => {
        try { const r = await rpcCall('wa_link_status', {}); setSt(r || {}); setState('ok'); if (onState) onState(r || {}); }
        catch (e) { if (isMissing(e)) setState('missing'); else if (quiet !== true) { setState('error'); setErr(errText(e)); } }
      }, []);
      useEffect(() => { load(); }, [load]);
      if (window.amsUseLive) window.amsUseLive(['wa_link'], () => load(true), { delay: 200 }); // live (212)
      const status = (st && st.status) || 'off';
      const waiting = status === 'starting' || status === 'qr';
      // The code changes about every 20 seconds: ask often while one is on screen. Otherwise a slow check keeps "last seen" honest.
      useEffect(() => {
        if (state !== 'ok') return;
        const t = setInterval(() => { load(true); tick(x => x + 1); }, waiting ? 3000 : 30000);
        return () => clearInterval(t);
      }, [state, waiting, load]);

      const set = async (on) => {
        if (!on && !confirm('Unlink WhatsApp?\n\nReading stops at once and this device is removed from the phone’s Linked devices. Messages already stored stay until you delete them.')) return;
        setBusy(true);
        try { const r = await rpcCall('wa_link_set', { p_on: !!on }); setSt(r || {}); if (onState) onState(r || {}); if (!on) say(showToast, 'WhatsApp is unlinked. Nothing more is being read.'); }
        catch (e) { say(showToast, isMissing(e) ? 'WhatsApp chats are not set up yet.' : errText(e)); }
        finally { setBusy(false); }
      };
      const qrSvg = useMemo(() => {
        if (!st || !st.qr || !window.AMS_QR) return '';
        try { return window.AMS_QR.svg(st.qr, { size: 264 }); } catch (_) { return ''; }
      }, [st && st.qr]);

      if (state === 'loading') return h`<div class="war-card"><div class="war-note">Loading…</div></div>`;
      if (state === 'missing') return h`<div class="war-card"><div class="war-h"><i class="ti ti-brand-whatsapp"></i>Not set up yet</div>
        <p class="war-p" style=${{ marginBottom: 0 }}>The server part of WhatsApp chats is not in place yet. This page will work by itself once it is. Nothing is needed from you now.</p></div>`;
      if (state === 'error') return h`<div class="war-card"><div class="war-err" role="alert">${err}</div><button type="button" class="war-btn sm" onClick=${() => { setState('loading'); load(); }}>Try again</button></div>`;

      const stale = status === 'connected' && (!st.last_seen_at || Date.now() - new Date(st.last_seen_at).getTime() > 120000);
      const explain = h`<ul class="war-ul">
        <li>It reads only the chats you tick below. Every other chat is ignored.</li>
        <li>It sends nothing. No message, no reply, no blue ticks and no "typing" ever comes from here.</li>
        <li>Your phone keeps working as usual. This shows up on the phone as one more linked device.</li>
        <li>This uses the same link as WhatsApp Web, which is not an official WhatsApp service for businesses. WhatsApp could unlink the device or restrict the number. If that worries you, do not link.</li>
      </ul>`;

      if (status === 'off' || (!waiting && status !== 'connected' && status !== 'logged_out' && status !== 'error')) {
        return h`<div class="war-card">
          <div class="war-h"><span class="war-dot off"></span>Not linked</div>
          <p class="war-p">Link the office WhatsApp Business number so the dashboard can show the client groups.</p>
          ${explain}
          <button type="button" class="war-btn pri" disabled=${busy} onClick=${() => set(true)}><i class="ti ti-qrcode"></i>${busy ? 'Starting…' : 'Link WhatsApp'}</button>
        </div>`;
      }
      if (waiting) {
        return h`<div class="war-card">
          <div class="war-h"><span class="war-dot wait"></span>${status === 'qr' && st.qr ? 'Scan this code with the office phone' : 'Getting the code ready…'}</div>
          <div class="war-qr">
            <div class="war-qrbox" aria-live="polite">${qrSvg ? h`<span dangerouslySetInnerHTML=${{ __html: qrSvg }}></span>`
              : st.qr ? 'The code could not be drawn. Reload the page.' : 'Waiting for the code. This takes a few seconds.'}</div>
            <div style=${{ flex: '1 1 260px', minWidth: 0 }}>
              <ol class="war-steps">
                <li>On the office phone, open <b>WhatsApp Business</b>.</li>
                <li>Open <b>Settings</b>, then <b>Linked devices</b>.</li>
                <li>Press <b>Link a device</b>.</li>
                <li>Point the phone at this code.</li>
              </ol>
              <p class="war-note" style=${{ marginTop: 10 }}>The code changes about every 20 seconds. This page keeps it fresh by itself, so just scan what you see.</p>
              <button type="button" class="war-btn sm" disabled=${busy} onClick=${() => set(false)}>Cancel</button>
            </div>
          </div>
        </div>`;
      }
      if (status === 'logged_out' || status === 'error') {
        return h`<div class="war-card">
          <div class="war-h"><span class="war-dot bad"></span>${status === 'logged_out' ? 'WhatsApp unlinked this device' : 'The reader has stopped'}</div>
          <p class="war-p">${status === 'logged_out'
            ? 'The phone or WhatsApp removed this linked device, so nothing is being read now. Messages already stored are still here.'
            : 'The reader hit a problem and is not reading now. Messages already stored are still here.'}</p>
          ${st.last_error ? h`<div class="war-warn"><i class="ti ti-info-circle"></i><span>${'What it said: ' + st.last_error}</span></div>` : null}
          <div style=${{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" class="war-btn pri" disabled=${busy} onClick=${() => set(true)}><i class="ti ti-qrcode"></i>${busy ? 'Starting…' : 'Link again'}</button>
            ${st.desired === 'on' ? h`<button type="button" class="war-btn" disabled=${busy} onClick=${() => set(false)}>Switch off</button>` : null}
          </div>
        </div>`;
      }
      return h`<div class="war-card">
        <div class="war-h"><span class=${'war-dot' + (stale ? ' wait' : '')}></span>${'Linked' + (st.phone ? ' to ' + st.phone : '')}</div>
        ${stale ? h`<div class="war-warn" role="status"><i class="ti ti-alert-triangle"></i><span>${'The reader is not answering. Last heard from it: ' + fmtFull(st.last_seen_at) + '. New messages may be missing until it is back. If this stays for more than a few minutes, tell whoever looks after the server.'}</span></div>` : null}
        <div class="war-facts">
          <div class="war-fact"><b>${st.phone || 'Unknown'}</b><span>Number</span></div>
          <div class="war-fact"><b>${fmtFull(st.connected_at)}</b><span>Linked since</span></div>
          <div class="war-fact"><b>${fmtFull(st.last_seen_at)}</b><span>Reader last seen</span></div>
          <div class="war-fact"><b>${num(st.watched) + ' of ' + num(st.chats)}</b><span>Chats being read</span></div>
          <div class="war-fact"><b>${num(st.messages)}</b><span>Messages stored</span></div>
        </div>
        <p class="war-note" style=${{ marginBottom: 10 }}>Read only: nothing is ever sent from the dashboard.</p>
        <button type="button" class="war-btn danger" disabled=${busy} onClick=${() => set(false)}><i class="ti ti-unlink"></i>${busy ? 'Working…' : 'Unlink'}</button>
      </div>`;
    }

    function ChatRow({ c, clients, pick, sug, onPick, onSave, onClear, busy }) {
      const chosen = c.watch ? (c.client_id || '') : (pick !== undefined ? pick : (c.client_id || (sug ? sug.id : '')));
      const suggested = !c.watch && pick === undefined && !c.client_id && !!sug;
      const known = !chosen || clients.some(x => String(x.id) === String(chosen));
      return h`<div class=${'war-crow' + (c.watch ? ' on' : '')}>
        <div style=${{ minWidth: 0 }}>
          <div class="war-cname" title=${c.name || ''}><i class=${'ti ' + (c.is_group ? 'ti-users' : 'ti-user')} style=${{ marginRight: 6, color: 'var(--t3)' }}></i>${c.name || c.jid || 'Chat'}</div>
          <div class="war-csub">${[c.is_group ? (c.participants != null ? num(c.participants) + ' people' : 'Group') : 'One person',
            c.last_message_at ? 'last message ' + fmtWhen(c.last_message_at) : 'no messages seen yet',
            num(c.messages) + ' stored'].join(' · ')}</div>
        </div>
        <label class="war-tick"><input type="checkbox" checked=${!!c.watch} disabled=${busy}
          onChange=${e => onSave(c, e.target.checked, e.target.checked ? (chosen || null) : (c.client_id || null))}/>Read this chat</label>
        <div style=${{ minWidth: 0 }}>
          <select class="war-sel" style=${{ width: '100%', maxWidth: 'none' }} aria-label=${'Client for ' + (c.name || 'this chat')} value=${chosen || ''} disabled=${busy}
            onChange=${e => { const v = e.target.value || null; if (c.watch) onSave(c, true, v); else onPick(c.id, v || ''); }}>
            <option value="">No client</option>
            ${!known ? h`<option value=${chosen}>${c.client_name || 'Other client'}</option>` : null}
            ${clients.map(x => h`<option key=${x.id} value=${x.id}>${x.name}</option>`)}
          </select>
          ${suggested ? h`<div class="war-sug">Suggested from the group name. Saved when you tick.</div>` : null}
        </div>
        <button type="button" class="war-btn sm danger" disabled=${busy || !(Number(c.messages) > 0)} onClick=${() => onClear(c)}
          title="Remove the messages stored from this chat. Nothing changes on WhatsApp.">Delete stored messages</button>
      </div>`;
    }

    function ChatList({ showToast, clients, linked }) {
      const [rows, setRows] = useState(null);
      const [state, setState] = useState('loading');
      const [err, setErr] = useState('');
      const [q, setQ] = useState('');
      const [picks, setPicks] = useState({});      // chat id → client picked but not saved yet (kept apart from the rows, so a live reload never wipes it)
      const [busyId, setBusyId] = useState(null);
      const [bulk, setBulk] = useState(false);
      const [all, setAll] = useState(false);
      const [only, setOnly] = useState('all');
      const load = useCallback(async (quiet) => {
        try { const r = await rpcCall('wa_chats_list', {}); setRows(Array.isArray(r) ? r : []); setState('ok'); }
        catch (e) { if (isMissing(e)) setState('missing'); else if (quiet !== true) { setState('error'); setErr(errText(e)); } }
      }, []);
      useEffect(() => { load(); }, [load]);
      useEffect(() => { if (linked) load(true); }, [linked]);
      if (window.amsUseLive) window.amsUseLive(['wa_chats'], () => load(true)); // live (212): picks not saved yet live in `picks`, untouched by this

      const sugs = useMemo(() => { const o = {}; (rows || []).forEach(c => { if (c.is_group && !c.client_id) { const s = suggestClient(c.name, clients); if (s) o[c.id] = s; } }); return o; }, [rows, clients]);
      const save = async (c, watch, clientId) => {
        setBusyId(c.id);
        try {
          const r = await rpcCall('wa_chat_set', { p_chat_id: c.id, p_watch: !!watch, p_client_id: clientId || null });
          const cl = clients.find(x => String(x.id) === String(clientId));
          setRows(list => (list || []).map(x => x.id === c.id ? { ...x, watch: !!watch, client_id: clientId || null, client_name: cl ? cl.name : null, ...(r && typeof r === 'object' && !Array.isArray(r) ? r : {}) } : x));
          setPicks(p => { const n = { ...p }; delete n[c.id]; return n; });
          dropChatsCache();
          return true;
        } catch (e) { say(showToast, isMissing(e) ? 'WhatsApp chats are not set up yet.' : errText(e)); return false; }
        finally { setBusyId(null); }
      };
      const clear = async (c) => {
        if (!confirm('Delete the ' + num(c.messages) + ' stored message' + (Number(c.messages) === 1 ? '' : 's') + ' of “' + (c.name || 'this chat') + '”?\n\nThey are removed from the dashboard for good. Nothing changes on WhatsApp or on the phone.')) return;
        setBusyId(c.id);
        try { await rpcCall('wa_chat_clear', { p_chat_id: c.id }); setRows(list => (list || []).map(x => x.id === c.id ? { ...x, messages: 0 } : x)); say(showToast, 'Stored messages deleted.'); }
        catch (e) { say(showToast, errText(e)); }
        finally { setBusyId(null); }
      };
      const matchable = (rows || []).filter(c => c.is_group && !c.watch && (picks[c.id] !== undefined ? picks[c.id] : (sugs[c.id] && sugs[c.id].id)));
      const tickMatches = async () => {
        if (!matchable.length) return;
        if (!confirm('Start reading ' + matchable.length + ' group' + (matchable.length === 1 ? '' : 's') + ' whose name matches a client?\n\n' +
          matchable.slice(0, 12).map(c => '• ' + (c.name || 'Group') + '  →  ' + ((clients.find(x => String(x.id) === String(picks[c.id] !== undefined ? picks[c.id] : sugs[c.id].id)) || {}).name || '')).join('\n') +
          (matchable.length > 12 ? '\n…and ' + (matchable.length - 12) + ' more' : ''))) return;
        setBulk(true);
        let done = 0;
        for (const c of matchable) { if (await save(c, true, picks[c.id] !== undefined ? picks[c.id] : sugs[c.id].id)) done++; else break; }
        setBulk(false);
        say(showToast, done + ' group' + (done === 1 ? ' is' : 's are') + ' now being read.');
      };

      if (state === 'missing') return null;   // the card above already says "not set up yet"
      const s = q.trim().toLowerCase();
      const list = (rows || []).filter(c => (!s || String(c.name || '').toLowerCase().includes(s) || String(c.client_name || '').toLowerCase().includes(s))
        && (only === 'all' || (only === 'on' ? c.watch : !c.watch)))
        .slice().sort((a, b) => (b.is_group ? 1 : 0) - (a.is_group ? 1 : 0) || (b.watch ? 1 : 0) - (a.watch ? 1 : 0)
          || String(b.last_message_at || '').localeCompare(String(a.last_message_at || '')) || String(a.name || '').localeCompare(String(b.name || '')));
      const shown = all ? list : list.slice(0, 80);
      const watched = (rows || []).filter(c => c.watch).length;
      return h`<div class="war-card">
        <div class="war-h"><i class="ti ti-list-check"></i>Chats to read</div>
        <p class="war-p">Tick a chat to start keeping its messages, and pick the client it belongs to. Only ticked chats are read. Unticking stops reading; the messages already stored stay until you delete them. Managers see only the chats that have a client.</p>
        <div class="war-tools">
          <input class="war-in" type="search" style=${{ flex: '1 1 220px' }} placeholder="Find a chat" aria-label="Find a chat" value=${q} onInput=${e => setQ(e.target.value)}/>
          <select class="war-sel" aria-label="Which chats to show" value=${only} onChange=${e => setOnly(e.target.value)}>
            <option value="all">All chats</option><option value="on">Being read</option><option value="off">Not read</option>
          </select>
          <button type="button" class="war-btn sm" disabled=${bulk || !matchable.length} onClick=${tickMatches}
            title="Ticks every group whose name contains a client's name, and links it to that client">
            <i class="ti ti-checks"></i>${bulk ? 'Working…' : 'Tick all groups that match a client' + (matchable.length ? ' (' + matchable.length + ')' : '')}</button>
          <span class="war-note">${rows ? watched + ' of ' + rows.length + ' being read' : ''}</span>
        </div>
        ${state === 'loading' ? h`<div class="war-note">Loading…</div>`
          : state === 'error' ? h`<div><div class="war-err" role="alert">${err}</div><button type="button" class="war-btn sm" onClick=${() => { setState('loading'); load(); }}>Try again</button></div>`
          : !rows.length ? h`<div class="war-note">${linked ? 'No chats yet. They show up here a minute or two after linking, as the phone shares its chat list.' : 'Link WhatsApp above and the chats of that number show up here.'}</div>`
          : !list.length ? h`<div class="war-note">No chat matches.</div>`
          : h`<div class="war-list">${shown.map(c => h`<${ChatRow} key=${c.id} c=${c} clients=${clients} pick=${picks[c.id]} sug=${sugs[c.id]} busy=${bulk || busyId === c.id}
              onPick=${(id, v) => setPicks(p => ({ ...p, [id]: v }))} onSave=${save} onClear=${clear}/>`)}</div>`}
        ${list.length > shown.length ? h`<div style=${{ textAlign: 'center', marginTop: 10 }}><button type="button" class="war-btn sm" onClick=${() => setAll(true)}>${'Show all ' + list.length + ' chats'}</button></div>` : null}
      </div>`;
    }

    function SettingsSection({ showToast, clients }) {
      const [linked, setLinked] = useState(false);
      const [own, setOwn] = useState(null);
      // Active clients for the dropdown: the list Settings already has, or one small read if it has none.
      const given = Array.isArray(clients) && clients.length ? clients : null;
      useEffect(() => {
        if (given || !db) return;
        let on = true;
        db('clients', '&status=eq.active&deleted_at=is.null&select=id,name,status&order=name.asc').then(r => { if (on && Array.isArray(r)) setOwn(r); }).catch(() => { });
        return () => { on = false; };
      }, [!!given]);
      const active = useMemo(() => (given || own || []).filter(c => c && c.id && c.name && !c.deleted_at && (c.status == null || c.status === 'active'))
        .slice().sort((a, b) => String(a.name).localeCompare(String(b.name))), [given, own]);
      return h`<div>
        <div style=${{ fontSize: 20, fontWeight: 500, color: 'var(--t1)', marginBottom: 6 }}>WhatsApp chats (read only)</div>
        <p class="war-p" style=${{ marginBottom: 16 }}>Shows the client groups of the office number inside the dashboard. This is separate from “WhatsApp” in this menu, which is about the reminders the dashboard sends.</p>
        <${LinkCard} showToast=${showToast} onState=${s => setLinked(!!s && s.status === 'connected')}/>
        <${ChatList} showToast=${showToast} clients=${active} linked=${linked}/>
      </div>`;
    }

    // ---- client changes (277) -------------------------------------------------------------------------------------------
    const ST = { in_review: 'In Review', sent_to_client: 'Sent to Client', revision: 'Revision', approved: 'Approved', scheduled: 'Scheduled', posted: 'Posted', in_production: 'In Production', briefed: 'Briefed', completed: 'Completed', missed: 'Missed' };
    const stName = (s) => ST[s] || s || '';
    const postLine = (p) => [p.type ? p.type.charAt(0).toUpperCase() + p.type.slice(1) : '', stName(p.status), p.maker ? 'made by ' + p.maker : ''].filter(Boolean).join(' · ');

    function ChangeCard({ r, focus, onDone, showToast }) {
      const [post, setPost] = useState((r.post && r.post.id) || '');
      const [busy, setBusy] = useState(''), [err, setErr] = useState('');
      const box = useRef(null);
      useEffect(() => { if (focus && box.current) box.current.scrollIntoView({ block: 'center' }); }, [focus]);
      useEffect(() => { if (!post && r.post) setPost(r.post.id); }, [r.post && r.post.id]);
      const act = async (a) => {
        setBusy(a); setErr('');
        try {
          const out = await rpcCall('wa_change_decide', { p_id: r.id, p_action: a, p_post_id: a === 'yes' ? post : null });
          if (showToast) showToast(a === 'yes' ? 'Sent for changes' : a === 'undo' ? 'Put back' : a === 'task' ? 'Task made' : 'Closed');
          onDone(out);
        } catch (e) { setErr(errText(e)); onDone(null); }
        setBusy('');
      };
      const open = r.status === 'open';
      const list = (r.posts || []).slice();
      if (r.post && !list.some(p => p.id === r.post.id)) list.unshift(r.post);
      const cur = list.find(p => p.id === post) || (!open ? r.post : null);
      const closed = cur && (cur.status === 'posted' || cur.status === 'missed');
      const making = cur && ['revision', 'briefed', 'in_production'].includes(cur.status);
      const seePost = (p) => { if (p && p.task_id && d.openTask) d.openTask(p.task_id); };
      const quoted = (r.messages || []).map(m => m.quoted).find(Boolean);
      return h`<div class="war-card" ref=${box} style=${focus ? { borderColor: '#ff00ee' } : null}>
        <div class="war-h" style=${{ flexWrap: 'wrap' }}>${r.client || r.chat}<span class="war-note" style=${{ fontWeight: 400 }}>${(r.sender || 'Client') + ' · ' + fmtFull(r.created_at)}</span></div>
        <div style=${{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 14.5, lineHeight: 1.55, padding: '10px 14px', borderRadius: 10, background: 'var(--bg2,rgba(127,127,140,.1))', margin: '6px 0 10px' }}>${r.body}</div>
        ${quoted ? h`<div class="war-note" style=${{ marginBottom: 10, overflowWrap: 'anywhere' }}>${'In reply to: ' + quoted.slice(0, 160)}</div>` : null}
        ${open ? h`<div>
          <div style=${{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            ${cur && cur.picture ? h`<img src=${cur.picture} alt="" loading="lazy" style=${{ width: 56, height: 70, objectFit: 'cover', borderRadius: 8, flexShrink: 0 }} onError=${e => { e.target.style.display = 'none'; }}/>` : null}
            <div style=${{ flex: '1 1 260px', minWidth: 0 }}>
              <label class="war-note" for=${'wac' + r.id}>${r.match === 'link' ? 'The client replied to the review link of this post' : cur ? 'Probably this post. Check it before you say yes' : 'Which post is it about?'}</label>
              <select id=${'wac' + r.id} class="war-sel" style=${{ width: '100%', maxWidth: 'none', marginTop: 4 }} value=${post} onChange=${e => { setPost(e.target.value); setErr(''); }}>
                <option value="">Pick the post</option>
                ${list.map(p => h`<option key=${p.id} value=${p.id}>${[p.title, stName(p.status), p.client !== r.client ? p.client : '', p.post_date ? fmtDate(new Date(p.post_date + 'T00:00:00')) : ''].filter(Boolean).join(' · ')}</option>`)}
              </select>
              ${cur ? h`<div class="war-note" style=${{ marginTop: 4 }}>${postLine(cur)}</div>` : null}
            </div>
          </div>
          ${r.other_client && r.post && post === r.post.id ? h`<div class="war-warn"><i class="ti ti-alert-triangle"></i><span>${'This post belongs to ' + (r.post.client || 'another client') + ', but the message came in "' + r.chat + '". Was the link sent to the wrong group?'}</span></div>` : null}
          ${cur && cur.goes_live ? h`<div class="war-warn"><i class="ti ti-clock"></i><span>${'It goes live ' + fmtFull(cur.goes_live) + '. Saying yes stops that; schedule it again after the change.'}</span></div>` : null}
          ${closed ? h`<div class="war-note" style=${{ marginTop: 8 }}>${'This post is already ' + stName(cur.status).toLowerCase() + ', so it stays as it is. Make a task for it.'}</div>` : null}
          ${err ? h`<div class="war-err" role="alert">${err}</div>` : null}
          <div class="war-tools" style=${{ marginBottom: 0 }}>
            <button type="button" class="war-btn pri" disabled=${!!busy || !post || closed} onClick=${() => act('yes')}>${busy === 'yes' ? 'Sending…' : making ? 'Yes, add it to this post' : 'Yes, send to Revision'}</button>
            <button type="button" class="war-btn" disabled=${!!busy} onClick=${() => act('task')}>Make a task</button>
            <button type="button" class="war-btn" disabled=${!!busy} onClick=${() => act('no')}>Not a change</button>
            ${cur && cur.task_id ? h`<button type="button" class="war-btn" onClick=${() => seePost(cur)}>Open the post</button>` : null}
          </div>
        </div>` : h`<div>
          <div class="war-note">${(r.status === 'applied' ? '"' + ((r.post && r.post.title) || 'The post') + '" was sent for changes' : r.status === 'undone' ? 'Taken back: "' + ((r.post && r.post.title) || 'the post') + '"' : r.status === 'task' ? 'Made into a task' : 'Not a change') + ' · ' + (r.auto && r.status === 'applied' ? 'automatic' : r.decided_by || '') + ', ' + fmtFull(r.decided_at)}</div>
          ${err ? h`<div class="war-err" role="alert">${err}</div>` : null}
          <div class="war-tools" style=${{ marginBottom: 0 }}>
            ${r.status === 'applied' ? h`<button type="button" class="war-btn sm" disabled=${!!busy} onClick=${() => act('undo')}>${busy === 'undo' ? 'Putting back…' : 'Undo'}</button>` : null}
            ${r.post && r.post.task_id ? h`<button type="button" class="war-btn sm" onClick=${() => seePost(r.post)}>Open the post</button>` : null}
            ${r.status === 'task' && r.task_id ? h`<button type="button" class="war-btn sm" onClick=${() => seePost({ task_id: r.task_id })}>Open the task</button>` : null}
          </div>
        </div>`}
      </div>`;
    }

    function ChangesPage({ params, showToast }) {
      const [rows, setRows] = useState(null), [err, setErr] = useState('');
      const load = useCallback(async () => {
        try { const r = await rpcCall('wa_changes_list', {}); setRows(Array.isArray(r) ? r : []); setErr(''); }
        catch (e) { setErr(isMissing(e) ? 'This is not set up yet.' : errText(e)); }
      }, []);
      useEffect(() => { load(); }, [load]);
      if (window.amsUseLive) window.amsUseLive(['wa_change_requests'], load); // live (212)
      const focus = params && params[0];
      const open = (rows || []).filter(r => r.status === 'open'), done = (rows || []).filter(r => r.status !== 'open');
      const card = (r) => h`<${ChangeCard} key=${r.id} r=${r} focus=${focus === r.id} showToast=${showToast} onDone=${load}/>`;
      return h`<div style=${{ maxWidth: 820, margin: '0 auto', padding: '4px 0 40px' }}>
        <p class="war-p">When a client asks for a change on WhatsApp, it waits here. Say yes and the post goes to Revision with the client's own words, and its maker is told.</p>
        ${err ? h`<div class="war-err" role="alert">${err} <button type="button" class="war-btn sm" onClick=${load}>Try again</button></div>` : null}
        ${!rows ? (err ? null : h`<div class="war-note">Loading…</div>`) : h`<div>
          ${open.length ? open.map(card) : h`<div class="war-card"><div class="war-note">No change is waiting.</div></div>`}
          ${done.length ? h`<div class="war-h" style=${{ margin: '22px 0 10px' }}>Last 14 days</div>` : null}
          ${done.map(card)}
        </div>`}
      </div>`;
    }

    // ---- registration ---------------------------------------------------------------------------------------------------
    const adminOnly = (r) => r === 'admin';
    const readers = (r) => r === 'admin' || r === 'manager';
    // group 'personal' + a low order puts it right under the existing "WhatsApp" entry of Settings.
    reg('settingsSections', { id: 'wa_reader', label: 'WhatsApp chats (read only)', icon: 'ti-messages', order: 1, group: 'personal', roles: adminOnly, Component: SettingsSection });
    reg('pages', { id: 'wa-changes', label: 'Client changes', icon: 'ti-message-2-exclamation', section: 'more', order: 64, apps: ['dashboard'], roles: readers, Component: ChangesPage });
    reg('pages', { id: 'wa-chats', label: 'WhatsApp', icon: 'ti-brand-whatsapp', section: 'more', order: 65, apps: ['dashboard'], roles: readers, fullHeight: true, Component: WaPage });

    window.AMS_WA_READER.ClientTab = ClientTab;
    window.AMS_WA_READER.clientHasChats = clientHasChats;

    return { WaPage, ClientTab, SettingsSection, clientHasChats };
  }

  window.AMS_WA_READER = window.AMS_WA_READER || {};
  window.AMS_WA_READER.buildWaReader = buildWaReader;
})();
