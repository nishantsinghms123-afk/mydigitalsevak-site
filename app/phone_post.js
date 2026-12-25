/* ==========================================================================
 * phone_post.js — "Post through MCP" or "Post via phone", inside a post's task.
 *
 * window.AMS_PHONE_POST.buildPhonePost(deps) → { PostVia }
 *
 * PostVia wraps the usual publishing box (PublishSection in social.js, StorySchedule in posts.js):
 *   Post through MCP  shows that box, unchanged.
 *   Post via phone    the office phone posts it in the Instagram app at the chosen time, so music, the
 *                     Story and Facebook can all be on. Instagram's own scheduler is NOT used.
 *
 * One post goes out one way only: the other choice is locked while a job is waiting, running or done.
 *
 * RPCs (session token added by rpcCall):
 *   phone_post_get(p_post_id)                       { via, handle, connected, others:{handle:{name,connected}},
 *                                                     phone:{online,seen_at,accounts[],accounts_at,looking,look_error}, tracks[], job|null }; null = hide
 *   phone_post_via(p_post_id, p_via)                remembers the choice on the post
 *   phone_post_schedule(p_post_id, p_when, p_options)   p_when null = now
 *   phone_post_cancel(p_post_id)
 *   phone_accounts_look()                           asks the office PC to read the phone's account list again
 * The account only has to be logged in on the phone. Not connected in the dashboard = no MCP backup (289).
 * job: { status: waiting|working|posted|failed|cancelled|sent_to_mcp, step, when, options, error, permalink, posted_at }
 * Fails open: if phone_post_get is missing on the server, only the usual box shows.
 * ==========================================================================*/
(function () {
  const KIND_WORD = { reel: 'reel', graphic: 'graphic', carousel: 'carousel', story: 'story' };
  // A picture post, a carousel, a video or a story. An "extra" that holds a video goes up as a reel.
  function kindOf(row) {
    const t = (row && row.type) || '';
    if (t === 'story' || t === 'carousel' || t === 'reel') return t;
    return row && Number(row.video_width) > 0 ? 'reel' : 'graphic';
  }
  const MOODS = [['calm', 'Calm'], ['elegant', 'Elegant'], ['upbeat', 'Upbeat'], ['festive', 'Festive'], ['corporate', 'Clean, corporate']];

  // What the phone does, in order. The worker reports the step number.
  function stepsFor(kind, o, handle, slides) {
    const at = handle ? '@' + handle : 'the brand’s account';
    const s = [];
    s.push(kind === 'carousel' ? 'Download ' + (slides ? 'all ' + slides : 'all') + ' slides from Drive, original quality' : 'Download the approved file from Drive, original quality');
    s.push('Open Instagram on ' + at + ' and check the name');
    if (kind === 'reel') s.push('Add the video as a reel');
    if (kind === 'reel' && o.cover) s.push(o.cover.url ? 'Set your picture as the cover' : 'Set the cover you chose from the video');
    if (kind === 'graphic') s.push('Add the graphic as a post, full size, no crop');
    if (kind === 'carousel') s.push('Add the slides full size and check their order');
    if (kind === 'story') s.push('Add the file as a story');
    if (kind !== 'reel') s.push(o.music ? 'Add ' + o.music.title + ' by ' + o.music.artist : 'Add a track from the approved instrumental list');
    if (kind !== 'story') s.push('Paste the approved caption');
    if (kind !== 'story' && (o.collaborators || o.co || []).length) s.push('Invite ' + (o.collaborators || o.co).map(n => '@' + n).join(', ') + ' to collaborate');
    if (kind === 'reel') s.push('More options: turn on upload at highest quality');
    if (kind !== 'story') {
      const on = [o.story && 'Story', o.facebook && 'Facebook'].filter(Boolean);
      s.push(on.length ? 'Turn on ' + on.join(' and ') : 'Keep Story and Facebook off');
    }
    s.push(kind === 'story' ? 'Post the story' : 'Share, then save the live link here');
    return s;
  }

  function buildPhonePost(deps) {
    const { React, h, useState, useEffect, useCallback, rpcCall, supabase } = deps || {};
    if (!React || !h || !rpcCall) return {};

    if (!document.getElementById('ams-phone-post-styles')) {
      const st = document.createElement('style');
      st.id = 'ams-phone-post-styles';
      st.textContent = `
      .phv{display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:1.5;color:var(--cu-t1,var(--t1))}
      .phv-pick{display:grid;grid-template-columns:1fr 1fr;gap:8px;border:0;margin:0;padding:0;min-width:0}
      .phv-pick legend{font-size:13px;font-weight:600;padding:0;margin-bottom:8px}
      .phv-opt{position:relative;display:flex;gap:10px;align-items:flex-start;padding:11px 12px;border:1px solid var(--cu-bd,var(--bd));border-radius:10px;cursor:pointer;background:var(--cu-bg,var(--bg))}
      .phv-opt input{margin:3px 0 0;accent-color:#A8009C;flex:none}
      .phv-opt b{display:block;font-size:13px;font-weight:600}
      .phv-opt small{display:block;font-size:12px;color:var(--cu-t2,var(--t2))}
      .phv-opt.on{border-color:#A8009C;background:rgba(168,0,156,.06)}
      .phv-opt:focus-within{outline:2px solid #A8009C;outline-offset:2px}
      .phv-opt.off{opacity:.55;cursor:not-allowed}
      .phv-box{border:1px solid rgba(168,0,156,.3);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:14px}
      .phv-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:600}
      .phv-state{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--cu-t2,var(--t2))}
      .phv-dot{width:8px;height:8px;border-radius:50%;background:#b45309}.phv-dot.ok{background:#1a7f4b}
      .phv-l{display:block;font-size:12px;font-weight:600;margin-bottom:5px}
      .phv-i{width:100%;box-sizing:border-box;min-height:36px;padding:6px 10px;border:1px solid var(--cu-bd,var(--bd));border-radius:8px;background:var(--cu-bg,var(--bg));color:inherit;font:inherit}
      .phv-two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      .phv-ck{display:flex;gap:9px;align-items:flex-start;padding:4px 0;cursor:pointer}
      .phv-ck input{margin:3px 0 0;accent-color:#A8009C;flex:none}
      .phv-ck.fix{cursor:default}
      .phv-m{font-size:12px;color:var(--cu-t2,var(--t2))}
      .phv-cap{max-height:92px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:9px 11px;border-radius:8px;background:var(--cu-bg2,var(--bg2));font-size:12.5px}
      .phv-sl{display:flex;gap:8px;overflow-x:auto;padding:2px 0 6px;list-style:none;margin:0}
      .phv-sl li{flex:none;width:62px;text-align:center;font-size:12px;font-weight:600}
      .phv-sl img{display:block;width:62px;height:78px;object-fit:cover;border-radius:6px;border:1px solid var(--cu-bd,var(--bd));margin-bottom:3px}
      .phv-warn,.phv-bad{padding:9px 12px;border-radius:8px;font-size:12.5px}
      .phv-warn{background:#fef3c7;color:#7c3a06}.phv-bad{background:#fee2e2;color:#a01c12}
      html.dark .phv-warn{background:rgba(245,158,11,.16);color:#fcd34d}html.dark .phv-bad{background:rgba(220,38,38,.18);color:#fca5a5}
      .phv-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
      .phv-steps li{display:flex;gap:9px;align-items:flex-start;color:var(--cu-t2,var(--t2))}
      .phv-steps i{font-size:16px;line-height:20px;flex:none}
      .phv-steps li.done i{color:#1a7f4b}.phv-steps li.now{color:var(--cu-t1,var(--t1));font-weight:600}.phv-steps li.now i{color:#A8009C}
      .phv-steps li.bad{color:#b42318;font-weight:600}
      .phv-co{display:inline-flex;align-items:center;gap:4px;padding:3px 4px 3px 10px;border-radius:99px;background:rgba(168,0,156,.1);font-size:12.5px;font-weight:600}
      .phv-co button{border:0;background:none;color:inherit;cursor:pointer;min-width:26px;min-height:26px;border-radius:99px}
      .phv-row{display:flex;gap:8px;flex-wrap:wrap}
      .phv-b{min-height:38px;padding:0 15px;border-radius:8px;border:1px solid var(--cu-bd,var(--bd));background:var(--cu-bg,var(--bg));color:inherit;font:600 13px Inter,system-ui,sans-serif;cursor:pointer}
      .phv-b.pri{background:#A8009C;border-color:#A8009C;color:#fff}
      .phv-b.on{border-color:#A8009C;color:#A8009C;box-shadow:inset 0 0 0 1px #A8009C}
      .phv-cvs{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start}
      .phv-cv{position:relative;width:135px;height:240px;border-radius:9px;overflow:hidden;background:#111}
      .phv-cv video,.phv-cv img{width:100%;height:100%;object-fit:cover;display:block}
      .phv-grid{position:absolute;left:0;right:0;top:12.5%;bottom:12.5%;border:1px dashed rgba(255,255,255,.9);outline:1px dashed rgba(0,0,0,.5);pointer-events:none}
      .phv-b:disabled{opacity:.5;cursor:not-allowed}
      .phv-b:focus-visible,.phv-i:focus-visible{outline:2px solid #A8009C;outline-offset:2px}
      .phv details summary{cursor:pointer;font-weight:600;font-size:12.5px;margin-bottom:8px}
      @media(max-width:560px){.phv-pick,.phv-two{grid-template-columns:1fr}}`;
      document.head.appendChild(st);
    }

    const two = (n) => String(n).padStart(2, '0');
    const toInput = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
    const firstWhen = (row) => {
      if (row.post_date) {
        const t = /^\d{2}:\d{2}/.test(row.posting_time || '') ? String(row.posting_time).slice(0, 5) : '10:00';
        const d = new Date(String(row.post_date).slice(0, 10) + 'T' + t);
        if (!isNaN(d) && d.getTime() > Date.now()) return toInput(d);
      }
      const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0);
      return toInput(d);
    };
    const nice = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
    const errText = (e) => String((e && (e.message || e.code)) || 'Something went wrong. Try again.');
    const clean = (u) => String(u || '').replace(/^@/, '').trim().toLowerCase();
    const LIVE = ['waiting', 'working', 'posted'];   // while one of these, the other way is locked

    // our own copy of the reel (content.video_copies, 288): Drive's player can't be stopped on a frame
    const copyOf = (row) => {
      const m = String(row.video_url || '').match(/\/d\/([A-Za-z0-9_-]+)/), c = m && row.video_copies && row.video_copies[m[1]];
      return (c && (c.sd || c.hd)) || '';
    };
    const clock = (s) => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');

    // The cover of a reel. value: { at: seconds } a moment of the video, { url } a picture, null = Instagram chooses,
    // undefined = not chosen yet (scheduling waits).
    function CoverPick({ row, value, onChange }) {
      const src = copyOf(row);
      const [way, setWay] = useState(src ? 'at' : 'auto');
      const [len, setLen] = useState(0);
      const [at, setAt] = useState(null);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const vid = React.useRef(null);
      const shown = way === 'at' && !src ? 'auto' : way;
      const go = (t) => { setAt(t); if (vid.current) vid.current.currentTime = t; onChange({ at: Math.round(t * 100) / 100 }); };
      useEffect(() => { setWay(src ? 'at' : 'auto'); setAt(null); setLen(0); onChange(src ? undefined : null); }, [src]);
      const choose = (w) => { setWay(w); setErr(''); onChange(w === 'auto' ? null : w === 'at' && at !== null ? { at: Math.round(at * 100) / 100 } : undefined); };
      const upload = async (f) => {
        if (!f) return;
        setErr('');
        if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { setErr('Use a JPG, PNG or WebP picture.'); return; }
        const u = URL.createObjectURL(f);
        const im = await new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = u; });
        URL.revokeObjectURL(u);
        if (!im) { setErr('This picture could not be opened.'); return; }
        const w = im.naturalWidth, hh = im.naturalHeight;
        if (Math.abs(w / hh - 9 / 16) > .02 || w < 720) { setErr('The cover must be 9:16, best 1080 × 1920. This one is ' + w + ' × ' + hh + '.'); return; }
        setBusy(true);
        try {
          const path = 'phone-covers/' + crypto.randomUUID() + '.' + f.type.split('/')[1].replace('jpeg', 'jpg');
          const { error } = await supabase.storage.from('task-attachments').upload(path, f, { contentType: f.type, upsert: false });
          if (error) throw error;
          onChange({ url: supabase.storage.from('task-attachments').getPublicUrl(path).data.publicUrl });
        } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
      };
      const frame = (el) => h`<div class="phv-cv">${el}<span class="phv-grid" aria-hidden="true"></span></div>`;
      return h`<div role="group" aria-label="Cover">
        <span class="phv-l">Cover</span>
        <div class="phv-row" style=${{ marginBottom: '9px' }}>
          ${[['at', 'From the video'], ['url', 'Upload a picture'], ['auto', 'Let Instagram choose']].map(([k, l]) => h`<button key=${k} type="button" class=${'phv-b' + (shown === k ? ' on' : '')} aria-pressed=${shown === k} disabled=${k === 'at' && !src} onClick=${() => choose(k)}>${l}</button>`)}
        </div>
        ${!src ? h`<div class="phv-m">The video is still being prepared here, so a moment can’t be picked yet. Upload a picture, or come back in a few minutes.</div>` : null}
        ${src ? h`<div class="phv-cvs" style=${{ display: shown === 'at' ? 'flex' : 'none' }}>
          ${frame(h`<video ref=${vid} src=${src} muted=${true} playsInline=${true} preload="auto" aria-label="Chosen cover"
            onLoadedMetadata=${e => { const d = e.target.duration; if (isFinite(d) && d > 0) { setLen(d); if (at === null) go(Math.min(d / 3, d - .1)); } }}
            onError=${() => setErr('The video could not be opened here. Upload a picture instead.')}></video>`)}
          <div style=${{ flex: 1, minWidth: '170px' }}>
            <input type="range" min="0" max=${Math.max(0, len - .1)} step="0.1" value=${at || 0} disabled=${!len} aria-label="Moment in the video" aria-valuetext=${clock(at || 0)} style=${{ width: '100%', accentColor: '#A8009C' }} onInput=${e => go(Number(e.target.value))}/>
            <div class="phv-row" style=${{ alignItems: 'center', marginTop: '6px' }}>
              <button type="button" class="phv-b" disabled=${!len} aria-label="A little earlier" onClick=${() => go(Math.max(0, (at || 0) - .1))}>−0.1</button>
              <button type="button" class="phv-b" disabled=${!len} aria-label="A little later" onClick=${() => go(Math.min(len - .1, (at || 0) + .1))}>+0.1</button>
              <span class="phv-m">${len ? clock(at || 0) + ' of ' + clock(len) : 'Opening the video…'}</span></div>
            <div class="phv-m" style=${{ marginTop: '6px' }}>Slide to a sharp frame. The dashed box is what shows on the profile grid.</div>
          </div></div>` : null}
        ${shown === 'url' ? h`<div class="phv-cvs">
          ${value && value.url ? frame(h`<img src=${value.url} alt="Chosen cover"/>`) : null}
          <div><input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Cover picture" disabled=${busy} onChange=${e => { upload(e.target.files && e.target.files[0]); e.target.value = ''; }}/>
            <div class="phv-m" style=${{ marginTop: '6px' }}>${busy ? 'Uploading…' : '9:16, best 1080 × 1920. The dashed box is what shows on the profile grid.'}</div></div></div>` : null}
        ${shown === 'auto' && src ? h`<div class="phv-m">Instagram usually takes the first frame. It can be blurry.</div>` : null}
        ${err ? h`<div class="phv-m" role="alert" style=${{ color: '#b42318' }}>${err}</div>` : null}
      </div>`;
    }

    function PhoneForm({ row, kind, phone, tracks, own, connected, others, noFb: never, pages, showToast, reload }) {
      // the account only has to be logged in on the phone; it need not be connected in the dashboard
      const [acct, setAcct] = useState(null);       // null = the brand's own account
      const handle = clean(acct === null ? own : acct);
      const linked = !!connected && handle === clean(own);
      const page = (pages || {})[handle] || '', noFb = never || !page;   // Facebook only on the brand's own Page (292)
      const [asked, setAsked] = useState(false);
      const [when, setWhen] = useState(() => firstWhen(row));
      const [o, setO] = useState({ story: true, facebook: true, track: '', fallback: 'mcp', co: [], cover: undefined });
      const [coText, setCoText] = useState(null);   // null = the Add collaborator box is closed
      const [coErr, setCoErr] = useState('');
      const [orderOk, setOrderOk] = useState(false);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const slides = kind === 'carousel' && Array.isArray(row.preview_urls) ? row.preview_urls.filter(Boolean) : [];
      const slideKey = slides.join('|') + '|' + (row.drive_link || '');
      useEffect(() => { setOrderOk(false); }, [slideKey]);      // new slides or a new order: look again
      const set = (k, v) => setO(x => ({ ...x, [k]: v }));
      const caption = [String(row.caption || '').trim(), String(row.hashtags || '').trim()].filter(Boolean).join('\n\n');
      const accounts = (phone.accounts || []).map(clean);
      const theirs = others || {};
      const usedBy = handle && theirs[handle] ? theirs[handle].name : '';
      const looking = asked || !!phone.looking;
      const look = async () => {
        setAsked(true); setErr('');
        try { await rpcCall('phone_accounts_look', {}); await reload(); } catch (e) { setErr(errText(e)); } finally { setAsked(false); }
      };
      useEffect(() => { if (!phone.looking) return undefined; const t = setInterval(reload, 5000); return () => clearInterval(t); }, [phone.looking, reload]);
      useEffect(() => { if (handle && o.co.includes(handle)) set('co', o.co.filter(x => x !== handle)); }, [handle]);
      const onPhone = !!handle && (phone.accounts || []).map(clean).includes(clean(handle));

      const stop = [];
      if (!String(row.drive_link || '').trim()) stop.push('There is no file on this post. Upload the final file first.');
      if (!handle) stop.push('Pick the Instagram account to post on.');
      else if (!onPhone) stop.push('@' + clean(handle) + ' is not in the phone’s account list. If it is logged in there, press “Read the phone again”.');
      if (kind !== 'story') {
        if (!caption) stop.push('There is no caption on this post yet.');
        const len = Array.from(caption).length;
        if (len > 2200) stop.push('The caption is ' + len + ' characters. Instagram allows 2,200.');
        const tags = (caption.match(/#[\p{L}\p{N}_]+/gu) || []).length;
        if (tags > 30) stop.push('The caption has ' + tags + ' hashtags. Instagram allows 30.');
      }
      if (slides.length > 20) stop.push('This carousel has ' + slides.length + ' slides. Instagram allows 20.');
      const list = Array.isArray(tracks) ? tracks : [];
      const track = kind === 'reel' ? null : list.find(t => t.title + '|' + t.artist === o.track) || null;
      if (kind !== 'reel' && !list.length) stop.push('The instrumental list is empty. Add tracks to it first.');
      const needTrack = kind !== 'reel' && !track;
      const needOrder = kind === 'carousel' && !orderOk;
      const needCover = kind === 'reel' && o.cover === undefined;

      const coName = (v) => clean(String(v || '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/[/?].*$/, ''));
      const addCo = () => {
        const n = coName(coText);
        if (!n) { setCoText(null); setCoErr(''); return; }
        if (!/^[a-z0-9._]{1,30}$/.test(n)) { setCoErr('Type the Instagram username, like landmark.legacy_'); return; }
        if (n === clean(handle)) { setCoErr('That is the account that posts it.'); return; }
        if (!o.co.includes(n)) set('co', [...o.co, n]);
        setCoText(null); setCoErr('');
      };
      const send = async (now) => {
        if (busy) return;
        if (coText !== null && coText.trim()) { setCoErr('Press Add, or clear this box.'); return; }
        const d = now ? null : new Date(when);
        if (d && (isNaN(d) || d.getTime() < Date.now())) { setErr('Pick a time that is still to come, or press Post now.'); return; }
        if (usedBy && !confirm('@' + handle + ' is the account of ' + usedBy + '. Post this on it anyway?')) return;
        if (now && !confirm('Post this ' + KIND_WORD[kind] + ' on @' + handle + ' now?')) return;
        setBusy(true); setErr('');
        try {
          await rpcCall('phone_post_schedule', { p_post_id: row.id, p_when: d ? d.toISOString() : null, p_options: {
            kind, handle, highest_quality: true, fallback: linked ? o.fallback : 'alert',
            story: kind === 'story' || o.story, facebook: kind !== 'story' && !noFb && o.facebook,
            collaborators: kind === 'story' ? [] : o.co,
            cover: kind === 'reel' ? o.cover : null,
            music: track ? { title: track.title, artist: track.artist } : null,
            slide_count: kind === 'carousel' ? slides.length || null : null } });
          if (showToast) showToast(now ? 'The phone is posting it now' : 'Scheduled on the phone');
          await reload();
        } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
      };

      return h`<div class="phv-box">
        <div class="phv-top"><i class="ti ti-device-mobile" aria-hidden="true"></i>${handle ? '@' + clean(handle) : 'Office phone'}
          <span class="phv-state"><span class=${'phv-dot' + (phone.online ? ' ok' : '')}></span>${phone.online ? 'Phone connected' : 'Phone not connected'}</span></div>
        ${stop.length ? h`<div class="phv-bad" role="alert"><b>Fix this first.</b>${stop.map((t, i) => h`<div key=${i}>${t}</div>`)}</div>` : null}
        ${!phone.online ? h`<div class="phv-warn" role="status">You can still schedule. The phone has to be plugged in to the office PC, with the PC on, before the posting time.</div>` : null}

        <div>
          <label><span class="phv-l">Instagram account</span>
            <select class="phv-i" value=${onPhone ? handle : ''} onChange=${e => setAcct(e.target.value)}>
              <option value="">Pick an account</option>
              ${accounts.filter(a => !(theirs[a] && theirs[a].connected)).map(a => h`<option key=${a} value=${a}>${'@' + a + (theirs[a] ? ' (' + theirs[a].name + ')' : '')}</option>`)}
            </select></label>
          <div class="phv-row" style=${{ marginTop: '7px', alignItems: 'center' }}>
            <button type="button" class="phv-b" disabled=${looking || !phone.online} onClick=${look}>${looking ? 'Reading the phone…' : 'Read the phone again'}</button>
            <span class="phv-m">${looking ? 'About a minute. Leave the phone alone.' : phone.accounts_at ? 'List read ' + nice(phone.accounts_at) : 'For an account logged in just now'}</span></div>
          ${phone.look_error ? h`<div class="phv-m" role="alert" style=${{ color: '#b42318' }}>${phone.look_error}</div>` : null}
        </div>

        ${kind === 'carousel' ? h`<div>
          <span class="phv-l">Slide order</span>
          ${slides.length ? h`<ol class="phv-sl">${slides.map((u, i) => h`<li key=${i}><img src=${u} alt=${'Slide ' + (i + 1)} loading="lazy"/>${i + 1}</li>`)}</ol>`
            : h`<div class="phv-m">The slides have no preview yet. Open the Drive folder to check them.</div>`}
          <label class="phv-ck"><input type="checkbox" checked=${orderOk} onChange=${e => setOrderOk(e.target.checked)}/><span>I checked the slides. This order is right.</span></label>
        </div>` : null}

        ${kind === 'reel' ? h`<${CoverPick} row=${row} value=${o.cover} onChange=${c => set('cover', c)}/>` : null}

        ${kind !== 'story' && caption ? h`<div><span class="phv-l">Approved caption</span><div class="phv-cap" tabIndex="0">${caption}</div></div>` : null}

        <div class="phv-two">
          <label><span class="phv-l">Goes live (IST)</span>
            <input class="phv-i" type="datetime-local" value=${when} onInput=${e => setWhen(e.target.value)}/></label>
          ${kind !== 'reel' ? h`<label><span class="phv-l">Instrumental music</span>
            <select class="phv-i" value=${o.track} onChange=${e => set('track', e.target.value)}><option value="">Pick a track</option>
              ${MOODS.map(([k, l]) => { const g = list.filter(t => t.mood === k); return g.length ? h`<optgroup key=${k} label=${l}>${g.map(t => h`<option key=${t.title + t.artist} value=${t.title + '|' + t.artist}>${t.title} · ${t.artist}</option>`)}</optgroup>` : null; })}</select></label>`
            : h`<label class="phv-ck fix" style=${{ alignSelf: 'end' }}><input type="checkbox" checked=${true} disabled=${true}/><span>Upload at highest quality<br/><span class="phv-m">Always on</span></span></label>`}
        </div>

        ${kind !== 'story' ? h`<div>
          <span class="phv-l">Share it to</span>
          <label class="phv-ck"><input type="checkbox" checked=${o.story} onChange=${e => set('story', e.target.checked)}/><span>Story, together with the post</span></label>
          <label class="phv-ck"><input type="checkbox" checked=${!noFb && o.facebook} disabled=${!!noFb} onChange=${e => set('facebook', e.target.checked)}/><span>Facebook<br/><span class="phv-m">${never ? 'Always off for this brand: the linked Facebook is a personal profile' : page ? 'Only on the brand’s Page: ' + page : 'Off: no Facebook Page of this brand is connected. It goes to Instagram only'}</span></span></label>
        </div>` : null}

        ${kind !== 'story' ? h`<div>
          <span class="phv-l">Collaborators</span>
          ${o.co.length ? h`<div class="phv-row" style=${{ marginBottom: '8px' }}>${o.co.map(n => h`<span key=${n} class="phv-co">@${n}<button type="button" aria-label=${'Remove @' + n} onClick=${() => set('co', o.co.filter(x => x !== n))}><i class="ti ti-x" aria-hidden="true"></i></button></span>`)}</div>` : null}
          ${coText === null ? (o.co.length < 5 ? h`<button type="button" class="phv-b" onClick=${() => setCoText('')}><i class="ti ti-user-plus" aria-hidden="true"></i> Add collaborator</button>` : h`<div class="phv-m">Instagram allows 5.</div>`)
            : h`<div class="phv-row"><input class="phv-i" style=${{ flex: 1, width: 'auto', minWidth: '160px' }} autoFocus=${true} placeholder="Instagram username" aria-label="Collaborator’s Instagram username" value=${coText}
                onInput=${e => { setCoText(e.target.value); setCoErr(''); }} onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); addCo(); } }}/>
              <button type="button" class="phv-b" onClick=${addCo}>Add</button></div>`}
          ${coErr ? h`<div class="phv-m" role="alert" style=${{ color: '#b42318' }}>${coErr}</div>` : null}
          <div class="phv-m" style=${{ marginTop: '5px' }}>They get an invite on Instagram. The post shows on their profile once they accept.</div>
        </div>` : null}

        ${linked ? h`<label><span class="phv-l">If the phone can’t post it within 15 minutes</span>
          <select class="phv-i" value=${o.fallback} onChange=${e => set('fallback', e.target.value)}>
            <option value="mcp">${'Post it through MCP' + (kind === 'reel' ? (o.cover && o.co.length ? ', without the cover and collaborators' : o.cover ? ', without the cover' : o.co.length ? ', without collaborators' : '') : o.co.length ? ', without music and collaborators' : ', without music')}</option>
            <option value="alert">Don’t post it, alert me</option>
          </select></label>` : h`<div class="phv-m">If the phone can’t post it within 15 minutes, you get an alert. This account is not connected in the dashboard, so MCP can’t step in.</div>`}

        <details><summary>What the phone will do</summary>
          <ol class="phv-steps">${stepsFor(kind, o, clean(handle), slides.length).map((t, i) => h`<li key=${i}><i class="ti ti-circle" aria-hidden="true"></i>${t}</li>`)}</ol></details>

        ${err ? h`<div class="phv-bad" role="alert">${err}</div>` : null}
        <div class="phv-row">
          <button type="button" class="phv-b pri" disabled=${busy || stop.length > 0 || needOrder || needTrack || needCover} onClick=${() => send(false)}>Schedule on phone</button>
          <button type="button" class="phv-b" disabled=${busy || stop.length > 0 || needOrder || needTrack || needCover || !phone.online} onClick=${() => send(true)}>Post now</button>
        </div>
        ${(needOrder || needTrack || needCover) && !stop.length ? h`<div class="phv-m">${needCover ? 'Choose the cover to schedule.' : needTrack && needOrder ? 'Pick a track and tick the slide order to schedule.' : needTrack ? 'Pick a track to schedule.' : 'Tick the slide order to schedule.'}</div>` : null}
      </div>`;
    }

    function PhoneJob({ row, kind, job, handle, showToast, reload }) {
      const [busy, setBusy] = useState(false);
      const o = job.options || {};
      const steps = stepsFor(kind, o, clean(job.handle || handle), o.slide_count);
      const at = job.status === 'posted' ? steps.length : job.status === 'waiting' ? -1 : Number(job.step) || 0;
      const cancel = async () => {
        if (busy) return;
        setBusy(true);
        try { await rpcCall('phone_post_cancel', { p_post_id: row.id }); if (showToast) showToast(job.shared ? 'You can schedule it again' : 'Phone posting cancelled'); await reload(); }
        catch (e) { if (showToast) showToast(errText(e)); } finally { setBusy(false); }
      };
      const title = job.status === 'waiting' ? 'Scheduled for ' + nice(job.when)
        : job.status === 'working' ? 'The phone is posting it now' : job.status === 'posted' ? 'Posted ' + nice(job.posted_at)
        : job.status === 'sent_to_mcp' ? 'The phone could not post it, so it went through MCP' : 'The phone could not post it';
      return h`<div class="phv-box">
        <div class="phv-top" role="status"><i class="ti ti-device-mobile" aria-hidden="true"></i>${title}</div>
        ${job.error ? h`<div class="phv-bad" role="alert">${job.error}</div>` : null}
        ${o.facebook_note ? h`<div class="phv-m">${o.facebook_note}</div>` : null}
        <ol class="phv-steps">${steps.map((t, i) => {
          const c = i < at ? 'done' : i === at ? (job.status === 'failed' ? 'bad' : 'now') : '';
          const ic = c === 'done' ? 'ti-circle-check' : c === 'now' ? 'ti-loader-2 cu-spin' : c === 'bad' ? 'ti-circle-x' : 'ti-circle';
          return h`<li key=${i} class=${c}><i class=${'ti ' + ic} aria-hidden="true"></i><span>${t}</span></li>`; })}</ol>
        ${job.status === 'waiting' ? h`<div class="phv-m">${o.fallback === 'alert' ? 'If the phone can’t post it within 15 minutes, you get an alert.' : 'If the phone can’t post it within 15 minutes, it goes through MCP.'}</div>` : null}
        <div class="phv-row">
          ${job.permalink ? h`<a href=${job.permalink} target="_blank" rel="noopener">Open the live post</a>` : null}
          ${job.status === 'failed' && job.shared ? h`<button type="button" class="phv-b" disabled=${busy} onClick=${() => { if (confirm('Have you looked at the account? This post is not there?')) cancel(); }}>I looked. It is not on Instagram</button>` : null}
          ${job.status === 'waiting' ? h`<button type="button" class="phv-b" disabled=${busy} onClick=${cancel}>Cancel schedule</button>` : null}
        </div>
      </div>`;
    }

    // children = the usual MCP box. onVia tells the Post box which way is chosen.
    function PostVia({ row, currentUser, showToast, onVia, children }) {
      const role = currentUser && currentUser.role_level;
      const privileged = role === 'admin' || role === 'manager';
      const [s, setS] = useState(undefined);        // undefined = reading, false = not available here
      const [mcp, setMcp] = useState('');           // the state of a live MCP job, if any
      const [pick, setPick] = useState(null);       // what was clicked, until the server has it
      const id = row && row.id, cid = row && row.client_id;
      const load = useCallback(async () => {
        if (!privileged || !id) return;
        let r;
        try { r = await rpcCall('phone_post_get', { p_post_id: id }, { silentAuth: true }); }
        catch (_) { setS(false); return; }
        try {
          const jobs = await rpcCall('publish_jobs_list', { p_client_id: cid });
          const mine = (Array.isArray(jobs) ? jobs : []).filter(j => j.content_id === id).map(j => j.status);
          setMcp(['published', 'publishing', 'pending'].find(x => mine.includes(x)) || '');
          setS(r || false);
        } catch (_) { setS(false); }                // can't tell what MCP is doing: don't offer a second way
      }, [privileged, id, cid]);
      useEffect(() => { setS(undefined); setPick(null); load(); }, [load]);
      useEffect(() => { load(); }, [row && row.workflow_status, row && row.drive_link]);
      if (window.amsUseLive) window.amsUseLive(['phone_posts', 'publish_jobs', 'social_accounts'], load, { delay: 1200 });
      const job = s && s.job && s.job.status !== 'cancelled' ? s.job : null;
      const running = !!job && (job.status === 'working' || job.status === 'waiting');
      useEffect(() => { if (!running) return undefined; const t = setInterval(load, 5000); return () => clearInterval(t); }, [running, load]);

      const phoneBusy = !!job && (LIVE.includes(job.status) || (job.status === 'failed' && job.shared));
      const via = mcp ? 'mcp' : phoneBusy ? 'phone' : pick || (s && s.via) || 'mcp';
      useEffect(() => { if (onVia) onVia(s ? via : 'mcp'); }, [via, !!s]);
      if (!privileged || !s) return children;

      const choose = async (v) => {
        if (v === via) return;
        setPick(v);
        try { await rpcCall('phone_post_via', { p_post_id: id, p_via: v }); }
        catch (e) { setPick(null); if (showToast) showToast(errText(e)); }
      };
      const kind = kindOf(row);
      const ready = kind === 'story' || row.client_approval === 'approved';
      const opt = (v, title, sub, off) => h`<label class=${'phv-opt' + (via === v ? ' on' : '') + (off ? ' off' : '')}>
        <input type="radio" name=${'via-' + id} checked=${via === v} disabled=${off} onChange=${() => choose(v)}/><span><b>${title}</b><small>${sub}</small></span></label>`;
      return h`<div class="phv">
        <fieldset class="phv-pick"><legend>How should this go out?</legend>
          ${opt('mcp', 'Post through MCP', 'Automatic, as usual', phoneBusy)}
          ${opt('phone', 'Post via phone', kind === 'reel' ? 'Highest quality, Story and Facebook' : kind === 'story' ? 'With instrumental music' : 'With music, Story and Facebook', !!mcp)}
        </fieldset>
        ${mcp ? h`<div class="phv-m">${mcp === 'published' ? 'This post already went out through MCP.' : 'This post is set to go out through MCP. Cancel that schedule to use the phone.'}</div>` : null}
        ${via === 'mcp' ? children
          : !ready ? h`<div class="phv-box"><div class="phv-m">Once the client approves this post, you can schedule it on the phone here.</div></div>`
          : job && (LIVE.includes(job.status) || job.status === 'sent_to_mcp') ? h`<${PhoneJob} row=${row} kind=${kind} job=${job} handle=${s.handle} showToast=${showToast} reload=${load}/>`
          : h`<${React.Fragment}>
              ${job && job.status === 'failed' ? h`<${PhoneJob} row=${row} kind=${kind} job=${job} handle=${s.handle} showToast=${showToast} reload=${load}/>` : null}
              ${job && job.status === 'failed' && job.shared ? null : h`<${PhoneForm} key=${id} row=${row} kind=${kind} phone=${s.phone || {}} tracks=${s.tracks} own=${s.handle || ''} noFb=${!!s.no_facebook} pages=${s.facebook_pages} connected=${s.connected} others=${s.others} showToast=${showToast} reload=${load}/>`}<//>`}
      </div>`;
    }
    return { PostVia };
  }
  window.AMS_PHONE_POST = { buildPhonePost, kindOf, stepsFor };
})();
