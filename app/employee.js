// employee.js — Employee/Tasks app shell (TasksApp), the editor/designer mobile app (Phase 3.8 split).
// TasksApp is a router that renders shared views (HomeTab/CalendarTab/BrandsView/EmployeeView/etc.) which
// stay in index.html and are injected. window.AMS_EMPLOYEE.buildEmployee(deps) -> { TasksApp }.
(function(){
  function buildEmployee(deps){
    const {React,h,useState,useEffect,useRef,useCallback,useMemo,supabase,SB_KEY,SB_URL,db,dbPatch,rpcCall,_loadFail,writeHash,parseHash,t,PRIORITY,Av,Toast,ThemeToggle,BottomNav,LoadErrorBanner,UrgentDTBanner,MorningDigest,HomeTab,CalendarTab,BrandsView,EmployeeView,PostPanel,DirectTasksHomePanel,isNotifForUser,notifyContent,showLocalNotification,subscribeToPush,taskOverdue,taskToday,todayISO,useAttendanceReminder,useDirectTasks,useHashRoute,usePushSubscription,NotifPanel,DesktopNotifBanner,MessagesApp,useChatUnread,useTeamChat,
            TaskAPI,taskBus,TaskPanel,CreateTaskModal,openTask,openCreateTask,HomeDashboard,MyWorkPage,InboxPage,RepliesPage,AssignedCommentsPage,TaskViews} = deps;
    const CU_SHELL = deps.CU_SHELL || {};
    // Tabs the editor/designer shell can route to (ClickUp tabs only exist when the new modules loaded).
    const CU_TABS = ['inbox','replies','assigned-comments','my-tasks','today','personal'];
    const BASE_ETABS = ['home','employee','brands','calendar','chat',...CU_TABS];
    // Feature pages registered by modules (window.AMS_EXT.pages) that this shell may show.
    const extPages = (role) => {
      const list = (window.AMS_EXT && Array.isArray(window.AMS_EXT.pages)) ? window.AMS_EXT.pages : [];
      return list.filter(p => p && p.id && p.Component && (!p.apps || p.apps.includes('tasks')) && (!p.roles || p.roles(role)))
        .slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    };
    const tabsFor = (role) => [...BASE_ETABS, ...extPages(role).map(p => p.id).filter(id => !BASE_ETABS.includes(id))];
    const ETABS = BASE_ETABS;

    // A module page that throws must not take the whole shell down with it.
    class PageBoundary extends React.Component{
      constructor(props){super(props);this.state={err:null};}
      static getDerivedStateFromError(err){return{err};}
      componentDidCatch(err,info){console.error('[ams] page crashed:',this.props.label,err,info);}
      render(){
        if(!this.state.err)return this.props.children;
        return h`<div role="alert" style=${{margin:'32px auto',maxWidth:420,textAlign:'center',color:'var(--cu-t2, var(--t2))',fontSize:14}}>
          <i class="ti ti-alert-triangle" style=${{fontSize:28,color:'#e5484d'}}></i>
          <div style=${{fontWeight:600,color:'var(--cu-t1, var(--t1))',margin:'8px 0 4px'}}>${this.props.label||'This page'} ran into a problem</div>
          <div style=${{marginBottom:12}}>Reload the page if it keeps happening.</div>
          <button class="btn-sec" onClick=${()=>this.setState({err:null})}>Try again</button>
        </div>`;
      }
    }

    // Editors' Calendar: their own work in the unified views engine, or every brand's classic content calendar.
    function MyCalendarTab({user,showToast}){
      const[mode,setMode]=useState(()=>{try{return localStorage.getItem('ams_editor_cal_mode')||'mine';}catch(_){return 'mine';}});
      const pick=(m)=>{setMode(m);try{localStorage.setItem('ams_editor_cal_mode',m);}catch(_){}};
      const eff=TaskViews?mode:'brands';
      const seg=(k,label,icon)=>h`<button type="button" aria-pressed=${eff===k} onClick=${()=>pick(k)}
        style=${{display:'inline-flex',alignItems:'center',gap:6,padding:'6px 12px',fontSize:13,fontWeight:eff===k?600:500,border:'none',borderRadius:6,cursor:'pointer',background:eff===k?'var(--cu-bg, #fff)':'transparent',color:eff===k?'var(--cu-t1, var(--t1))':'var(--cu-t2, var(--t2))',boxShadow:eff===k?'0 1px 2px rgba(0,0,0,.08)':'none'}}>
        <i class=${'ti '+icon} style=${{fontSize:14}}></i>${label}</button>`;
      return h`<div>
        ${TaskViews&&h`<div style=${{display:'inline-flex',gap:2,padding:3,margin:'0 0 12px',borderRadius:8,background:'var(--cu-bg3, var(--bg2))',border:'1px solid var(--cu-bd, var(--bd))'}}>
          ${seg('mine','My work','ti-user-check')}${seg('brands','Brand calendars','ti-calendar-month')}
        </div>`}
        ${eff==='mine'
          ?h`<${TaskViews} key="my-calendar" scope=${{type:'my',title:'My calendar'}} initialView="calendar" currentUser=${user} showToast=${showToast}/>`
          :h`<${CalendarTab} user=${user} showToast=${showToast}/>`}
      </div>`;
    }

    // ── TasksApp ──
function TasksApp({user,theme,setTheme,onSignOut}){
  const ALL_TABS=tabsFor(user&&user.role_level);
  const pages=extPages(user&&user.role_level);
  const taskStore=deps.useTaskStore?deps.useTaskStore():null;
  const railPrefs=(taskStore&&(taskStore.prefs||taskStore.me_prefs))||{};
  const[tasks,setTasks]=useState([]);const[loading,setLoading]=useState(true);const[sel,setSel]=useState(null);const[panelOpen,setPanelOpen]=useState(false);const[toast,setToast]=useState(null);const tk=useRef(0);const showToast=(msg)=>{tk.current++;setToast({msg,k:tk.current});};
  const[clients,setClients]=useState({});
  const[notifs,setNotifs]=useState([]);const[showNotifs,setShowNotifs]=useState(false);
  const[tab,setTab]=useState(()=>{const r=parseHash();return ALL_TABS.includes(r.tab)?r.tab:'home';});
  // ── ClickUp shell (migration 088) ──
  const CU=!!(CU_SHELL.IconRail&&TaskAPI);
  const[openTaskId,setOpenTaskId]=useState(()=>parseHash().taskId||null);
  const[createInit,setCreateInit]=useState(null);
  const[paletteOpen,setPaletteOpen]=useState(false);
  const[shortcutsOpen,setShortcutsOpen]=useState(false);
  const[profileAnchor,setProfileAnchor]=useState(null);
  const[inboxCounts,setInboxCounts]=useState(null);
  const[team,setTeam]=useState([]);
  const[drawerOpen,setDrawerOpen]=useState(false);
  // Sync tab → URL hash
  useEffect(()=>{if(parseHash().tab==='task')return;writeHash({tab});},[tab]);
  // Sync URL hash → tab (back/forward, paste-in-URL)
  const route=useHashRoute();
  useEffect(()=>{
    if(route.tab==='task'){if(route.taskId)setOpenTaskId(route.taskId);return;}
    const desired=ALL_TABS.includes(route.tab)?route.tab:'home';
    if(desired!==tab)setTab(desired);
  },[route.tab]);
  const[showDesktopBanner,setShowDesktopBanner]=useState(false);
  // Direct tasks (assignee side — editors/designers receive them)
  const[directTasks,setDirectTasks,dtLoaded]=useDirectTasks(user);
  const[dtInboxOpen,setDTInboxOpen]=useState(false);const[showDigest,setShowDigest]=useState(false);
  // Phone Back closes these first (AMS_BACK).
  window.AMS_BACK.use(React,drawerOpen,()=>setDrawerOpen(false));
  window.AMS_BACK.use(React,showNotifs,()=>setShowNotifs(false));
  window.AMS_BACK.use(React,panelOpen,()=>{setPanelOpen(false);setTimeout(()=>setSel(null),260);});
  window.AMS_BACK.use(React,dtInboxOpen,()=>setDTInboxOpen(false));
  const[dtAutoOpenId,setDtAutoOpenId]=useState(null);
  const openDTInbox=()=>{setDTInboxOpen(true);setDrawerOpen(false);};
  const closeDTInbox=()=>{setDTInboxOpen(false);setDtAutoOpenId(null);};
  // Direct tasks open in the unified TaskPanel; the legacy inbox panel is only the fallback
  // (task modules not loaded, or migration 093's task_id_for_legacy not applied yet).
  const openDT=(t)=>{
    if(!t||!t.id)return;
    setDrawerOpen(false);
    const legacy=()=>{setDtAutoOpenId(t.id);setDTInboxOpen(true);};
    if(!(CU&&TaskAPI))return legacy();
    rpcCall('task_id_for_legacy',{p_kind:'direct',p_id:t.id},{silentAuth:true})
      .then(id=>{const tid=typeof id==='string'?id:(id&&id.id);if(tid)setOpenTaskId(tid);else legacy();})
      .catch(legacy);
  };
  const updateDTInList=(u)=>{setDirectTasks(ts=>ts.map(t=>t.id===u.id?u:t));};
  const deleteDTFromList=(id)=>{setDirectTasks(ts=>ts.filter(t=>t.id!==id));};
  const unreadCount=notifs.filter(n=>!n.read).length;
  const {total:chatUnread,dmUnread}=useTeamChat?useTeamChat(user):{total:0,dmUnread:{}};
  const[tcCollapsed,setTcCollapsed]=useState(()=>localStorage.getItem('ams_teamrail')==='1');
  const toggleTeamRail=()=>{setTcCollapsed(v=>{const nv=!v;try{localStorage.setItem('ams_teamrail',nv?'1':'0');}catch(_){}return nv;});};
  const openTeamChat=(m)=>{setTab('chat');setDrawerOpen(false);window.__amsPendingDm=m.id;try{window.dispatchEvent(new CustomEvent('ams-open-dm',{detail:m.id}));}catch(_){}};
  // Morning digest once per day
  useEffect(()=>{
    if(!user||!dtLoaded)return;
    const key='ams_dt_digest_'+user.name+'_'+new Date().toISOString().slice(0,10);
    if(localStorage.getItem(key))return;
    const mine=directTasks.filter(t=>t.assignee===user.name&&t.status!=='done');
    if(mine.length===0)return;
    localStorage.setItem(key,'1');setShowDigest(true);
  },[dtLoaded,user?.name]);
  // Build a clients array for the panel (it expects an array, we have a map by id)
  const clientsArr=Object.values(clients||{});
  useAttendanceReminder(user);
  usePushSubscription(user);
  useEffect(()=>{
    if(typeof Notification!=='undefined'&&Notification.permission==='default'&&!localStorage.getItem('ams_notif_dismissed')){
      setShowDesktopBanner(true);
    }
  },[]);
  const enableDesktopNotifs=()=>{if(typeof Notification==='undefined'){setShowDesktopBanner(false);showToast('Notifications need a desktop browser or the installed PWA');return;}Notification.requestPermission().then(p=>{setShowDesktopBanner(false);if(p==='granted'){showToast('Notifications enabled ✓');subscribeToPush(user);}});};
  const dismissBanner=()=>{setShowDesktopBanner(false);localStorage.setItem('ams_notif_dismissed','1');};
  const[loadErr,setLoadErr]=useState(null);
  useEffect(()=>{db('team_members','&status=neq.revoked&role_level=neq.client&order=name.asc').then(setTeam).catch(_loadFail('team_members'));},[]);

  // Visibility = the task's ASSIGN date (task_given_date) has arrived: show it once
  // task_given_date ≤ today, however far off the post_date is, so staff can hand a
  // task to a designer/editor days ahead. Legacy / AI / CSV rows have a NULL assign
  // date — those fall back to the old forward horizon (post_date ≤ today+7). Posts in
  // workflow_status='revision' always show. HomeTab buckets these for display.
  const fISO=(d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const todayStr=()=>fISO(new Date());
  const taskHorizon=()=>{const h7=new Date();h7.setDate(h7.getDate()+7);return fISO(h7);};
  // Mirror of the loadTasks() PostgREST filter, for the realtime predicate below.
  const isVisible=(p)=>{
    if(!p)return false;
    if(p.workflow_status==='revision')return true;
    if(p.task_given_date)return p.task_given_date.slice(0,10)<=todayStr();
    return !!(p.post_date&&p.post_date.slice(0,10)<=taskHorizon());
  };
  const fetchClients=(posts)=>{const ids=[...new Set(posts.map(p=>p.client_id).filter(Boolean))];if(ids.length){db('clients',`&id=in.(${ids.join(',')})`).then(cs=>{setClients(m=>{const out={...m};cs.forEach(c=>{out[c.id]=c;});return out;});}).catch(_loadFail('clients-for-tasks'));}};
  const loadTasks=()=>db('content',`&assigned_to=eq.${encodeURIComponent(user.name)}&or=(task_given_date.lte.${todayStr()},and(task_given_date.is.null,post_date.lte.${taskHorizon()}),workflow_status.eq.revision)&order=post_date.asc`).then(posts=>{setTasks(posts);fetchClients(posts);setLoadErr(null);}).catch(_loadFail('my-tasks',e=>setLoadErr(e?.message||'network'))).finally(()=>setLoading(false));
  useEffect(()=>{
    loadTasks();
    const mine=(p)=>p&&p.assigned_to===user.name&&isVisible(p);
    const live=(p)=>p&&!p.deleted_at;
    const ch=supabase.channel('content-tasks-'+user.id).on('postgres_changes',{event:'*',schema:'public',table:'content'},payload=>{
      const ev=payload.eventType;const n=payload.new;const o=payload.old;
      if(ev==='INSERT'){if(mine(n)&&live(n))setTasks(ts=>{if(ts.find(t=>t.id===n.id))return ts;fetchClients([n]);return [...ts,n];});}
      else if(ev==='UPDATE'){setTasks(ts=>{const present=ts.find(t=>t.id===n.id);if(mine(n)&&live(n)){if(!present)fetchClients([n]);return present?ts.map(t=>t.id===n.id?n:t):[...ts,n];}return ts.filter(t=>t.id!==n.id);});}
      else if(ev==='DELETE'){const id=(o&&o.id)||(n&&n.id);if(id)setTasks(ts=>ts.filter(t=>t.id!==id));}
    }).subscribe();
    const poll=setInterval(()=>{if(document.visibilityState==='visible')loadTasks();},120000);
    const onVis=()=>{if(document.visibilityState==='visible')loadTasks();};
    document.addEventListener('visibilitychange',onVis);
    return()=>{supabase.removeChannel(ch);clearInterval(poll);document.removeEventListener('visibilitychange',onVis);};
  },[user.name,user.id]);

  // Notification poll. Realtime on `notifications` is permanently quiet post-075
  // (anon SELECT revoked + FORCE RLS — no row images), so the poll is the delivery
  // path: it diffs against seen ids and pops the OS notification for new arrivals.
  // The tag matches the Web Push path ('ams-notif-<id>') so a device that also
  // gets the background push shows one notification, not two.
  useEffect(()=>{
    const relevant=(n)=>isNotifForUser(n,user);
    let seenIds=null; // null until first load — never pop the backlog on login
    const popNew=(list)=>{
      const fresh=seenIds?list.filter(n=>!seenIds.has(n.id)):[];
      seenIds=seenIds||new Set();list.forEach(n=>seenIds.add(n.id));
      const cutoff=Date.now()-10*60*1000; // only recent arrivals, not stale rows after a long sleep
      fresh.filter(n=>(Date.parse(n.created_at)||0)>=cutoff).slice(0,5)
        .forEach(n=>showLocalNotification(n.title,{body:n.message,tag:'ams-notif-'+n.id}));
    };
    // Post-075: notif_list returns ONLY the caller's rows with a per-caller `read` flag.
    // Legacy db() path kept as fallback for pre-075 DBs (anon SELECT still granted there).
    const refresh=async()=>{
      try{
        const res=await rpcCall('notif_list',{p_limit:20},{silentAuth:true});
        const rows=Array.isArray(res)?res:(res?.rows||[]);
        const unread=rows.filter(n=>!n.read); // defensive: p_unread_only defaults true, but tolerate read rows
        console.info('[notif] poll (tasks, rpc)',{user:user?.name,role:user?.role_level,total:rows.length,unread:unread.length});
        popNew(unread);setNotifs(unread);
        return;
      }catch(e){
        // Legacy read only for a pre-075 DB (RPC missing). On timeouts/5xx don't pile a
        // heavier table scan onto a struggling DB (30 Sep 2026 outage).
        if(!/PGRST202|could not find the function|does not exist|404/i.test(String((e&&(e.code||''))+' '+((e&&(e.message||e.details))||''))))return;
      }
      db('notifications','&read=eq.false&order=created_at.desc&limit=20').then(rows=>{const list=rows.filter(relevant);console.info('[notif] poll (tasks)',{user:user?.name,role:user?.role_level,total:rows.length,relevant:list.length});popNew(list);setNotifs(list);}).catch(e=>console.warn('[notif] poll failed',e));
    };
    refresh();
    const poll=setInterval(()=>{if(document.visibilityState==='visible')refresh();},60000);
    // Catch up immediately when the tab / installed PWA returns to the foreground.
    const onVis=()=>{if(document.visibilityState==='visible')refresh();};
    document.addEventListener('visibilitychange',onVis);
    let lt=null;const offLive=window.AMS_LIVE?window.AMS_LIVE.on(['notifications','notification_receipts'],()=>{clearTimeout(lt);lt=setTimeout(()=>{if(document.visibilityState==='visible')refresh();},500);}):null;  // live (212)
    return()=>{clearInterval(poll);document.removeEventListener('visibilitychange',onVis);clearTimeout(lt);if(offLive)offLive();};
  },[user.name]);

  // Notification history: the live list above only carries unread rows, so anything
  // marked read vanishes. "Show earlier" pulls the last 30 for this user regardless of
  // read state — display-only (read-state/markRead plumbing is deliberately untouched).
  const[earlierNotifs,setEarlierNotifs]=useState(null); // null = history not requested
  const[earlierLoading,setEarlierLoading]=useState(false);
  const loadEarlier=async()=>{
    setEarlierLoading(true);
    try{
      // Post-075: server filters per-caller (recipient grammar) — no client-side filter needed.
      const res=await rpcCall('notif_list',{p_limit:30,p_unread_only:false},{silentAuth:true});
      setEarlierNotifs(Array.isArray(res)?res:(res?.rows||[]));
    }catch(_){
      // Legacy fallback (pre-075): raw table read, filtered client-side.
      try{
        const rows=await db('notifications','&order=created_at.desc&limit=30');
        setEarlierNotifs(rows.filter(n=>isNotifForUser(n,user)));
      }catch(e){console.warn('[notif] history fetch failed',e);showToast('Could not load earlier notifications');}
    }
    finally{setEarlierLoading(false);}
  };
  // Merge for display: live (unread) rows win over their history copies.
  const panelNotifs=earlierNotifs
    ?[...notifs,...earlierNotifs.filter(e=>!notifs.some(n=>n.id===e.id))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))
    :notifs;

  const markAllRead=async()=>{const ids=notifs.filter(n=>!n.read).map(n=>n.id);setNotifs(ns=>ns.map(n=>({...n,read:true})));if(!ids.length)return;
    try{await rpcCall('notif_mark_all_read',{},{silentAuth:true});}
    catch(_){ // legacy fallback (pre-075): PATCH the shared rows directly
      try{await fetch(`${SB_URL}/rest/v1/notifications?id=in.(${ids.join(',')})`,{method:'PATCH',headers:{apikey:SB_KEY,Authorization:`Bearer ${SB_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({read:true})});}catch(e){}
    }};
  const markRead=async(id)=>{setNotifs(ns=>ns.map(n=>n.id===id?{...n,read:true}:n));
    try{await rpcCall('notif_mark_read',{p_ids:[id]},{silentAuth:true});}
    catch(_){ // legacy fallback (pre-075)
      try{await dbPatch('notifications',id,{read:true});}catch(e){}
    }};

  // Editor surface: only Home + Employee tabs exist. We route content/direct_task/attendance.
  const[empSubtab,setEmpSubtab]=useState(null);
  const[pendingLink,setPendingLink]=useState(()=>{
    try{const p=new URLSearchParams(window.location.search);const lt=p.get('lt');if(!lt)return null;const li=p.get('li');return{lt,li};}catch(_){return null;}
  });
  const openNotifTarget=async(link_type,link_id)=>{
    if(!link_type)return;
    switch(link_type){
      case 'content':{
        if(!link_id)return;
        let p=tasks.find(t=>t.id===link_id);
        if(!p){try{const rows=await db('content',`&id=eq.${link_id}`);p=rows&&rows[0];}catch(_){}}
        if(!p||p.deleted_at){showToast('Post no longer available');return;}
        openCard(p);
        break;
      }
      case 'direct_task':{
        if(link_id)openDT({id:link_id});else{setDtAutoOpenId(null);setDTInboxOpen(true);}
        break;
      }
      case 'task':        if(link_id)setOpenTaskId(link_id);break;
      case 'timesheet':   if(ALL_TABS.includes('timesheets'))setTab('timesheets');else showToast('Timesheets are unavailable — reload the page');break;
      case 'attendance':  setEmpSubtab({sub:'attendance',k:Date.now()});setTab('employee');break;
      case 'leave':       setEmpSubtab({sub:'leaves',k:Date.now()});setTab('employee');break;
      case 'rewards':     if(ALL_TABS.includes('rewards'))setTab('rewards');else showToast('Rewards are unavailable — reload the page');break;
      default: break;
    }
  };
  // Fallback when a notification has no deep-link: route by type so the click still responds.
  const notifFallbackNav=(n)=>{
    switch(n?.type){
      case 'approval':case 'revision':case 'production_done':
      case 'status':case 'task':case 'drive':                   setTab('home');return true;
      default: return false;
    }
  };
  const handleNotifClick=(n)=>{
    if(!n)return;
    if(n.id&&!n.read)markRead(n.id);
    setShowNotifs(false);
    if(n.link_type){openNotifTarget(n.link_type,n.link_id);return;}
    if(!notifFallbackNav(n))showToast('Nothing more to open for this notification');
  };

  // Cold-open deep link: fire once data is ready, then strip ?lt=&li= from the URL.
  useEffect(()=>{
    if(!pendingLink||loading)return;
    openNotifTarget(pendingLink.lt,pendingLink.li);
    setPendingLink(null);
    try{const u=new URL(window.location.href);u.searchParams.delete('lt');u.searchParams.delete('li');window.history.replaceState({},'',u.pathname+(u.search?u.search:'')+u.hash);}catch(_){}
  },[pendingLink,loading,tasks.length]);

  // Warm path: SW notificationclick → postMessage → route in-place.
  useEffect(()=>{
    if(!('serviceWorker' in navigator))return;
    const onMsg=(e)=>{const d=e?.data;if(!d||d.type!=='ams:notif-click')return;openNotifTarget(d.linkType,d.linkId);};
    navigator.serviceWorker.addEventListener('message',onMsg);
    return()=>navigator.serviceWorker.removeEventListener('message',onMsg);
  },[]);

  // A post opens in the task window (the old full editor is only the fallback: no task modules, or a post
  // with no task row yet), same as the main dashboard.
  const openCard=async(p)=>{
    if(!p)return;
    if(TaskAPI&&p.id){
      try{const id=await TaskAPI.idForLegacy('content',p.id);const tid=typeof id==='string'?id:(id&&id.id);if(tid){setPanelOpen(false);setOpenTaskId(tid);return;}}catch(_){}
    }
    setSel(p);setPanelOpen(true);
  };
  const closePanel=()=>{setPanelOpen(false);setTimeout(()=>setSel(null),260);};
  const updateTask=(u)=>{setTasks(ts=>ts.map(t=>t.id===u.id?u:t));setSel(u);};
  const updatePriority=async(task,priority)=>{
    setTasks(ts=>ts.map(t=>t.id===task.id?{...t,priority}:t));
    try{await rpcCall('content_update',{p_id:task.id,p_patch:{priority}});showToast('Priority updated');
      const actor=user?.name||'Someone';
      notifyContent({actor,assignee:task.assigned_to,title:'Priority updated',message:`${actor} set ${PRIORITY[priority]?.label||'priority'} on "${task.title||'a post'}"`,type:'info',postTitle:task.title,postId:task.id,key:'priority',debounce:true});
    }catch(e){showToast('Failed to update priority');}
  };

  const todayCount=tasks.filter(t=>taskToday(t)||taskOverdue(t)).length;

  // ClickUp shell wiring: global task events, skin, inbox counts, shortcuts.
  const closeTask=()=>{setOpenTaskId(null);if(parseHash().tab==='task')writeHash({tab},{replace:true});};
  useEffect(()=>{
    const onOpen=(e)=>{const id=e&&e.detail&&e.detail.id;if(id)setOpenTaskId(id);};
    const onCreate=(e)=>setCreateInit((e&&e.detail&&e.detail.initial)||{});
    const onPost=async(e)=>{
      const cid=e&&e.detail&&e.detail.contentId;if(!cid)return;
      try{const rows=await db('content',`&id=eq.${cid}`);if(rows&&rows[0]){setOpenTaskId(null);openCard(rows[0]);}else showToast('Post not found');}
      catch(_){showToast('Could not open the post');}
    };
    window.addEventListener('ams-open-task',onOpen);window.addEventListener('ams-create-task',onCreate);window.addEventListener('ams-open-post',onPost);
    return()=>{window.removeEventListener('ams-open-task',onOpen);window.removeEventListener('ams-create-task',onCreate);window.removeEventListener('ams-open-post',onPost);};
  },[]);
  useEffect(()=>{if(!CU)return;document.body.classList.add('cu');return()=>document.body.classList.remove('cu');},[CU]);
  useEffect(()=>{
    if(!TaskAPI)return;let alive=true;
    const f=()=>{if(document.visibilityState==='hidden')return;TaskAPI.inboxCounts().then(c=>{if(alive&&c)setInboxCounts(c);}).catch(()=>{});};
    f();const i=setInterval(f,90000);
    let lt=null;const offLive=window.AMS_LIVE?window.AMS_LIVE.on(['notifications','notification_receipts','inbox_state','task_comments','task_assignees','*'],p=>{if(p.t!=='*'&&!['notifications','notification_receipts','inbox_state','task_comments','task_assignees'].includes(p.t))return;clearTimeout(lt);lt=setTimeout(f,800);}):null;  // live (212)
    return()=>{alive=false;clearInterval(i);clearTimeout(lt);if(offLive)offLive();};
  },[user.id]);
  const usePresenceHook=CU_SHELL.usePresence||(()=>{});
  usePresenceHook(CU?user:null);
  const useCuShortcuts=CU_SHELL.useGlobalShortcuts||(()=>{});
  useCuShortcuts({
    enabled:CU,
    onPalette:()=>setPaletteOpen(true),
    onCreate:()=>openCreateTask&&openCreateTask({}),
    onNav:(id)=>{if(ALL_TABS.includes(id))setTab(id);},
    onShortcuts:()=>setShortcutsOpen(true),
  });
  const cuNavigate=(target,opts={})=>{
    if(target==='member'){const m=team.find(x=>x.id===opts.memberId);if(m)openTeamChat(m);return;}
    if(target==='client'){setTab('brands');return;}
    if(target==='task'){if(opts.id||opts.taskId)setOpenTaskId(opts.id||opts.taskId);return;}
    if(target==='page'){if(opts.id&&ALL_TABS.includes(opts.id)){setTab(opts.id);setDrawerOpen(false);if(opts.params&&opts.params.length){try{window.location.hash='#/'+[opts.id,...opts.params].map(encodeURIComponent).join('/');}catch(_){}}}return;}
    if(ALL_TABS.includes(target))goTab(target);
  };
  // Modules can also ask the shell to navigate (e.g. docs → a task, planner → a page).
  useEffect(()=>{
    const onNav=(e)=>{const d=(e&&e.detail)||{};if(d.target)cuNavigate(d.target,d.opts||{});};
    window.addEventListener('ams-navigate',onNav);
    return()=>window.removeEventListener('ams-navigate',onNav);
  });
  const openInboxNotif=(n)=>{
    if(!n)return;
    if(n.id)rpcCall('notif_mark_read',{p_ids:[n.id]},{silentAuth:true}).catch(()=>{});
    if(n.link_type){openNotifTarget(n.link_type,n.link_id);return;}
    if(!notifFallbackNav(n))showToast('Nothing more to open for this notification');
  };

  const goTab=(t)=>{setTab(t);setDrawerOpen(false);};
  if(CU){
    const {IconRail,DrawerPages,DrawerAccount,SideNav,SideNavItem,SideNavGroup,TopBar,CreateButton,CommandPalette,ProfileMenu,ShortcutsModal}=CU_SHELL;
    const homePages=pages.filter(p=>p.section==='home');
    const railPages=pages.filter(p=>p.section==='rail');
    const morePages=pages.filter(p=>p.section!=='home'&&p.section!=='rail');
    const HOME_TABS=['home',...CU_TABS,...homePages.map(p=>p.id)];
    const railActive=HOME_TABS.includes(tab)?'home':morePages.some(p=>p.id===tab)?'more':tab;
    const inboxN=inboxCounts?inboxCounts.primary:unreadCount;
    const TITLE={home:'Home',inbox:'Inbox',replies:'Replies','assigned-comments':'Assigned comments','my-tasks':'Assigned to me',today:'Today & overdue',personal:'Personal list',calendar:'Calendar',brands:'Brands',employee:'Employee',chat:'Chat'};
    pages.forEach(p=>{if(!TITLE[p.id])TITLE[p.id]=p.label;});
    const pageBadge=(p)=>{try{return p.badge?p.badge({currentUser:user}):null;}catch(_){return null;}};
    const baseRail=[
      {id:'home',icon:'ti-home',label:'Home',badge:inboxN||null},
      {id:'calendar',icon:'ti-calendar-month',label:'Calendar'},
      {id:'brands',icon:'ti-building-store',label:'Brands'},
      {id:'employee',icon:'ti-calendar-stats',label:'Employee'},
      ...(MessagesApp?[{id:'chat',icon:'ti-message-2',label:'Chat',badge:chatUnread>0?chatUnread:null}]:[]),
      ...railPages.map(p=>({id:p.id,icon:p.icon,label:p.label,badge:pageBadge(p)})),
    ];
    const railItems=CU_SHELL.applyRailPrefs?CU_SHELL.applyRailPrefs(baseRail,railPrefs):baseRail;
    const activePage=pages.find(p=>p.id===tab)||null;
    const crumbs=HOME_TABS.includes(tab)&&tab!=='home'?[{label:'Home',onClick:()=>goTab('home')},{label:TITLE[tab]}]:[{label:TITLE[tab]||'Home'}];
    const myWorkMode={'my-tasks':'assigned',today:'today',personal:'personal'}[tab];
    const paletteCommands=[
      {id:'new-task',label:'Create task',icon:'ti-plus',hint:'C',run:()=>openCreateTask&&openCreateTask({})},
      {id:'go-inbox',label:'Go to Inbox',icon:'ti-inbox',run:()=>goTab('inbox')},
      {id:'go-mine',label:'Go to My tasks',icon:'ti-user-check',run:()=>goTab('my-tasks')},
      {id:'go-today',label:'Go to Today & overdue',icon:'ti-calendar-due',run:()=>goTab('today')},
      {id:'go-cal',label:'Go to Calendar',icon:'ti-calendar-month',run:()=>goTab('calendar')},
      {id:'go-brands',label:'Go to Brands',icon:'ti-building-store',run:()=>goTab('brands')},
      {id:'theme',label:'Toggle dark mode',icon:'ti-moon',run:()=>setTheme(document.documentElement.classList.contains('dark')?'light':'dark')},
      {id:'shortcuts',label:'Keyboard shortcuts',icon:'ti-keyboard',hint:'?',run:()=>setShortcutsOpen(true)},
      {id:'signout',label:'Sign out',icon:'ti-logout',run:onSignOut},
    ];
    const teamOthers=team.filter(m=>m.id!==user.id);
    return h`<div class="layout cu-layout">
      <${IconRail} items=${railItems} active=${railActive} onSelect=${(id)=>goTab(id)}
        brandMark="A" brandLabel="My Digital Sevak" onBrand=${()=>goTab('home')}
        avatar=${h`<${Av} i=${user.initials||user.name.slice(0,2).toUpperCase()} c=${user.color||'#FF00EE'} s=${32} round=${true}/>`}
        avatarLabel=${user.name} onAvatar=${(e)=>setProfileAnchor(e&&e.currentTarget?e.currentTarget:null)}/>
      <aside class=${'sidebar cu-side'+(drawerOpen?' drawer-open':'')}>
        <${SideNav} title=${HOME_TABS.includes(tab)?'Home':(TITLE[tab]||'Home')} actions=${h`<${CreateButton} currentUser=${user} onNavigate=${cuNavigate} showToast=${showToast} onAction=${(k)=>{if(k==='post')openCreateTask&&openCreateTask({type:'post'});else if(k==='task')openCreateTask&&openCreateTask({});}}/>`}
          footer=${DrawerAccount&&h`<${DrawerAccount} name=${user.name} avatar=${h`<${Av} i=${user.initials||user.name.slice(0,2).toUpperCase()} c=${user.color||'#FF00EE'} s=${32} round=${true}/>`} onOpen=${setProfileAnchor}/>`}>
          ${showDesktopBanner&&h`<${DesktopNotifBanner} onEnable=${enableDesktopNotifs} onDismiss=${dismissBanner}/>`}
          <${SideNavItem} icon="ti-home" label="Home" active=${tab==='home'} onClick=${()=>goTab('home')}/>
          <${SideNavItem} icon="ti-inbox" label="Inbox" count=${inboxN||null} active=${tab==='inbox'} onClick=${()=>goTab('inbox')}/>
          <${SideNavItem} icon="ti-message-reply" label="Replies" active=${tab==='replies'} onClick=${()=>goTab('replies')}/>
          <${SideNavItem} icon="ti-message-user" label="Assigned comments" active=${tab==='assigned-comments'} onClick=${()=>goTab('assigned-comments')}/>
          ${DrawerPages&&h`<${DrawerPages} items=${baseRail} active=${railActive} onSelect=${(id)=>goTab(id)}/>`}
          <${SideNavGroup} label="My tasks" storageKey="mytasks">
            <${SideNavItem} icon="ti-user-check" label="Assigned to me" active=${tab==='my-tasks'} onClick=${()=>goTab('my-tasks')}/>
            <${SideNavItem} icon="ti-calendar-due" label="Today & overdue" count=${todayCount||null} active=${tab==='today'} onClick=${()=>goTab('today')}/>
            <${SideNavItem} icon="ti-lock" label="Personal list" active=${tab==='personal'} onClick=${()=>goTab('personal')}/>
          <//>
          ${homePages.map(p=>h`<${SideNavItem} key=${p.id} icon=${p.icon} label=${p.label} count=${pageBadge(p)} active=${tab===p.id} onClick=${()=>goTab(p.id)}/>`)}
          ${morePages.length>0&&h`<${SideNavGroup} label="More" storageKey="more">
            ${morePages.map(p=>h`<${SideNavItem} key=${p.id} icon=${p.icon} label=${p.label} count=${pageBadge(p)} active=${tab===p.id} onClick=${()=>goTab(p.id)}/>`)}
          <//>`}
          ${MessagesApp&&teamOthers.length>0&&h`<${SideNavGroup} label="Direct messages" storageKey="dms">
            ${teamOthers.map(m=>h`<${SideNavItem} key=${m.id} label=${m.name} avatar=${h`<${Av} i=${m.initials||m.name.slice(0,2).toUpperCase()} c=${m.color||'#999'} s=${20} round=${true}/>`} count=${dmUnread[m.id]>0?dmUnread[m.id]:null} onClick=${()=>openTeamChat(m)}/>`)}
          <//>`}
        <//>
      </aside>
      <div class="main">
        ${showDesktopBanner&&h`<div class="ams-notif-phone"><${DesktopNotifBanner} onEnable=${enableDesktopNotifs} onDismiss=${dismissBanner}/></div>`}
        <${UrgentDTBanner} tasks=${directTasks} currentUser=${user} onOpen=${openDT}/>
        <${TopBar} crumbs=${crumbs} onMenu=${()=>setDrawerOpen(true)} onSearch=${()=>setPaletteOpen(true)}
          right=${h`${CU_SHELL.TimerPill&&h`<${CU_SHELL.TimerPill} currentUser=${user} showToast=${showToast}/>`}<button class="cu-tb-ibtn" title="Notifications" aria-label="Notifications" onClick=${()=>setShowNotifs(true)}><i class="ti ti-bell"></i>${unreadCount>0&&h`<span class="cu-tb-dot"></span>`}</button>`}/>
        ${tab==='chat'&&MessagesApp
        ?h`<div style=${{flex:1,minHeight:0,display:'flex'}}><${MessagesApp} currentUser=${user}/></div>`
        :activePage&&activePage.fullHeight
        ?h`<div style=${{flex:1,minHeight:0,display:'flex',flexDirection:'column'}}><${PageBoundary} key=${activePage.id} label=${activePage.label}><${activePage.Component} currentUser=${user} clients=${clientsArr} team=${team} onNavigate=${cuNavigate} showToast=${showToast} params=${route.params||[]} app="tasks"/><//></div>`
        :h`<div class="scroll">
          <${LoadErrorBanner} msg=${loadErr} onRetry=${()=>{setLoadErr(null);setLoading(true);loadTasks();}}/>
          ${tab==='home'?(HomeDashboard?h`<${HomeDashboard} currentUser=${user} clients=${clientsArr} onNavigate=${cuNavigate} showToast=${showToast}/>`:h`<${HomeTab} user=${user} clients=${clients} team=${[]} allTasks=${tasks} loading=${loading} onCard=${openCard} onPriChange=${updatePriority} directTasks=${directTasks} onOpenDTInbox=${openDTInbox}/>`)
          :tab==='inbox'&&InboxPage?h`<${InboxPage} currentUser=${user} onOpenNotif=${openInboxNotif} showToast=${showToast}/>`
          :tab==='replies'&&RepliesPage?h`<${RepliesPage} currentUser=${user} showToast=${showToast}/>`
          :tab==='assigned-comments'&&AssignedCommentsPage?h`<${AssignedCommentsPage} currentUser=${user} showToast=${showToast}/>`
          :myWorkMode&&MyWorkPage?h`<${MyWorkPage} key=${tab} currentUser=${user} mode=${myWorkMode} showToast=${showToast}/>`
          :activePage?h`<${PageBoundary} key=${activePage.id} label=${activePage.label}><${activePage.Component} currentUser=${user} clients=${clientsArr} team=${team} onNavigate=${cuNavigate} showToast=${showToast} params=${route.params||[]} app="tasks"/><//>`
          :tab==='calendar'?h`<${MyCalendarTab} user=${user} showToast=${showToast}/>`
          :tab==='brands'?h`<${BrandsView} showToast=${showToast}/>`
          :h`<${EmployeeView} currentUser=${user} team=${team} showToast=${showToast} initialSubtab=${empSubtab}/>`}
        </div>`}
      </div>
      <div class=${'overlay'+(panelOpen||showNotifs||dtInboxOpen?' show':'')} onClick=${()=>{closePanel();setShowNotifs(false);closeDTInbox();}}></div>
      <div class=${'panel'+(showNotifs?' open':'')}>
        <${NotifPanel} notifs=${panelNotifs} onClose=${()=>setShowNotifs(false)} onMarkAllRead=${markAllRead} onOpen=${handleNotifClick} currentUser=${user}/>
      </div>
      <div class=${'panel'+(panelOpen&&!showNotifs?' open':'')}>
        <${PostPanel} post=${sel} onClose=${closePanel} onUpdate=${updateTask} showToast=${showToast} currentUser=${user} clientName=${sel?clients[sel.client_id]?.name:null}/>
      </div>
      <div class=${'panel'+(dtInboxOpen&&!showNotifs&&!panelOpen?' open':'')}>
        <${DirectTasksHomePanel} key=${dtAutoOpenId||'inbox'} tasks=${directTasks} clients=${clientsArr} currentUser=${user} onClose=${closeDTInbox} onUpdate=${updateDTInList} onDelete=${deleteDTFromList} showToast=${showToast} initialTaskId=${dtAutoOpenId}/>
      </div>
      ${openTaskId&&TaskPanel&&h`<${TaskPanel} key=${openTaskId} taskId=${openTaskId} onClose=${closeTask} showToast=${showToast}/>`}
      ${createInit&&CreateTaskModal&&h`<${CreateTaskModal} initial=${createInit} onClose=${()=>setCreateInit(null)} onCreated=${()=>{setCreateInit(null);showToast('Task created');}} showToast=${showToast}/>`}
      <${CommandPalette} open=${paletteOpen} onClose=${()=>setPaletteOpen(false)} currentUser=${user} onNavigate=${cuNavigate} showToast=${showToast} commands=${paletteCommands}/>
      <${ShortcutsModal} open=${shortcutsOpen} onClose=${()=>setShortcutsOpen(false)}/>
      ${profileAnchor&&h`<${ProfileMenu} anchor=${profileAnchor} open=${true} onClose=${()=>setProfileAnchor(null)} currentUser=${user} theme=${theme} setTheme=${setTheme} onSignOut=${onSignOut} onNavigate=${cuNavigate} showToast=${showToast} onOpenSettings=${()=>{setProfileAnchor(null);goTab('employee');}} onShortcuts=${()=>{setProfileAnchor(null);setShortcutsOpen(true);}}/>`}
      ${showDigest&&h`<${MorningDigest} tasks=${directTasks} currentUser=${user} onClose=${()=>setShowDigest(false)} onOpen=${openDT}/>`}
      <div class=${'drawer-backdrop'+(drawerOpen?' show':'')} onClick=${()=>setDrawerOpen(false)}></div>
      <${BottomNav} tab=${tab} items=${[{id:'home',ic:'ti-home',lb:'Home'},{id:'today',ic:'ti-calendar-due',lb:'Today'},...(MessagesApp?[{id:'chat',ic:'ti-message-2',lb:'Chat'}]:[])]} onNav=${goTab} onNotifs=${()=>goTab('inbox')} unreadCount=${inboxN} notifsActive=${tab==='inbox'}/>
      ${toast&&h`<${Toast} key=${toast.k} msg=${toast.msg}/>`}
    </div>`;
  }
  return h`<div class="layout">
    <aside class=${'sidebar'+(drawerOpen?' drawer-open':'')}>
      <div class="sb-top"><div class="sb-mark">A</div><div><div class="sb-name">AMS</div><div class="sb-sub">${user.name}</div></div></div>
      ${showDesktopBanner&&h`<${DesktopNotifBanner} onEnable=${enableDesktopNotifs} onDismiss=${dismissBanner}/>`}
      <div class="sb-sec" style=${{flex:'0 0 auto'}}><div class="sb-lbl">Workspace</div>
        <div class=${'nav'+(tab==='home'?' on':'')} onClick=${()=>goTab('home')}><i class="ti ti-home"></i><span>Home</span><span class="nav-ct">${todayCount}</span></div>
        <div class=${'nav'+(tab==='calendar'?' on':'')} onClick=${()=>goTab('calendar')}><i class="ti ti-calendar-month"></i><span>Calendar</span></div>
        <div class=${'nav'+(tab==='brands'?' on':'')} onClick=${()=>goTab('brands')}><i class="ti ti-building-store"></i><span>Brands</span></div>
        <div class=${'nav'+(tab==='employee'?' on':'')} onClick=${()=>goTab('employee')}><i class="ti ti-calendar-stats"></i><span>Employee</span></div>
        ${MessagesApp&&h`<div class=${'nav'+(tab==='chat'?' on':'')} onClick=${()=>goTab('chat')}><i class="ti ti-message-2"></i><span>Chat</span>${chatUnread>0&&h`<span class="msg-unread" style=${{marginLeft:'auto'}}>${chatUnread>99?'99+':chatUnread}</span>`}</div>`}
        <div class=${'nav'+(showNotifs?' on':'')} onClick=${()=>{setShowNotifs(true);setDrawerOpen(false);}}>
          <i class="ti ti-bell"></i><span>Notifications</span>
          ${unreadCount>0&&h`<span class="notif-badge">${unreadCount>9?'9+':unreadCount}</span>`}
        </div>
      </div>
      ${MessagesApp&&team&&team.filter(m=>m.id!==user.id).length>0&&h`<div class=${'sb-sec sb-teamchat'+(tcCollapsed?' collapsed':'')} style=${{flex:'1 1 auto',minHeight:0,display:'flex',flexDirection:'column'}}>
        <div class="sb-cli-hd"><span class="sb-cli-lbl"><i class="ti ti-messages" style=${{fontSize:13,marginRight:5,color:'var(--brand-dark)'}}></i>Team chat${!tcCollapsed?h`<span class="sb-cli-ct">${team.filter(m=>m.id!==user.id).length}</span>`:''}${chatUnread>0&&h`<span class="msg-unread" style=${{marginLeft:6}}>${chatUnread>99?'99+':chatUnread}</span>`}</span><button class="sb-cli-add" title=${tcCollapsed?'Expand team chat':'Collapse team chat'} onClick=${toggleTeamRail}><i class=${'ti '+(tcCollapsed?'ti-chevron-down':'ti-chevron-up')}></i></button></div>
        ${tcCollapsed
          ?h`<div class="tc-rail">${team.filter(m=>m.id!==user.id).map(m=>h`<div key=${m.id} class="tc-av" title=${'Chat with '+m.name} onClick=${()=>openTeamChat(m)}><${Av} i=${m.initials||m.name.slice(0,2).toUpperCase()} c=${m.color||'#999'} s=${30} round=${true}/>${dmUnread[m.id]>0&&h`<span class="tc-dot"></span>`}</div>`)}</div>`
          :h`<div class="tc-list" style=${{maxHeight:'none',flex:1}}>${team.filter(m=>m.id!==user.id).map(m=>h`<div key=${m.id} class="tc-row" onClick=${()=>openTeamChat(m)}><${Av} i=${m.initials||m.name.slice(0,2).toUpperCase()} c=${m.color||'#999'} s=${28} round=${true}/><span class="tc-nm">${m.name}</span>${dmUnread[m.id]>0&&h`<span class="msg-unread">${dmUnread[m.id]>99?'99+':dmUnread[m.id]}</span>`}</div>`)}</div>`}
      </div>`}
      <div class="sb-foot">
        <${ThemeToggle} theme=${theme} setTheme=${setTheme}/>
        <div class="sb-user" onClick=${onSignOut}>
          <${Av} i=${user.initials||user.name.slice(0,2).toUpperCase()} c=${user.color||'#FF00EE'} s=${30} round=${true}/>
          <div style=${{flex:1}}><div style=${{fontSize:13,fontWeight:500,color:'var(--t1)'}}>${user.name}</div><div style=${{fontSize:11,color:'var(--t3)'}}>Sign out</div></div>
        </div>
      </div>
    </aside>
    <div class="main">
      <${UrgentDTBanner} tasks=${directTasks} currentUser=${user} onOpen=${openDT}/>
      <div class="topbar">
        <button class="nav-toggle" aria-label="Open menu" onClick=${()=>setDrawerOpen(true)}><i class="ti ti-menu-2"></i></button>
        <div class="tb-crumb"><span class="tb-title">${tab==='employee'?'Employee':tab==='brands'?'Brands':tab==='calendar'?'Calendar':tab==='chat'?'Chat':'Home'}</span></div>
        ${tab==='home'&&h`<div class="tb-kpi">${todayCount} for today</div>`}
      </div>
      ${tab==='chat'&&MessagesApp
      ?h`<div style=${{flex:1,minHeight:0,display:'flex'}}><${MessagesApp} currentUser=${user}/></div>`
      :h`<div class="scroll">
        <${LoadErrorBanner} msg=${loadErr} onRetry=${()=>{setLoadErr(null);setLoading(true);loadTasks();}}/>
        ${tab==='home'
        ?h`<${HomeTab} user=${user} clients=${clients} team=${[]} allTasks=${tasks} loading=${loading} onCard=${openCard} onPriChange=${updatePriority} directTasks=${directTasks} onOpenDTInbox=${openDTInbox}/>`
        :tab==='calendar'
        ?h`<${CalendarTab} user=${user} showToast=${showToast}/>`
        :tab==='brands'
        ?h`<${BrandsView} showToast=${showToast}/>`
        :h`<${EmployeeView} currentUser=${user} team=${team} showToast=${showToast} initialSubtab=${empSubtab}/>`}
      </div>`}
    </div>
    <div class=${'overlay'+(panelOpen||showNotifs||dtInboxOpen?' show':'')} onClick=${()=>{closePanel();setShowNotifs(false);closeDTInbox();}}></div>
    <div class=${'panel'+(showNotifs?' open':'')}>
      <${NotifPanel} notifs=${panelNotifs} onClose=${()=>setShowNotifs(false)} onMarkAllRead=${markAllRead} onOpen=${handleNotifClick} currentUser=${user}/>
      <div style=${{padding:'10px 16px',borderTop:'1px solid var(--bd)'}}>
        ${earlierNotifs===null
          ?h`<button class="btn-sec" style=${{width:'100%',justifyContent:'center',fontSize:12}} onClick=${loadEarlier} disabled=${earlierLoading}>${earlierLoading?h`<i class="ti ti-loader-2 spinner" style=${{fontSize:13}}></i>`:h`<i class="ti ti-history" style=${{fontSize:13}}></i>`} Show earlier notifications</button>`
          :h`<div style=${{fontSize:11,color:'var(--t3)',textAlign:'center'}}>Showing the last 30 notifications, read and unread</div>`}
      </div>
    </div>
    <div class=${'panel'+(panelOpen&&!showNotifs?' open':'')}>
      <${PostPanel} post=${sel} onClose=${closePanel} onUpdate=${updateTask} showToast=${showToast} currentUser=${user} clientName=${sel?clients[sel.client_id]?.name:null}/>
    </div>
    <div class=${'panel'+(dtInboxOpen&&!showNotifs&&!panelOpen?' open':'')}>
      <${DirectTasksHomePanel} key=${dtAutoOpenId||'inbox'} tasks=${directTasks} clients=${clientsArr} currentUser=${user} onClose=${closeDTInbox} onUpdate=${updateDTInList} onDelete=${deleteDTFromList} showToast=${showToast} initialTaskId=${dtAutoOpenId}/>
    </div>
    ${showDigest&&h`<${MorningDigest} tasks=${directTasks} currentUser=${user} onClose=${()=>setShowDigest(false)} onOpen=${openDT}/>`}
    <div class=${'drawer-backdrop'+(drawerOpen?' show':'')} onClick=${()=>setDrawerOpen(false)}></div>
    <${BottomNav} tab=${tab} items=${[{id:'home',ic:'ti-home',lb:'Home'},{id:'employee',ic:'ti-calendar-stats',lb:'Employee'},...(MessagesApp?[{id:'chat',ic:'ti-message-2',lb:'Chat'}]:[])]} onNav=${goTab} onNotifs=${()=>setShowNotifs(true)} unreadCount=${unreadCount} notifsActive=${showNotifs}/>
    ${toast&&h`<${Toast} key=${toast.k} msg=${toast.msg}/>`}
  </div>`;
}

    return { TasksApp };
  }
  window.AMS_EMPLOYEE = { buildEmployee };
})();
