/* ==========================================================================
 * posts.js — everything a post needs, inside the task window.
 *
 * window.AMS_POSTS.buildPosts(deps) → registers into window.AMS_EXT:
 *   postBox            postbox          the Post box under the brief (tasks.js PostBlock renders it):
 *                                       live Instagram / Facebook / YouTube view of the file with the
 *                                       caption edited inside it, the post's details, the next step
 *                                       (Send to client …) and publishing.
 *   taskPanelSections  post_refs        reference links, at the top of the task
 *                      post_client_chat "Client chat" tab beside Comments (post_comments, two-way)
 *   postProps          ready / live     the post's two dates in the task's fields: "Ready by" and "Goes live"
 *   postBrief          brief_slots      the rest of the Brief block: Format and "Notes for the maker"
 *
 * Clean-up of 21 Dec 2026 (migration 256), rows R1-R8 of the review:
 *   one status      the task's Status button. The five-step strip and the Client dropdown are gone; a phone
 *                   approval is the "Client approved on call" button.
 *   two dates       "Ready by" and "Goes live", once each, in the task's fields. The deadline card is gone.
 *   one Brief       references, text on the creative, format, notes for the maker. The old Designer / Editor /
 *                   Shoot notes still show when they hold text; new notes go to content.notes.
 *   What to change  one box for every send-back (client, manager, spelling). It reads the LAST entry of
 *                   content.sendbacks, so an old client remark never shows on a later round.
 *   Changes asked   every earlier send-back, newest first, in every status (23 Dec 2026): the reviewer must see
 *                   what was asked after the post comes back In Review. SendbackHistory; never hide it by status.
 *   I'm blocked     the maker says why (content.blocked_*); the post is not late while blocked.
 *
 * Spelling check (migrations 227, 233): every uploaded file is proofread by the server. SpellCard shows the
 * result in the Post box, with a picture of each place. A sure mistake = "Upload failed": the post is back with
 * its maker until a corrected file is uploaded (or an admin/manager says it is not one). A doubtful place or a
 * caption typo only shows "Please look".
 *
 * WHY (2026-11-26): the "Open full editor" button is gone. The old full editor (PostPanel) is no
 * longer reachable from a task; what it had that the task window lacked now lives here — the AI
 * caption, posting date/time, client approval, scope, version history, brand guide, the client's
 * comments and the send-to-client step. Sending to the client is done by the database (migration
 * 209: new round, version snapshot, client notified), so the status picker and this button behave
 * the same.
 *
 * The brief is the task's own Description (tasks.description ⇄ content.concept), so no Concept box.
 * Fields that fire notifications in PostPanel (status, assignee) stay with TaskPanel's own pickers.
 *
 * Designer first: a maker sees their deadline, what to change, their notes and their file before any
 * posting detail; posting is one line. Admins and managers get the next step and Publish beside the
 * preview. On a phone a maker's Upload button stays pinned to the bottom until they reach the file.
 *
 * Concurrency is guarded as PostPanel did: compare updated_at/updated_by before saving and refuse to
 * overwrite someone else. Fails open: no content_id, no deps, or a missing RPC → the section hides.
 * ==========================================================================*/
(function () {
  function buildPosts(deps) {
    const d = deps || {};
    const React = d.React, h = d.h;
    const useState = d.useState, useEffect = d.useEffect, useCallback = d.useCallback, useRef = d.useRef;
    const db = d.db, rpcCall = d.rpcCall, dbInsert = d.dbInsert, supabase = d.supabase;
    const PublishSection = d.PublishSection;
    // "Post through MCP" / "Post via phone" (phone_post.js). Not loaded: the usual box shows by itself.
    const PostVia = d.PostVia || (({ children }) => children);
    const taskBus = d.taskBus;
    const POST_TYPES = d.POST_TYPES || [];
    const generatePostCaption = d.generatePostCaption, generatePostPreview = d.generatePostPreview;
    const insertNotif = d.insertNotif, notifyContent = d.notifyContent;
    const ensureScopeInstance = d.ensureScopeInstance, handleOosMarked = d.handleOosMarked;
    const BrandGuidelines = d.BrandGuidelines;
    const SB_URL = d.SB_URL, sbHeaders = d.sbHeaders;
    if (!React || !h || !db || !rpcCall) return {};
    const Fragment = React.Fragment;

    const EXT = (window.AMS_EXT = window.AMS_EXT || {});
    const reg = (key, item) => {
      const k = item.id || item.key || item.type;
      EXT[key] = (EXT[key] || []).filter(x => (x.id || x.key || x.type) !== k).concat(item);
    };
    const toastOf = (p) => (m) => { if (p && p.showToast) p.showToast(m); else if (window.showToast) window.showToast(m); };

    // ---- one-time styles ---------------------------------------------------
    if (!document.getElementById('ams-posts-styles')) {
      const st = document.createElement('style');
      st.id = 'ams-posts-styles';
      st.textContent = `
      .pf-grid{display:flex;flex-direction:column;gap:2px}
      .pf-row{display:grid;grid-template-columns:132px minmax(0,1fr);gap:10px;align-items:flex-start;padding:5px 0}
      .pf-k{display:flex;align-items:center;gap:7px;color:var(--cu-t2,#5c5c66);font-size:12.5px;padding-top:6px}
      .pf-k i{font-size:14px}
      .pf-v{min-width:0}
      .pf-in{width:100%;border:1px solid transparent;border-radius:var(--cu-radius,8px);background:transparent;
        color:var(--cu-t1,#1f1f23);font:inherit;font-size:13px;padding:5px 8px;resize:vertical}
      .pf-in:hover{background:var(--cu-bg2,#f6f6f7)}
      .pf-in:focus{outline:none;border-color:var(--cu-accent,#ff00ee);background:var(--cu-bg,#fff)}
      .pf-in::placeholder{color:var(--cu-t3,#8b8b93)}
      .pf-ta{min-height:34px;line-height:1.5}
      .pf-hint{font-size:11.5px;color:var(--cu-t3,#8b8b93);padding:2px 8px 0}
      .pf-warn{display:flex;align-items:flex-start;gap:8px;border:1px solid #f5c2c7;background:#fff5f5;color:#b42318;
        border-radius:var(--cu-radius,8px);padding:8px 10px;font-size:12.5px;margin-bottom:8px}
      .pf-x{border:none;background:transparent;color:var(--cu-t3,#8b8b93);cursor:pointer;padding:2px;line-height:1}
      .pf-x:hover{color:#b42318}
      .pf-refbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:8px 0 2px;padding:8px 10px;background:var(--cu-bg2,#f6f6f7);border-radius:var(--cu-radius,8px)}
      .pf-refbar .lbl{display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:600;color:var(--cu-t2,#5c5c66);margin-right:4px}
      .pf-refbar .lbl i{font-size:15px;color:var(--cu-accent-ink,#a8009c)}
      .pf-chip{display:inline-flex;align-items:center;gap:5px;height:26px;max-width:260px;padding:0 4px 0 9px;background:var(--cu-bg,#fff);border:1px solid var(--cu-bd,#e8e8eb);border-radius:13px;font-size:12.5px}
      .pf-chip a,.pf-chip span{color:var(--cu-accent-ink,#a8009c);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .pf-chip span{color:var(--cu-t1,#1f1f23)}
      .pf-chip a:hover{text-decoration:underline}
      @media(pointer:coarse),(max-width:760px){.pf-chip{height:36px}.pf-chip a{padding:9px 0}.pf-chip .pf-x{padding:8px}.pf-refadd{height:36px}}
      .pf-chip>i{font-size:14px;color:var(--cu-t3,#8b8b93)}
      .pf-chip .pf-x{opacity:.55}
      .pf-chip:hover .pf-x{opacity:1}
      .pf-refadd{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border:1px dashed var(--cu-bd,#e8e8eb);border-radius:13px;background:transparent;color:var(--cu-t2,#5c5c66);font:12.5px Inter,system-ui,sans-serif;cursor:pointer}
      .pf-refadd:hover{color:var(--cu-t1,#1f1f23);border-color:var(--cu-t3,#8b8b93)}
      .pf-refin{height:26px;min-width:240px;flex:1;max-width:420px;border:1px solid var(--cu-accent,#ff00ee);border-radius:13px;background:var(--cu-bg,#fff);color:var(--cu-t1,#1f1f23);font:12.5px Inter,system-ui,sans-serif;padding:0 10px}
      .pf-refin:focus{outline:none}

      /* the Post box */
      .pbx{border:1px solid var(--cu-bd);border-radius:12px;background:var(--cu-bg);overflow:hidden}
      .pbx-hd{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:11px 16px;border-bottom:1px solid var(--cu-bd);background:var(--cu-bg2)}
      .pbx-hd h2{margin:0;font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px}
      .pbx-hd h2 i{color:var(--cu-accent-ink);font-size:17px}
      .pbx-steps{list-style:none;margin:0 0 0 auto;padding:0;display:flex;align-items:center;gap:4px;font-size:12px;overflow-x:auto;max-width:100%}
      .pbx-steps li{display:flex;align-items:center;gap:4px;white-space:nowrap;color:var(--cu-t2)}
      .pbx-steps li.done{color:#1a7f4b}
      html.dark .pbx-steps li.done{color:#5ee08f}
      .pbx-steps li.now{height:24px;padding:0 10px;border-radius:12px;background:var(--cu-accent-ink);color:#fff;font-weight:600}
      .pbx-steps li.sep{width:14px;height:1px;background:var(--cu-bd2);flex-shrink:0}
      .pbx-body{display:flex;flex-wrap:wrap;gap:24px;padding:18px 16px}
      .pbx-l{flex:0 1 360px;min-width:0;display:flex;flex-direction:column;gap:10px}
      .pbx-r{flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:16px}
      .pbx-pad{padding:14px 16px 0}
      .pbx-tabs{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .pbx-plat{display:flex;gap:2px;padding:3px;border-radius:18px;background:var(--cu-bg3)}
      .pbx-plat button,.pbx-view button{height:30px;padding:0 12px;border:none;border-radius:15px;background:transparent;color:var(--cu-t2);font:500 12.5px Inter,system-ui,sans-serif;cursor:pointer}
      .pbx-plat button[aria-selected=true]{background:var(--cu-t1);color:var(--cu-bg)}
      .pbx-view{display:flex;border:1px solid var(--cu-bd2);border-radius:8px;overflow:hidden}
      .pbx-view button{border-radius:0;padding:0 10px}
      .pbx-view button[aria-pressed=true]{background:var(--cu-t1);color:var(--cu-bg)}
      .pbx-frame{border:1px solid var(--cu-bd);border-radius:14px;overflow:hidden;background:var(--cu-bg);box-shadow:0 8px 24px rgba(20,20,30,.08)}
      .pbx-fh{display:flex;align-items:center;gap:10px;padding:10px 12px;min-width:0}
      .pbx-av{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;color:#fff;font-size:11px;font-weight:700;flex-shrink:0}
      .pbx-av.ig{box-shadow:0 0 0 2px var(--cu-bg),0 0 0 3.5px #c13584}
      .pbx-av.fb{border-radius:50%}
      .pbx-fn{flex:1;min-width:0;display:flex;flex-direction:column}
      .pbx-fn b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .pbx-fn span{font-size:11.5px;color:var(--cu-t2);display:flex;align-items:center;gap:4px}
      .pbx-media .cu-post-th{aspect-ratio:var(--pbx-ar,4/5);border-radius:0;width:100%;max-height:640px}
      .pbx-media .cu-post-th>i{font-size:34px}
      .pbx-icons{display:flex;align-items:center;gap:14px;padding:10px 12px 2px;color:var(--cu-t1);font-size:22px}
      .pbx-icons.fb{gap:0;justify-content:space-around;font-size:13px;color:var(--cu-t2);border-top:1px solid var(--cu-bd);margin:6px 12px 0;padding:6px 0}
      .pbx-icons.fb span{display:inline-flex;align-items:center;gap:6px}
      .pbx-icons.fb i{font-size:18px}
      .pbx-cap{padding:6px 12px 12px;display:flex;flex-direction:column;gap:6px}
      .pbx-cap label{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;color:var(--cu-accent-ink)}
      .pbx-cap textarea{width:100%;min-height:120px;padding:7px 9px;border:1px dashed rgba(168,0,156,.38);border-radius:8px;background:var(--cu-bg);color:var(--cu-t1);font:13.5px/1.5 Inter,system-ui,sans-serif;resize:vertical}
      .pbx-cap textarea:focus{outline:none;border-style:solid;border-color:var(--cu-accent)}
      .pbx-capbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .pbx-count{margin-left:auto;font-size:11.5px;color:var(--cu-t2);font-variant-numeric:tabular-nums}
      .pbx-count.over{color:#b42318;font-weight:600}
      .pbx-hint{font-size:11.5px;line-height:1.45;color:var(--cu-t2)}
      .pbx-hint.bar{padding:2px 8px;border-left:2px solid rgba(168,0,156,.38)}
      .pbx-tools{display:flex;flex-direction:column;gap:8px}
      .pbx-links{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12.5px}
      .pbx-link{display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:0;border:none;background:none;color:var(--cu-accent-ink);font:inherit;cursor:pointer;text-decoration:none}
      .pbx-link:hover{text-decoration:underline}
      .pbx-dl{margin:0;display:grid;grid-template-columns:118px minmax(0,1fr);column-gap:12px;row-gap:4px;font-size:13px;align-items:center}
      .pbx-dl dt{color:var(--cu-t2);min-height:32px;display:flex;align-items:center}
      .pbx-dl dd{margin:0;min-height:32px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
      .pbx-sel,.pbx-date{height:30px;max-width:100%;border:1px solid var(--cu-bd);border-radius:6px;background:var(--cu-bg);color:var(--cu-t1);font:13px Inter,system-ui,sans-serif;padding:0 6px}
      .pbx-sel:hover,.pbx-date:hover{border-color:var(--cu-bd2)}
      .pbx-sel:focus,.pbx-date:focus{outline:none;border-color:var(--cu-accent)}
      .pbx-ok{color:#1a7f4b;font-weight:500}.pbx-warn{color:#b45309;font-weight:500}.pbx-bad{color:#b42318;font-weight:500}
      html.dark .pbx-ok{color:#5ee08f}html.dark .pbx-warn{color:#fbbf24}html.dark .pbx-bad{color:#ff8a80}
      .pbx-changes{padding:10px 12px;border-radius:8px;background:var(--cu-bg2);font-size:13.5px;line-height:1.5}
      .pbx-changes.open{background:#fff8f3;border:1px solid #f0d3bd}
      html.dark .pbx-changes.open{background:rgba(180,83,9,.14);border-color:rgba(251,191,36,.3)}
      .pbx-changes-k{font-size:12px;font-weight:600;color:var(--cu-t2);margin-bottom:2px}
      .pbx-sp{display:flex;align-items:flex-start;gap:8px;padding:8px 12px;border-radius:8px;background:var(--cu-bg2);font-size:13px;line-height:1.5;color:var(--cu-t2)}
      .pbx-sp>i{font-size:16px;margin-top:2px;flex-shrink:0}
      .pbx-sp.ok>i{color:#15803d}
      .pbx-sp.bad{display:block;padding:12px 14px;background:#fff5f5;border:2px solid #dc2626;color:var(--cu-t1)}
      html.dark .pbx-sp.bad{background:rgba(220,38,38,.12)}
      .pbx-sp-h{display:flex;align-items:center;gap:7px;font-size:14.5px;font-weight:700;color:#b42318;margin-bottom:6px}
      html.dark .pbx-sp-h{color:#fca5a5}
      .pbx-sp-h i{font-size:18px}
      .pbx-sp-l{list-style:none;margin:0 0 8px;padding:0;display:flex;flex-direction:column;gap:6px}
      .pbx-sp-l li{font-size:13.5px;line-height:1.45}
      .pbx-sp-w{font-size:11px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:var(--cu-t3);margin-right:6px}
      .pbx-sp-l s{color:#b42318;text-decoration-thickness:1.5px}
      html.dark .pbx-sp-l s{color:#fca5a5}
      .pbx-sp-l b{color:#15803d;font-weight:700}
      html.dark .pbx-sp-l b{color:#86efac}
      .pbx-sp-c{display:block;font-size:12px;color:var(--cu-t3)}
      .pbx-sp-img{display:block;width:fit-content;max-width:100%;margin-top:6px}
      .pbx-sp-img img{display:block;max-width:min(100%,420px);max-height:170px;border-radius:6px;border:1px solid var(--cu-bd)}
      .pbx-sp-k{font-size:12.5px;font-weight:600;color:var(--cu-t2);margin:2px 0 6px}
      .pbx-sp.look{display:block;padding:12px 14px;background:#fffbeb;border:1.5px solid #f59e0b;color:var(--cu-t1)}
      html.dark .pbx-sp.look{background:rgba(245,158,11,.12)}
      .pbx-sp.look .pbx-sp-h{color:#92400e}
      html.dark .pbx-sp.look .pbx-sp-h{color:#fcd34d}
      .pbx-sp-n{font-size:12.5px;color:var(--cu-t2);margin-bottom:8px}
      .pbx-sp .pbx-row{margin-top:0}
      .pbx-sp-link{border:none;background:transparent;color:inherit;text-decoration:underline;cursor:pointer;padding:0;font:inherit}
      .pbx-spchip{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;background:var(--cu-bg3,#efeff1);color:var(--cu-t2)}
      .pbx-spchip i{font-size:14px}
      .pbx-spchip.ok{background:#dcfce7;color:#15803d}
      .pbx-spchip.bad{background:#fee2e2;color:#b42318}
      .pbx-spchip.warn{background:#fef3c7;color:#92400e}
      html.dark .pbx-spchip.ok{background:rgba(34,197,94,.2);color:#86efac}
      html.dark .pbx-spchip.bad{background:rgba(220,38,38,.22);color:#fca5a5}
      html.dark .pbx-spchip.warn{background:rgba(245,158,11,.2);color:#fcd34d}
      .pbx-spgate{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border-radius:8px;font-size:13px;line-height:1.45;font-weight:600;margin-bottom:8px}
      .pbx-spgate i{font-size:17px;flex-shrink:0;margin-top:1px}
      .pbx-spgate.ok{background:#dcfce7;color:#15803d}
      .pbx-spgate.bad{background:#fee2e2;color:#b42318;border:1.5px solid #dc2626}
      .pbx-spgate.warn{background:#fef3c7;color:#92400e}
      html.dark .pbx-spgate.ok{background:rgba(34,197,94,.16);color:#86efac}
      html.dark .pbx-spgate.bad{background:rgba(220,38,38,.18);color:#fca5a5}
      html.dark .pbx-spgate.warn{background:rgba(245,158,11,.16);color:#fcd34d}
      .pbx-changes.open .pbx-changes-k{color:#9a3f06}
      html.dark .pbx-changes.open .pbx-changes-k{color:#fbbf24}
      .pbx-step{border:1px solid rgba(168,0,156,.3);border-radius:10px;padding:14px;background:rgba(168,0,156,.04);display:flex;flex-direction:column;gap:10px}
      .pbx-step-k{font-size:11px;font-weight:700;letter-spacing:.06em;color:var(--cu-accent-ink)}
      .pbx-step-t{font-size:14px;font-weight:600}
      .pbx-row{display:flex;gap:8px;flex-wrap:wrap}
      .pbx-big{height:40px;padding:0 16px;font-size:13.5px}
      .pbx-locked{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:8px;background:var(--cu-bg2);font-size:12.5px;color:var(--cu-t2)}
      .pbx-posting{padding:12px 14px;border-radius:10px;background:var(--cu-bg2);display:flex;flex-direction:column;gap:4px;font-size:13px;line-height:1.5;color:var(--cu-t2)}
      .pbx-posting b{color:var(--cu-t1);font-size:14px;display:flex;align-items:center;gap:8px}
      .pbx-notes{border-top:1px solid var(--cu-bd);padding:6px 16px 12px}
      .pbx-notes.first{border-top:none;padding-top:12px}
      .pbx-notes-btn{display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 4px;margin-left:-4px;border:none;border-radius:6px;background:transparent;color:var(--cu-t2);font:500 13px Inter,system-ui,sans-serif;cursor:pointer;text-align:left}
      .pbx-notes-btn:hover{color:var(--cu-t1);background:var(--cu-bg3)}
      .pbx-modal{position:fixed;inset:0;z-index:1000;background:rgba(10,10,14,.45);display:flex;align-items:center;justify-content:center;padding:16px}
      .pbx-card{width:min(620px,100%);max-height:88vh;overflow:auto;background:var(--cu-bg);color:var(--cu-t1);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.25)}
      .pbx-card-hd{display:flex;align-items:center;gap:8px;padding:12px 14px 12px 18px;border-bottom:1px solid var(--cu-bd);position:sticky;top:0;background:var(--cu-bg)}
      .pbx-ver{padding:14px 18px;border-bottom:1px solid var(--cu-bd);display:flex;flex-direction:column;gap:8px;font-size:13px}
      .pbx-ver-imgs{display:flex;gap:6px;flex-wrap:wrap}
      .pbx-ver-imgs img{width:72px;height:90px;object-fit:cover;border-radius:6px;border:1px solid var(--cu-bd)}
      .pbx-due{display:flex;flex-direction:column;gap:8px;margin:2px 0 14px;padding:12px 14px;border-radius:12px;background:#fff8f3;border:1px solid #f0d3bd}
      html.dark .pbx-due{background:rgba(180,83,9,.12);border-color:rgba(251,191,36,.28)}
      .pbx-due-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px}
      .pbx-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;background:#b45309;color:#fff;font-size:11px;font-weight:700;letter-spacing:.03em}
      .pbx-badge.make{background:var(--cu-accent-ink)}
      .pbx-due-main{display:flex;align-items:center;gap:10px}
      .pbx-due-main>i{font-size:22px;color:#b45309}
      .pbx-due-main b{display:block;font-size:15px}
      .pbx-due-main small{display:block;font-size:12.5px;color:var(--cu-t2)}
      .pbx-left{margin-left:auto;font-size:12.5px;font-weight:600;color:#9a3f06;white-space:nowrap}
      .pbx-left.late{color:#b42318}
      html.dark .pbx-left{color:#fbbf24}
      .pbx-pin{display:none}
      .pbx-blocked{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:10px 12px;border-radius:8px;background:#fff5f5;border:1.5px solid #dc2626;font-size:13.5px;line-height:1.45}
      html.dark .pbx-blocked{background:rgba(220,38,38,.12)}
      .pbx-blocked>i{font-size:18px;color:#b42318;margin-top:1px}
      .pbx-blocked b{color:#b42318}
      html.dark .pbx-blocked b,html.dark .pbx-blocked>i{color:#fca5a5}
      .pbx-blocked small{display:block;font-size:12px;color:var(--cu-t2)}
      .pbx-ask{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:8px;background:var(--cu-bg2);font-size:13px}
      .pbx-ask input{height:32px;border:1px solid var(--cu-bd2);border-radius:6px;background:var(--cu-bg);color:var(--cu-t1);font:13px Inter,system-ui,sans-serif;padding:0 8px}
      .pbx-ask input:focus{outline:none;border-color:var(--cu-accent)}
      .pbx-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
      .pbx-chipbtn{height:30px;padding:0 12px;border:1px solid var(--cu-bd2);border-radius:15px;background:var(--cu-bg);color:var(--cu-t1);font:500 12.5px Inter,system-ui,sans-serif;cursor:pointer}
      .pbx-chipbtn:hover{border-color:var(--cu-accent);color:var(--cu-accent-ink)}
      .pbx-chipbtn:disabled{opacity:.55;cursor:default}
      .pbx-why{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:11px;background:rgba(168,0,156,.1);color:var(--cu-accent-ink);font-size:11.5px;font-weight:600;margin-left:6px}
      .pbx-wtc{display:flex;flex-direction:column;gap:8px}
      .pbx-sbh + .pbx-sbh{border-top:1px solid var(--cu-bd);padding-top:8px}
      .pbx-wtc-note{white-space:pre-wrap;word-break:break-word}
      .pbx-slot{display:flex;flex-direction:column;gap:4px;margin-top:10px}
      .pbx-slot-k{font-size:12px;font-weight:600;color:var(--cu-t2)}
      .pbx-slot .pf-in{border-color:var(--cu-bd,#e8e8eb)}
      .pbx-bnr{display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border-radius:8px;background:#fef3c7;color:#92400e;font-size:13px;line-height:1.45}
      .pbx-bnr i{font-size:16px;flex-shrink:0;margin-top:1px}
      html.dark .pbx-bnr{background:rgba(245,158,11,.16);color:#fcd34d}
      .pbx-ticks{display:flex;flex-wrap:wrap;gap:6px 16px}
      .pbx-tick{display:inline-flex;align-items:center;gap:7px;min-height:28px;font-size:13px;color:var(--cu-t1);cursor:pointer}
      .pbx-tick input{width:16px;height:16px;margin:0;accent-color:var(--cu-accent,#ff00ee);cursor:pointer}
      .pbx-tick input:focus-visible{outline:2px solid var(--cu-accent,#ff00ee);outline-offset:2px}
      @media(pointer:coarse),(max-width:760px){.pbx-tick{min-height:40px}.pbx-tick input{width:20px;height:20px}}
      .pbx-hold{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:8px;background:var(--cu-bg2);border:1.5px solid var(--cu-bd2);font-size:13.5px;line-height:1.45}
      .pbx-hold>i{font-size:18px;color:var(--cu-t2);margin-top:1px}
      .pbx-hold small{display:block;font-size:12px;color:var(--cu-t2)}
      .pbx-old{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:13px;line-height:1.5;color:var(--cu-t1)}
      .pbx-old li{white-space:pre-wrap;word-break:break-word}
      .pbx-old span{font-size:11.5px;font-weight:600;color:var(--cu-t2);margin-right:6px}
      .pbx-left2{font-size:12.5px;font-weight:600;color:#9a3f06;white-space:nowrap}
      .pbx-left2.late{color:#b42318}
      html.dark .pbx-left2{color:#fbbf24}
      @keyframes pbx-pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,0,238,0)}50%{box-shadow:0 0 0 6px rgba(255,0,238,.35)}}
      .pbx-pulse{animation:pbx-pulse 1s ease-in-out 3}
      @media(max-width:760px){.pbx-chipbtn{height:38px}.pbx-ask input{height:40px;font-size:15px}}
      .pcc{display:flex;flex-direction:column;gap:10px;font-size:13px}
      .pcc-note{font-size:12px;color:var(--cu-t2);line-height:1.45}
      .pcc-msg{padding:9px 11px;border-radius:10px;background:var(--cu-bg);border:1px solid var(--cu-bd);line-height:1.5}
      .pcc-msg.cl{background:rgba(255,0,238,.07);border-color:rgba(168,0,156,.2)}
      .pcc-hd{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--cu-t2);margin-bottom:3px;flex-wrap:wrap}
      .pcc-hd b{color:var(--cu-t1)}
      .pcc-msg.cl .pcc-hd b{color:var(--cu-accent-ink)}
      .pcc-tag{font-size:9.5px;font-weight:700;letter-spacing:.04em;padding:1px 6px;border-radius:8px;background:rgba(168,0,156,.12);color:var(--cu-accent-ink)}
      .pcc-body{white-space:pre-wrap;word-break:break-word}
      .pcc-att{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,80px));gap:5px;margin-top:6px}
      .pcc-att a{display:block;aspect-ratio:1/1;border-radius:6px;overflow:hidden;border:1px solid var(--cu-bd)}
      .pcc-att img{width:100%;height:100%;object-fit:cover;display:block}
      .pcc-box{display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--cu-bd);padding-top:10px}
      .pcc-box textarea{width:100%;min-height:64px;padding:8px 10px;border:1px solid var(--cu-bd2);border-radius:8px;background:var(--cu-bg);color:var(--cu-t1);font:13px/1.5 Inter,system-ui,sans-serif;resize:vertical}
      .pcc-box textarea:focus{outline:none;border-color:var(--cu-accent)}
      .pbx button:focus-visible,.pbx a:focus-visible,.pbx select:focus-visible,.pbx input:focus-visible,.pbx-pin button:focus-visible,.pcc button:focus-visible,.pbx-blocked button:focus-visible,.pbx-ask button:focus-visible{outline:2px solid var(--cu-accent);outline-offset:2px}
      @media(max-width:760px){
        .pbx-hd{padding:10px 12px}
        .pbx-steps{margin:0;width:100%}
        .pbx-body{padding:14px 12px;gap:18px}
        .pbx-l,.pbx-r{flex:1 1 100%}
        .pbx-frame{margin:0 -12px;border-radius:0;border-left:none;border-right:none;box-shadow:none}
        .pbx-media .cu-post-th{max-height:none}
        .pbx-cap textarea{font-size:15px}
        .pbx-dl{grid-template-columns:108px minmax(0,1fr)}
        .pbx-sel,.pbx-date{height:38px}
        .pbx-notes{padding:6px 12px 12px}
        .pbx-pad{padding:12px 12px 0}
        .pbx-pin{display:block;position:fixed;left:0;right:0;bottom:0;z-index:950;padding:10px 16px calc(12px + env(safe-area-inset-bottom,0px));background:var(--cu-bg);border-top:1px solid var(--cu-bd);box-shadow:0 -8px 24px rgba(20,20,30,.1)}
        .pbx-pin button{width:100%;height:50px;font-size:15px}
        .pbx-pin small{display:block;text-align:center;font-size:11.5px;color:var(--cu-t2);margin-bottom:6px}
      }`;
      document.head.appendChild(st);
    }

    // ---- small helpers -----------------------------------------------------
    const ymd = (v) => (v ? String(v).slice(0, 10) : '');
    const asDay = (v) => { const s = ymd(v); return s ? new Date(s + 'T00:00:00') : null; };
    const dayFmt = (v, o) => { const x = asDay(v); return x && !isNaN(x) ? x.toLocaleDateString('en-IN', o || { weekday: 'short', day: 'numeric', month: 'short' }) : ''; };
    const timeFmt = (t) => {
      if (!t || !/^\d{1,2}:\d{2}/.test(String(t))) return '';
      const [H, M] = String(t).slice(0, 5).split(':').map(Number);
      const x = new Date(); x.setHours(H, M, 0, 0);
      return x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(/\s?(am|pm)$/i, (m) => ' ' + m.trim().toUpperCase());
    };
    const myUser = (u) => { if (u && (u.role_level || u.name)) return u; try { return JSON.parse(localStorage.getItem('ams_user') || 'null') || {}; } catch (_) { return {}; } };
    const isPriv = (u) => ['admin', 'manager'].includes(myUser(u).role_level);
    const typeLabel = (t) => { const x = POST_TYPES.find(p => p.key === t); return x ? x.label : (t ? t[0].toUpperCase() + t.slice(1) : 'Post'); };
    const initials = (s) => String(s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
    const STAGE_OF = { briefed: 'make', in_production: 'make', revision: 'make', in_review: 'review', review: 'review', sent_to_client: 'client', approved: 'publish', completed: 'publish', scheduled: 'publish', missed: 'publish', posted: 'live' };
    const stageOf = (st) => STAGE_OF[st] || 'make';
    const copy = async (text) => {
      try { await navigator.clipboard.writeText(text); return true; }
      catch (_) {
        try { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); return true; } catch (__) { return false; }
      }
    };

    // The brand's display bits (handle, colour, phone). A column list, never select=*.
    const clientCache = {};
    function useClient(id) {
      const [c, setC] = useState(id ? clientCache[id] || null : null);
      useEffect(() => {
        if (!id) { setC(null); return undefined; }
        if (clientCache[id]) { setC(clientCache[id]); return undefined; }
        let stop = false;
        const cols = 'id,name,instagram_handle,brand_color_primary,contact_phone';
        const req = SB_URL && sbHeaders
          ? fetch(SB_URL + '/rest/v1/clients?select=' + cols + '&id=eq.' + id, { headers: sbHeaders() }).then(r => (r.ok ? r.json() : []))
          : Promise.resolve([]);
        req.then(rows => { const r = rows && rows[0]; if (r) { clientCache[id] = r; if (!stop) setC(r); } }).catch(() => { });
        return () => { stop = true; };
      }, [id]);
      return c;
    }

    // ---- an inline field that saves on blur --------------------------------
    function Field({ value, onSave, placeholder, multiline, rows, disabled, type, id }) {
      const [v, setV] = useState(value == null ? '' : String(value));
      const [busy, setBusy] = useState(false);
      const last = useRef(value == null ? '' : String(value));
      useEffect(() => {
        const next = value == null ? '' : String(value);
        if (next !== last.current) { last.current = next; setV(next); }
      }, [value]);
      const commit = async () => {
        if (v === last.current || busy) return;
        const prev = last.current;
        last.current = v;
        setBusy(true);
        try { await onSave(v === '' ? null : v); }
        catch (e) { last.current = prev; setV(prev); }
        finally { setBusy(false); }
      };
      const common = {
        id, class: 'pf-in' + (multiline ? ' pf-ta' : ''), value: v, placeholder: placeholder || 'Empty',
        disabled: !!(disabled || busy),
        onInput: (e) => setV(e.target.value),
        onBlur: commit,
        onKeyDown: (e) => {
          if (e.key === 'Escape') { setV(last.current); e.target.blur(); }
          if (e.key === 'Enter' && !multiline) e.target.blur();
        },
      };
      return multiline
        ? h`<textarea ...${common} rows=${rows || 2}></textarea>`
        : h`<input ...${common} type=${type || 'text'}/>`;
    }

    // ---- reference links (newline-separated in content.reference_links) -----
    const refChip = (r) => {
      let host = '';
      try { host = new URL(r).hostname.replace(/^www\./, ''); } catch (e) { return { label: r, icon: 'ti-note', url: null }; }
      if (/(^|\.)instagram\.com$/.test(host)) return { label: /\/reel/.test(r) ? 'Instagram reel' : 'Instagram post', icon: 'ti-brand-instagram', url: r };
      if (/pinterest\.|pinimg\.com$|(^|\.)pin\.it$/.test(host)) return { label: 'Pinterest', icon: 'ti-brand-pinterest', url: r };
      if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(host)) return { label: 'YouTube', icon: 'ti-brand-youtube', url: r };
      if (/(^|\.)drive\.google\.com$|(^|\.)docs\.google\.com$/.test(host)) return { label: 'Google Drive', icon: 'ti-brand-google-drive', url: r };
      return { label: host, icon: 'ti-link', url: r };
    };
    function RefLinks({ value, onSave, disabled }) {
      const refs = String(value || '').split('\n').map(s => s.trim()).filter(Boolean);
      const [adding, setAdding] = useState(false);
      const [draft, setDraft] = useState('');
      const add = async () => {
        const t = draft.trim();
        setDraft(''); setAdding(false);
        if (!t) return;
        await onSave(refs.concat(t).join('\n') || null);
      };
      const remove = async (i) => { const next = refs.slice(); next.splice(i, 1); await onSave(next.length ? next.join('\n') : null); };
      return h`<div class="pf-refbar">
        <span class="lbl"><i class="ti ti-bookmark" aria-hidden="true"></i>References</span>
        ${refs.map((r, i) => { const c = refChip(r); return h`<span class="pf-chip" key=${r + i} title=${r}>
          <i class=${'ti ' + c.icon} aria-hidden="true"></i>
          ${c.url ? h`<a href=${c.url} target="_blank" rel="noopener">${c.label}</a>` : h`<span>${c.label}</span>`}
          ${!disabled && h`<button type="button" class="pf-x" aria-label=${'Remove ' + c.label} title="Remove" onClick=${() => remove(i)}><i class="ti ti-x"></i></button>`}
        </span>`; })}
        ${adding
          ? h`<input class="pf-refin" autoFocus aria-label="Reference link" placeholder="Paste a link and press Enter" value=${draft}
                onInput=${e => setDraft(e.target.value)} onBlur=${add}
                onKeyDown=${e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { setDraft(''); setAdding(false); } }}/>`
          : (!disabled && h`<button type="button" class="pf-refadd" onClick=${() => setAdding(true)}><i class="ti ti-plus" aria-hidden="true"></i>Add</button>`)}
      </div>`;
    }

    // ---- reads and saves one post, shared by the sections below -------------
    // Each section reads the post itself. When one of them saves, the others on the same post get the
    // saved row straight away (a reference added at the top clears "Brief not ready" under the brief).
    const rowSubs = new Set();
    function usePostRow(props) {
      const task = props.task || (props.detail && props.detail.task) || {};
      const showToast = props.showToast;
      const currentUser = props.currentUser;
      const cid = task.content_id;

      const [row, setRow] = useState(null);      // null = loading, false = failed
      const [conflict, setConflict] = useState(null);
      const lockedAt = useRef(null);
      const self = useRef(null);
      useEffect(() => {
        if (!cid) return undefined;
        const f = (id, fresh, from) => {
          if (id !== cid || from === self || !fresh) return;
          setRow(fresh); lockedAt.current = fresh.updated_at || lockedAt.current;
        };
        rowSubs.add(f);
        return () => { rowSubs.delete(f); };
      }, [cid]);

      const load = useCallback(async () => {
        if (!cid) return;
        try {
          const rows = await db('content', `&id=eq.${cid}`);
          const r = rows && rows[0];
          if (r) { setRow(r); lockedAt.current = r.updated_at || null; }
          else setRow(false);
        } catch (e) { setRow(false); }
      }, [cid]);
      useEffect(() => { load(); }, [load]);
      // The task changed elsewhere (upload, status, publish): read the post again.
      const stamp = task.updated_at || null;
      const seen = useRef(stamp);
      useEffect(() => { if (stamp !== seen.current) { seen.current = stamp; load(); } }, [stamp, load]);

      // If someone else wrote after our last read, refuse rather than silently overwrite them.
      const stale = async () => {
        if (!lockedAt.current) return null;
        try {
          const rows = await db('content', `&id=eq.${cid}&select=updated_at,updated_by`);
          const cur = rows && rows[0];
          if (!cur || !cur.updated_at) return null;
          const them = new Date(cur.updated_at).getTime();
          const mine = new Date(lockedAt.current).getTime();
          if (them - mine > 1500 && cur.updated_by && cur.updated_by !== (currentUser && currentUser.name)) {
            return { by: cur.updated_by, at: cur.updated_at };
          }
        } catch (e) { /* a transient read failure must not block the save */ }
        return null;
      };

      const saveMany = async (patch, quiet) => {
        const clash = await stale();
        if (clash) { setConflict(clash); throw new Error('conflict'); }
        setRow(r => (r ? { ...r, ...patch } : r));
        try {
          const res = await rpcCall('content_update', { p_id: cid, p_patch: patch });
          const fresh = Array.isArray(res) ? res[0] : null;
          lockedAt.current = (fresh && fresh.updated_at) || new Date().toISOString();
          if (fresh) { setRow(fresh); rowSubs.forEach(f => { try { f(cid, fresh, self); } catch (_) { } }); }
          setConflict(null);
          if (showToast && !quiet) showToast('Saved');
          return fresh;
        } catch (e) {
          await load();                       // put the true server value back
          if (showToast) showToast('Could not save — ' + String((e && (e.message || e.code)) || 'unknown'));
          throw e;
        }
      };
      const save = (key, value, quiet) => saveMany({ [key]: value }, quiet);

      return { cid, row, save, saveMany, load, conflict, setConflict };
    }

    const conflictNote = (p) => p.conflict && h`<div class="pf-warn" role="alert">
      <i class="ti ti-alert-triangle" style=${{ fontSize: 15, marginTop: 1 }}></i>
      <div><strong>${p.conflict.by}</strong> edited this post after you opened it. Your change was not saved —
      <button type="button" class="pf-x" style=${{ color: 'inherit', textDecoration: 'underline' }}
        onClick=${() => { p.setConflict(null); p.load(); }}>reload the latest</button> and try again.</div>
    </div>`;

    // ---- references, at the top of the task ---------------------------------
    function PostRefsSection(props) {
      const p = usePostRow(props);
      if (!p.cid || !p.row) return null;
      return h`<div>
        ${conflictNote(p)}
        <${RefLinks} value=${p.row.reference_links} onSave=${v => p.save('reference_links', v)}/>
      </div>`;
    }

    // ---- the rest of the Brief block: Format and Notes for the maker ------------
    // tasks.js draws the Brief block (references, then the text) and puts this under it (AMS_EXT.postBrief).
    // One note box, saved to content.notes. The four old boxes are not written any more, but whatever
    // they hold still shows here, read only: nothing a maker was told is lost. Visual direction, the old
    // Hashtags box and the pillar show only on a post that has them.
    const OLD_NOTES = [
      ['designer_notes', 'Designer'], ['editor_notes', 'Editor'], ['production_notes', 'Shoot'],
      ['visual_direction', 'Visual direction'], ['hashtags', 'Hashtags'], ['content_pillar', 'Pillar'],
    ];
    const hasText = (v) => String(v == null ? '' : v).trim() !== '';

    // ---- is the brief ready? (review item A2, migration 264) ---------------------
    // Ready = the text for the creative (or the "No text on this one" tick), a format, and a reference
    // (or the "No reference needed" tick). A story has no brief. This only warns: nothing is refused.
    // The database holds the same rule (_post_brief_missing) for post.brief_ready on task rows.
    const BRIEF_PART = { text: 'the text for the creative', format: 'the format', reference: 'a reference' };
    const joinAnd = (a) => (a.length <= 1 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
    const briefSay = (missing) => joinAnd(missing.map(k => BRIEF_PART[k] || k));
    function briefMissing(row, text) {
      if (!row || row.type === 'story' || !('brief_no_text' in row)) return [];   // no columns = migration 264 not applied yet
      const out = [];
      if (!hasText(text !== undefined ? text : row.concept) && !row.brief_no_text) out.push('text');
      if (!hasText(row.type)) out.push('format');
      if (!hasText(row.reference_links) && !row.brief_no_ref) out.push('reference');
      return out;
    }
    // tasks.js asks this before a post goes to a maker (assigning someone, or moving it to Briefed).
    // It reads the post fresh. Any failure = nothing missing, so the warning never blocks work.
    EXT.postChecks = {
      briefMissing: async (contentId) => {
        try {
          const rows = await db('content', `&id=eq.${contentId}&select=type,concept,reference_links,brief_no_text,brief_no_ref`);
          const r = Array.isArray(rows) ? rows[0] : null;
          const missing = r ? briefMissing(r) : [];
          return { missing, text: briefSay(missing) };
        } catch (_) { return { missing: [], text: '' }; }
      },
    };

    function BriefSlots(props) {
      const p = usePostRow(props);
      if (!p.cid || !p.row) return null;
      const row = p.row;
      const privileged = isPriv(props.currentUser);
      const task = props.task || {};
      // the text box above is the task's own description (saved as content.concept): use what is on screen
      const textNow = task.description !== undefined ? task.description : row.concept;
      const briefOn = ('brief_no_text' in row) && row.type !== 'story';
      const making = ['briefed', 'in_production'].includes(row.workflow_status || 'briefed');
      const missing = making ? briefMissing(row, textNow) : [];
      const noText = !hasText(textNow), noRef = !hasText(row.reference_links);
      const tick = (k, label, title) => h`<label class="pbx-tick" title=${title}>
        <input type="checkbox" checked=${!!row[k]} onChange=${e => p.save(k, !!e.target.checked, true).catch(() => { })}/>${label}</label>`;
      const showTicks = privileged && ((making && (noText || noRef)) || row.brief_no_text || row.brief_no_ref);
      const saidNone = !privileged && ((row.brief_no_text && noText) || (row.brief_no_ref && noRef));
      const old = OLD_NOTES.filter(([k]) => hasText(row[k]));
      const idN = 'pf-notes-' + row.id, idT = 'pf-type-' + row.id;
      return h`<div>
        ${conflictNote(p)}
        <div class="pbx-slot">
          <label class="pbx-slot-k" for=${idT}>Format</label>
          <div>${privileged ? h`<select id=${idT} class="pbx-sel" value=${row.type || ''} onChange=${e => p.save('type', e.target.value).catch(() => { })}>
              ${POST_TYPES.map(t => h`<option key=${t.key} value=${t.key}>${t.label}</option>`)}
            </select>` : h`<span id=${idT} style=${{ fontSize: 13 }}>${typeLabel(row.type)}</span>`}</div>
        </div>
        <div class="pbx-slot">
          <label class="pbx-slot-k" for=${idN}>Notes for the maker</label>
          <${Field} id=${idN} value=${row.notes} multiline=${true} rows=${2} placeholder="Anything the maker should know: style, shots, music, what to avoid…" onSave=${v => p.save('notes', v)}/>
          ${old.length ? h`<ul class="pbx-old" aria-label="Earlier notes on this post">
            ${old.map(([k, l]) => h`<li key=${k}><span>${l}</span>${String(row[k]).trim()}</li>`)}
          </ul>` : null}
        </div>
        ${briefOn && (missing.length || showTicks || saidNone) ? h`<div class="pbx-slot">
          ${missing.length ? h`<div class="pbx-bnr" role="status"><i class="ti ti-alert-triangle" aria-hidden="true"></i>
            <div><b>Brief not ready:</b>${' missing ' + briefSay(missing) + '.'}${privileged ? ' Add it, or tick the box below if this post needs none.' : ' Ask your manager before you start.'}</div></div>` : null}
          ${showTicks ? h`<div class="pbx-ticks" role="group" aria-label="Brief check">
            ${noText || row.brief_no_text ? tick('brief_no_text', 'No text on this one', 'Tick this when the creative carries no words') : null}
            ${noRef || row.brief_no_ref ? tick('brief_no_ref', 'No reference needed', 'Tick this when the maker needs no reference for this post') : null}
          </div>` : null}
          ${saidNone ? h`<div class="pbx-hint">${[row.brief_no_text && noText ? 'No text on this one.' : '', row.brief_no_ref && noRef ? 'No reference needed.' : ''].filter(Boolean).join(' ')}</div>` : null}
        </div>` : null}
      </div>`;
    }

    // ---- "Write with AI" runs outside the Post box -----------------------------
    // Aruj (9 Dec): closing the task while the caption was being written lost it. The job now lives here,
    // one per post: it keeps going when the task is closed, saves the caption on the post when it is done
    // and says so in a toast. Opening the task again shows it still running.
    const capJobs = new Map();                       // content id -> { saver, title }
    const capSubs = new Set();
    const capEmit = () => capSubs.forEach(f => { try { f(); } catch (_) { } });
    function startCaptionJob(row, saver, say) {
      if (!generatePostCaption || capJobs.has(row.id)) return;
      const job = { saver, title: row.title || 'the post' };
      capJobs.set(row.id, job); capEmit();
      (async () => {
        let res = null;
        try { res = await generatePostCaption(row.id); } catch (_) { }
        const open = !!job.saver;                    // the Post box is still on screen
        const tell = (m) => (open && say ? say(m) : (window.showToast && window.showToast(m)));
        const where = open ? '' : ' for “' + job.title + '”';
        try {
          if (res && res.ok && res.caption) {
            try {
              if (job.saver) await job.saver('caption', res.caption, true);
              else await rpcCall('content_update', { p_id: row.id, p_patch: { caption: res.caption } });
            } catch (e) { if (!open) tell('Caption written' + where + ' but not saved — ' + String((e && (e.message || e.code)) || 'try again')); return; }
            const how = res.kind === 'text' ? 'Caption written from the brief (no file found)' : res.watched ? 'Caption written — the reel was watched in full' : 'Caption written — edit it if needed';
            tell(how + where + (res.warning || res.notes ? ' · ' + (res.warning || res.notes) : ''));
          } else {
            const msg = { nothing_to_caption: 'add a file, a title or the brief first', drive_not_shared: 'share the Drive folder with the dashboard first', unauthorized: 'your session expired — sign in again' }[res && res.error] || (res && res.error) || 'try again';
            tell('Caption failed' + where + ' — ' + msg);
          }
        } finally { capJobs.delete(row.id); capEmit(); }
      })();
    }
    function useCaptionJob(id) {
      const [, tick] = useState(0);
      useEffect(() => { const f = () => tick(n => n + 1); capSubs.add(f); return () => { capSubs.delete(f); }; }, []);
      return capJobs.get(id) || null;
    }

    // ---- the caption, edited inside the live view ----------------------------
    function CaptionEditor({ row, save, showToast, plat }) {
      const [v, setV] = useState(row.caption || '');
      const job = useCaptionJob(row.id);
      const ai = !!job;
      // While this box is open the job saves through it (keeps the edit guard in step); closed, it saves alone.
      useEffect(() => {
        if (!job) return undefined;
        job.saver = save;
        return () => { if (job.saver === save) job.saver = null; };
      }, [job, save]);
      const focused = useRef(false);
      const last = useRef(row.caption || '');
      useEffect(() => {
        const next = row.caption || '';
        if (!focused.current && next !== last.current) { last.current = next; setV(next); }
      }, [row.caption]);
      const commit = async () => {
        focused.current = false;
        if (v === last.current) return;
        const prev = last.current; last.current = v;
        try { await save('caption', v === '' ? null : v); } catch (e) { last.current = prev; setV(prev); }
      };
      const rewrite = () => { if (!ai) startCaptionJob(row, save, showToast); };
      const n = v.length;
      const id = 'pbx-cap-' + row.id;
      return h`<div class="pbx-cap">
        <label for=${id}><i class="ti ti-pencil" aria-hidden="true"></i>Caption — edit it right here</label>
        <textarea id=${id} value=${v} disabled=${ai} placeholder="Write the caption… hashtags go at the end"
          onFocus=${() => { focused.current = true; }} onInput=${e => setV(e.target.value)} onBlur=${commit}></textarea>
        <div class="pbx-hint bar">${plat === 'youtube' ? 'The first line becomes the Short’s title.' : plat === 'facebook' ? 'Facebook shows about 3 lines before “See more”.' : 'Followers see the first 2 lines before “… more” — keep the hook there.'}</div>
        <div class="pbx-capbar">
          ${generatePostCaption ? h`<button type="button" class="cu-btn" style=${{ height: 30 }} onClick=${rewrite} disabled=${ai}
              title="Reads the file on Drive and the brand’s caption notes, then writes the caption">
            ${ai ? h`<i class="ti ti-loader-2 cu-spin" aria-hidden="true"></i>${(row.type === 'reel' || (row.type !== 'story' && !!row.video_url)) ? 'Watching the reel…' : 'Reading the file…'}` : h`<i class="ti ti-sparkles" style=${{ color: 'var(--cu-accent-ink)' }} aria-hidden="true"></i>${v ? 'Rewrite with AI' : 'Write with AI'}`}
          </button>` : null}
          <button type="button" class="cu-btn" style=${{ height: 30, padding: '0 9px' }} aria-label="Copy caption" title="Copy caption"
            onClick=${async () => { const ok = await copy(v); if (showToast) showToast(ok ? 'Caption copied' : 'Could not copy'); }}><i class="ti ti-copy" aria-hidden="true"></i></button>
          <span class=${'pbx-count' + (n > 2200 ? ' over' : '')}>${n.toLocaleString('en-IN') + ' / 2,200'}</span>
        </div>
      </div>`;
    }

    // ---- live view: the file as Instagram / Facebook / YouTube will show it ---
    function LiveView({ task, row, client, save, showToast, PostThumb, onVersions }) {
      const isVideo = (row.type === 'reel' || (row.type !== 'story' && !!row.video_url));   // an "extra" holding a video is a reel too
      const plats = [['instagram', 'Instagram'], ['facebook', 'Facebook']].concat(isVideo ? [['youtube', 'YouTube']] : []);
      const [plat, setPlat] = useState('instagram');
      const [igView, setIgView] = useState('feed');
      const tall = row.type === 'story' || plat === 'youtube' || (plat === 'instagram' && isVideo && igView === 'reels');
      const name = (client && client.name) || task.client_name || 'Brand';
      const handle = client && client.instagram_handle ? String(client.instagram_handle).replace(/^@/, '').trim() : name.toLowerCase().replace(/[^a-z0-9._]+/g, '');
      const color = (client && client.brand_color_primary) || '#1d3b6e';
      const round = Number(row.revision_round) || 0;
      const layout = (parts) => h`<div class="pbx-l">
        <div class="pbx-tabs">
          <div class="pbx-plat" role="tablist" aria-label="Live view as">
            ${plats.map(([k, l]) => h`<button key=${k} type="button" role="tab" aria-selected=${plat === k} onClick=${() => setPlat(k)}>${l}</button>`)}
          </div>
          ${plat === 'instagram' && isVideo ? h`<div class="pbx-view" role="group" aria-label="Instagram view">
            <button type="button" aria-pressed=${igView === 'feed'} onClick=${() => setIgView('feed')}>Feed</button>
            <button type="button" aria-pressed=${igView === 'reels'} onClick=${() => setIgView('reels')}>Reels</button>
          </div>` : null}
        </div>
        <div class="pbx-frame" style=${{ '--pbx-ar': tall ? '9 / 16' : '4 / 5' }}>
          <div class="pbx-fh">
            <span class=${'pbx-av ' + (plat === 'instagram' ? 'ig' : 'fb')} style=${{ background: color }} aria-hidden="true">${initials(name)}</span>
            <div class="pbx-fn">
              <b>${plat === 'facebook' ? name : plat === 'youtube' ? '@' + handle : handle}</b>
              <span>${plat === 'facebook' ? h`<${Fragment}>Just now · <i class="ti ti-world" aria-hidden="true"></i><//>` : plat === 'youtube' ? 'Shorts' : (isVideo && igView === 'reels' ? 'Reels' : (round ? 'Round ' + (round + 1) : 'Live view'))}</span>
            </div>
          </div>
          <div class="pbx-media">${parts.tile}</div>
          ${plat === 'instagram' ? h`<div class="pbx-icons" aria-hidden="true"><i class="ti ti-heart"></i><i class="ti ti-message-circle"></i><i class="ti ti-send"></i><span style=${{ flex: 1 }}></span><i class="ti ti-bookmark"></i></div>`
            : plat === 'facebook' ? h`<div class="pbx-icons fb" aria-hidden="true"><span><i class="ti ti-thumb-up"></i>Like</span><span><i class="ti ti-message-circle"></i>Comment</span><span><i class="ti ti-share-3"></i>Share</span></div>`
            : null}
          ${row.type === 'story'
            ? h`<div class="pbx-hint bar">A story has no caption: put any text on the picture or video itself.</div>`
            : h`<${CaptionEditor} row=${row} save=${save} showToast=${showToast} plat=${plat}/>`}
        </div>
        ${parts.notes}
        ${parts.waiting}
        <div class="pbx-tools" id=${'pbx-tools-' + row.id}>${parts.tools}</div>
        <div class="pbx-links">
          ${parts.refresh ? h`<button type="button" class="pbx-link" onClick=${parts.refresh} title="Use this if the file on Drive was changed"><i class="ti ti-refresh" aria-hidden="true"></i>Refresh preview</button>` : null}
          ${parts.link ? h`<a class="pbx-link" href=${parts.link} target="_blank" rel="noopener"><i class="ti ti-brand-google-drive" aria-hidden="true"></i>Open in Drive</a>` : null}
          ${round > 0 ? h`<button type="button" class="pbx-link" onClick=${onVersions}><i class="ti ti-stack-2" aria-hidden="true"></i>Earlier rounds</button>` : null}
        </div>
        ${parts.viewer}
      </div>`;
      return h`<${PostThumb} key=${row.id} task=${task} layout=${layout} showToast=${showToast}/>`;
    }

    // ---- earlier rounds (content_versions, written by migration 209) ---------
    function VersionsDialog({ cid, onClose }) {
      const [list, setList] = useState(null);
      useEffect(() => {
        db('content_versions', `&post_id=eq.${cid}&order=revision_round.desc&limit=20`).then(r => setList(Array.isArray(r) ? r : [])).catch(() => setList([]));
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [cid]);
      return h`<div class="pbx-modal" onClick=${e => { if (e.target === e.currentTarget) onClose(); }}>
        <div class="pbx-card" role="dialog" aria-modal="true" aria-labelledby=${'pbv-' + cid}>
          <div class="pbx-card-hd"><h3 id=${'pbv-' + cid} style=${{ margin: 0, fontSize: 15, flex: 1 }}>Rounds sent to the client</h3>
            <button type="button" class="cu-ibtn" aria-label="Close" onClick=${onClose}><i class="ti ti-x"></i></button></div>
          ${list === null ? h`<div class="pbx-ver">Loading…</div>` : !list.length ? h`<div class="pbx-ver">No rounds saved yet.</div>`
            : list.map(v => h`<div class="pbx-ver" key=${v.id}>
              <div style=${{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <b>Round ${(Number(v.revision_round) || 0) + 1}</b>
                <span class="pbx-hint">${v.sent_at ? new Date(v.sent_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''}${v.triggered_by ? ' · sent by ' + v.triggered_by : ''}</span>
              </div>
              ${v.client_remarks ? h`<div class="pbx-changes"><div class="pbx-changes-k">This round answered</div>“${v.client_remarks}”</div>` : null}
              ${Array.isArray(v.preview_urls) && v.preview_urls.length ? h`<div class="pbx-ver-imgs">${v.preview_urls.slice(0, 6).map((u, i) => h`<a key=${i} href=${u} target="_blank" rel="noopener"><img src=${u} alt=${'Round ' + ((Number(v.revision_round) || 0) + 1) + ' image ' + (i + 1)} loading="lazy"/></a>`)}</div>`
                : v.video_thumbnail_url ? h`<div class="pbx-ver-imgs"><img src=${v.video_thumbnail_url} alt="Reel cover"/></div>` : null}
              ${v.caption ? h`<div style=${{ whiteSpace: 'pre-wrap', lineHeight: 1.5, color: 'var(--cu-t2)' }}>${v.caption}</div>` : null}
            </div>`)}
        </div>
      </div>`;
    }

    // ---- which monthly deliverable the post counts toward --------------------
    function ScopePicker({ row, saveMany, privileged, currentUser, clientName, showToast }) {
      const [items, setItems] = useState(null);
      useEffect(() => {
        if (!row.client_id || !ensureScopeInstance) { setItems([]); return undefined; }
        let stop = false;
        ensureScopeInstance(row.client_id).then(inst => { if (!stop) setItems(Array.isArray(inst && inst.line_items) ? inst.line_items : []); })
          .catch(() => { if (!stop) setItems([]); });
        return () => { stop = true; };
      }, [row.client_id]);
      if (items === null) return h`<span class="pbx-hint">Loading…</span>`;
      const cur = items.find(it => it.id === row.scope_line_item_id);
      const label = row.is_out_of_scope ? 'Not in the contract' : cur ? cur.name + (cur.quantity ? ' · ' + cur.quantity + ' ' + (cur.unit || '') + ' a month' : '') : 'Not linked';
      if (!privileged || !items.length) {
        return h`<span class=${row.is_out_of_scope ? 'pbx-warn' : ''}>${items.length ? label : 'No scope set up for this brand'}</span>`;
      }
      const onPick = async (v) => {
        const me = myUser(currentUser);
        try {
          if (v === '__oos') {
            const patch = { is_out_of_scope: true, scope_line_item_id: null, out_of_scope_by: me.name || null, out_of_scope_at: new Date().toISOString() };
            const fresh = await saveMany(patch, true);
            if (showToast) showToast('Marked as not in the contract');
            if (handleOosMarked) handleOosMarked({ ...row, ...patch, ...(fresh || {}) }, me, clientName);
          } else {
            await saveMany({ scope_line_item_id: v || null, is_out_of_scope: false, out_of_scope_by: null, out_of_scope_at: null }, true);
            if (showToast) showToast(v ? 'Linked to the deliverable' : 'Unlinked');
          }
        } catch (_) { }
      };
      return h`<select class="pbx-sel" aria-label="Counts toward" value=${row.is_out_of_scope ? '__oos' : (row.scope_line_item_id || '')} onChange=${e => onPick(e.target.value)}>
        <option value="">Not linked</option>
        ${items.map(it => h`<option key=${it.id} value=${it.id}>${it.name}${it.quantity ? ' (' + it.quantity + ' ' + (it.unit || '') + ')' : ''}</option>`)}
        <option value="__oos">Not in the contract (extra work)</option>
      </select>`;
    }

    // ---- the post's details --------------------------------------------------
    // Status, dates and type are not here any more: the status is the task's Status button, the two dates
    // are in the task's fields ("Ready by", "Goes live") and the type is the Brief's Format.
    function Details({ task, row, save, saveMany, privileged, currentUser, client, showToast, compact, reload }) {
      const [brand, setBrand] = useState(false);
      const [busy, setBusy] = useState(false);
      const clientName = (client && client.name) || task.client_name || '';
      // An approval that came on a call. It does what picking "Approved" in the old Client box did: the
      // post moves to Approved (the database links the two). Nothing is published by this.
      const canCall = privileged && row.type !== 'story' && row.client_approval !== 'approved'
        && ['in_review', 'review', 'sent_to_client', 'revision'].includes(row.workflow_status);
      const approveOnCall = async () => {
        if (busy) return;
        setBusy(true);
        try { await save('client_approval', 'approved', true); }
        catch (_) { setBusy(false); return; }
        setBusy(false);
        if (showToast) showToast('Saved: ' + (clientName || 'the client') + ' approved on a call');
        if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
        if (reload) reload();
        if (notifyContent) {
          const actor = myUser(currentUser).name || 'Someone';
          const title = row.title || task.title || 'a post';
          notifyContent({ actor, assignee: row.assigned_to || row.planned_assignee, title: 'Client approval: Approved', message: actor + ' set client approval to Approved on "' + title + '" (approved on a call)', type: 'approval', clientName, postTitle: title, postId: row.id, key: 'client_approval' });
        }
      };
      const showLink = privileged || !!row.post_link;
      const rows = (!compact) || (BrandGuidelines && row.client_id) || showLink;
      return h`<${Fragment}>
        ${canCall ? h`<div class="pbx-row"><button type="button" class="cu-btn" onClick=${approveOnCall} disabled=${busy}
            title="Use this when the client said yes on a call or in a message. The post moves to Approved.">
          <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-phone-check')} aria-hidden="true"></i>Client approved on call</button></div>` : null}
        ${rows ? h`<dl class="pbx-dl">
          ${!compact ? h`<${Fragment}><dt>Counts toward</dt><dd><${ScopePicker} row=${row} saveMany=${saveMany} privileged=${privileged} currentUser=${currentUser} clientName=${clientName} showToast=${showToast}/></dd><//>` : null}
          ${BrandGuidelines && row.client_id ? h`<${Fragment}><dt>Brand guide</dt><dd><button type="button" class="pbx-link" onClick=${() => setBrand(true)}><i class="ti ti-book-2" aria-hidden="true"></i>${'Open ' + (clientName || 'the brand') + ' guide'}</button></dd><//>` : null}
          ${showLink ? h`<${Fragment}><dt><label for=${'pf-link-' + row.id}>Live post</label></dt><dd>
            ${privileged ? h`<div style=${{ flex: 1, minWidth: 140 }}><${Field} id=${'pf-link-' + row.id} value=${row.post_link} type="url" placeholder="Paste the link once it is posted" onSave=${v => save('post_link', v)}/></div>` : null}
            ${row.post_link ? h`<a class="pbx-link" href=${row.post_link} target="_blank" rel="noopener"><i class="ti ti-external-link" aria-hidden="true"></i>${privileged ? 'Open' : 'View post'}</a>` : null}
          </dd><//>` : null}
        </dl>` : null}
        ${brand ? h`<${BrandGuidelines} clientId=${row.client_id} clientName=${clientName} onClose=${() => setBrand(false)}/>` : null}
      <//>`;
    }

    // ---- What to change: one box for every send-back ----------------------------
    // Whoever asked (the client, a manager, the spelling check), the request shows here and only here.
    // It is the LAST entry of content.sendbacks (written by the database each time a post goes to
    // Revision, migration 256), and only while the post is in Revision: a remark from an earlier round
    // is never shown here again. All earlier requests stay below it, in SendbackHistory.
    const SB_REASONS = [['brief_unclear', 'Brief unclear'], ['spelling', 'Spelling'], ['design', 'Design'], ['client_changed', 'Client changed mind'], ['other', 'Other']];
    const sbLabel = (k) => { const x = SB_REASONS.find(r => r[0] === k); return x ? x[1] : ''; };
    function currentSendback(row) {
      if (!row || row.workflow_status !== 'revision') return null;
      const list = Array.isArray(row.sendbacks) ? row.sendbacks : [];
      if (list.length) return list[list.length - 1];
      // sent back before migration 256: the client's remark counts only if the client is who asked
      const txt = String(row.client_remarks || '').trim();
      return row.client_approval === 'revision' && txt ? { source: 'client', note: txt, old: true } : { source: 'manager', note: '', old: true };
    }
    function WhatToChange({ row, spell, privileged, client, showToast, load, pad }) {
      const [busy, setBusy] = useState('');
      const sb = currentSendback(row);
      const spellBad = !!(spell && spell.sp && spell.sp.status === 'issues');
      if (!sb && !spellBad) return null;
      const clientName = (client && client.name) || 'The client';
      const who = !sb ? 'Spelling check' : sb.source === 'client' ? clientName : sb.source === 'spelling' ? 'Spelling check' : (sb.by || 'Your manager');
      const at = sb && sb.at ? new Date(sb.at) : null;
      const when = at && !isNaN(at) ? at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
      const note = sb ? String(sb.note || '').trim() : '';
      const canWhy = privileged && sb && sb.source !== 'spelling' && !sb.reason && Array.isArray(row.sendbacks);
      const setWhy = async (k) => {
        if (busy) return;
        setBusy(k);
        try {
          await rpcCall('post_send_back', { p_content_id: row.id, p_reason: k });
          if (load) await load();
          if (showToast) showToast('Reason saved: ' + sbLabel(k));
        } catch (e) { if (showToast) showToast('Could not save the reason — ' + String((e && (e.message || e.code)) || 'try again')); }
        setBusy('');
      };
      const box = h`<div class="pbx-changes open pbx-wtc" role="note" aria-label="What to change">
        <div class="pbx-changes-k">What to change<span style=${{ fontWeight: 500 }}>${' · asked by ' + who + (when ? ' on ' + when : '')}</span>${sb && sb.reason && sb.source !== 'spelling' ? h`<span class="pbx-why">${sbLabel(sb.reason) || sb.reason}</span>` : null}</div>
        ${note ? h`<div class="pbx-wtc-note">${note}</div>`
          : sb && sb.source !== 'spelling' && !spellBad ? h`<div class="pbx-hint">No note was written. Look at the comments on this post.</div>` : null}
        ${spellBad ? h`<${SpellCard} row=${row} spell=${spell} privileged=${privileged} showToast=${showToast} load=${load} part="issues"/>` : null}
        ${canWhy ? h`<div class="pbx-chips" role="group" aria-label="Why did it go back?">
          <span class="pbx-hint">Why did it go back?</span>
          ${SB_REASONS.map(([k, l]) => h`<button key=${k} type="button" class="pbx-chipbtn" disabled=${!!busy} onClick=${() => setWhy(k)}>${busy === k ? 'Saving…' : l}</button>`)}
        </div>` : null}
      </div>`;
      return pad ? h`<div class="pbx-pad">${box}</div>` : box;
    }

    // ---- Changes asked for: the full record of send-backs -------------------------
    // Shows in every status. While the post is in Revision the open request is in WhatToChange above, so
    // only the earlier ones are listed here; once it is handed in (or approved, posted…) all of them are.
    function SendbackHistory({ row, client, pad }) {
      const all = Array.isArray(row.sendbacks) ? row.sendbacks : [];
      const inRev = row.workflow_status === 'revision';
      let list = (inRev ? all.slice(0, -1) : all).slice().reverse();
      // sent back before migration 256: only the client's last remark was kept on the post
      const oldTxt = String(row.client_remarks || '').trim();
      if (!all.length && !inRev && Number(row.revision_round) > 0 && oldTxt) list = [{ source: 'client', note: oldTxt }];
      if (!list.length) return null;
      const clientName = (client && client.name) || 'The client';
      const box = h`<div class="pbx-changes pbx-wtc" role="note" aria-label="Changes asked for">
        <div class="pbx-changes-k" style=${{ marginBottom: 0 }}>${inRev ? 'Changes asked earlier' : 'Changes asked for'}${list.length > 1 ? ' (' + list.length + ')' : ''}</div>
        ${list.map((e, i) => {
          const at = e.at ? new Date(e.at) : null;
          const when = at && !isNaN(at) ? at.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
          const who = e.source === 'client' ? clientName : e.source === 'spelling' ? 'Spelling check' : (e.by || 'Manager');
          const note = String(e.note || '').trim();
          return h`<div key=${(e.at || '') + i} class="pbx-sbh">
            <div class="pbx-hint">${who + (when ? ' · ' + when : '')}${e.reason && e.source !== 'spelling' ? h`<span class="pbx-why">${sbLabel(e.reason) || e.reason}</span>` : null}</div>
            ${note ? h`<div class="pbx-wtc-note">${note}</div>`
              : h`<div class="pbx-hint">${e.source === 'spelling' ? 'Spelling mistakes were found. They are listed in the comments.' : 'No note was written.'}</div>`}
          </div>`;
        })}
      </div>`;
      return pad ? h`<div class="pbx-pad">${box}</div>` : box;
    }

    // ---- "I'm blocked" (migration 256) -------------------------------------------
    // The maker says why the post cannot be made. Admins and managers get one alert, the line shows on
    // the post for everyone and the post is not counted as late until the block is cleared (by the maker
    // or a manager) or the post is handed in.
    const BLOCK_REASONS = [['no_shoot', 'No shoot'], ['no_footage', 'No footage'], ['brief_unclear', 'Brief unclear'], ['waiting_client', 'Waiting on client'], ['other', 'Other']];
    function Blocked({ task, row, me, privileged, showToast, load }) {
      const [open, setOpen] = useState(false);
      const [note, setNote] = useState('');
      const [busy, setBusy] = useState('');
      if (!('blocked_reason' in row)) return null;                 // migration 256 not applied yet
      const mine = !!me.name && (row.assigned_to === me.name || row.planned_assignee === me.name || row.blocked_by === me.name);
      const making = ['briefed', 'in_production', 'revision'].includes(row.workflow_status || 'briefed');
      const send = async (reason) => {
        if (busy) return;
        setBusy(reason || 'clear');
        try {
          await rpcCall('post_block_set', { p_content_id: row.id, p_reason: reason, p_note: reason ? (note.trim() || null) : null });
          setOpen(false); setNote('');
          if (load) await load();
          if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
          if (showToast) showToast(reason ? 'Your manager has been told. This post is not counted as late while it is blocked.' : 'Block cleared');
        } catch (e) { if (showToast) showToast('Could not save — ' + String((e && (e.message || e.code)) || 'try again')); }
        setBusy('');
      };
      if (row.blocked_reason) {
        const lbl = (BLOCK_REASONS.find(r => r[0] === row.blocked_reason) || [0, 'Other'])[1];
        const since = row.blocked_at ? new Date(row.blocked_at) : null;
        const sinceTxt = since && !isNaN(since) ? since.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
        return h`<div class="pbx-pad"><div class="pbx-blocked" role="status">
          <i class="ti ti-hand-stop" aria-hidden="true"></i>
          <div style=${{ flex: 1, minWidth: 180 }}><b>${'Blocked: ' + lbl}</b>${row.blocked_note ? ' — ' + row.blocked_note : ''}
            <small>${(row.blocked_by ? 'Said by ' + row.blocked_by : 'Marked blocked') + (sinceTxt ? ' on ' + sinceTxt : '') + '. Not counted as late while blocked.'}</small></div>
          ${privileged || mine ? h`<button type="button" class="cu-btn" onClick=${() => send(null)} disabled=${!!busy}>
            <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-player-play')} aria-hidden="true"></i>${privileged && !mine ? 'Clear the block' : 'I can go on'}</button>` : null}
        </div></div>`;
      }
      if (privileged || !making) return null;
      if (!open) {
        return h`<div class="pbx-pad"><button type="button" class="cu-btn" onClick=${() => setOpen(true)}
            title="Tell your manager why you cannot make this post. It is not counted as late while it is blocked.">
          <i class="ti ti-hand-stop" aria-hidden="true"></i>I’m blocked</button></div>`;
      }
      return h`<div class="pbx-pad"><div class="pbx-ask" role="group" aria-label="Why are you blocked?">
        <b>Why can’t you make this post?</b>
        <input type="text" value=${note} maxLength=${300} aria-label="Note (optional)" placeholder="Add a note if it helps (optional)" onInput=${e => setNote(e.target.value)}/>
        <div class="pbx-chips">
          ${BLOCK_REASONS.map(([k, l]) => h`<button key=${k} type="button" class="pbx-chipbtn" disabled=${!!busy} onClick=${() => send(k)}>${busy === k ? 'Saving…' : l}</button>`)}
          <button type="button" class="pbx-link" onClick=${() => { setOpen(false); setNote(''); }} disabled=${!!busy}>Cancel</button>
        </div>
        <span class="pbx-hint">Tap the reason. Your manager is told straight away.</span>
      </div></div>`;
    }

    // ---- Send on WhatsApp: the real file(s) + the no-login review link (migration 210) ------------
    // post_review_link makes the post's private link (https://approvals.mydigitalsevak.in/r/<token>); the
    // post-review Edge Function serves the review page and the files. Two taps: the first gets the
    // files from Drive, the second opens the share sheet (the browser only allows sharing straight
    // from a tap, and a reel can take longer than that to download).
    const REVIEW_FN = String(SB_URL || 'https://api.mydigitalsevak.in').replace(/\/+$/, '') + '/functions/v1/post-review/';
    // Clients see approvals.mydigitalsevak.in (Caddy on the VPS sends /r/* to post-review); old api.…/r/ links still work.
    const REVIEW_SHORT = 'https://approvals.mydigitalsevak.in/r/';
    const reviewTokens = {};
    async function reviewTokenFor(postId) {
      if (reviewTokens[postId]) return reviewTokens[postId];
      const r = await rpcCall('post_review_link', { p_post_id: postId });
      const tok = typeof r === 'string' ? r : (Array.isArray(r) ? r[0] : (r && (r.post_review_link || r.token)));
      if (!tok) throw new Error('no link');
      reviewTokens[postId] = String(tok);
      return reviewTokens[postId];
    }
    async function reviewLinkFor(postId) {
      const tok = await reviewTokenFor(postId);
      // the link's picture is made now, so it is there when WhatsApp asks; ready = the client's phone copy of a video is there
      const list = await fetch(REVIEW_FN + tok + '?files=1', { signal: AbortSignal.timeout(3000) }).then(r => r.json()).catch(() => null);
      return { link: REVIEW_SHORT + tok, ready: !((list && list.files) || []).some(f => f.ready === false) };
    }
    const waPhone = (p) => { let d = String(p || '').replace(/[^\d]/g, ''); if (d.length === 11 && d[0] === '0') d = d.slice(1); if (d.length === 10) d = '91' + d; return d; };
    const mb = (n) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB';
    // A reel goes to WhatsApp as its cover picture only, dimmed with a play button and "watch & approve
    // on the link" — so the client has to open the review page to watch it and answers there.
    async function reelPoster(blob) {
      const bmp = await createImageBitmap(blob);
      const w = bmp.width, hgt = bmp.height, m = Math.min(w, hgt);
      const c = document.createElement('canvas'); c.width = w; c.height = hgt;
      const x = c.getContext('2d');
      x.drawImage(bmp, 0, 0);
      x.fillStyle = 'rgba(0,0,0,.38)'; x.fillRect(0, 0, w, hgt);
      const r = m * 0.13, cx = w / 2, cy = hgt / 2 - m * 0.04;
      x.fillStyle = 'rgba(255,255,255,.94)'; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#ff00ee'; x.beginPath();
      x.moveTo(cx - r * 0.32, cy - r * 0.45); x.lineTo(cx + r * 0.5, cy); x.lineTo(cx - r * 0.32, cy + r * 0.45); x.closePath(); x.fill();
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'top';
      x.font = '700 ' + Math.round(m * 0.06) + 'px -apple-system, "Segoe UI", Roboto, sans-serif';
      x.shadowColor = 'rgba(0,0,0,.5)'; x.shadowBlur = m * 0.02;
      x.fillText('Tap the link to watch', cx, cy + r + m * 0.06);
      x.fillText('& approve', cx, cy + r + m * 0.135);
      return await new Promise(res => c.toBlob(b => res(b || blob), 'image/jpeg', 0.9));
    }

    function WhatsAppSend({ task, row, client, showToast, load, primary, first }) {
      const [phase, setPhase] = useState('idle'); // idle | prep | copy | ready | sharing
      const run = useRef(0), skip = useRef(false);  // a newer file or a closed post stops the wait; "Send without waiting"
      const [pct, setPct] = useState(0);
      const [pack, setPack] = useState(null);     // { files: File[], link, text }
      const toast = (m) => { if (showToast) showToast(m); };
      const clientName = (client && client.name) || task.client_name || 'the client';
      useEffect(() => { run.current++; setPhase('idle'); setPack(null); return () => { run.current++; }; }, [row.id, row.drive_link]);

      const prepare = async () => {
        if (phase === 'prep' || phase === 'copy') return;
        const me = ++run.current; skip.current = false;
        setPhase('prep'); setPct(0);
        try {
          const tok = await reviewTokenFor(row.id);
          let list = await fetch(REVIEW_FN + tok + '?files=1').then(r => r.json());
          if (!list || !list.ok) throw new Error((list && list.error) || 'files');
          // A video goes out once the client's phone copy is there (normally made right after the upload).
          const waiting = (l) => (l.files || []).some(f => f.ready === false);
          while (waiting(list) && !skip.current) {
            if (me !== run.current) return;
            setPhase('copy');
            await new Promise(r => setTimeout(r, 4000));
            const next = await fetch(REVIEW_FN + tok + '?files=1').then(r => r.json()).catch(() => null);
            if (next && next.ok) list = next;
          }
          if (me !== run.current) return;
          const videoReady = (list.files || []).some(f => /^video\//.test(f.mime || '')) && !waiting(list);
          setPhase('prep');
          const metas = list.files || [];
          // A carousel with video slides (14 Dec 2026) goes like a reel: its cover + the link, where every slide plays.
          const isReel = row.type === 'reel' || metas.some(f => /^video\//.test(f.mime || ''));
          const total = isReel ? 0 : metas.reduce((s, f) => s + (Number(f.size) || 0), 0);
          let got = 0;
          const files = [];
          // File names carry the posting date (Drive automation) — the client gets neutral names.
          const base = String(clientName).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'post';
          const ext = (f) => { const m = String(f.name || '').match(/\.[a-z0-9]{2,5}$/i); return m ? m[0] : ''; };
          if (isReel && metas.length) {
            const res = await fetch(REVIEW_FN + tok + '?thumb=0&s=1280');
            const ct = res.headers.get('content-type') || '';
            if (res.ok && ct.startsWith('image/')) {
              const raw = await res.blob();
              let pic = raw;
              try { pic = await reelPoster(raw); } catch (_) { }
              files.push(new File([pic], base + ' ' + typeLabel(row.type).toLowerCase() + ' preview.jpg', { type: pic.type || 'image/jpeg' }));
            }
          }
          for (const f of (isReel ? [] : metas)) {
            const res = await fetch(f.url);
            if (!res.ok || !res.body) throw new Error('Drive said ' + res.status);
            const reader = res.body.getReader();
            const parts = [];
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              parts.push(value); got += value.length;
              if (total) setPct(Math.min(99, Math.round(got * 100 / total)));
            }
            files.push(new File(parts, base + (metas.length > 1 ? ' ' + (files.length + 1) : '') + ext(f), { type: f.mime || 'application/octet-stream' }));
          }
          // Only the review link — no title, date or time: posting days move around.
          const text = 'Hi ' + clientName + ', a new ' + typeLabel(row.type).toLowerCase() + ' is ready for your review 👇\n\n'
            + (isReel ? 'Tap to watch it and approve or ask for changes (no login needed):\n' : 'Tap to approve or ask for changes (no login needed):\n') + list.link;
          if (me !== run.current) return;
          setPack({ files, link: list.link, text, isReel, videoReady });
          setPhase('ready');
          if (!metas.length) toast('No file found in the Drive link — sending the review link only');
          else if (isReel && !files.length) toast('No reel thumbnail from Drive yet — sending the review link only');
        } catch (e) {
          if (me !== run.current) return;
          setPhase('idle');
          toast('Could not get the files — ' + String((e && e.message) || 'try again'));
        }
      };

      const markSent = async () => {
        const st = row.workflow_status;
        if (!(st === 'in_review' || st === 'review')) return;
        try {
          await rpcCall('content_update', { p_id: row.id, p_patch: { workflow_status: 'sent_to_client' } });
          if (generatePostPreview) generatePostPreview(row.id).then(() => load()).catch(() => { });
          if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
          await load();
          toast('Marked as sent to ' + clientName + ' — their answer will show up here');
        } catch (e) { toast('Shared, but could not mark it sent — ' + String((e && (e.message || e.code)) || 'set the status by hand')); }
      };

      const fallback = () => {
        pack.files.forEach(f => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(f); a.download = f.name;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        });
        const digits = waPhone(client && client.contact_phone);
        window.open((digits ? 'https://wa.me/' + digits : 'https://wa.me/') + '?text=' + encodeURIComponent(pack.text), '_blank', 'noopener,noreferrer');
        if (pack.files.length) toast(pack.files.length === 1 ? 'File downloaded — drag it into the WhatsApp chat' : pack.files.length + ' files downloaded — drag them into the WhatsApp chat');
      };

      const share = async () => {
        if (!pack || phase === 'sharing') return;
        const files = pack.files;
        const canFiles = files.length && navigator.canShare && (() => { try { return navigator.canShare({ files }); } catch (_) { return false; } })();
        if (canFiles) {
          setPhase('sharing');
          try { await navigator.share({ files, text: pack.text }); }
          catch (e) {
            setPhase('ready');
            if (e && e.name === 'AbortError') return;          // they closed the share sheet
            fallback(); await markSent(); return;
          }
          setPhase('ready');
          await markSent();
          return;
        }
        fallback();
        await markSent();
      };

      if (phase === 'prep') {
        return h`<div class="pbx-row"><button type="button" class=${'cu-btn' + (primary ? ' cu-btn-pri pbx-big' : '')} disabled>
          <i class="ti ti-loader-2 cu-spin" aria-hidden="true"></i>${'Getting the file from Drive… ' + (pct ? pct + '%' : '')}</button></div>`;
      }
      if (phase === 'copy') {
        return h`<div class="pbx-row" style=${{ flexWrap: 'wrap' }} role="status">
          <button type="button" class=${'cu-btn' + (primary ? ' cu-btn-pri pbx-big' : '')} disabled><i class="ti ti-loader-2 cu-spin" aria-hidden="true"></i>Getting the video ready for phones…</button>
          <button type="button" class="cu-btn" onClick=${() => { skip.current = true; setPhase('prep'); }}>Send without waiting</button>
          <span class="pbx-hint" style=${{ margin: 0 }}>Takes 1–3 minutes. After that it plays at once for ${clientName}.</span>
        </div>`;
      }
      if (phase === 'ready' || phase === 'sharing') {
        const n = pack ? pack.files.length : 0;
        const size = pack ? pack.files.reduce((s, f) => s + f.size, 0) : 0;
        return h`<div class="pbx-row" style=${{ flexWrap: 'wrap' }}>
          <button type="button" class="cu-btn cu-btn-pri pbx-big" style=${{ background: '#25D366', borderColor: '#25D366' }} onClick=${share} disabled=${phase === 'sharing'}>
            <i class="ti ti-brand-whatsapp" aria-hidden="true"></i>Open WhatsApp</button>
          <span class="pbx-hint" style=${{ margin: 0 }}>${pack && pack.videoReady ? 'Video ready ✓ · ' : ''}${pack && pack.isReel ? (n ? typeLabel(row.type) + ' thumbnail + review link ready' : 'Review link ready') : n ? (n === 1 ? '1 file' : n + ' files') + ' ready · ' + mb(size) : 'Review link ready'}</span>
        </div>`;
      }
      return h`<div class="pbx-row"><button type="button" class=${'cu-btn' + (primary ? ' cu-btn-pri pbx-big' : '')} onClick=${prepare}>
        <i class="ti ti-brand-whatsapp" style=${primary ? null : { color: '#25D366' }} aria-hidden="true"></i>${primary || first ? 'Send on WhatsApp' : 'Send on WhatsApp again'}</button></div>`;
    }

    // ---- the next step for admins / managers -----------------------------------
    function NextStep({ task, row, client, showToast, load, currentUser }) {
      const [busy, setBusy] = useState(false);
      const st = row.workflow_status;
      const clientName = (client && client.name) || task.client_name || 'the client';
      const maker = row.assigned_to || row.planned_assignee || '';
      const copyLink = async () => {
        try {
          const { link, ready } = await reviewLinkFor(row.id);
          const ok = await copy(link);
          if (showToast) showToast(!ok ? link : ready ? 'Review link copied — opens without a login' : 'Link copied, but the video is still being made ready for phones. Send it in 2–3 minutes.');
        } catch (e) { if (showToast) showToast('Could not make the link — ' + String((e && (e.message || e.code)) || 'try again')); }
      };
      if ((st === 'in_review' || st === 'review') && row.type === 'story') {
        return h`<div class="pbx-step">
          <div class="pbx-step-k">NEXT STEP</div>
          <div class="pbx-step-t">${maker ? maker + ' handed it in. Check it, then schedule it.' : 'Check it, then schedule it.'} A story needs no client approval.</div>
          <${PostVia} row=${row} currentUser=${currentUser} showToast=${showToast}><${StorySchedule} row=${row} showToast=${showToast} load=${load} task=${task}/><//>
        </div>`;
      }
      if (st === 'in_review' || st === 'review') {
        const send = async () => {
          if (busy) return;
          setBusy(true);
          try {
            await rpcCall('content_update', { p_id: row.id, p_patch: { workflow_status: 'sent_to_client' } });
            if (generatePostPreview) generatePostPreview(row.id).then(() => load()).catch(() => { });
            if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
            await load();
            if (showToast) showToast('Approved and sent to ' + clientName + ' — they’ve been told on their phone');
          } catch (e) {
            if (showToast) showToast('Could not send — ' + String((e && (e.message || e.code)) || 'try again'));
          } finally { setBusy(false); }
        };
        return h`<div class="pbx-step">
          <div class="pbx-step-k">NEXT STEP</div>
          <div class="pbx-step-t">${maker ? maker + ' handed it in. Check it, then send it to the client.' : 'Check it, then send it to the client.'}</div>
          <div class="pbx-row"><button type="button" class="cu-btn cu-btn-pri pbx-big" onClick=${send} disabled=${busy}
              title="One press: the post moves to Sent to Client and the client is told on their portal">
            <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-send')} aria-hidden="true"></i>${busy ? 'Sending…' : 'Approve and send to client'}</button></div>
          <div class="pbx-hint">“Approve and send to client” is one press: the post moves to Sent to Client and the client sees it on their portal. “Send on WhatsApp” and the review link appear here after that (22 Dec 2026: nothing is shared with a client before the post is Sent to Client). Not right? Use “Send back for changes” under the preview.</div>
        </div>`;
      }
      if (st === 'sent_to_client') {
        return h`<div class="pbx-step">
          <div class="pbx-step-k">WITH THE CLIENT</div>
          <div class="pbx-step-t">Waiting for ${clientName} to approve round ${(Number(row.revision_round) || 0) + 1}.</div>
          <${WhatsAppSend} task=${task} row=${row} client=${client} showToast=${showToast} load=${load} primary=${false}/>
          <div class="pbx-row">
            <button type="button" class="cu-btn" onClick=${copyLink}><i class="ti ti-link" aria-hidden="true"></i>Copy review link</button>
          </div>
        </div>`;
      }
      return null;
    }

    // ---- publishing ----------------------------------------------------------
    // ---- a story: scheduled on the brand's Instagram + Facebook at its time (story_schedule, 205/242) -------
    function StorySchedule({ row, showToast, load, task }) {
      const [st, setSt] = useState(null);
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const read = useCallback(() => {
        rpcCall('story_get', { p_id: row.id }, { silentAuth: true }).then(r => setSt(r || null)).catch(() => setSt(null));
      }, [row.id]);
      useEffect(() => { read(); }, [read, row.workflow_status, row.drive_link]);
      if (window.amsUseLive) window.amsUseLive(['publish_jobs'], read, { delay: 1500 });
      const jobs = (st && st.jobs) || [];
      const failed = jobs.filter(j => j.status === 'failed');
      const waiting = jobs.some(j => j.status === 'pending' || j.status === 'publishing');
      const when = [dayFmt(row.post_date), timeFmt(row.posting_time)].filter(Boolean).join(' · ');
      const after = async (msg) => {
        await load();
        read();
        if (taskBus && task && task.id) taskBus.emit('task:changed', { id: task.id });
        if (showToast) showToast(msg);
      };
      const schedule = async () => {
        if (busy) return;
        setBusy(true); setErr('');
        try {
          const r = await rpcCall('story_schedule', { p_id: row.id });
          await after(r && Number(r.accounts) > 0 ? 'Story scheduled on Instagram and Facebook' : 'No Instagram or Facebook is connected for this brand');
        } catch (e) {
          const m = String((e && (e.message || e.code)) || '');
          setErr(/story\.no_file/.test(m) ? 'Upload the story file first.' : m || 'Could not schedule. Try again.');
        } finally { setBusy(false); }
      };
      const retry = async () => {
        setBusy(true); setErr('');
        try { for (const j of failed) await rpcCall('publish_job_retry', { p_job_id: j.id }); await after('Trying again in a minute'); }
        catch (e) { setErr(String((e && (e.message || e.code)) || 'Could not retry')); }
        finally { setBusy(false); }
      };
      return h`<div>
        ${jobs.length ? h`<ul class="pbx-sp-l" style=${{ margin: '4px 0 8px' }}>${jobs.map(j => h`<li key=${j.id}>
            <b>${platName(j.platform)}</b>${' · '}${j.status === 'published' ? 'Posted' : j.status === 'failed' ? 'Failed' : j.status === 'publishing' ? 'Posting…' : 'Scheduled ' + (j.at ? clock(j.at) : '')}
            ${j.permalink ? h`${' · '}<a href=${j.permalink} target="_blank" rel="noopener">Open</a>` : null}
            ${j.status === 'failed' && j.error ? h`<div class="pbx-hint" style=${{ margin: 0 }}>${String(j.error).slice(0, 180)}</div>` : null}
          </li>`)}</ul>` : null}
        <div class="pbx-row">
          ${!waiting && !jobs.some(j => j.status === 'published') ? h`<button type="button" class="cu-btn cu-btn-pri pbx-big" disabled=${busy || !row.drive_link} onClick=${schedule}>
              <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-calendar-time')} aria-hidden="true"></i>${busy ? 'Scheduling…' : 'Schedule story' + (when ? ' · ' + when : '')}</button>` : null}
          ${failed.length ? h`<button type="button" class="cu-btn" disabled=${busy} onClick=${retry}><i class="ti ti-refresh" aria-hidden="true"></i>Try again</button>` : null}
        </div>
        ${!row.drive_link ? h`<div class="pbx-hint">Upload the story file first.</div>` : null}
        <div class="pbx-hint">Goes up on the brand’s Instagram and Facebook as a story. Only the post publisher can schedule it. Change the time with “Goes live” at the top.</div>
        ${err ? h`<div class="pbx-hint" role="alert" style=${{ color: '#b42318' }}>${err}</div>` : null}
      </div>`;
    }

    function PublishArea({ task, row, currentUser, showToast, load, spell, onVia }) {
      const stage = stageOf(row.workflow_status);
      if (row.type === 'story') {
        if (!(stage === 'publish' || stage === 'live')) return null;   // NextStep offers Schedule once it is checked
        return h`<${Fragment}>
          ${spell && stage === 'publish' ? h`<${SpellGate} spell=${spell} row=${row}/>` : null}
          <div class="pbx-step"><div class="pbx-step-k">${stage === 'live' ? 'LIVE' : 'STORY'}</div>
            <${PostVia} row=${row} currentUser=${myUser(currentUser)} showToast=${showToast}><${StorySchedule} row=${row} showToast=${showToast} load=${load} task=${task}/><//></div>
        <//>`;
      }
      if (!(stage === 'publish' || stage === 'live')) {
        return h`<div class="pbx-locked"><i class="ti ti-lock" aria-hidden="true"></i>Publishing opens once the client approves.</div>`;
      }
      if (typeof PublishSection !== 'function') return null;
      const onPublished = () => {
        load();
        if (!task.id || !taskBus) return;
        rpcCall('task_get', { p_id: task.id })
          .then(r => { const t = r && r.task; if (t && t.id) taskBus.emit('task:changed', { id: t.id, row: t }); })
          .catch(() => { });
      };
      return h`<${Fragment}>
        ${spell && stage === 'publish' ? h`<${SpellGate} spell=${spell} row=${row}/>` : null}
        <${PostVia} row=${row} currentUser=${myUser(currentUser)} showToast=${showToast} onVia=${onVia}><${PublishSection} post=${row} fields=${row} currentUser=${myUser(currentUser)} showToast=${showToast} onPublished=${onPublished}/><//>
      <//>`;
    }
    // ---- Also make a Story (migration 236) -----------------------------------
    // The post's own file goes up as an Instagram + Facebook Story about 5 minutes after the post is live
    // on that account. No post live, no Story. A carousel can't (a Story is one picture or one video).
    const STORY_ERR = {
      'story.carousel': 'A carousel can’t go as a Story: a Story is one picture or one video.',
      'story.post_old': 'This post went live more than a day ago. Add a Story on the Stories page instead.',
      'story.already_posted': 'The Story is already up, so it can’t be taken back from here.',
      'story.no_post': 'This post couldn’t be found.',
    };
    const storyErr = (e) => {
      const m = String((e && (e.message || e.code)) || e || '');
      const k = Object.keys(STORY_ERR).find(x => m.includes(x));
      return k ? STORY_ERR[k] : (m || 'Something went wrong. Try again.');
    };
    const platName = (p) => (p === 'instagram' ? 'Instagram' : p === 'facebook' ? 'Facebook' : p);
    const clock = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); };
    function AlsoStory({ row, showToast }) {
      const [s, setS] = useState(undefined);   // undefined = loading, null = no Story, false = can't read
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const pid = row && row.id;
      const read = useCallback(() => (pid
        ? rpcCall('post_story_get', { p_post_id: pid }, { silentAuth: true }).then(r => setS(r || null)).catch(() => setS(false))
        : Promise.resolve()), [pid]);
      useEffect(() => { setErr(''); read(); }, [read]);
      if (window.amsUseLive) window.amsUseLive(['content', 'publish_jobs'], read, { delay: 1500 }); // live (212)
      if (!row || row.type === 'story' || s === undefined || s === false) return null;
      if (row.type === 'carousel') {
        return h`<div class="pbx-hint"><i class="ti ti-slideshow" aria-hidden="true"></i> A carousel can’t also go as a Story: a Story is one picture or one video.</div>`;
      }
      const set = async (on) => {
        if (busy) return;
        setBusy(true); setErr('');
        try {
          await rpcCall('post_story_set', { p_post_id: pid, p_on: on });
          await read();
          if (showToast) showToast(on ? 'A Story will go up with this post' : 'No Story for this post');
        } catch (e) { setErr(storyErr(e)); }
        finally { setBusy(false); }
      };
      const retry = async () => {
        if (busy) return;
        setBusy(true); setErr('');
        try {
          for (const j of (s.jobs || []).filter(x => x.status === 'failed')) await rpcCall('publish_job_retry', { p_job_id: j.id });
          await read();
          if (showToast) showToast('Trying the Story again in a minute');
        } catch (e) { setErr(storyErr(e)); }
        finally { setBusy(false); }
      };
      const errBox = err ? h`<div class="pbx-hint pbx-bad" role="alert">${err}</div>` : null;

      if (!s) {
        return h`<div class="pbx-posting">
          <b><i class="ti ti-circle-dashed" aria-hidden="true"></i>Story</b>
          <span>Put this ${row.type === 'reel' ? 'reel' : 'post'} in the brand’s Instagram and Facebook Stories too. It goes up about 5 minutes after the post is live.</span>
          <div class="pbx-row"><button type="button" class="cu-btn" onClick=${() => set(true)} disabled=${busy}>
            <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-circle-plus')} aria-hidden="true"></i>Also make a Story</button></div>
          <span class="pbx-hint">${row.type === 'reel' ? 'A reel longer than 60 seconds can’t go as a Story. ' : ''}A picture that isn’t 9:16 is shown on a plain background.</span>
          ${errBox}
        </div>`;
      }

      const jobs = s.jobs || [];
      const up = jobs.filter(j => j.status === 'published');
      const failed = jobs.filter(j => j.status === 'failed');
      const waiting = jobs.filter(j => j.status === 'pending' || j.status === 'publishing');
      const lines = [];
      if (up.length) lines.push(h`<span key="up"><span class="pbx-ok">Up</span> on ${up.map((j, i) => h`<${Fragment} key=${j.id}>${i ? ', ' : ''}${j.permalink
        ? h`<a class="pbx-link" href=${j.permalink} target="_blank" rel="noopener">${platName(j.platform)}</a>` : platName(j.platform)}<//>`)}.</span>`);
      if (waiting.length) lines.push(h`<span key="wait">Goes up on ${waiting.map(j => platName(j.platform) + (j.status === 'publishing' ? ' now' : ' at ' + clock(j.at))).join(' and ')}.</span>`);
      failed.forEach(j => lines.push(h`<span key=${j.id} class="pbx-bad">${platName(j.platform)} failed: ${String(j.error || 'unknown error').slice(0, 180)}</span>`));
      if (!jobs.length) lines.push(h`<span key="none">${s.drive_link ? 'Goes up about 5 minutes after the post is live.' : 'Goes up about 5 minutes after the post is live. It uses the post’s file, once it is uploaded.'}</span>`);
      return h`<div class="pbx-posting">
        <b><i class=${'ti ' + (up.length && !waiting.length && !failed.length ? 'ti-circle-check pbx-ok' : 'ti-history-toggle')} aria-hidden="true"></i>Story with this post</b>
        ${lines}
        <div class="pbx-row">
          ${failed.length ? h`<button type="button" class="cu-btn" onClick=${retry} disabled=${busy}><i class="ti ti-refresh" aria-hidden="true"></i>Try the Story again</button>` : null}
          ${!up.length ? h`<button type="button" class="cu-btn" onClick=${() => set(false)} disabled=${busy}>
            <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-x')} aria-hidden="true"></i>Don’t make a Story</button>` : null}
        </div>
        ${errBox}
      </div>`;
    }

    // A maker's view of posting: one line, nothing to do. The date is in "Goes live" at the top and the
    // live link is in the details, once each.
    function PostingLine({ row }) {
      if (row.workflow_status === 'posted') {
        return h`<div class="pbx-posting"><b><i class="ti ti-circle-check pbx-ok" aria-hidden="true"></i>Posted</b></div>`;
      }
      return h`<div class="pbx-posting"><b><i class="ti ti-lock" aria-hidden="true"></i>Posting</b>
        <span>The manager posts it after the client approves — nothing for you to do here.</span></div>`;
    }

    // ---- phone: the maker's Upload button, pinned until they reach the file ----
    function MobilePin({ cid, label }) {
      const [show, setShow] = useState(false);
      useEffect(() => {
        let io = null, timer = null;
        const start = () => {
          const box = document.getElementById('pbx-tools-' + cid);
          if (!box || typeof IntersectionObserver !== 'function') { timer = setTimeout(start, 700); return; }
          io = new IntersectionObserver(([e]) => setShow(!e.isIntersecting && e.boundingClientRect.top > 0 && !!box.querySelector('.du-btn')), { threshold: 0 });
          io.observe(box);
        };
        start();
        return () => { clearTimeout(timer); if (io) io.disconnect(); };
      }, [cid]);
      if (!show) return null;
      const go = () => { const b = document.querySelector('#pbx-tools-' + cid + ' .du-btn'); if (b) b.click(); };
      return h`<div class="pbx-pin"><small>Goes to your manager for review and leaves your To Do</small>
        <button type="button" class="cu-btn cu-btn-pri" onClick=${go}><i class="ti ti-cloud-upload" aria-hidden="true"></i>${label}</button></div>`;
    }

    // ---- the Post box ----------------------------------------------------------
    // ---- spelling check on the uploaded file (migrations 227, 233) -------------------
    // The server proofreads every upload (the text on each slide, a reel's on-screen text, the caption), twice.
    //   issues  at least one sure mistake = the upload failed: the post is back in the maker's To Do with the list
    //           below, a comment on the task and a notification. Each mistake has a picture of its place.
    //   look    only doubtful ones, or a typo in the caption: nothing was sent back, a person decides.
    // Fails open: no RPC (migration not applied) → nothing shows.
    // One read of the check per Post box; the header chip, the card and the line above Publish share it.
    function useSpell(row) {
      const cid = row && row.id;
      const link = row && row.drive_link, st = row && row.workflow_status;
      const [sp, setSp] = useState(undefined);      // undefined = not known, null = never checked
      const read = useCallback(() => {
        if (!cid) return;
        rpcCall('spell_check_get', { p_content: cid }, { silentAuth: true })
          .then(r => setSp(r || null)).catch(() => setSp(undefined));
      }, [cid]);
      const cap = row && row.caption;      // the caption is checked again after every change (295)
      useEffect(() => { read(); }, [read, link, st, cap]);
      if (window.amsUseLive) window.amsUseLive(['content_spell_checks'], read, { match: (m) => !m.pids || !m.pids.length || m.pids.includes(cid) }); // live (212)
      const waiting = !!(sp && sp.status === 'queued');
      useEffect(() => {                              // in case the live message is missed
        if (!waiting) return undefined;
        const t = setInterval(read, 10000);
        return () => clearInterval(t);
      }, [waiting, read]);
      return { sp, setSp, read };
    }
    // The list in three: what refused the upload, what may be fine, what is in the caption.
    function spellParts(sp) {
      const all = sp && Array.isArray(sp.issues) ? sp.issues : [];
      const cap = all.filter(i => i.where === 'Caption'), file = all.filter(i => i.where !== 'Caption');
      const bad = sp && sp.status === 'issues' ? file.filter(i => i.sure !== false) : [];      // checks from before 233 have no "sure"
      return { bad, maybe: file.filter(i => !bad.includes(i)), cap };
    }
    const RETRY_SAY = 'It is tried again by itself.';
    // What the check says, in a few words: [tone, icon, short label, line for the publish area]
    function spellSay(sp, row) {
      if (sp === undefined || !row || !row.drive_link) return null;
      if (sp === null) return ['warn', 'ti-alert-triangle', 'Not spell checked', 'This post has not been spell checked. Check it before posting.'];
      const p = spellParts(sp), n = p.bad.length;
      if (sp.status === 'queued') return ['', 'ti-loader-2 cu-spin', 'Checking spelling…', 'The spelling check is still running. Wait for it before posting.'];
      if (sp.status === 'ignored') return ['ok', 'ti-circle-check', 'Spelling accepted', 'Spelling accepted by ' + (sp.dismissed_by || 'a manager') + '. Safe to post.'];
      if (sp.status === 'issues') return ['bad', 'ti-circle-x', 'Spelling failed', 'Do not post yet — ' + n + ' spelling mistake' + (n === 1 ? '' : 's') + ' in this post.'];
      if (sp.status === 'look') {
        if (!p.maybe.length && p.cap.some(i => i.sure !== false)) return ['bad', 'ti-circle-x', 'Mistake in the caption', 'There is a mistake in the caption. Correct it before posting.'];
        return ['warn', 'ti-eye', 'Please look', p.maybe.length
          ? 'Look at ' + (p.maybe.length === 1 ? 'one place' : p.maybe.length + ' places') + ' before posting: the spelling check is not sure about ' + (p.maybe.length === 1 ? 'it' : 'them') + '.'
          : 'There may be a mistake in the caption. Look at it before posting.'];
      }
      if (sp.status === 'clean') {
        return sp.checked === 'poster'
          ? row.type === 'carousel'
            ? ['warn', 'ti-alert-triangle', 'Not every slide checked', 'Some slides of this carousel could not be read completely. ' + (sp.retry_at ? RETRY_SAY : 'Check them yourself before posting.')]
            : ['warn', 'ti-alert-triangle', 'Only the cover checked', 'Only the cover of this video was spell checked, the rest could not be read. ' + (sp.retry_at ? RETRY_SAY : 'Check again before posting.')]
          : ['ok', 'ti-circle-check', 'Spell checked', sp.caption === 'failed' ? 'The file has no mistakes. The caption could not be checked: read it before posting.' : 'File and caption checked — no mistakes. Safe to post.'];
      }
      return ['warn', 'ti-alert-triangle', 'Spelling not checked', 'The spelling on this post could not be checked. ' + (sp.retry_at ? RETRY_SAY : 'Check again before posting.')];
    }
    function SpellChip({ spell, row }) {
      const say = spellSay(spell.sp, row);
      if (!say) return null;
      return h`<span class=${'pbx-spchip ' + say[0]} title=${say[3]}><i class=${'ti ' + say[1]} aria-hidden="true"></i>${say[2]}</span>`;
    }
    function SpellGate({ spell, row }) {
      const say = spellSay(spell.sp, row);
      if (!say) return null;
      return h`<div class=${'pbx-spgate ' + (say[0] || 'warn')} role=${say[0] === 'bad' ? 'alert' : 'status'}><i class=${'ti ' + say[1]} aria-hidden="true"></i><div>${say[3]}</div></div>`;
    }

    // ---- the size of the video (migration 244) ------------------------------------------------------
    // generate-post-preview measures every video on the post and keeps the smallest in video_width/height.
    // Full HD = a short side of at least 1080: 1080 × 1920 upright and 1920 × 1080 sideways both pass.
    // Fails open: no columns, or not measured yet → nothing shows.
    function useVideoSize(row) {
      const cid = row && row.id;
      const [sz, setSz] = useState(null);
      useEffect(() => { setSz(row && row.video_width ? { w: row.video_width, h: row.video_height } : null); },
        [cid, row && row.video_width, row && row.video_height, row && row.drive_link]);
      const read = useCallback(() => {
        if (!cid) return;
        db('content', `&id=eq.${cid}&select=video_width,video_height`)
          .then(r => { const x = r && r[0]; setSz(x && x.video_width ? { w: x.video_width, h: x.video_height } : null); })
          .catch(() => { });
      }, [cid]);
      if (window.amsUseLive) window.amsUseLive(['content'], read, { match: (m) => !m.ids || !m.ids.length || m.ids.includes(cid) }); // live (212)
      if (!sz || !sz.w || !sz.h || Math.min(sz.w, sz.h) >= 1080) return null;
      return sz;
    }
    function sizeSay(sz, row) {
      const what = row.type === 'carousel' ? 'A video in this carousel is ' : 'This video is ';
      const fix = sz.w > sz.h ? '1920 × 1080' : '1080 × 1920';
      return [sz.w + ' × ' + sz.h + ' · not full HD',
        what + sz.w + ' × ' + sz.h + ', below full HD, so it looks soft on Instagram and Facebook. Export it again at ' + fix + ' and replace the file.'];
    }
    function SizeChip({ sz, row }) {
      if (!sz || stageOf(row.workflow_status) === 'live') return null;
      const say = sizeSay(sz, row);
      return h`<span class="pbx-spchip warn" title=${say[1]}><i class="ti ti-badge-hd" aria-hidden="true"></i>${say[0]}</span>`;
    }
    function SizeGate({ sz, row }) {
      if (!sz || stageOf(row.workflow_status) === 'live') return null;
      return h`<div class="pbx-spgate warn" role="status"><i class="ti ti-badge-hd" aria-hidden="true"></i><div>${sizeSay(sz, row)[1]}</div></div>`;
    }

    function SpellList({ list }) {
      return h`<ul class="pbx-sp-l">
        ${list.map((it, i) => {
          const out = /^\(/.test(it.right || '');       // a word too many
          return h`<li key=${i}>${it.where && it.where !== 'Caption' ? h`<span class="pbx-sp-w">${it.where}</span>` : null}
            ${it.sure === false
              ? h`<${Fragment}>${'“' + it.wrong + '”: '}${out ? 'one word too many?' : h`<${Fragment}>should it be <b>${it.right}</b>?<//>`}<//>`
              : h`<${Fragment}><s>${it.wrong}</s>${' → '}<b>${out ? 'leave it out' : it.right}</b><//>`}
            ${it.context ? h`<span class="pbx-sp-c">${it.contact ? it.context : 'in “' + it.context + '”'}</span>` : null}
            ${it.img ? h`<a class="pbx-sp-img" href=${it.img} target="_blank" rel="noopener" title="Open the picture"><img src=${it.img} loading="lazy" alt=${'“' + it.wrong + '” in the file, ' + (it.where || '')}/></a>` : null}</li>`;
        })}
      </ul>`;
    }

    // part="status": everything but the sure mistakes · part="issues": only those (inside What to change)
    function SpellCard({ row, spell, privileged, showToast, load, pad, part }) {
      const cid = row.id;
      const sp = spell.sp, setSp = spell.setSp, read = spell.read;
      const [busy, setBusy] = useState('');
      if (sp === undefined) return null;
      if (part === 'status' && sp && sp.status === 'issues') return null;
      if (part === 'issues' && !(sp && sp.status === 'issues')) return null;

      const again = async () => {
        setBusy('again');
        try {
          await rpcCall('spell_check_request', { p_content: cid });
          setSp(x => ({ ...(x || {}), status: 'queued', issues: [], requested_at: new Date().toISOString() }));
        } catch (e) { showToast('Could not start the check — ' + String((e && (e.message || e.code)) || 'unknown')); }
        setBusy('');
      };
      const accept = async () => {
        setBusy('accept');
        try {
          await rpcCall('spell_check_dismiss', { p_content: cid });
          showToast('Saved. These words are not reported on this post again');
          read(); if (load) load();
        } catch (e) { showToast('Could not save — ' + String((e && (e.message || e.code)) || 'unknown')); }
        setBusy('');
      };
      const againBtn = h`<button type="button" class="pbx-sp-link" onClick=${again} disabled=${!!busy}>${busy === 'again' ? 'Starting…' : 'Check again'}</button>`;
      const wrap = (x) => (pad ? h`<div class="pbx-pad">${x}</div>` : x);
      if (sp === null) {
        if (!row.drive_link) return null;
        return wrap(h`<div class="pbx-sp"><i class="ti ti-alert-triangle" aria-hidden="true"></i><div>This file was uploaded before the spelling check started, so it has not been checked. <button type="button" class="pbx-sp-link" onClick=${again} disabled=${!!busy}>${busy === 'again' ? 'Starting…' : 'Check now'}</button></div></div>`);
      }
      const frameOnly = sp.checked === 'poster' ? (row.type === 'carousel' ? ' Some slides could not be read completely.' : ' Only the cover frame could be read, the video was not watched.') + (sp.retry_at ? ' ' + RETRY_SAY : '') : '';

      if (sp.status === 'queued') {
        const mins = (Date.now() - new Date(sp.requested_at || Date.now()).getTime()) / 60000;
        if (mins > (sp.finished_at ? 25 : 8)) return wrap(h`<div class="pbx-sp"><i class="ti ti-alert-circle" aria-hidden="true"></i><div>The spelling check did not finish. ${sp.retry_at ? RETRY_SAY + ' ' : ''}${againBtn}</div></div>`);
        return wrap(h`<div class="pbx-sp" role="status"><i class="ti ti-loader-2 cu-spin" aria-hidden="true"></i><div>${(row.type === 'reel' || (row.type !== 'story' && !!row.video_url)) ? 'Checking the spelling in this reel… it takes a few minutes.'
            : Array.isArray(row.preview_urls) && row.preview_urls.some(u => /#video=/.test(u || '')) ? 'Checking the spelling on every slide, the videos too… it takes a few minutes.' : 'Checking the spelling on the file and in the caption…'}</div></div>`);
      }
      if (sp.status === 'clean') {
        if (frameOnly) return wrap(h`<div class="pbx-sp"><i class="ti ti-alert-circle" aria-hidden="true"></i><div>No spelling mistakes ${row.type === 'carousel' ? 'on what was read' : 'on the cover'}.${frameOnly} ${againBtn}</div></div>`);
        return wrap(h`<div class="pbx-sp ok"><i class="ti ti-circle-check" aria-hidden="true"></i><div>${sp.caption === 'failed' ? 'File checked, no mistakes. The caption could not be checked: read it yourself.' : 'File and caption checked — no mistakes found.'}</div></div>`);
      }
      if (sp.status === 'ignored') {
        return wrap(h`<div class="pbx-sp ok"><i class="ti ti-circle-check" aria-hidden="true"></i><div>Spelling: ${sp.dismissed_by || 'A manager'} checked the flagged words and accepted the upload.</div></div>`);
      }
      if (sp.status === 'failed') {
        const shut = /drive_[a-z]+_40[34]/.test(sp.error || '') ? ' The Drive file could not be opened: share its folder with the dashboard’s Google account.' : '';
        return wrap(h`<div class="pbx-sp"><i class="ti ti-alert-circle" aria-hidden="true"></i><div>The spelling on this file could not be checked.${shut} ${sp.retry_at ? RETRY_SAY + ' ' : ''}${againBtn}</div></div>`);
      }
      const { bad, maybe, cap } = spellParts(sp);
      const buttons = h`<div class="pbx-row">
        ${privileged ? h`<button type="button" class="cu-btn" onClick=${accept} disabled=${!!busy}>
          <i class=${'ti ' + (busy === 'accept' ? 'ti-loader-2 cu-spin' : 'ti-check')} aria-hidden="true"></i>${sp.status === 'look' ? 'It is right' : 'Not mistakes — accept the upload'}</button>` : null}
        <button type="button" class="cu-btn" onClick=${again} disabled=${!!busy}>
          <i class=${'ti ' + (busy === 'again' ? 'ti-loader-2 cu-spin' : 'ti-refresh')} aria-hidden="true"></i>Check again</button>
      </div>`;
      const capPart = cap.length ? h`<${Fragment}><div class="pbx-sp-k">${bad.length + maybe.length ? 'In the caption. ' : ''}Change it in the caption box, no new file is needed.</div><${SpellList} list=${cap}/><//>` : null;

      if (sp.status === 'look') {
        const n = maybe.length;
        return wrap(h`<div class="pbx-sp look" role="status">
          <div class="pbx-sp-h"><i class="ti ti-eye" aria-hidden="true"></i>${n ? 'Please look: the spelling check is not sure about ' + (n === 1 ? 'one place' : n + ' places') : 'Please look at the caption'}</div>
          ${n ? h`<${SpellList} list=${maybe}/>` : null}
          ${capPart}
          <div class="pbx-sp-n">${n ? 'Nothing was sent back. ' + (privileged
            ? 'If it is right, say so and this post is not asked about it again. If it is wrong, ask for a new file.'
            : 'If it is wrong, fix it and upload the file again. If it is meant like that, you don’t have to do anything.') : ''}${frameOnly}</div>
          ${buttons}
        </div>`);
      }
      if (sp.status !== 'issues') return null;
      const n = bad.length;
      return wrap(h`<div class="pbx-sp bad" role="alert">
        <div class="pbx-sp-h"><i class="ti ti-circle-x" aria-hidden="true"></i>${(sp.bounced ? 'Upload failed — ' : '') + n + ' spelling mistake' + (n === 1 ? '' : 's') + (sp.bounced ? '' : ' found')}</div>
        <${SpellList} list=${bad}/>
        ${maybe.length ? h`<${Fragment}><div class="pbx-sp-k">Please look at this too, it may be fine.</div><${SpellList} list=${maybe}/><//>` : null}
        ${capPart}
        <div class="pbx-sp-n">${privileged
          ? (sp.bounced ? 'The post went back to its maker with these as a comment. It returns to In Review when a corrected file is uploaded.' : 'The maker has been told. A corrected file is checked again on upload.')
          : (sp.bounced ? 'Fix ' + (n === 1 ? 'it' : 'them') + ' and upload the file again. This post stays in your To Do until then.' : 'Fix ' + (n === 1 ? 'it' : 'them') + ' and upload the file again.')}${frameOnly}</div>
        ${buttons}
      </div>`);
    }

    function PostBox(props) {
      const task = props.task || {};
      const p = usePostRow(props);
      const client = useClient(task.client_id);
      const [versions, setVersions] = useState(false);
      const [via, setVia] = useState('mcp');   // by phone, the Story goes up with the post itself
      const toast = toastOf(props);
      const spell = useSpell(p.row || null);
      const vsize = useVideoSize(p.row || null);
      const ready = !!p.row;
      useEffect(() => {      // opened from My Work's tick on a post with no file: show where to upload
        if (ready && p.cid && window.__amsPostWantUpload === p.cid) { window.__amsPostWantUpload = null; showUpload(p.cid, 0); }
      }, [ready, p.cid]);
      if (!p.cid) return null;
      const row = p.row;
      if (row === null) return h`<div class="pbx"><div class="pbx-hd"><h2><i class="ti ti-photo" aria-hidden="true"></i>Post</h2></div><div class="pbx-body pbx-hint">Loading the post…</div></div>`;
      if (row === false) return h`<div class="pbx"><div class="pbx-hd"><h2><i class="ti ti-photo" aria-hidden="true"></i>Post</h2></div><div class="pbx-body pbx-hint">This post couldn’t be loaded.</div></div>`;
      const me = myUser(props.currentUser);
      const privileged = isPriv(me);
      const stage = stageOf(row.workflow_status);
      const live = h`<${LiveView} task=${task} row=${row} client=${client} save=${p.save} showToast=${toast} PostThumb=${props.PostThumb} onVersions=${() => setVersions(true)}/>`;
      const details = h`<${Details} task=${task} row=${row} save=${p.save} saveMany=${p.saveMany} privileged=${privileged} currentUser=${me} client=${client} showToast=${toast} compact=${!privileged} reload=${props.reload}/>`;
      const makeLabel = row.workflow_status === 'revision' ? 'Upload the new version' : row.drive_link ? 'Replace file' : (row.type === 'carousel' ? 'Upload slides' : 'Upload final');
      const blocked = h`<${Blocked} task=${task} row=${row} me=${me} privileged=${privileged} showToast=${toast} load=${p.load}/>`;
      // On hold (migrations 211 / 257): the maker was taken off. task.post.hold comes with the task (migration 264).
      const holdKind = (task.post && task.post.hold) || '';
      const hold = holdKind ? h`<div class="pbx-pad"><div class="pbx-hold" role="status">
        <i class=${'ti ' + (holdKind === 'client_left' ? 'ti-circle-off' : 'ti-player-pause')} aria-hidden="true"></i>
        <div><b>${holdKind === 'client_left' ? 'Cancelled' : 'On hold'}</b>
          <small>${holdKind === 'client_left'
            ? 'The client has left, so this post will not be made or posted. It is not counted as late or missed.'
            : 'Nobody is making this post for now and it is not counted as late. It goes back to its maker when the brand starts again.'}</small></div>
      </div></div>` : null;

      // The status shows once, on the task's Status button: no step strip here.
      return h`<section class="pbx" aria-labelledby=${'pbx-h-' + row.id}>
        <div class="pbx-hd"><h2 id=${'pbx-h-' + row.id}><i class="ti ti-photo" aria-hidden="true"></i>Post</h2><${SpellChip} spell=${spell} row=${row}/><${SizeChip} sz=${vsize} row=${row}/></div>
        ${p.conflict ? h`<div class="pbx-pad">${conflictNote(p)}</div>` : null}
        ${hold}
        ${blocked}
        ${privileged
          ? h`<${Fragment}>
              <div class="pbx-body">
                ${live}
                <div class="pbx-r">
                  <${WhatToChange} row=${row} spell=${spell} privileged=${true} client=${client} showToast=${toast} load=${p.load}/>
                  <${SendbackHistory} row=${row} client=${client}/>
                  <${SpellCard} row=${row} spell=${spell} privileged=${true} showToast=${toast} load=${p.load} part="status"/>
                  <${SizeGate} sz=${vsize} row=${row}/>
                  <${NextStep} task=${task} row=${row} client=${client} showToast=${toast} load=${p.load} currentUser=${me}/>
                  ${details}
                  <${PublishArea} task=${task} row=${row} currentUser=${me} showToast=${toast} load=${p.load} spell=${spell} onVia=${setVia}/>
                  ${via === 'phone' ? null : h`<${AlsoStory} row=${row} showToast=${toast}/>`}
                </div>
              </div>
            <//>`
          : h`<${Fragment}>
              <${WhatToChange} row=${row} spell=${spell} privileged=${false} client=${client} showToast=${toast} load=${p.load} pad=${true}/>
              <${SendbackHistory} row=${row} client=${client} pad=${true}/>
              <${SpellCard} row=${row} spell=${spell} privileged=${false} showToast=${toast} load=${p.load} pad=${true} part="status"/>
              ${vsize ? h`<div class="pbx-pad"><${SizeGate} sz=${vsize} row=${row}/></div>` : null}
              <div class="pbx-body">
                ${live}
                <div class="pbx-r">
                  ${details}
                  <${PostingLine} row=${row}/>
                </div>
              </div>
              ${stage === 'make' ? h`<${MobilePin} cid=${row.id} label=${makeLabel}/>` : null}
            <//>`}
        ${versions ? h`<${VersionsDialog} cid=${row.id} onClose=${() => setVersions(false)}/>` : null}
      </section>`;
    }

    // "No hand-in without a file": My Work's tick (home.js) and the Status button (tasks.js) call this for
    // a post that has no file. It brings the Upload button into view and makes it pulse.
    // window.__amsPostWantUpload = <content id> does the same for a post that is still opening.
    function showUpload(cid, tries) {
      const b = document.querySelector('#pbx-tools-' + cid + ' .du-btn');
      if (!b) { if ((tries || 0) < 16) setTimeout(() => showUpload(cid, (tries || 0) + 1), 350); return; }
      try { b.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { }
      try { b.focus({ preventScroll: true }); } catch (_) { }
      b.classList.remove('pbx-pulse'); void b.offsetWidth; b.classList.add('pbx-pulse');
    }
    window.__amsPostUpload = (cid) => { if (cid) showUpload(cid, 0); };

    // ---- the post's two dates, in the task's fields (AMS_EXT.postProps) --------------
    // "Ready by" is the making deadline (content.task_given_date, 7 PM; a post made on its posting day is
    // ready by its posting time). "Goes live" is the posting date and time. Each shows here and nowhere else.
    const MAKE_STATUSES = ['briefed', 'in_production', 'revision', 'todo', 'to_do', 'open', 'in_progress'];
    function usePostDateSave(props) {
      const task = props.task || {};
      const toast = toastOf(props);
      return async (patch) => {
        try {
          await rpcCall('content_update', { p_id: task.content_id, p_patch: patch });
          if (taskBus && task.id) taskBus.emit('task:changed', { id: task.id });
          if (props.reload) await props.reload();
          toast('Saved');
        } catch (e) {
          if (props.reload) props.reload();
          toast('Could not save — ' + String((e && (e.message || e.code)) || 'unknown'));
        }
      };
    }
    function ReadyBy(props) {
      const task = props.task || {};
      const post = task.post || {};
      const save = usePostDateSave(props);
      const [now, setNow] = useState(() => Date.now());
      useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t); }, []);
      const privileged = isPriv(props.currentUser);
      const given = ymd(post.task_given_date);
      const lead = !!(given && post.post_date && given < ymd(post.post_date));
      let due = task.due_at ? new Date(task.due_at) : null;
      if ((!due || isNaN(due)) && given) { due = asDay(given); if (due) due.setHours(19, 0, 0, 0); }
      const ok = !!(due && !isNaN(due));
      const hasTime = ok && task.due_has_time !== false;
      const clockTxt = hasTime ? due.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(/\s?(am|pm)$/i, m => ' ' + m.trim().toUpperCase()) : '';
      let dayTxt = 'Not set', leftTxt = '', late = false;
      if (ok) {
        const today = new Date(now); today.setHours(0, 0, 0, 0);
        const dd = new Date(due); dd.setHours(0, 0, 0, 0);
        const days = Math.round((dd - today) / 864e5);
        dayTxt = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : due.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
        if (MAKE_STATUSES.includes(task.status) && !post.blocked_reason) {
          const ms = due.getTime() - now;
          late = ms < 0;
          const hrs = Math.abs(ms) / 36e5;
          const span = hrs < 1 ? Math.max(1, Math.round(hrs * 60)) + ' min' : hrs < 48 ? Math.round(hrs) + ' h' : Math.round(hrs / 24) + ' days';
          leftTxt = late ? 'Late by ' + span : span + ' left';
        }
      }
      const left = leftTxt ? h`<span class=${'pbx-left2' + (late ? ' late' : '')}>${leftTxt}</span>` : null;
      if (!privileged) return h`<${Fragment}><span style=${{ fontSize: 13 }}>${dayTxt + (clockTxt && ok ? ', ' + clockTxt : '')}</span>${left}<//>`;
      return h`<${Fragment}>
        <input class="pbx-date" type="date" aria-label="Ready by (making deadline)" value=${given} max=${ymd(post.post_date) || null}
          onChange=${e => save({ task_given_date: e.target.value || null })}/>
        <span style=${{ fontSize: 12.5, color: 'var(--cu-t2)' }}>${lead ? '7 PM' : ok ? (given ? '' : dayTxt + ' ') + (clockTxt || '') : ''}</span>${left}
      <//>`;
    }
    function GoesLive(props) {
      const task = props.task || {};
      const post = task.post || {};
      const save = usePostDateSave(props);
      const privileged = isPriv(props.currentUser);
      if (!privileged) {
        return h`<span style=${{ fontSize: 13 }}>${[dayFmt(post.post_date), timeFmt(post.posting_time)].filter(Boolean).join(', ') || 'Not set'}</span>`;
      }
      return h`<${Fragment}>
        <input class="pbx-date" type="date" aria-label="Goes live: date" value=${ymd(post.post_date)} onChange=${e => save({ post_date: e.target.value || null })}/>
        <input class="pbx-date" type="time" aria-label="Goes live: time" value=${post.posting_time ? String(post.posting_time).slice(0, 5) : ''} onChange=${e => save({ posting_time: e.target.value || null })}/>
      <//>`;
    }

    // ---- Client chat: the two-way thread with the brand (post_comments) --------
    function ClientChat(props) {
      const task = props.task || {};
      const cid = task.content_id;
      const client = useClient(task.client_id);
      const clientName = (client && client.name) || task.client_name || 'the client';
      const toast = toastOf(props);
      const me = myUser(props.currentUser);
      const [list, setList] = useState(null);
      const [txt, setTxt] = useState('');
      const [busy, setBusy] = useState(false);
      const endRef = useRef(null);
      useEffect(() => {
        if (!cid) return undefined;
        let stop = false, ch = null;
        db('post_comments', `&post_id=eq.${cid}&order=created_at.asc`).then(r => { if (!stop) setList(Array.isArray(r) ? r : []); }).catch(() => { if (!stop) setList([]); });
        if (supabase && supabase.channel) {
          try {
            ch = supabase.channel('pcc-' + cid + '-' + Math.random().toString(36).slice(2, 7))
              .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'post_comments', filter: 'post_id=eq.' + cid },
                (pl) => setList(cs => { const a = cs || []; return pl && pl.new && !a.find(x => x.id === pl.new.id) ? a.concat(pl.new) : a; }))
              .subscribe();
          } catch (_) { ch = null; }
        }
        return () => { stop = true; try { if (ch) supabase.removeChannel(ch); } catch (_) { } };
      }, [cid]);
      useEffect(() => { if (endRef.current && endRef.current.scrollIntoView) endRef.current.scrollIntoView({ block: 'nearest' }); }, [list && list.length]);
      const send = async () => {
        const body = txt.trim();
        if (!body || busy || !dbInsert) return;
        setBusy(true);
        try {
          const rows = await dbInsert('post_comments', [{ post_id: cid, author: me.name || 'Team', author_kind: 'staff', body }]);
          const r = Array.isArray(rows) ? rows[0] : null;
          if (r) setList(cs => { const a = cs || []; return a.find(x => x.id === r.id) ? a : a.concat(r); });
          setTxt('');
          const title = task.title || 'a post';
          const preview = body.length > 140 ? body.slice(0, 140) + '…' : body;
          if (insertNotif && client && client.name) insertNotif(client.name, '💬 New comment from your team', 'On "' + title + '": ' + preview, 'info', client.name, title, 'content', cid);
        } catch (e) { toast('Could not send — try again'); }
        finally { setBusy(false); }
      };
      if (!cid) return null;
      const fmtAt = (v) => { try { return new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (_) { return ''; } };
      return h`<div class="pcc">
        <div class="pcc-note">Talks straight to ${clientName} — your reply goes to their phone. Team comments stay inside the office.</div>
        ${list === null ? h`<div class="pcc-note">Loading…</div>` : !list.length ? h`<div class="pcc-note" style=${{ fontStyle: 'italic' }}>No messages with the client yet.</div>` : null}
        ${(list || []).map(c => { const atts = Array.isArray(c.attachments) ? c.attachments : []; const cl = c.author_kind === 'client'; return h`<div key=${c.id} class=${'pcc-msg' + (cl ? ' cl' : '')}>
          <div class="pcc-hd"><b>${c.author || (cl ? clientName : 'Team')}</b>${cl ? h`<span class="pcc-tag">CLIENT</span>` : null}<span>${fmtAt(c.created_at)}</span></div>
          ${c.body ? h`<div class="pcc-body">${c.body}</div>` : null}
          ${atts.length ? h`<div class="pcc-att">${atts.map((u, i) => h`<a key=${i} href=${u} target="_blank" rel="noopener"><img src=${u} alt=${'Attachment ' + (i + 1)} loading="lazy"/></a>`)}</div>` : null}
        </div>`; })}
        <div ref=${endRef}></div>
        <div class="pcc-box">
          <label for=${'pcc-' + cid} style=${{ fontSize: 12, fontWeight: 600, color: 'var(--cu-t2)' }}>Reply to ${clientName}</label>
          <textarea id=${'pcc-' + cid} value=${txt} placeholder="Write a reply… (Ctrl+Enter to send)" onInput=${e => setTxt(e.target.value)}
            onKeyDown=${e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }}></textarea>
          <div style=${{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" class="cu-btn cu-btn-pri" onClick=${send} disabled=${busy || !txt.trim()}>
              <i class=${'ti ' + (busy ? 'ti-loader-2 cu-spin' : 'ti-send')} aria-hidden="true"></i>Send to client</button>
          </div>
        </div>
      </div>`;
    }

    // ---- registrations (consumers read AMS_EXT at render time) -------------
    const isPost = (t) => !!(t && t.type === 'post' && t.content_id);
    // Publishing and the caption used to be two separate sections; they live in the Post box now.
    // 21 Dec 2026: the maker's deadline card is gone too ("Ready by" shows once, in the fields).
    ['post_publish', 'post_fields', 'post_due'].forEach(id => { EXT.taskPanelSections = (EXT.taskPanelSections || []).filter(x => (x.id || x.key) !== id); });

    reg('postBox', { id: 'postbox', Component: PostBox });

    reg('taskPanelSections', {
      id: 'post_refs', title: 'References', icon: 'ti-bookmark', order: 5, placement: 'top',
      when: isPost,
      Component: (p) => h`<${PostRefsSection} ...${p}/>`,
    });

    // tasks.js puts these two in the post's fields in place of its own Dates row
    reg('postProps', { id: 'ready', label: 'Ready by', icon: 'ti-clock-hour-4', order: 1, Component: ReadyBy });
    reg('postProps', { id: 'live', label: 'Goes live', icon: 'ti-calendar-event', order: 2, Component: GoesLive });
    // …and this under the Brief's text
    reg('postBrief', { id: 'brief_slots', order: 1, Component: BriefSlots });

    // "On hold" / "Cancelled" on a post's row in every list and board (views.js RowBadges)
    reg('rowBadges', {
      id: 'post_hold',
      when: (row) => !!(row && row.post && row.post.hold),
      render: (row) => (row.post.hold === 'client_left'
        ? h`<span class="cv-badge warn" title="The client has left. This post will not be made or posted."><i class="ti ti-circle-off" aria-hidden="true"></i>Cancelled</span>`
        : h`<span class="cv-badge warn" title="On hold: nobody is making this post for now. It is not counted as late."><i class="ti ti-player-pause" aria-hidden="true"></i>On hold</span>`),
    });

    reg('taskPanelSections', {
      id: 'post_client_chat', title: 'Client chat', icon: 'ti-messages', order: 1, placement: 'side',
      when: isPost,
      Component: ClientChat,
    });

    return { PostBox, ClientChat };
  }

  window.AMS_POSTS = { buildPosts };
})();
