// clients.js — Clients feature: ClientDetail hub + brand/scope/SOP/overview tabs, client list,
// add-client, playbook (Phase 3.10 split). Billing tabs, content calendar, and the cross-module
// tabs (Reports/SEO/Onboarding) stay in their own files / index.html and are injected.
// window.AMS_CLIENTS.buildClients(deps) -> { OverviewTab,BrandTab,ScopeLineEditor,ScopeTab,SOPTab,ClientDetail,AddClientModal,CCard,ScopeReportModal,ContentPlaybookCard,ContentPlaybookModal,ClientsView }.
(function(){
  function buildClients(deps){
    const {React,h,useState,useEffect,useRef,useCallback,useMemo,AD_PLATFORMS,Av,BillingTab,BrandMembersSection,CLIENT_SUBTABS,CPill,ContentCalendar,ENum,ESelect,EText,INDUSTRIES,MONTHS,OBPill,OBStageTracker,OOSBadge,PAY_DOT,ProjectTab,SB_KEY,SB_URL,SCOPE_CATEGORIES,SCOPE_UNITS,SERVICES,Skel,TC,Toast,_loadFail,computeScopeUsage,currentScopePeriod,db,dbDelete,dbInsert,dbPatch,deleteBrandAssetFile,ensureScopeInstance,fmt,fmtRelative,fmtS,isPrivilegedRole,logActivity,parseHash,rpcCall,scopePeriodLabel,scopeUuid,syncClientLoginEmail,t,todayISO,uploadBrandAsset,useHashRoute,useTeamNames,writeHash,ReportsTab,ClientSEOTab,OnboardingSubmissionPane,SendOnboardingModal,SendContractModal,TaskViews,ClientDocTab,useTaskStore,supabase,taskBus,useContentCalendarTools} = deps;

    // ── Client health helpers (migration 263: A8, A10, A11, A14) ──
// "3 of 12 reels · 1 of 5 posts" from a scope meter (client_scope_meter / clients_health).
const meterText=(m)=>(m&&Array.isArray(m.items)?m.items:[]).map(it=>(Number(it.done)||0)+' of '+(Number(it.target)||0)+' '+it.label).join(' · ');
// A10: how long a post has been with the client.
const waitText=(days)=>{const n=Number(days)||0;return n<=0?'sent to the client today':'waiting on client since '+n+' day'+(n===1?'':'s');};
const waitCol=(days)=>(Number(days)||0)>=5?'#DC2626':(Number(days)||0)>=3?'#B45309':'var(--t2)';
const openTaskById=(id)=>{if(!id)return;try{window.dispatchEvent(new CustomEvent('ams-open-task',{detail:{id}}));}catch(_){}};
function MeterBar({done,target}){
  const d=Number(done)||0,tg=Number(target)||0;const pct=tg>0?Math.min(100,Math.round(d/tg*100)):0;
  return h`<div style=${{height:5,borderRadius:3,background:'rgba(255,0,238,.12)',overflow:'hidden',minWidth:60}}><div style=${{height:'100%',width:pct+'%',background:'#ff00ee',borderRadius:3}}></div></div>`;
}

    // ── AgreementBlock ── (21 Dec 2026 clean-up, R9–R12)
// One read-only block: monthly fee + invoice day from the billing plan, deliverables from Scope,
// payment worked out from the invoices. Each fact has one home; "Edit" jumps to it.
// Fee, invoice day and payment are admin only (the finance RPCs refuse everyone else).
function AgreementBlock({c,currentUser,onGoTab}){
  const isAdmin=currentUser?.role_level==='admin';
  const[scope,setScope]=useState(undefined);
  const[plan,setPlan]=useState(undefined);
  const[invs,setInvs]=useState(undefined);
  // Scope meter + posts waiting on the client (migration 263). null = not available: the rows stay hidden.
  const[meter,setMeter]=useState(undefined);
  const loadMeter=useCallback(()=>{const id=c.id;rpcCall('client_scope_meter',{p_client_id:id},{silentAuth:true}).then(r=>{if(r&&r.client_id===id)setMeter(r);}).catch(()=>setMeter(m=>m||null));},[c.id]);
  useEffect(()=>{loadMeter();},[loadMeter]);
  if(window.amsUseLive)window.amsUseLive(['content','client_scope_templates','monthly_scope_instances'],loadMeter,{delay:2000,match:p=>(p.cids||[]).includes(c.id)}); // live (212)
  useEffect(()=>{
    let on=true;
    db('client_scope_templates',`&client_id=eq.${c.id}`).then(r=>{if(on)setScope(r&&r[0]&&Array.isArray(r[0].line_items)?r[0].line_items:null);}).catch(()=>{if(on)setScope(null);});
    if(isAdmin){
      rpcCall('recurring_list',{p_client_id:c.id},{silentAuth:true}).then(r=>{if(on)setPlan((Array.isArray(r)&&r[0])||null);}).catch(()=>{if(on)setPlan(null);});
      rpcCall('inv_list',{p_client_id:c.id,p_limit:36},{silentAuth:true}).then(r=>{if(on)setInvs(Array.isArray(r)?r:null);}).catch(()=>{if(on)setInvs(null);});
    }
    return()=>{on=false;};
  },[c.id,isAdmin]);
  const money=(n)=>'₹'+Math.round(Number(n)||0).toLocaleString('en-IN');
  const ord=(n)=>{const s=['th','st','nd','rd'],v=n%100;return n+(s[(v-20)%10]||s[v]||s[0]);};
  const planItems=plan&&Array.isArray(plan.line_items)?plan.line_items:[];
  const fee=planItems.reduce((a,it)=>a+(it.qty==null?1:Number(it.qty)||0)*(Number(it.rate)||0),0);
  const feeText=plan===undefined?'…':(!plan||!planItems.length)?'No monthly plan yet':money(fee)+' a month'+(Number(plan.gst_rate)>0?' + GST':'')+(plan.is_active?'':' · auto-billing is off');
  const dayText=plan===undefined?'…':!plan?'Not set':ord(Number(plan.invoice_day)||1)+' of every month';
  const open=(invs||[]).filter(i=>!i.deleted_at&&(i.type||'invoice')==='invoice'&&['due','overdue','partial'].includes(i.status))
    .map(i=>({late:i.status==='overdue',bal:(Number(i.amount)||0)-(Number(i.amount_paid)||0)-(Number(i.tds_amount)||0)-(Number(i.other_deduction)||0)})).filter(i=>i.bal>0);
  const lateAmt=open.filter(i=>i.late).reduce((a,i)=>a+i.bal,0);
  const dueAmt=open.reduce((a,i)=>a+i.bal,0);
  const payText=invs===undefined?'…':invs===null?'Could not load':!invs.length?'No invoices yet':lateAmt>0?money(lateAmt)+' overdue'+(dueAmt>lateAmt?' · '+money(dueAmt-lateAmt)+' more due':''):dueAmt>0?money(dueAmt)+' due, not late':'All paid';
  const payCol=lateAmt>0?'#DC2626':dueAmt>0?'#B45309':'#15803D';
  const oldBits=[[c.monthly_reels,'reels'],[c.monthly_creatives,'creatives'],[c.monthly_carousels,'carousels'],[c.monthly_extra,'extra']].filter(x=>Number(x[0])>0).map(x=>x[0]+' '+x[1]);
  const scopeBits=(scope||[]).filter(it=>it&&it.name).map(it=>(it.quantity||0)+' '+it.name);
  const delivText=scope===undefined?'…':scopeBits.length?scopeBits.join(' · '):oldBits.length?oldBits.join(' · ')+' (old numbers, not in Scope yet)':'Not set yet';
  const edit=(tabId)=>onGoTab&&h`<button type="button" onClick=${()=>onGoTab(tabId)} style=${{marginLeft:10,background:'none',border:'none',padding:'4px 6px',fontSize:12,fontWeight:600,color:'#A8009C',cursor:'pointer',whiteSpace:'nowrap'}}>Edit</button>`;
  const row=(icon,label,text,tabId,col)=>h`<div class="attr-row"><div class="attr-lbl"><i class=${'ti '+icon}></i>${label}</div><div class="attr-val"><span class="attr-readonly" style=${col?{color:col,fontWeight:600}:null}>${text}</span>${edit(tabId)}</div></div>`;
  return h`<div class="ce-section">
    <div class="ce-section-lbl"><i class="ti ti-file-certificate" style=${{fontSize:13,color:'#A8009C'}}></i>Agreement</div>
    <div class="attr-list">
      ${isAdmin&&row('ti-coin-rupee','Monthly fee',feeText,'billing')}
      ${isAdmin&&row('ti-calendar-dollar','Invoice day',dayText,'billing')}
      ${isAdmin&&row('ti-receipt','Payment',payText,'billing',invs&&invs.length?payCol:null)}
      ${row('ti-stack-2','Monthly deliverables',delivText,'scope')}
      ${meter&&Array.isArray(meter.items)&&meter.items.length>0&&h`<div class="attr-row"><div class="attr-lbl"><i class="ti ti-progress-check"></i>Delivered this month</div><div class="attr-val"><div style=${{flex:1,minWidth:0}}>
        <span class="attr-readonly">${meterText(meter)}</span>
        <div style=${{marginTop:5,maxWidth:260}}><${MeterBar} done=${meter.done} target=${meter.target}/></div>
      </div></div></div>`}
      ${meter&&Array.isArray(meter.waiting)&&meter.waiting.length>0&&h`<div class="attr-row" style=${{alignItems:'flex-start'}}><div class="attr-lbl"><i class="ti ti-hourglass-high"></i>With the client</div><div class="attr-val"><div style=${{flex:1,minWidth:0,display:'flex',flexDirection:'column',gap:4}}>
        ${meter.waiting.slice(0,8).map(w=>h`<button type="button" key=${w.content_id} onClick=${()=>openTaskById(w.task_id)} title=${w.task_id?'Open this post':''} style=${{display:'flex',gap:8,alignItems:'baseline',justifyContent:'space-between',background:'none',border:'none',padding:'2px 0',textAlign:'left',cursor:w.task_id?'pointer':'default',font:'inherit',color:'var(--t1)',width:'100%'}}>
          <span style=${{fontSize:13,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',minWidth:0}}>${w.title||'Untitled post'}</span>
          <span style=${{fontSize:12,fontWeight:600,color:waitCol(w.days),whiteSpace:'nowrap'}}>${waitText(w.days)}</span>
        </button>`)}
        ${meter.waiting.length>8&&h`<span style=${{fontSize:12,color:'var(--t3)'}}>and ${meter.waiting.length-8} more</span>`}
      </div></div></div>`}
      ${c.left_on&&h`<div class="attr-row"><div class="attr-lbl"><i class="ti ti-door-exit"></i>Last working date</div><div class="attr-val"><span class="attr-readonly">${fmt(c.left_on)}</span></div></div>`}
    </div>
    <div class="ce-hint">${isAdmin?'The fee and invoice day come from the billing plan, the deliverables from Scope. Change them there.':'The deliverables come from Scope. Change them there.'}${meter&&Array.isArray(meter.items)&&meter.items.length>0?' Delivered counts this month\u2019s posts that are approved, scheduled or posted.':''}</div>
  </div>`;
}

    // ── OverviewTab ──
function OverviewTab({c,onUpdate,showToast,currentUser,onGoTab}){
  const teamNames=useTeamNames();
  const save=async(key,value)=>{const clean=value===''?null:(typeof value==='string'?value.trim():value);try{const res=await rpcCall('client_update',{p_client_id:c.id,p_patch:{[key]:clean}});if(res&&!Array.isArray(res)&&Array.isArray(res.skipped)&&res.skipped.length){showToast(`Not saved — "${res.skipped.join(', ')}" isn't a column in this workspace's DB`);onUpdate({...c});return;}onUpdate({...c,[key]:clean});showToast('Saved');if(key==='contact_email'&&clean)syncClientLoginEmail(c.id,clean);}catch(e){showToast('Save failed');}};
  // Brand name is special: it must never be blanked (rendered everywhere as
  // c.name.slice(…)), and the avatar initials should follow a rename when they
  // were auto-derived rather than hand-set.
  const autoIni=(n)=>{const w=(n||'').trim().split(/\s+/).filter(Boolean);return w.length>=2?(w[0][0]+w[w.length-1][0]).toUpperCase():(n||'').slice(0,2).toUpperCase();};
  const saveName=async(v)=>{const nv=(v||'').trim();if(!nv){showToast('Brand name can’t be empty');onUpdate({...c});return;}if(nv===(c.name||''))return;const patch={name:nv};if(!c.initials||c.initials===autoIni(c.name))patch.initials=autoIni(nv);try{await rpcCall('client_update',{p_client_id:c.id,p_patch:patch});onUpdate({...c,...patch});showToast('Saved');}catch(e){showToast('Save failed');}};
  const total=(c.monthly_reels||0)+(c.monthly_creatives||0)+(c.monthly_carousels||0)+(c.monthly_extra||0);
  const services=(c.services||'').split(',').map(s=>s.trim()).filter(Boolean);
  const platforms=(c.ad_platforms||'').split(',').map(s=>s.trim()).filter(Boolean);
  return h`<div class="client-edit">
    <${OnboardingSubmissionPane} c=${c} currentUser=${currentUser}/>
    <${AgreementBlock} key=${'agr-'+c.id} c=${c} currentUser=${currentUser} onGoTab=${onGoTab}/>
    <${BrandMembersSection} c=${c} showToast=${showToast} currentUser=${currentUser}/>
    <div class="ce-section-lbl"><i class="ti ti-building-store" style=${{fontSize:13,color:'#A8009C'}}></i>Brand</div>
    <div class="attr-list">
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-signature"></i>Brand name</div><div class="attr-val"><${EText} value=${c.name} onSave=${saveName} placeholder="Brand name"/></div></div>
    </div>
    <div class="ce-section-lbl"><i class="ti ti-id" style=${{fontSize:13,color:'#1D4ED8'}}></i>Contact details</div>
    <div class="attr-list">
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-user"></i>Contact person</div><div class="attr-val"><${EText} value=${c.contact_name} onSave=${v=>save('contact_name',v)} placeholder="e.g. Priya Sharma (Marketing Head)"/></div></div>
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-phone"></i>Phone</div><div class="attr-val"><${EText} value=${c.contact_phone} onSave=${v=>save('contact_phone',v)} placeholder="+91 98765 43210"/></div></div>
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-mail"></i>Email</div><div class="attr-val"><${EText} value=${c.contact_email} onSave=${v=>save('contact_email',v)} placeholder="hello@clientbrand.com"/></div></div>
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-world-www"></i>Website</div><div class="attr-val"><${EText} value=${c.website} onSave=${v=>save('website',v)} placeholder="https://www.clientbrand.com" url=${!!c.website}/></div></div>
      <div class="attr-row"><div class="attr-lbl"><i class="ti ti-brand-instagram"></i>Instagram</div><div class="attr-val"><${EText} value=${c.instagram_handle} onSave=${v=>save('instagram_handle',v)} placeholder="@handle"/></div></div>
    </div>

    ${c.org_id==='00000000-0000-0000-0000-000000000001'&&h`<div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-brand-google-drive" style=${{fontSize:13,color:'#0E7490'}}></i>Google Drive</div>
      <div class="attr-list">
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-folder"></i>Brand folder</div><div class="attr-val"><${EText} value=${c.drive_root_url} onSave=${v=>save('drive_root_url',v)} placeholder="Paste the brand's folder link"/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-link"></i>Link files to posts</div><div class="attr-val"><label style=${{display:'inline-flex',alignItems:'center',gap:8,minHeight:32,cursor:'pointer'}}><input type="checkbox" checked=${!!c.drive_watch} disabled=${!c.drive_root_url&&!c.drive_watch} onChange=${e=>save('drive_watch',e.target.checked)}/><span>${c.drive_watch?'On':'Off'}</span></label></div></div>
      </div>
      <div style=${{fontSize:12,lineHeight:1.45,color:'var(--t3)',margin:'6px 0 0'}}>${c.drive_watch?'Checks this folder every 5 minutes and only reads it. Posts in the folder, reels in Reels, carousels in dated folders inside Carousel. The date in the name should be the posting date.':'Turn on to stop pasting Drive links for this brand.'}</div>
      ${c.drive_watch&&c.drive_watch_error&&h`<div style=${{fontSize:12,lineHeight:1.45,color:'#b42318',margin:'6px 0 0'}} role="alert">${c.drive_watch_error}</div>`}
    </div>`}

    <div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-bulb" style=${{fontSize:13,color:'#B45309'}}></i>Brand brief</div>
      <div class="attr-list">
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-file-text"></i>Brief</div><div class="attr-val"><${EText} value=${c.brand_brief} onSave=${v=>save('brand_brief',v)} placeholder="Describe the brand — who they are, target audience, tone, what makes them unique..." multiline/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-pin"></i>Content pillars</div><div class="attr-val"><${EText} value=${c.content_pillars_list} onSave=${v=>save('content_pillars_list',v)} placeholder="Brand Storytelling, Product Showcase..."/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-calendar-week"></i>Posting days</div><div class="attr-val"><${EText} value=${c.posting_days} onSave=${v=>save('posting_days',v)} placeholder="Mon, Tue, Wed, Thu, Fri, Sat"/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-sparkles" style=${{color:'#A8009C'}}></i>AI caption prompt</div><div class="attr-val"><${EText} value=${c.caption_prompt} onSave=${v=>save('caption_prompt',v)} placeholder="How AI should caption this brand — voice, length, emoji, CTA style, do's & don'ts. Used by 'Generate with AI' on each post. Leave blank to use the agency default." multiline/></div></div>
      </div>
    </div>

    <div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-search" style=${{fontSize:13,color:'#15803D'}}></i>SEO</div>
      <div class="attr-list">
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-table"></i>Sheet URL</div><div class="attr-val"><${EText} value=${c.seo_sheet_url||''} onSave=${v=>save('seo_sheet_url',v?v.trim():null)} placeholder="Paste Google Sheet URL here…" url=${!!c.seo_sheet_url}/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-target"></i>Monthly target</div><div class="attr-val"><${EText} value=${c.seo_monthly_target?String(c.seo_monthly_target):''} onSave=${v=>save('seo_monthly_target',parseInt(v)||0)} placeholder="e.g. 600 backlinks"/></div></div>
      </div>
      ${c.seo_sheet_url?h`<div class="ce-hint ok"><i class="ti ti-check"></i>Sheet linked — visible in SEO dashboard</div>`:h`<div class="ce-hint">Paste the Google Sheet URL above to connect this client's SEO data</div>`}
    </div>

    <div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-ad" style=${{fontSize:13,color:'#DC2626'}}></i>Ads tracking</div>
      <div class="attr-list">
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-stack"></i>Active ad platforms</div>
          <div class="attr-val"><div class="chip-row">${Object.entries(AD_PLATFORMS).filter(([k])=>k!=='other').map(([k,v])=>{const on=platforms.includes(k);return h`<button key=${k} class=${'fb'+(on?' on':'')} style=${{fontSize:12,padding:'4px 10px',display:'inline-flex',alignItems:'center',gap:4}} onClick=${()=>{const next=on?platforms.filter(s=>s!==k):[...platforms,k];save('ad_platforms',next.join(','));}}>${on?h`<i class="ti ti-check" style=${{fontSize:13}}></i>`:h`<i class=${'ti '+v.ic} style=${{fontSize:13}}></i>`}${v.lbl}</button>`;})}</div></div>
        </div>
        ${platforms.length>0&&h`<div class="attr-row"><div class="attr-lbl"><i class="ti ti-coin"></i>Monthly ad budget (₹)</div><div class="attr-val"><${EText} value=${c.monthly_ad_budget?String(c.monthly_ad_budget):''} onSave=${v=>save('monthly_ad_budget',v===''||v===null?null:parseFloat(v))} placeholder="e.g. 10000 (across all platforms)"/></div></div>`}
      </div>
      ${platforms.length===0&&h`<div class="ce-hint">Tick at least one platform to track ads for this client.</div>`}
    </div>

    <div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-info-circle" style=${{fontSize:13,color:'#0E7490'}}></i>Client info</div>
      <div class="attr-list">
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-circle-dot"></i>Status</div><div class="attr-val"><${ESelect} value=${c.status||'active'} options=${[{value:'active',label:'Active'},{value:'onboarding',label:'Onboarding'},{value:'inactive',label:'Inactive'}]} onSave=${v=>save('status',v)}/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-building"></i>Industry</div><div class="attr-val"><${EText} value=${c.industry} onSave=${v=>save('industry',v)} placeholder="e.g. Fashion"/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-tools"></i>Services</div>
          <div class="attr-val"><div class="chip-row">${SERVICES.map(sv=>{const on=services.includes(sv);return h`<button key=${sv} class=${'fb'+(on?' on':'')} style=${{fontSize:11,padding:'3px 8px'}} onClick=${()=>{const next=on?services.filter(s=>s!==sv):[...services,sv];save('services',next.join(','));}}>${sv}</button>`;})}</div></div>
        </div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-list-details"></i>Type</div><div class="attr-val"><${ESelect} value=${c.retainer_type||'retainer'} options=${[{value:'retainer',label:'Monthly retainer'},{value:'project',label:'Project-based'}]} onSave=${v=>save('retainer_type',v)}/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-user-circle"></i>Manager</div><div class="attr-val"><${ESelect} value=${c.manager||''} options=${[{value:'',label:'— Not assigned —'},...teamNames.map(n=>({value:n,label:n}))]} onSave=${v=>save('manager',v)}/></div></div>
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-calendar-plus"></i>Added</div><div class="attr-val"><span class="attr-readonly">${fmt(c.created_at)}</span></div></div>
      </div>
    </div>
  </div>`;
}

    // ── BrandTab ──
function BrandTab({c,onUpdate,showToast,currentUser}){
  const save=async(key,value)=>{try{const res=await rpcCall('client_update',{p_client_id:c.id,p_patch:{[key]:value||null}});if(res&&!Array.isArray(res)&&Array.isArray(res.skipped)&&res.skipped.length){showToast(`Not saved — "${res.skipped.join(', ')}" isn't a column in this workspace's DB`);onUpdate({...c});return;}onUpdate({...c,[key]:value||null});showToast('Saved');}catch(e){showToast('Save failed');}};
  const pri=c.brand_color_primary||'#1A1A1A';
  const sec=c.brand_color_secondary||'#787774';
  const acc=c.brand_color_accent||'#4F46E5';

  const[assets,setAssets]=useState([]);
  const[loading,setLoading]=useState(true);
  const[uploadingType,setUploadingType]=useState(null);
  const[colorPickerOpen,setColorPickerOpen]=useState(false);
  const[colorDraft,setColorDraft]=useState({value:'#FF00EE',name:''});
  const[fontDraft,setFontDraft]=useState({value:'',tag:'heading'});
  const[fontFormOpen,setFontFormOpen]=useState(false);

  const loadAssets=useCallback((quiet)=>{
    if(quiet!==true)setLoading(true);
    return db('brand_assets',`&client_id=eq.${c.id}&order=sort_order.asc,created_at.asc`)
      .then(r=>setAssets(r||[]))
      .catch(e=>{console.warn('[brand-assets] load failed',e);if(quiet!==true)setAssets([]);})
      .finally(()=>setLoading(false));
  },[c.id]);
  useEffect(()=>{loadAssets();},[loadAssets]);
  if(window.amsUseLive)window.amsUseLive(['brand_assets'],()=>loadAssets(true),{match:p=>(p.cids||[]).includes(c.id)}); // live (212)

  const byType=(t)=>assets.filter(a=>a.type===t);

  const addAssetRecord=async(record)=>{
    try{
      const rows=await dbInsert('brand_assets',[{client_id:c.id,created_by:currentUser?.name||null,...record}]);
      const row=Array.isArray(rows)?rows[0]:rows;
      setAssets(a=>[...a,row]);
      return row;
    }catch(e){showToast('Save failed: '+(e.message||'unknown'));throw e;}
  };

  const removeAsset=async(asset)=>{
    if(!confirm(`Delete "${asset.name||asset.value||'this asset'}"?`))return;
    try{
      await dbDelete('brand_assets',asset.id,{hard:true});
      if(asset.file_path)deleteBrandAssetFile(asset.file_path);
      setAssets(a=>a.filter(x=>x.id!==asset.id));
      showToast('Deleted');
    }catch(e){showToast('Delete failed');}
  };

  const renameAsset=async(asset,name)=>{
    try{
      await dbPatch('brand_assets',asset.id,{name:name||null});
      setAssets(a=>a.map(x=>x.id===asset.id?{...x,name}:x));
    }catch(e){showToast('Rename failed');}
  };

  const handleFileUpload=async(type,file,extras={})=>{
    if(!file)return;
    if(file.size>10*1024*1024){showToast('File too large (max 10 MB)');return;}
    setUploadingType(type);
    try{
      const{url,file_path}=await uploadBrandAsset(c.id,type,file);
      await addAssetRecord({type,name:extras.name||file.name.replace(/\.[^.]+$/,''),url,file_path,tags:extras.tags||[],value:null});
      // First logo uploaded also seeds the legacy logo_url for backward compatibility.
      if(type==='logo'&&!c.logo_url)save('logo_url',url);
      showToast('Uploaded ✓');
    }catch(e){showToast('Upload failed: '+(e.message||'check bucket policy'));}
    finally{setUploadingType(null);}
  };

  const addColor=async()=>{
    if(!/^#[0-9a-fA-F]{6}$/.test(colorDraft.value)){showToast('Invalid hex');return;}
    await addAssetRecord({type:'color',value:colorDraft.value.toUpperCase(),name:colorDraft.name||null,tags:[]});
    setColorDraft({value:'#FF00EE',name:''});setColorPickerOpen(false);
  };

  const addFont=async()=>{
    if(!fontDraft.value.trim()){showToast('Enter a font family name');return;}
    await addAssetRecord({type:'font',value:fontDraft.value.trim(),name:fontDraft.value.trim(),tags:[fontDraft.tag]});
    setFontDraft({value:'',tag:'heading'});setFontFormOpen(false);
  };

  const copyHex=(hex)=>{navigator.clipboard?.writeText(hex);showToast(hex+' copied');};

  // ── Section: Hero ──
  const heroBg=pri;
  const heroLogo=byType('logo').find(a=>(a.tags||[]).includes('light'))||byType('logo').find(a=>!(a.tags||[]).includes('dark'))||byType('logo')[0];
  const logoSrc=heroLogo?.url||c.logo_url;
  const heroText=(()=>{const r=parseInt(heroBg.slice(1,3),16),g=parseInt(heroBg.slice(3,5),16),b=parseInt(heroBg.slice(5,7),16);return(r*299+g*587+b*114)/1000>140?'#0a0a0a':'#fff';})();

  return h`<div class="client-edit">
    <div style=${{background:heroBg,borderRadius:'var(--rl)',padding:'32px 28px',display:'flex',alignItems:'center',gap:24,marginBottom:24,flexWrap:'wrap'}}>
      <div style=${{flex:1,minWidth:200}}>
        <div style=${{fontSize:11,fontWeight:600,letterSpacing:'.08em',textTransform:'uppercase',color:heroText,opacity:.65,marginBottom:6}}>Brand Profile</div>
        <div style=${{fontSize:28,fontWeight:600,color:heroText,fontFamily:"'Fraunces','Inter',serif",letterSpacing:'-.01em'}}>${c.name}</div>
        <div style=${{fontSize:13,color:heroText,opacity:.7,marginTop:6}}>${byType('logo').length} logo${byType('logo').length===1?'':'s'} · ${byType('color').length+3} color${byType('color').length+3===1?'':'s'} · ${byType('font').length+(c.brand_font?1:0)} font${byType('font').length+(c.brand_font?1:0)===1?'':'s'} · ${byType('image').length} image${byType('image').length===1?'':'s'}</div>
      </div>
      ${logoSrc&&h`<div style=${{background:heroText==='#fff'?'rgba(255,255,255,.96)':'rgba(255,255,255,.85)',borderRadius:14,padding:'18px 24px',display:'flex',alignItems:'center',justifyContent:'center',maxWidth:240,maxHeight:120}}>
        <img src=${logoSrc} alt="Logo" style=${{maxWidth:'100%',maxHeight:80,objectFit:'contain'}} onError=${e=>{e.target.parentElement.style.display='none'}}/>
      </div>`}
    </div>

    <!-- ── Logos ── -->
    <div class="ce-section" style=${{marginTop:0,paddingTop:0,borderTop:'none'}}>
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div class="ce-section-lbl" style=${{margin:0}}><i class="ti ti-photo" style=${{fontSize:13,color:'#1D4ED8'}}></i>Logos</div>
        <label class="btn-sec" style=${{padding:'6px 12px',fontSize:12,cursor:'pointer',opacity:uploadingType==='logo'?.6:1}}>
          ${uploadingType==='logo'?h`<i class="ti ti-loader-2 spinner"></i>`:h`<i class="ti ti-upload"></i>`} Upload logo
          <input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" style=${{display:'none'}} onChange=${e=>{const f=e.target.files[0];e.target.value='';handleFileUpload('logo',f);}}/>
        </label>
      </div>
      ${byType('logo').length===0?h`<div style=${{padding:24,background:'var(--bg)',borderRadius:'var(--r)',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)'}}>
        <i class="ti ti-photo-plus" style=${{fontSize:24,display:'block',marginBottom:6,opacity:.5}}></i>
        Upload PNG, SVG, JPG or WebP. Tag variants light/dark/symbol for the hero card to pick the right one.
      </div>`:h`<div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(180px,1fr))',gap:12}}>
        ${byType('logo').map(a=>{
          const isDark=(a.tags||[]).includes('dark');
          const tileBg=isDark?'#1A1A1A':'#fff';
          return h`<div key=${a.id} style=${{border:'1px solid var(--bd)',borderRadius:'var(--rl)',overflow:'hidden',background:'var(--surface)'}}>
            <div style=${{height:120,background:tileBg,display:'flex',alignItems:'center',justifyContent:'center',padding:14,borderBottom:'1px solid var(--bd)'}}>
              <img src=${a.url} alt=${a.name||''} style=${{maxWidth:'100%',maxHeight:'100%',objectFit:'contain'}} onError=${e=>{e.target.style.display='none'}}/>
            </div>
            <div style=${{padding:'8px 10px',display:'flex',alignItems:'center',gap:6}}>
              <input value=${a.name||''} placeholder="Name" onBlur=${e=>{if(e.target.value!==(a.name||''))renameAsset(a,e.target.value.trim());}} style=${{flex:1,border:'none',background:'transparent',fontSize:12,color:'var(--t1)',outline:'none',minWidth:0}}/>
              <button class="icon-btn" title=${isDark?'Mark as light variant':'Mark as dark variant'} onClick=${async()=>{const tags=isDark?(a.tags||[]).filter(t=>t!=='dark'):[...(a.tags||[]).filter(t=>t!=='light'),'dark'];await dbPatch('brand_assets',a.id,{tags});setAssets(arr=>arr.map(x=>x.id===a.id?{...x,tags}:x));}} style=${{width:24,height:24}}><i class=${'ti '+(isDark?'ti-sun':'ti-moon')} style=${{fontSize:12,color:'var(--t3)'}}></i></button>
              <a href=${a.url} target="_blank" rel="noopener" class="icon-btn" title="Open" style=${{width:24,height:24,display:'inline-flex',alignItems:'center',justifyContent:'center'}}><i class="ti ti-external-link" style=${{fontSize:12,color:'var(--t3)'}}></i></a>
              <button class="icon-btn" title="Delete" onClick=${()=>removeAsset(a)} style=${{width:24,height:24}}><i class="ti ti-trash" style=${{fontSize:12,color:'var(--red)'}}></i></button>
            </div>
          </div>`;
        })}
      </div>`}
    </div>

    <!-- ── Colors ── -->
    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div class="ce-section-lbl" style=${{margin:0}}><i class="ti ti-palette" style=${{fontSize:13,color:'#FF00EE'}}></i>Colors</div>
        <button class="btn-sec" style=${{padding:'6px 12px',fontSize:12}} onClick=${()=>setColorPickerOpen(o=>!o)}><i class=${colorPickerOpen?'ti ti-x':'ti ti-plus'}></i>${colorPickerOpen?' Cancel':' Add color'}</button>
      </div>
      ${colorPickerOpen&&h`<div style=${{display:'flex',gap:10,marginBottom:14,padding:12,background:'var(--bg)',borderRadius:'var(--r)',alignItems:'center',flexWrap:'wrap'}}>
        <input type="color" value=${colorDraft.value} onChange=${e=>setColorDraft(d=>({...d,value:e.target.value}))} style=${{width:44,height:36,border:'1px solid var(--bd)',borderRadius:6,padding:0,cursor:'pointer'}}/>
        <input class="fi" type="text" value=${colorDraft.value} onInput=${e=>setColorDraft(d=>({...d,value:e.target.value}))} placeholder="#FF00EE" style=${{width:110,fontFamily:'ui-monospace,monospace',fontSize:13}}/>
        <input class="fi" type="text" value=${colorDraft.name} onInput=${e=>setColorDraft(d=>({...d,name:e.target.value}))} placeholder="Name (e.g. Brand pink)" style=${{flex:1,minWidth:180}}/>
        <button class="btn-pri" style=${{padding:'7px 14px',fontSize:13}} onClick=${addColor}>Add</button>
      </div>`}

      <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(120px,1fr))',gap:10}}>
        ${[{key:'brand_color_primary',hex:pri,label:'Primary'},{key:'brand_color_secondary',hex:sec,label:'Secondary'}].map(s=>h`<div key=${s.key} style=${{border:'1px solid var(--bd)',borderRadius:'var(--rl)',overflow:'hidden',background:'var(--surface)',position:'relative'}}>
          <div style=${{height:84,background:s.hex,cursor:'pointer',position:'relative'}} onClick=${()=>copyHex(s.hex)} title="Click to copy">
            <input type="color" value=${s.hex} onChange=${e=>save(s.key,e.target.value)} title="Edit" style=${{position:'absolute',top:6,right:6,width:24,height:24,padding:0,border:'1px solid rgba(255,255,255,.5)',borderRadius:5,cursor:'pointer',background:'transparent'}}/>
          </div>
          <div style=${{padding:'8px 10px'}}>
            <div style=${{fontSize:12,fontWeight:600,color:'var(--t1)'}}>${s.label}</div>
            <div style=${{fontSize:11,color:'var(--t3)',fontFamily:'ui-monospace,monospace',marginTop:2}}>${s.hex.toUpperCase()}</div>
          </div>
        </div>`)}
        ${byType('color').map(a=>h`<div key=${a.id} style=${{border:'1px solid var(--bd)',borderRadius:'var(--rl)',overflow:'hidden',background:'var(--surface)',position:'relative'}}>
          <div style=${{height:84,background:a.value,cursor:'pointer'}} onClick=${()=>copyHex(a.value)} title="Click to copy"></div>
          <div style=${{padding:'8px 10px',display:'flex',alignItems:'center',gap:4}}>
            <div style=${{flex:1,minWidth:0}}>
              <input value=${a.name||''} placeholder="Name" onBlur=${e=>{if(e.target.value!==(a.name||''))renameAsset(a,e.target.value.trim());}} style=${{border:'none',background:'transparent',fontSize:12,fontWeight:600,color:'var(--t1)',outline:'none',width:'100%',padding:0}}/>
              <div style=${{fontSize:11,color:'var(--t3)',fontFamily:'ui-monospace,monospace',marginTop:2}}>${a.value}</div>
            </div>
            <button class="icon-btn" title="Delete" onClick=${()=>removeAsset(a)} style=${{width:22,height:22,flexShrink:0}}><i class="ti ti-trash" style=${{fontSize:11,color:'var(--red)'}}></i></button>
          </div>
        </div>`)}
      </div>
    </div>

    <!-- ── Fonts ── -->
    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div class="ce-section-lbl" style=${{margin:0}}><i class="ti ti-typography" style=${{fontSize:13,color:'#0E7490'}}></i>Fonts</div>
        <button class="btn-sec" style=${{padding:'6px 12px',fontSize:12}} onClick=${()=>setFontFormOpen(o=>!o)}><i class=${fontFormOpen?'ti ti-x':'ti ti-plus'}></i>${fontFormOpen?' Cancel':' Add font'}</button>
      </div>
      ${fontFormOpen&&h`<div style=${{display:'flex',gap:10,marginBottom:14,padding:12,background:'var(--bg)',borderRadius:'var(--r)',alignItems:'center',flexWrap:'wrap'}}>
        <input class="fi" type="text" value=${fontDraft.value} onInput=${e=>setFontDraft(d=>({...d,value:e.target.value}))} placeholder="Font family — e.g. Inter, Playfair Display" style=${{flex:1,minWidth:200}}/>
        <select class="fi fi-select" value=${fontDraft.tag} onChange=${e=>setFontDraft(d=>({...d,tag:e.target.value}))} style=${{width:140}}>
          <option value="heading">Heading</option>
          <option value="body">Body</option>
          <option value="display">Display</option>
          <option value="mono">Monospace</option>
        </select>
        <button class="btn-pri" style=${{padding:'7px 14px',fontSize:13}} onClick=${addFont}>Add</button>
      </div>`}
      <div style=${{display:'flex',flexDirection:'column',gap:8}}>
        ${c.brand_font&&h`<div style=${{border:'1px solid var(--bd)',borderRadius:'var(--rl)',padding:'14px 16px',background:'var(--surface)',display:'flex',alignItems:'center',gap:14}}>
          <div style=${{flex:1,minWidth:0}}>
            <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:4}}>Primary (legacy field)</div>
            <div style=${{fontFamily:c.brand_font,fontSize:22,color:'var(--t1)',fontWeight:500,lineHeight:1.2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${c.brand_font}</div>
            <div style=${{fontSize:12,color:'var(--t3)',marginTop:4,fontFamily:c.brand_font}}>The quick brown fox jumps over the lazy dog 0123456789</div>
          </div>
          <button class="icon-btn" onClick=${()=>save('brand_font','')} title="Clear" style=${{width:28,height:28}}><i class="ti ti-trash" style=${{fontSize:12,color:'var(--red)'}}></i></button>
        </div>`}
        ${byType('font').map(a=>h`<div key=${a.id} style=${{border:'1px solid var(--bd)',borderRadius:'var(--rl)',padding:'14px 16px',background:'var(--surface)',display:'flex',alignItems:'center',gap:14}}>
          <div style=${{flex:1,minWidth:0}}>
            <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:4}}>${(a.tags&&a.tags[0])||'Font'}</div>
            <div style=${{fontFamily:a.value,fontSize:22,color:'var(--t1)',fontWeight:500,lineHeight:1.2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${a.value}</div>
            <div style=${{fontSize:12,color:'var(--t3)',marginTop:4,fontFamily:a.value}}>The quick brown fox jumps over the lazy dog 0123456789</div>
          </div>
          <button class="icon-btn" onClick=${()=>removeAsset(a)} title="Delete" style=${{width:28,height:28}}><i class="ti ti-trash" style=${{fontSize:12,color:'var(--red)'}}></i></button>
        </div>`)}
        ${!c.brand_font&&byType('font').length===0&&h`<div style=${{padding:24,background:'var(--bg)',borderRadius:'var(--r)',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)'}}>No fonts yet. Add Google Fonts or system font family names; previews use whichever the browser can render.</div>`}
      </div>
    </div>

    <!-- ── Imagery ── -->
    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div class="ce-section-lbl" style=${{margin:0}}><i class="ti ti-photo-scan" style=${{fontSize:13,color:'#7C3AED'}}></i>Brand imagery</div>
        <label class="btn-sec" style=${{padding:'6px 12px',fontSize:12,cursor:'pointer',opacity:uploadingType==='image'?.6:1}}>
          ${uploadingType==='image'?h`<i class="ti ti-loader-2 spinner"></i>`:h`<i class="ti ti-upload"></i>`} Upload image
          <input type="file" accept="image/*" style=${{display:'none'}} onChange=${e=>{const f=e.target.files[0];e.target.value='';handleFileUpload('image',f);}}/>
        </label>
      </div>
      ${byType('image').length===0?h`<div style=${{padding:24,background:'var(--bg)',borderRadius:'var(--r)',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)'}}>
        <i class="ti ti-photo-plus" style=${{fontSize:24,display:'block',marginBottom:6,opacity:.5}}></i>
        Approved brand photography, lifestyle shots, product images — anything the team should reach for.
      </div>`:h`<div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(160px,1fr))',gap:10}}>
        ${byType('image').map(a=>h`<div key=${a.id} style=${{position:'relative',border:'1px solid var(--bd)',borderRadius:'var(--rl)',overflow:'hidden',background:'var(--bg)',aspectRatio:'1/1'}}>
          <img src=${a.url} alt=${a.name||''} style=${{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>
          <div style=${{position:'absolute',inset:'auto 0 0 0',padding:'6px 8px',background:'linear-gradient(transparent,rgba(0,0,0,.65))',display:'flex',gap:4,alignItems:'flex-end'}}>
            <div style=${{flex:1,color:'#fff',fontSize:11,fontWeight:500,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',textShadow:'0 1px 2px rgba(0,0,0,.5)'}}>${a.name||''}</div>
            <a href=${a.url} target="_blank" rel="noopener" class="icon-btn" title="Open" style=${{width:22,height:22,background:'rgba(255,255,255,.15)',color:'#fff'}}><i class="ti ti-external-link" style=${{fontSize:11}}></i></a>
            <button class="icon-btn" onClick=${()=>removeAsset(a)} title="Delete" style=${{width:22,height:22,background:'rgba(255,255,255,.15)',color:'#fff'}}><i class="ti ti-trash" style=${{fontSize:11}}></i></button>
          </div>
        </div>`)}
      </div>`}
    </div>

    <!-- ── Guidelines ── -->
    <div class="ce-section">
      <div class="ce-section-lbl"><i class="ti ti-book-2" style=${{fontSize:13,color:'#0E7490'}}></i>Brand guidelines</div>
      <div class="attr-list">
        <div class="attr-row"><div class="attr-lbl"><i class="ti ti-typography"></i>Primary font</div><div class="attr-val"><${EText} value=${c.brand_font} onSave=${v=>save('brand_font',v)} placeholder="e.g. Playfair Display headings, Inter body"/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-microphone"></i>Tone of voice</div><div class="attr-val"><${EText} value=${c.brand_voice} onSave=${v=>save('brand_voice',v)} placeholder="Describe how the brand speaks — formal/casual, humorous/serious, aspirational/friendly..." multiline/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl"><i class="ti ti-users"></i>Target audience</div><div class="attr-val"><${EText} value=${c.target_audience} onSave=${v=>save('target_audience',v)} placeholder="Age group, location, interests, income, lifestyle..." multiline/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl" style=${{color:'var(--green)'}}><i class="ti ti-check"></i>Do's</div><div class="attr-val"><${EText} value=${c.brand_dos} onSave=${v=>save('brand_dos',v)} placeholder="Things to always do..." multiline/></div></div>
        <div class="attr-row attr-row-wide"><div class="attr-lbl" style=${{color:'var(--red)'}}><i class="ti ti-x"></i>Don'ts</div><div class="attr-val"><${EText} value=${c.brand_donts} onSave=${v=>save('brand_donts',v)} placeholder="Things to never do..." multiline/></div></div>
      </div>
    </div>
    ${loading&&h`<div style=${{fontSize:11,color:'var(--t3)',marginTop:10,textAlign:'center'}}>Loading assets…</div>`}
  </div>`;
}

    // ── ScopeLineEditor ──
function ScopeLineEditor({draft,setDraft,readOnly}){
  const add=()=>setDraft(d=>[...d,{id:scopeUuid(),name:'',quantity:1,unit:'posts',category:'Social Media'}]);
  const update=(i,k,v)=>setDraft(d=>d.map((it,j)=>j===i?{...it,[k]:v}:it));
  const remove=(i)=>setDraft(d=>d.filter((_,j)=>j!==i));
  return h`<div>
    ${draft.length===0&&h`<div style=${{padding:'14px',fontSize:13,color:'var(--t3)',textAlign:'center',background:'var(--bg)',borderRadius:'var(--r)',marginBottom:10}}>No deliverables added yet. Click "Add line item" to start.</div>`}
    ${draft.map((it,i)=>h`<div key=${it.id||i} class="scope-li-row">
      <input class="fi" type="text" placeholder="e.g. Instagram Reels" value=${it.name||''} onInput=${e=>update(i,'name',e.target.value)} disabled=${readOnly}/>
      <input class="fi" type="number" min="0" max="999" value=${it.quantity||0} onInput=${e=>update(i,'quantity',parseInt(e.target.value)||0)} disabled=${readOnly} style=${{textAlign:'center'}}/>
      <select class="fi fi-select" value=${it.unit||'posts'} onChange=${e=>update(i,'unit',e.target.value)} disabled=${readOnly}>${SCOPE_UNITS.map(u=>h`<option key=${u} value=${u}>${u}</option>`)}</select>
      <select class="fi fi-select" value=${it.category||'Social Media'} onChange=${e=>update(i,'category',e.target.value)} disabled=${readOnly}>${SCOPE_CATEGORIES.map(ca=>h`<option key=${ca} value=${ca}>${ca}</option>`)}</select>
      ${readOnly?h`<span></span>`:h`<button class="icon-btn" onClick=${()=>remove(i)} title="Remove"><i class="ti ti-trash" style=${{color:'var(--red)'}}></i></button>`}
    </div>`)}
    ${!readOnly&&h`<button class="btn-sec" onClick=${add} style=${{marginTop:10,padding:'7px 14px',fontSize:13}}><i class="ti ti-plus"></i>Add line item</button>`}
  </div>`;
}

    // ── ScopeTab ──
function ScopeTab({c,currentUser,showToast}){
  const isAdmin=currentUser?.role_level==='admin';
  const cur=currentScopePeriod();
  const[{month,year},setPeriod]=useState(()=>currentScopePeriod());
  const isCurrentMonth=month===cur.month&&year===cur.year;
  const isFutureMonth=(year>cur.year)||(year===cur.year&&month>cur.month);
  const shiftPeriod=(delta)=>setPeriod(p=>{const d=new Date(p.year,p.month-1+delta,1);return{month:d.getMonth()+1,year:d.getFullYear()};});
  const[template,setTemplate]=useState(null);
  const[instance,setInstance]=useState(null);
  const[posts,setPosts]=useState([]);
  const[loading,setLoading]=useState(true);
  const[editing,setEditing]=useState(false);
  const[draft,setDraft]=useState([]);
  const[saving,setSaving]=useState(false);

  const reload=useCallback(async(quiet)=>{
    if(!c?.id)return;
    if(quiet!==true)setLoading(true);
    try{
      const[tplRows,inst]=await Promise.all([
        db('client_scope_templates',`&client_id=eq.${c.id}`).catch(()=>[]),
        // Only lazily clone an instance for the live month — browsing past/future
        // months should read what actually existed, not fabricate history from the
        // current template.
        isCurrentMonth
          ? ensureScopeInstance(c.id,month,year)
          : db('monthly_scope_instances',`&client_id=eq.${c.id}&month=eq.${month}&year=eq.${year}`).then(r=>r?.[0]||null).catch(()=>null),
      ]);
      setTemplate(tplRows[0]||null);
      setInstance(inst);
      const start=`${year}-${String(month).padStart(2,'0')}-01`;
      const last=new Date(year,month,0);
      const end=`${year}-${String(month).padStart(2,'0')}-${String(last.getDate()).padStart(2,'0')}`;
      const ps=await db('content',`&client_id=eq.${c.id}&type=neq.story&post_date=gte.${start}&post_date=lte.${end}`).catch(()=>[]);
      setPosts(ps);
    }catch(e){console.warn('[scope-tab] load failed',e);}
    finally{setLoading(false);}
  },[c?.id,month,year]);

  useEffect(()=>{reload();},[reload]);
  if(window.amsUseLive)window.amsUseLive(['client_scope_templates','monthly_scope_instances','content'],()=>{if(!saving)reload(true);},{match:p=>(p.cids||[]).includes(c?.id)}); // live (212)

  const startEdit=()=>{
    const items=Array.isArray(template?.line_items)?template.line_items.map(it=>({...it})):[];
    setDraft(items);setEditing(true);
  };
  const cancelEdit=()=>{setEditing(false);setDraft([]);};

  const seedFromDeliverables=()=>{
    const seed=[];
    if(c.monthly_reels)seed.push({id:scopeUuid(),name:'Instagram Reels',quantity:c.monthly_reels,unit:'reels',category:'Social Media'});
    if(c.monthly_creatives)seed.push({id:scopeUuid(),name:'Instagram Creatives',quantity:c.monthly_creatives,unit:'posts',category:'Social Media'});
    if(c.monthly_carousels)seed.push({id:scopeUuid(),name:'Carousels',quantity:c.monthly_carousels,unit:'posts',category:'Social Media'});
    if(c.monthly_extra)seed.push({id:scopeUuid(),name:'Extra content',quantity:c.monthly_extra,unit:'posts',category:'Content'});
    setDraft(seed);setEditing(true);
  };

  const persist=async(applyToCurrent)=>{
    const cleanItems=draft.filter(d=>d.name&&d.name.trim()).map(d=>({
      id:d.id||scopeUuid(),
      name:d.name.trim(),
      quantity:parseInt(d.quantity)||0,
      unit:d.unit||'posts',
      category:d.category||'Other',
    }));
    setSaving(true);
    // Upsert helper — handles the "row already exists for this client" case
    // (migration 002 puts unique constraints on both tables) without needing
    // to know whether we have a stale template/instance in React state. Also
    // raises the actual HTTP body on failure so toasts surface the real cause.
    const upsert=async(table,conflictCols,payload)=>{
      const res=await fetch(`${SB_URL}/rest/v1/${table}?on_conflict=${conflictCols}`,{
        method:'POST',
        headers:{apikey:SB_KEY,Authorization:`Bearer ${SB_KEY}`,'Content-Type':'application/json','Prefer':'return=representation,resolution=merge-duplicates'},
        body:JSON.stringify([payload]),
      });
      if(!res.ok){
        const body=await res.text().catch(()=>'');
        throw new Error(`${table} ${res.status}: ${body||res.statusText}`);
      }
      const rows=await res.json();
      return rows[0]||null;
    };
    try{
      const tpl=await upsert('client_scope_templates','client_id',{
        client_id:c.id,line_items:cleanItems,
        updated_by:currentUser?.name||null,updated_at:new Date().toISOString(),
      });
      setTemplate(tpl);
      if(applyToCurrent){
        const inst=await upsert('monthly_scope_instances','client_id,month,year',{
          client_id:c.id,month,year,line_items:cleanItems,
        });
        setInstance(inst);
      }
      showToast(applyToCurrent?'Scope saved & applied ✓':'Template saved ✓');
      setEditing(false);
    }catch(e){console.error('[scope-persist]',e);showToast('Save failed — '+(e?.message||'unknown error'));}
    finally{setSaving(false);}
  };

  if(loading)return h`<div style=${{display:'flex',flexDirection:'column',gap:10}}>${[...Array(3)].map((_,i)=>h`<${Skel} key=${i} h=${68}/>`)}</div>`;

  const tplItems=Array.isArray(template?.line_items)?template.line_items:[];
  const usage=computeScopeUsage(instance,posts);
  const overItems=usage.items.filter(it=>it.tone==='over');
  const reachedItems=usage.items.filter(it=>it.completed>=it.quantity&&it.quantity>0);
  const oosPosts=posts.filter(p=>p.is_out_of_scope);

  return h`<div>
    <div style=${{padding:'16px 20px',background:'linear-gradient(135deg,#7C2D12,#B45309)',borderRadius:'var(--rl)',marginBottom:20,color:'#fff'}}>
      <div style=${{fontSize:18,fontWeight:600,marginBottom:4}}><i class="ti ti-file-text" style=${{marginRight:8}}></i>Monthly Scope</div>
      <div style=${{fontSize:13,opacity:.85}}>Contracted deliverables for ${c.name} · Anything not linked here will be flagged as out-of-scope work</div>
    </div>

    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div>
          <div style=${{fontSize:15,fontWeight:600,color:'var(--t1)'}}>Contract template</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:3}}>${tplItems.length} deliverable${tplItems.length===1?'':'s'}${template?.updated_by?' · last edited by '+template.updated_by:''}${template?.updated_at?' · '+fmtRelative(template.updated_at):''}</div>
        </div>
        ${isAdmin&&!editing&&h`<div style=${{display:'flex',gap:8}}>
          ${tplItems.length===0&&((c.monthly_reels||0)+(c.monthly_creatives||0)+(c.monthly_carousels||0)+(c.monthly_extra||0)>0)&&h`<button class="btn-sec" style=${{padding:'8px 14px',fontSize:13}} onClick=${seedFromDeliverables}><i class="ti ti-wand"></i>Seed from deliverables</button>`}
          <button class="btn-pri" style=${{padding:'8px 14px',fontSize:13}} onClick=${startEdit}><i class=${tplItems.length===0?'ti ti-plus':'ti ti-pencil'}></i>${tplItems.length===0?'Set up scope':'Edit scope'}</button>
        </div>`}
      </div>

      ${editing?h`<div>
        <${ScopeLineEditor} draft=${draft} setDraft=${setDraft} readOnly=${false}/>
        <div style=${{display:'flex',gap:8,marginTop:14,flexWrap:'wrap',justifyContent:'flex-end'}}>
          <button class="btn-sec" onClick=${cancelEdit} disabled=${saving}>Cancel</button>
          <button class="btn-sec" onClick=${()=>persist(false)} disabled=${saving} title="Updates the template for future months only"><i class="ti ti-bookmark"></i>Save (next month onwards)</button>
          <button class="btn-pri" onClick=${()=>persist(true)} disabled=${saving} title="Updates the template AND replaces this month's instance">${saving?h`<i class="ti ti-loader-2 spinner"></i> Saving`:h`<span style=${{display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-check"></i>Save & apply to this month</span>`}</button>
        </div>
      </div>`:tplItems.length===0?h`<div class="empty" style=${{padding:'24px 16px'}}><i class="ti ti-file-text"></i><div class="empty-t" style=${{fontSize:14}}>No scope set yet</div><div class="empty-s" style=${{fontSize:12}}>${isAdmin?'Set up the contracted deliverables to start tracking in vs out-of-scope work.':'Ask your workspace admin to define the monthly scope for this client.'}</div></div>`:h`<div>${tplItems.map(it=>h`<div key=${it.id} class="scope-li-row"><div><div style=${{fontWeight:500,color:'var(--t1)'}}>${it.name}</div><div style=${{fontSize:11,color:'var(--t3)',marginTop:1}}>${it.category}</div></div><div class="scope-row-num">${it.quantity}</div><div style=${{fontSize:12,color:'var(--t2)'}}>${it.unit}</div><div></div><div></div></div>`)}</div>`}
    </div>

    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
        <div>
          <div style=${{fontSize:15,fontWeight:600,color:'var(--t1)'}}>Scope usage</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:3}}>Live count of in-scope tasks marked production done · counts by post date</div>
        </div>
        <div style=${{display:'flex',alignItems:'center',gap:6}}>
          <button class="icon-btn" onClick=${()=>shiftPeriod(-1)} title="Previous month"><i class="ti ti-chevron-left"></i></button>
          <div style=${{fontSize:13,fontWeight:600,color:'var(--t1)',minWidth:96,textAlign:'center'}}>${scopePeriodLabel(month,year)}</div>
          <button class="icon-btn" onClick=${()=>shiftPeriod(1)} disabled=${isCurrentMonth||isFutureMonth} title="Next month"><i class="ti ti-chevron-right"></i></button>
          ${!isCurrentMonth&&h`<button class="btn-sec" style=${{padding:'5px 10px',fontSize:12,marginLeft:4}} onClick=${()=>setPeriod(currentScopePeriod())}>This month</button>`}
        </div>
      </div>
      ${overItems.length>0&&h`<div class="scope-quota-banner" style=${{background:'#FEE2E2',borderColor:'#FCA5A5',color:'#B91C1C'}}><i class="ti ti-alert-octagon"></i>${overItems.length} deliverable${overItems.length>1?'s':''} over quota — review out-of-scope work below</div>`}
      ${reachedItems.length>0&&overItems.length===0&&h`<div class="scope-quota-banner"><i class="ti ti-alert-triangle"></i>${reachedItems.map(it=>it.name).join(', ')} quota reached — new tasks of this type will be out of scope</div>`}
      ${usage.items.length===0?h`<div class="empty" style=${{padding:'18px 16px'}}><i class="ti ti-progress"></i><div class="empty-t" style=${{fontSize:13}}>No scope tracked for ${scopePeriodLabel(month,year)}</div><div class="empty-s" style=${{fontSize:12}}>${!isCurrentMonth?'This month had no scope instance. Scope is only auto-created for the live month.':tplItems.length>0?'Save the template with "Save & apply to this month" above.':'Set up the scope template first.'}</div></div>`:h`<div>
        <div class="scope-row-h"><div>Deliverable</div><div style=${{textAlign:'center'}}>Contracted</div><div style=${{textAlign:'center'}}>Done</div><div style=${{textAlign:'center'}}>Remaining</div><div>Status</div></div>
        ${usage.items.map(it=>h`<div key=${it.id} class="scope-row">
          <div><div style=${{fontWeight:500,color:'var(--t1)'}}>${it.name}</div><div style=${{fontSize:11,color:'var(--t3)',marginTop:1}}>${it.category} · ${it.unit}</div></div>
          <div class="scope-row-num">${it.quantity}</div>
          <div class="scope-row-num" style=${{color:it.tone==='over'?'#DC2626':it.tone==='warn'?'#B45309':'var(--green)'}}>${it.completed}</div>
          <div class="scope-row-num">${it.remaining}</div>
          <div><div class="scope-bar"><div class=${'scope-bar-fill '+it.tone} style=${{width:Math.min(it.pct,100)+'%'}}></div></div><div style=${{fontSize:10,color:'var(--t3)',marginTop:3,textAlign:'right'}}>${it.pct}%${it.tone==='over'?' · over by '+(it.completed-it.quantity):''}</div></div>
        </div>`)}
      </div>`}
    </div>

    <div class="ce-section">
      <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12,gap:10}}>
        <div>
          <div style=${{fontSize:15,fontWeight:600,color:'var(--t1)'}}>Out-of-scope work · ${scopePeriodLabel(month,year)}</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:3}}>${oosPosts.length} task${oosPosts.length===1?'':'s'} not in contract</div>
        </div>
      </div>
      ${oosPosts.length===0?h`<div style=${{padding:'14px',fontSize:13,color:'var(--t3)',textAlign:'center',background:'var(--bg)',borderRadius:'var(--r)'}}>No out-of-scope tasks recorded this month ✓</div>`:h`<div>
        ${oosPosts.map(p=>h`<div key=${p.id} style=${{display:'grid',gridTemplateColumns:'1fr 110px 120px auto',gap:10,alignItems:'center',padding:'10px 12px',borderBottom:'1px solid var(--bd)'}}>
          <div><div style=${{fontWeight:500,color:'var(--t1)',fontSize:13}}>${p.title}</div><div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>${TC[p.type]?.label||p.type}${p.assigned_to?' · '+p.assigned_to:''}</div></div>
          <div style=${{fontSize:11.5,color:'var(--t2)'}}>Marked ${fmtS(p.out_of_scope_at||p.post_date)}</div>
          <div style=${{fontSize:11.5,color:'var(--t2)'}}>By ${p.out_of_scope_by||'—'}</div>
          <${OOSBadge}/>
        </div>`)}
      </div>`}
    </div>
  </div>`;
}

    // ── SOPTab ──
// ── ClientSopDocsTab ── Brand SOP + Content Playbook live in Docs (docs.js, migration 097).
// The original six sop_* fields stay reachable behind a toggle, and are the whole tab when docs.js isn't loaded.
function ClientSopDocsTab({c,onUpdate,showToast,currentUser}){
  const[kind,setKind]=useState('sop');
  const[showLegacy,setShowLegacy]=useState(false);
  if(!ClientDocTab)return h`<${SOPTab} c=${c} onUpdate=${onUpdate} showToast=${showToast}/>`;
  const seg=(k,label,icon)=>h`<button type="button" role="tab" aria-selected=${kind===k} onClick=${()=>{setKind(k);setShowLegacy(false);}}
    style=${{display:'inline-flex',alignItems:'center',gap:6,padding:'6px 12px',fontSize:13,fontWeight:kind===k?600:500,border:'none',borderRadius:6,cursor:'pointer',background:kind===k?'var(--cu-bg, #fff)':'transparent',color:kind===k?'var(--cu-t1, var(--t1))':'var(--cu-t2, var(--t2))',boxShadow:kind===k?'0 1px 2px rgba(0,0,0,.08)':'none'}}>
    <i class=${'ti '+icon} style=${{fontSize:14}}></i>${label}</button>`;
  return h`<div style=${{marginTop:12}}>
    <div style=${{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:12}}>
      <div role="tablist" aria-label="Client documents" style=${{display:'inline-flex',gap:2,padding:3,borderRadius:8,background:'var(--cu-bg3, var(--bg2))',border:'1px solid var(--cu-bd, var(--bd))'}}>
        ${seg('sop','Brand SOP','ti-list-check')}${seg('playbook','Content playbook','ti-book')}
      </div>
      ${kind==='sop'&&h`<button type="button" class="btn-sec" style=${{marginLeft:'auto',fontSize:12,padding:'5px 10px'}} onClick=${()=>setShowLegacy(v=>!v)}>
        <i class=${'ti '+(showLegacy?'ti-file-text':'ti-forms')}></i>${showLegacy?'Back to the SOP doc':'Original SOP fields'}</button>`}
    </div>
    ${showLegacy&&kind==='sop'
      ?h`<${SOPTab} c=${c} onUpdate=${onUpdate} showToast=${showToast}/>`
      :h`<${ClientDocTab} key=${c.id+':'+kind} client=${c} kind=${kind} currentUser=${currentUser} showToast=${showToast}/>`}
  </div>`;
}

// ── ClientContentTab ── the ONE content calendar for a client (21 Dec 2026): the client's content list
// in the views engine (List / Board / Calendar looks, calendar first). The tools that used to need the
// classic calendar — Calendar ready, Import CSV, Generate with AI, bulk client approval — come from
// useContentCalendarTools (index.html) and sit in the views toolbar. The classic ContentCalendar is
// only the safety net for when views.js did not load.
function ClientContentTab({client,currentUser,showToast}){
  const store=useTaskStore?useTaskStore():null;
  const lists=store&&Array.isArray(store.lists)?store.lists:[];
  const contentList=lists.find(l=>l.client_id===client.id&&l.system_key==='content')||null;
  const storeLoading=!!(TaskViews&&store&&store.ready===false&&!store.error);
  const canViews=!!(TaskViews&&contentList);
  // useContentCalendarTools is fixed for the life of the page, so this is not a conditional hook.
  const calTools=useContentCalendarTools?useContentCalendarTools({client,currentUser,showToast}):null;
  // The client's content list is made on the server with its first post; the task store is loaded once
  // at sign-in, so a list made since then is missing until the store is read again. Reload the store
  // once per client when the list isn't there, and again whenever a post is made while it is missing
  // (Add post, Import CSV, Generate with AI on a brand-new client).
  const askedList=useRef({});
  useEffect(()=>{
    if(!TaskViews||!store||!store.ready||contentList||askedList.current[client.id]||typeof store.reload!=='function')return;
    askedList.current[client.id]=true;store.reload();
  },[client.id,store&&store.ready,!!contentList]);
  useEffect(()=>{
    if(contentList||!TaskViews||!taskBus||!store||typeof store.reload!=='function')return;
    let t=null;
    const again=()=>{clearTimeout(t);t=setTimeout(()=>{try{store.reload();}catch(_){}} ,700);};
    const off=taskBus.on('task:created',again);
    return()=>{clearTimeout(t);if(typeof off==='function')off();};
  },[client.id,!!contentList]);
  // Live board: any change to this client's posts (a designer's upload, the client's approval, another
  // teammate's drag) or coming back to the tab refreshes the board, without the refresh button.
  useEffect(()=>{
    if(!taskBus)return;
    let t=null;
    const bump=()=>{clearTimeout(t);t=setTimeout(()=>{taskBus.emit('task:changed',{});taskBus.emit('content:changed',{clientId:client.id});},400);};
    let ch=null;
    try{if(supabase)ch=supabase.channel('client-content-'+client.id).on('postgres_changes',{event:'*',schema:'public',table:'content',filter:'client_id=eq.'+client.id},bump).subscribe();}catch(_){ch=null;}
    const onVis=()=>{if(document.visibilityState==='visible')bump();};
    document.addEventListener('visibilitychange',onVis);window.addEventListener('focus',onVis);
    return()=>{clearTimeout(t);try{if(ch)supabase.removeChannel(ch);}catch(_){}document.removeEventListener('visibilitychange',onVis);window.removeEventListener('focus',onVis);};
  },[client.id]);
  // views.js did not load: the classic calendar is the safety net (the only way it is still reached).
  if(!TaskViews||!calTools)return h`<div style=${{marginTop:12}}><${ContentCalendar} client=${client} currentUser=${currentUser}/></div>`;
  return h`<div style=${{marginTop:12}}>
    ${canViews?h`<${TaskViews} key=${'content-'+client.id} scope=${{type:'list',listId:contentList.id,clientId:client.id,title:client.name+' · Content calendar'}} initialView="calendar" rememberAs="client_content" calendarShowsDone=${true} currentUser=${currentUser} showToast=${showToast}
        month=${calTools.month} onMonth=${calTools.setMonth} toolbarExtra=${calTools.toolbar} onImportCsv=${calTools.openCsv} onBulkApproval=${calTools.bulkApproval}/>`
      :storeLoading?h`<div style=${{display:'flex',flexDirection:'column',gap:8}}>${[0,1,2].map(i=>h`<${Skel} key=${i} h=${44}/>`)}</div>`
      :calTools.empty}
    ${calTools.modals}
  </div>`;
}

function SOPTab({c,onUpdate,showToast}){
  const save=async(key,value)=>{try{const res=await rpcCall('client_update',{p_client_id:c.id,p_patch:{[key]:value||null}});if(res&&!Array.isArray(res)&&Array.isArray(res.skipped)&&res.skipped.length){showToast(`Not saved — "${res.skipped.join(', ')}" isn't a column in this workspace's DB`);onUpdate({...c});return;}onUpdate({...c,[key]:value||null});showToast('Saved');}catch(e){showToast('Save failed');}};
  const sections=[
    {key:'sop_approval_process',icon:'ti-checkbox',color:'#15803D',bg:'#DCFCE7',title:'Content approval process',placeholder:'Who approves? Which channel? Turnaround time? Default if no response?'},
    {key:'sop_posting_rules',icon:'ti-clock',color:'#1D4ED8',bg:'#DBEAFE',title:'Posting rules & schedule',placeholder:'Posting times? Days to avoid? Festival post requirements?'},
    {key:'sop_communication',icon:'ti-message-circle',color:'#6D28D9',bg:'#EDE9FE',title:'Client communication',placeholder:'Primary contact? Preferred channel? Meeting schedule? Report sharing method?'},
    {key:'sop_restrictions',icon:'ti-ban',color:'#DC2626',bg:'#FEE2E2',title:'Content restrictions',placeholder:'Topics to avoid? Competitor rules? Legal restrictions? Banned words?'},
    {key:'sop_crisis',icon:'ti-alert-triangle',color:'#B45309',bg:'#FEF3C7',title:'Crisis management',placeholder:'What counts as a crisis? Who gets notified? Response procedure?'},
    {key:'sop_notes',icon:'ti-notes',color:'#787774',bg:'#F3F4F6',title:'Special instructions',placeholder:'Client personality? Lessons learned? Seasonal campaigns? Anything else the team should know?'},
  ];
  return h`<div class="client-edit">
    <div style=${{padding:'16px 20px',background:'linear-gradient(135deg,#1A1A1A,#374151)',borderRadius:'var(--rl)',marginBottom:20,color:'#fff'}}>
      <div style=${{fontSize:18,fontWeight:600,marginBottom:4}}>Standard operating procedures</div>
      <div style=${{fontSize:14,opacity:.75}}>Internal guide for managing ${c.name}</div>
    </div>
    ${sections.map(s=>h`<div key=${s.key} class="sop-block">
      <div class="sop-hd"><div class="sop-icon" style=${{background:s.bg}}><i class=${'ti '+s.icon} style=${{color:s.color,fontSize:16}}></i></div><div class="sop-title">${s.title}</div></div>
      <div class="attr-val sop-val"><${EText} value=${c[s.key]} onSave=${v=>save(s.key,v)} placeholder=${s.placeholder} multiline/></div>
    </div>`)}
  </div>`;
}

    // ── ClientDetail ──
// One fresh page per client (key = id). Reusing the page across a client switch let the old
// client's sub-tab get written into the new client's URL while a reset to Overview was pending;
// the hash→tab and tab→hash effects then flipped the two tabs back and forth forever (the jitter).
// A new client now starts from its own URL: Overview from the sidebar, the same sub-tab from
// the header switcher (switchTo writes that into the hash before switching).
// ── Client tab order (Aruj, 9 Dec): each person drags the tabs into the order they like; the first one
// opens when a client is opened (e.g. Content Calendar first). One order for every client, kept in the
// person's member prefs (follows them to any device) with a copy in this browser.
const TAB_ORDER_KEY='client_tab_order';
function tabOrderGet(){
  try{const st=window.__amsPrefsState;const v=st&&st.cache&&st.cache[TAB_ORDER_KEY];if(Array.isArray(v))return v;}catch(_){}
  try{const v=JSON.parse(localStorage.getItem('ams_client_tab_order')||'null');if(Array.isArray(v))return v;}catch(_){}
  return [];
}
let tabOrderLoaded=null;
function tabOrderLoad(){
  if(!tabOrderLoaded)tabOrderLoaded=Promise.resolve(rpcCall('member_prefs_get',{}, {silentAuth:true}))
    .then(r=>{const v=r&&Array.isArray(r[TAB_ORDER_KEY])?r[TAB_ORDER_KEY]:null;if(v){try{localStorage.setItem('ams_client_tab_order',JSON.stringify(v));}catch(_){}}return v;})
    .catch(()=>null);
  return tabOrderLoaded;
}
function tabOrderSave(order){
  try{localStorage.setItem('ams_client_tab_order',JSON.stringify(order));}catch(_){}
  try{const st=window.__amsPrefsState;if(st&&st.cache){st.cache={...st.cache,[TAB_ORDER_KEY]:order};localStorage.setItem('ams_member_prefs',JSON.stringify(st.cache));}}catch(_){}
  tabOrderLoaded=Promise.resolve(order);
  return Promise.resolve(rpcCall('member_prefs_set',{p_patch:{[TAB_ORDER_KEY]:order}})).catch(e=>{console.warn('[clients] tab order not saved',e);});
}
const sortTabs=(tabs,order)=>{const at=id=>{const i=order.indexOf(id);return i<0?1e3+tabs.findIndex(t=>t[0]===id):i;};return tabs.slice().sort((a,b)=>at(a[0])-at(b[0]));};

    // ── ClientLeftModal ── "Client has left" (21 Dec 2026 clean-up, A9). Says what will happen, asks for
// the last working date, then one call to client_mark_left (migration 257) does all of it.
function ClientLeftModal({c,onClose,onDone,showToast}){
  const[date,setDate]=useState(()=>todayISO());
  const[busy,setBusy]=useState(false);
  const[res,setRes]=useState(null);
  const go=async()=>{
    if(!date){showToast('Pick the last working date');return;}
    setBusy(true);
    try{
      const r=await rpcCall('client_mark_left',{p_client_id:c.id,p_end_date:date});
      setRes(r||{});onDone({...c,status:'inactive',left_on:date,left_at:c.left_at||new Date().toISOString()});
    }catch(e){console.error('[client-left]',e);showToast('Could not do it: '+(e?.message||e));}
    finally{setBusy(false);}
  };
  const n=(v,one,many)=>(Number(v)||0)+' '+((Number(v)||0)===1?one:many);
  const li=(icon,text)=>h`<div style=${{display:'flex',gap:10,alignItems:'flex-start',padding:'6px 0',fontSize:13.5,lineHeight:1.45,color:'var(--t1)'}}><i class=${'ti '+icon} style=${{fontSize:16,color:'#A8009C',marginTop:2,flexShrink:0}}></i><span>${text}</span></div>`;
  const nothing=res&&!(res.auto_billing_stopped||res.drafts_skipped||res.publish_cancelled||res.posts_on_hold||res.call_tasks_closed);
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Client has left" style=${{width:520}}>
      <div class="modal-head"><div><div style=${{fontSize:16,fontWeight:600}}>${res?c.name+' is marked as left':c.name+' has left?'}</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${res?'Here is what was done.':'One press does all of this. Nothing is deleted.'}</div></div><button class="icon-btn" onClick=${onClose} disabled=${busy} aria-label="Close"><i class="ti ti-x"></i></button></div>
      ${!res&&h`<div class="modal-body">
        <div class="fi-group"><div class="fi-lbl">Last working date</div><input class="fi" type="date" value=${date} onChange=${e=>setDate(e.target.value)} style=${{maxWidth:200}}/></div>
        ${li('ti-circle-off','The client is marked Inactive, with this last working date.')}
        ${li('ti-receipt-off','Auto-billing stops. The monthly plan is kept but switched off, and invoice drafts dated after this date are skipped.')}
        ${li('ti-calendar-off','Posts not made yet and dated after this date are put on hold. They leave the makers’ lists, do not count as late and are never marked Missed.')}
        ${li('ti-send-off','Scheduled publishing after this date is cancelled.')}
        ${li('ti-phone-off','Open payment-call tasks for this client are closed. Unpaid invoices stay in Finance.')}
        ${li('ti-bell-off','Invoice and onboarding reminders to this client stop.')}
        <div style=${{fontSize:12,color:'var(--t3)',marginTop:10}}>Posts dated on or before this date stay as they are. You can undo this later with “Client is back”.</div>
      </div>`}
      ${res&&h`<div class="modal-body">
        ${li('ti-check','Marked Inactive. Last working date: '+fmt(res.end_date||date)+'.')}
        ${nothing?li('ti-check','Nothing else was left to do.'):h`<div>
          ${li('ti-check',Number(res.auto_billing_stopped)>0?'Auto-billing switched off.':'Auto-billing was already off.')}
          ${Number(res.drafts_skipped)>0&&li('ti-check',n(res.drafts_skipped,'invoice draft','invoice drafts')+' skipped.')}
          ${li('ti-check',n(res.posts_on_hold,'post','posts')+' put on hold.')}
          ${li('ti-check',n(res.publish_cancelled,'scheduled publish','scheduled publishes')+' cancelled.')}
          ${li('ti-check',n(res.call_tasks_closed,'payment-call task','payment-call tasks')+' closed.')}
        </div>`}
        ${Number(res.unpaid_invoices)>0&&h`<div role="status" style=${{marginTop:10,padding:'10px 12px',borderRadius:8,background:'#FEF3C7',color:'#92400E',fontSize:13,lineHeight:1.45}}>${n(res.unpaid_invoices,'invoice is','invoices are')+' still unpaid: ₹'+Math.round(Number(res.unpaid_amount)||0).toLocaleString('en-IN')+'. Reminders have stopped, so follow up yourself from Finance.'}</div>`}
      </div>`}
      <div class="modal-foot">
        ${!res&&h`<button class="btn-sec" onClick=${onClose} disabled=${busy}>Cancel</button>`}
        ${!res&&h`<button class="btn-pri" onClick=${go} disabled=${busy||!date}>${busy?'Working…':'Yes, client has left'}</button>`}
        ${res&&h`<button class="btn-pri" onClick=${onClose}>Done</button>`}
      </div>
    </div>
  </div>`;
}

// What the team puts on a client's portal (migration 280, portal_items): things we need from the client,
// the month's focus, key dates and resources. Sits beside the phone preview in "View as client".
function PortalBoardPanel({client,showToast,onChanged}){
  const[rows,setRows]=useState(null);
  const[busy,setBusy]=useState(false);
  const[ask,setAsk]=useState({title:'',note:'',date:''});
  const[kd,setKd]=useState({title:'',date:''});
  const[res,setRes]=useState({title:'',link:''});
  const now=new Date();
  const monthKey=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
  const monthName=now.toLocaleDateString('en-IN',{month:'long'});
  const[focus,setFocus]=useState('');
  const load=useCallback(()=>{rpcCall('portal_board_list',{p_client_id:client.id}).then(r=>{const a=Array.isArray(r)?r:[];setRows(a);const f=a.find(i=>i.kind==='focus'&&String(i.on_date||'').slice(0,7)===monthKey);setFocus(f?f.title:'');}).catch(e=>{setRows([]);showToast&&showToast('Could not load the portal board: '+(e?.message||'try again'));});},[client.id]);
  useEffect(()=>{load();},[load]);
  if(window.amsUseLive)window.amsUseLive(['portal_items'],()=>{rpcCall('portal_board_list',{p_client_id:client.id}).then(r=>{if(Array.isArray(r))setRows(r);}).catch(()=>{});});
  const run=async(fn,okMsg)=>{if(busy)return false;setBusy(true);try{const r=await fn();if(Array.isArray(r))setRows(r);onChanged&&onChanged();okMsg&&showToast&&showToast(okMsg);return true;}catch(e){showToast&&showToast(e?.message||'Could not save. Try again.');return false;}finally{setBusy(false);}};
  const save=(kind,title,extra,okMsg)=>run(()=>rpcCall('portal_item_save',{p_client_id:client.id,p_kind:kind,p_title:title,p_note:extra.note||null,p_date:extra.date||null,p_link:extra.link||null}),okMsg);
  const setItem=(id,action,okMsg)=>run(()=>rpcCall('portal_item_set',{p_id:id,p_action:action}),okMsg);
  const all=rows||[];
  const asks=all.filter(i=>i.kind==='ask');
  const dates=all.filter(i=>(i.kind==='date'||i.kind==='event')&&i.on_date).sort((a,b)=>String(a.on_date).localeCompare(String(b.on_date)));
  const ress=all.filter(i=>i.kind==='resource');
  const ideas=all.filter(i=>i.kind==='idea').sort((x,y)=>String(y.created_at).localeCompare(String(x.created_at)));
  const fmtD=d=>{try{const[y,m,dd]=String(d).slice(0,10).split('-').map(Number);return new Date(y,m-1,dd).toLocaleDateString('en-IN',{day:'numeric',month:'short'});}catch(_){return d;}};
  const inp={width:'100%',boxSizing:'border-box',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 9px',fontSize:13,fontFamily:'inherit',background:'#fff',color:'#1A1A1A'};
  const btn={background:'#ff00ee',color:'#fff',border:0,borderRadius:8,padding:'7px 12px',fontSize:12,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'};
  const mini={background:'transparent',border:'1px solid var(--bd)',borderRadius:6,padding:'3px 8px',fontSize:11,cursor:'pointer',color:'#1A1A1A'};
  const head={fontSize:12,fontWeight:700,letterSpacing:'.04em',textTransform:'uppercase',color:'#A8009C',margin:'16px 0 6px'};
  const row={display:'flex',alignItems:'flex-start',gap:8,padding:'7px 0',borderBottom:'1px solid var(--bd)',fontSize:12.5};
  return h`<div style=${{width:'min(380px,94vw)',maxHeight:'min(820px,86vh)',overflowY:'auto',background:'#fff',color:'#1A1A1A',borderRadius:16,padding:'14px 16px',boxShadow:'0 20px 60px rgba(0,0,0,.35)'}}>
    <div style=${{fontSize:15,fontWeight:700}}>What goes on this portal</div>
    <div style=${{fontSize:12,color:'#5E5C58',marginTop:2}}>Everything here shows on the client's phone straight away.</div>
    ${rows===null&&h`<div style=${{padding:'20px 0',fontSize:13,color:'#8E8C87'}}>Loading…</div>`}

    <div style=${head}>Ask the client for something</div>
    <input style=${inp} placeholder="What do you need? e.g. Send 5 photos of the new rooms" value=${ask.title} maxlength="200" onInput=${e=>setAsk({...ask,title:e.target.value})}/>
    <input style=${{...inp,marginTop:6}} placeholder="Details (optional)" value=${ask.note} onInput=${e=>setAsk({...ask,note:e.target.value})}/>
    <div style=${{display:'flex',gap:6,marginTop:6,alignItems:'center'}}>
      <input style=${{...inp,flex:1}} type="date" title="Needed by" value=${ask.date} onInput=${e=>setAsk({...ask,date:e.target.value})}/>
      <button style=${btn} disabled=${busy||!ask.title.trim()} onClick=${async()=>{if(await save('ask',ask.title,{note:ask.note,date:ask.date},'Added. The client gets an alert.'))setAsk({title:'',note:'',date:''});}}>Ask</button>
    </div>
    ${asks.map(a=>h`<div key=${a.id} style=${row}>
      <div style=${{flex:1,minWidth:0}}>
        <div style=${{fontWeight:600}}>${a.title}${a.on_date?' · by '+fmtD(a.on_date):''}</div>
        ${a.note&&h`<div style=${{color:'#5E5C58'}}>${a.note}</div>`}
        ${(a.answer||(Array.isArray(a.files)&&a.files.length>0))?h`<div style=${{marginTop:3,background:'#DCFCE7',borderRadius:6,padding:'5px 7px',overflowWrap:'anywhere'}}><b>${a.answered_by||'Client'}:</b> ${a.answer||''}
          ${Array.isArray(a.files)&&a.files.map((u,i)=>h`<div key=${i}><a href=${u} target="_blank" rel="noopener" style=${{color:'#A8009C',fontWeight:600}}><i class="ti ti-paperclip"></i>${' File '+(i+1)}</a></div>`)}</div>`:h`<div style=${{color:a.status==='done'?'#15803D':'#B45309',marginTop:2}}>${a.status==='done'?'Closed':'Waiting for the client'}</div>`}
      </div>
      ${a.status!=='done'&&h`<button style=${mini} disabled=${busy} onClick=${()=>setItem(a.id,'done','Closed')}>Close</button>`}
      <button style=${mini} disabled=${busy} title="Remove from the portal" onClick=${()=>setItem(a.id,'delete','Removed')}><i class="ti ti-trash"></i></button>
    </div>`)}

    <div style=${head}>${'Focus for '+monthName}</div>
    <div style=${{display:'flex',gap:6}}>
      <input style=${{...inp,flex:1}} placeholder="One line: what this month is about" value=${focus} maxlength="200" onInput=${e=>setFocus(e.target.value)}/>
      <button style=${btn} disabled=${busy||!focus.trim()} onClick=${()=>save('focus',focus,{date:monthKey+'-01'},'Saved')}>Save</button>
    </div>

    <div style=${head}>Key dates (shoot days, festivals, campaigns)</div>
    <div style=${{display:'flex',gap:6}}>
      <input style=${{...inp,flex:'0 0 132px'}} type="date" value=${kd.date} onInput=${e=>setKd({...kd,date:e.target.value})}/>
      <input style=${{...inp,flex:1}} placeholder="e.g. Shoot day" value=${kd.title} maxlength="160" onInput=${e=>setKd({...kd,title:e.target.value})}/>
      <button style=${btn} disabled=${busy||!kd.title.trim()||!kd.date} onClick=${async()=>{if(await save('date',kd.title,{date:kd.date},'Added'))setKd({title:'',date:''});}}>Add</button>
    </div>
    ${dates.map(d=>h`<div key=${d.id} style=${row}>
      <div style=${{flex:'0 0 52px',fontWeight:600}}>${fmtD(d.on_date)}</div>
      <div style=${{flex:1,minWidth:0}}>${d.title}${d.from_client&&h`<span style=${{marginLeft:6,fontSize:10.5,fontWeight:600,color:'#3730A3',background:'#E0E7FF',borderRadius:999,padding:'2px 7px'}}>From the client</span>`}${d.note&&h`<div style=${{color:'#5E5C58'}}>${d.note}</div>`}</div>
      <button style=${mini} disabled=${busy} title="Remove from the portal" onClick=${()=>setItem(d.id,'delete','Removed')}><i class="ti ti-trash"></i></button>
    </div>`)}

    ${ideas.length>0&&h`<div>
      <div style=${head}>Ideas from the client</div>
      ${ideas.map(i=>h`<div key=${i.id} style=${row}>
        <div style=${{flex:1,minWidth:0,overflowWrap:'anywhere'}}>
          <div style=${{fontWeight:600}}>${i.title}</div>
          ${i.link&&h`<a href=${i.link} target="_blank" rel="noopener" style=${{color:'#A8009C'}}>Open the link</a>`}
          <div style=${{color:i.status==='done'?'#15803D':'#5E5C58'}}>${(i.created_by||'Client')+' · '+fmtD(i.created_at)+(i.status==='done'?' · picked up':'')}</div>
        </div>
        ${i.status!=='done'&&h`<button style=${mini} disabled=${busy} title="The client sees: your team has picked this up" onClick=${()=>setItem(i.id,'done','Marked as picked up')}>Picked up</button>`}
        <button style=${mini} disabled=${busy} title="Remove from the portal" onClick=${()=>setItem(i.id,'delete','Removed')}><i class="ti ti-trash"></i></button>
      </div>`)}
    </div>`}

    <div style=${head}>Brand files and links</div>
    <input style=${inp} placeholder="Name, e.g. Brand guide" value=${res.title} maxlength="120" onInput=${e=>setRes({...res,title:e.target.value})}/>
    <div style=${{display:'flex',gap:6,marginTop:6}}>
      <input style=${{...inp,flex:1}} placeholder="https://…" value=${res.link} onInput=${e=>setRes({...res,link:e.target.value})}/>
      <button style=${btn} disabled=${busy||!res.title.trim()||!res.link.trim()} onClick=${async()=>{if(await save('resource',res.title,{link:res.link.trim()},'Added'))setRes({title:'',link:''});}}>Add</button>
    </div>
    ${client.onboarding_drive_folder_url&&h`<div style=${row}><div style=${{flex:1,color:'#5E5C58'}}>Their Google Drive folder is shown by itself.</div></div>`}
    ${ress.map(r=>h`<div key=${r.id} style=${row}>
      <div style=${{flex:1,minWidth:0}}><a href=${r.link} target="_blank" rel="noopener" style=${{color:'#A8009C',fontWeight:600}}>${r.title}</a></div>
      <button style=${mini} disabled=${busy} title="Remove from the portal" onClick=${()=>setItem(r.id,'delete','Removed')}><i class="ti ti-trash"></i></button>
    </div>`)}
  </div>`;
}

// The tab a person had open last (22 Dec 2026): opening any client lands on it again.
// Per device; a tab this client doesn't have falls back to the person's first tab.
const lastTabGet=()=>{try{return localStorage.getItem('ams_client_last_tab')||'';}catch(_){return'';}};
const lastTabSet=(id)=>{try{if(id)localStorage.setItem('ams_client_last_tab',id);}catch(_){}};

function ClientDetail(props){
  return h`<${ClientDetailPage} key=${props.c.id} ...${props}/>`;
}
function ClientDetailPage({c,onBack,onClientUpdate,onClientDelete,currentUser,clients,onSwitch}){
  const[order,setOrder]=useState(tabOrderGet);
  // Opened without a tab in the link → the person's first tab (filled in once TABS is known, below).
  const fromLink=useRef((()=>{const r=parseHash();return r.tab==='clients'&&String(r.clientId)===String(c.id)&&CLIENT_SUBTABS.includes(r.clientTab)?r.clientTab:null;})());
  const touched=useRef(!!fromLink.current);
  // A client opens at once (22 Dec 2026): the link's tab, else the tab used last, else Overview.
  // It used to wait for the background tab checks and showed an empty page meanwhile.
  const[tab,setTabRaw]=useState(()=>fromLink.current||lastTabGet()||'overview');
  // Tabs hidden by the "tabs by service" rule that this person opened anyway (a link, or "More").
  const[revealed,setRevealed]=useState(()=>fromLink.current?[fromLink.current]:[]);
  const setTab=(id)=>{touched.current=true;lastTabSet(id);setRevealed(r=>r.includes(id)?r:[...r,id]);setTabRaw(id);};
  const[portalKey,setPortalKey]=useState(0);   // bumped after a board change so the preview shows it
  const[showPortal,setShowPortal]=useState(false);   // "View as client": the brand's portal in a phone frame
  const[client,setClient]=useState(c);useEffect(()=>{setClient(c);},[c]);
  if(window.amsUseLive)window.amsUseLive(['clients'],()=>{const id=client.id;db('clients',`&id=eq.${id}`).then(r=>{if(r&&r[0])setClient(cur=>cur&&cur.id===id?r[0]:cur);}).catch(()=>{});},{match:p=>[].concat(p.ids||[],p.cids||[]).includes(client.id)}); // live (212)
  // Sync tab → hash
  useEffect(()=>{if(tab)writeHash({tab:'clients',clientId:c.id,clientTab:tab});},[tab,c.id]);
  // Sync hash → tab (back/forward within client)
  const route=useHashRoute();
  useEffect(()=>{
    if(route.tab==='clients'&&String(route.clientId)===String(c.id)){
      const desired=CLIENT_SUBTABS.includes(route.clientTab)?route.clientTab:null;
      if(desired&&desired!==tab)setTab(desired);
    }
  },[route.tab,route.clientId,route.clientTab,c.id]);
  const[toast,setToast]=useState(null);const tk=useRef(0);const showToast=(msg)=>{tk.current++;setToast({msg,k:tk.current});};
  const updateClient=(u)=>{setClient(u);if(onClientUpdate)onClientUpdate(u);};
  const isAdmin=currentUser?.role_level==='admin';
  const canSendOnboarding=isPrivilegedRole(currentUser?.role_level);
  const[showOnboardingModal,setShowOnboardingModal]=useState(false);
  const[showContractModal,setShowContractModal]=useState(false);
  const handleDelete=()=>{if(onClientDelete)onClientDelete(client);};
  // "Client has left" / "Client is back" (admin only, migration 257)
  const[showLeft,setShowLeft]=useState(false);
  const[backBusy,setBackBusy]=useState(false);
  const clientBack=async()=>{
    if(backBusy)return;
    if(!confirm(client.name+' is back?\n\nThe client becomes Active again and the posts that were put on hold go back to their makers.\nAuto-billing stays off: switch it on again in the Billing tab.'))return;
    setBackBusy(true);
    try{const r=await rpcCall('client_mark_back',{p_client_id:client.id});updateClient({...client,status:'active',left_on:null,left_at:null});const k=Number(r&&r.posts_restored)||0;showToast(client.name+' is active again. '+(k?k+' post'+(k===1?'':'s')+' went back to the makers. ':'')+'Auto-billing is still off.');}
    catch(e){console.error('[client-back]',e);showToast('Could not do it: '+(e?.message||e));}
    finally{setBackBusy(false);}
  };
  // ── Option C: header client switcher (preserves current sub-tab across switch) ──
  const[showSwitcher,setShowSwitcher]=useState(false);
  const[switchQ,setSwitchQ]=useState('');
  const switchList=(clients||[]).slice().sort((a,b)=>a.name.localeCompare(b.name))
    .filter(x=>x.name.toLowerCase().includes(switchQ.trim().toLowerCase()));
  const switchTo=(oc)=>{
    if(oc.id!==client.id){writeHash({tab:'clients',clientId:oc.id,clientTab:tab});onSwitch&&onSwitch(oc);}
    setShowSwitcher(false);setSwitchQ('');
  };
  const isProject=client.retainer_type==='project';
  // WhatsApp chats, read only (wa_reader.js, migration 266): admin + manager. Shown as a tab when the client has a linked chat, else under More.
  const waTabOk=!!(window.AMS_WA_READER&&window.AMS_WA_READER.ClientTab)&&['admin','manager'].includes(currentUser?.role_level);
  // Content Calendar comes first, so a client opens on the work (a person's own dragged order still wins).
  const ALL_TABS=[['calendar','Content Calendar'],['overview','Overview'],...(TaskViews?[['tasks','Tasks']]:[]),['brand','Brand Profile'],...(isAdmin?[['billing','Billing']]:[]),...(isProject&&ProjectTab?[['project','Project']]:[]),['scope','Scope'],['sop','Brand SOP'],['reports','Reports'],['seo','SEO'],...(window.AMS_STORIES&&window.AMS_STORIES.StoriesTab?[['stories','Stories']]:[]),...(waTabOk?[['whatsapp','WhatsApp']]:[])];
  // ── Tabs by service (21 Dec 2026 clean-up) ── a client shows only the tabs for what it buys.
  // A tab that already holds data for this client stays. No services saved = unknown, so nothing is hidden.
  const svcList=(client.services||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  const buys=(n)=>svcList.length===0||svcList.includes(n);
  const wantsCal=buys('social media'),wantsSeo=buys('seo')||!!(client.seo_sheet_url||client.seo_monthly_target),wantsRep=buys('social media')||buys('ads')||buys('seo');
  const[tabData,setTabData]=useState(null);   // null = still checking
  useEffect(()=>{
    let on=true;const id=c.id;
    const any=(table,qs)=>db(table,`&client_id=eq.${id}${qs||''}&limit=1`).then(r=>Array.isArray(r)&&r.length>0).catch(()=>true);   // can't tell → show the tab
    Promise.all([
      wantsCal?true:any('content','&or=(type.is.null,type.neq.story)'),
      any('content','&type=eq.story'),
      wantsSeo?true:Promise.all([any('client_keywords'),any('seo_reports')]).then(a=>a[0]||a[1]),
      wantsRep?true:any('monthly_reports'),
      waTabOk&&window.AMS_WA_READER.clientHasChats?window.AMS_WA_READER.clientHasChats(id):false,   // one cached call for all clients
    ]).then(([calendar,stories,seo,reports,whatsapp])=>{if(on)setTabData({calendar,stories,seo,reports,whatsapp});})
      .catch(e=>{console.warn('[client] tab check failed',e);if(on)setTabData({calendar:true,stories:false,seo:true,reports:true,whatsapp:false});});   // a failed check must not leave the page without a tab (blank client, 22 Dec 2026)
    return()=>{on=false;};
  },[c.id,wantsCal,wantsSeo,wantsRep]);
  const tabOn=(id)=>revealed.includes(id)||(id==='calendar'?(wantsCal||!!(tabData&&tabData.calendar))
    :id==='stories'?!!(tabData&&tabData.stories)
    :id==='whatsapp'?!!(tabData&&tabData.whatsapp)
    :id==='seo'?(wantsSeo||!!(tabData&&tabData.seo))
    :id==='reports'?(wantsRep||!!(tabData&&tabData.reports)):true);
  const TABS=sortTabs(ALL_TABS,order).filter(t=>tabOn(t[0]));
  const MORE_TABS=isPrivilegedRole(currentUser?.role_level)?ALL_TABS.filter(t=>!tabOn(t[0])):[];
  const firstTab=TABS[0][0];
  // No tab yet (opened from the list): the first tab. The saved order arrives from the server once per
  // session; it may move the first tab only while the person hasn't picked one.
  // A client without social media waits for the data check, so it doesn't open on Overview and then grow a calendar tab.
  const tabsReady=wantsCal||!!tabData;
  // Last opened tab first; the person's first tab when this client doesn't have it.
  useEffect(()=>{if(!tabsReady)return;if(!tab||!TABS.some(t=>t[0]===tab))setTabRaw(TABS.some(t=>t[0]==='overview')?'overview':firstTab);},[tab,firstTab,tabsReady]);
  useEffect(()=>{let on=true;tabOrderLoad().then(v=>{if(!on||!v)return;setOrder(v);});return()=>{on=false;};},[]);
  const[drag,setDrag]=useState(null);const[over,setOver]=useState(null);
  // Moves among the tabs on show; tabs hidden for this client keep their place in the saved order.
  const moveTab=(id,to)=>{const vis=TABS.map(t=>t[0]);const from=vis.indexOf(id);if(from<0||to<0||to>=vis.length||from===to)return;const target=vis[to];const ids=sortTabs(ALL_TABS,order).map(t=>t[0]).filter(x=>x!==id);const at=ids.indexOf(target);if(at<0)return;ids.splice(from<to?at+1:at,0,id);setOrder(ids);tabOrderSave(ids);};
  const tabKey=(e,id,i)=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();setTab(id);return;}
    if(e.altKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();moveTab(id,i+(e.key==='ArrowLeft'?-1:1));
      setTimeout(()=>{const el=document.querySelector('.dtabs [data-tab="'+id+'"]');if(el)el.focus();},0);}
  };
  return h`<div>
    <div class="cli-hd" style=${{display:'flex',alignItems:'center',gap:14,paddingBottom:24,borderBottom:'1px solid var(--bd)',marginBottom:4}}>
      <button class="bb" onClick=${onBack}><i class="ti ti-arrow-left"></i></button>
      <${Av} i=${client.initials||(client.name.slice(0,2).toUpperCase())} c=${client.brand_color_primary||client.color} s=${50}/>
      <div class="cli-hd-info" style=${{flex:1,minWidth:0}}>
        <div class="cli-switch">
          <div class="cli-switch-name" style=${{fontFamily:"'Fraunces','Inter',serif",fontSize:28,fontWeight:500,color:'var(--t1)',letterSpacing:'-.01em',lineHeight:1.15,fontVariationSettings:'"opsz" 96'}}>${client.name}</div>
          ${(clients||[]).length>1&&h`<button class=${'cli-switch-btn'+(showSwitcher?' on':'')} onClick=${()=>setShowSwitcher(s=>!s)} title="Switch client" aria-label="Switch client"><i class="ti ti-selector"></i></button>`}
          ${showSwitcher&&h`<div class="cli-switch-backdrop" onClick=${()=>{setShowSwitcher(false);setSwitchQ('');}}></div>`}
          ${showSwitcher&&h`<div class="cli-switch-menu">
            <div class="cli-switch-search-wrap"><i class="ti ti-search"></i><input class="cli-switch-search" placeholder="Switch to client…" value=${switchQ} onInput=${e=>setSwitchQ(e.target.value)} autoFocus/></div>
            <div class="cli-switch-list">
              ${switchList.length===0&&h`<div class="cli-switch-empty">No clients found</div>`}
              ${switchList.map(oc=>h`<div key=${oc.id} class=${'cli-switch-item'+(oc.id===client.id?' on':'')} onClick=${()=>switchTo(oc)}>
                <${Av} i=${oc.initials||oc.name.slice(0,2).toUpperCase()} c=${oc.brand_color_primary||oc.color||'#999'} s=${24} round=${true}/>
                <span class="cli-switch-item-nm">${oc.name}</span>
                ${oc.id===client.id&&h`<i class="ti ti-check"></i>`}
              </div>`)}
            </div>
          </div>`}
        </div>
        <div style=${{fontSize:15,color:'var(--t2)',marginTop:3}}>
          ${client.industry}${client.instagram_handle&&h`<span> · <a href=${'https://instagram.com/'+client.instagram_handle.replace('@','')} target="_blank" style=${{color:'var(--blue)',textDecoration:'none'}}>${client.instagram_handle}</a></span>`}
        </div>
      </div>
      <div class="cli-hd-actions" style=${{display:'flex',alignItems:'center',gap:8}}>
        ${(client.brand_color_primary||client.brand_color_secondary)&&h`<div style=${{display:'flex',gap:5}}>${[client.brand_color_primary,client.brand_color_secondary,client.brand_color_accent].filter(Boolean).map((col,i)=>h`<div key=${i} style=${{width:20,height:20,borderRadius:'50%',background:col,border:'2px solid var(--surface)',boxShadow:'0 1px 3px rgba(0,0,0,.15)'}}></div>`)}</div>`}
        <${CPill} status=${client.status}/>
        ${canSendOnboarding&&!['form_filled','contract_sent','contract_signed','onboarded'].includes(client.onboarding_status)&&h`<button onClick=${()=>setShowOnboardingModal(true)} title=${client.onboarding_status==='not_started'||!client.onboarding_status?'Send onboarding form':'Resend onboarding form'} style=${{background:'transparent',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'var(--t1)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-send" style=${{fontSize:13,color:client.brand_color_primary||'#ff00ee'}}></i>${client.onboarding_status==='not_started'||!client.onboarding_status?'Send onboarding':'Resend onboarding'}</button>`}
        ${canSendOnboarding&&['form_filled','contract_sent'].includes(client.onboarding_status)&&h`<button onClick=${()=>setShowContractModal(true)} title=${client.onboarding_status==='form_filled'?'Send retainer contract for e-signature':'Resend contract — fires a fresh Documenso instance'} style=${{background:'transparent',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'var(--t1)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-signature" style=${{fontSize:13,color:client.brand_color_primary||'#ff00ee'}}></i>${client.onboarding_status==='form_filled'?'Send contract':'Resend contract'}</button>`}
        ${canSendOnboarding&&h`<${OBPill} status=${client.onboarding_status||'not_started'}/>`}
        ${canSendOnboarding&&h`<button onClick=${()=>setShowPortal(true)} title="See this brand's portal exactly as the client sees it. Nothing you tap there is saved." style=${{background:'transparent',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'var(--t1)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-device-mobile" style=${{fontSize:13,color:'#A8009C'}}></i>View as client</button>`}
        ${isAdmin&&!client.left_on&&h`<button onClick=${()=>setShowLeft(true)} title="The client has stopped working with us: stop billing, reminders and future posts in one press" style=${{background:'transparent',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'var(--t1)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-door-exit" style=${{fontSize:13,color:'#A8009C'}}></i>Client has left</button>`}
        ${isAdmin&&client.left_on&&h`<button onClick=${clientBack} disabled=${backBusy} title=${'Left on '+fmt(client.left_on)+'. Press if the client has come back.'} style=${{background:'transparent',border:'1px solid var(--bd)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'var(--t1)',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-door-enter" style=${{fontSize:13,color:'#15803D'}}></i>${backBusy?'Working…':'Client is back'}</button>`}
        ${isAdmin&&onClientDelete&&h`<button onClick=${handleDelete} title="Move to Trash" style=${{background:'transparent',border:'1px solid rgba(220,38,38,.3)',borderRadius:8,padding:'7px 12px',fontSize:12,color:'#DC2626',cursor:'pointer',display:'inline-flex',alignItems:'center',gap:6}}><i class="ti ti-trash" style=${{fontSize:13}}></i>Delete</button>`}
      </div>
    </div>
    ${canSendOnboarding&&client.onboarding_status&&client.onboarding_status!=='not_started'&&h`<${OBStageTracker} status=${client.onboarding_status} brand=${client.brand_color_primary||'#ff00ee'}/>`}
    <div class="dtabs" role="tablist" aria-label="Client sections (drag to reorder; Alt+arrow keys move a tab; the first tab opens first)">${TABS.map(([id,lb],i)=>h`<div key=${id} data-tab=${id} role="tab" tabIndex=${0} aria-selected=${tab===id}
      class=${'dtab'+(tab===id?' on':'')+(drag===id?' drag':'')+(over===id&&drag&&drag!==id?' dropat':'')}
      title=${i===0?'Opens first. Drag tabs to change the order (same on every client)':'Drag to change the order (same on every client)'}
      draggable=${true}
      onDragStart=${e=>{setDrag(id);try{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',id);}catch(_){}}}
      onDragOver=${e=>{if(!drag)return;e.preventDefault();if(over!==id)setOver(id);}}
      onDrop=${e=>{e.preventDefault();if(drag)moveTab(drag,i);setDrag(null);setOver(null);}}
      onDragEnd=${()=>{setDrag(null);setOver(null);}}
      onKeyDown=${e=>tabKey(e,id,i)}
      onClick=${()=>setTab(id)}>${lb}</div>`)}${MORE_TABS.length>0&&h`<select class="fi fi-select" aria-label="More tabs for this client" title="Tabs hidden because this client does not buy that service" value="" onChange=${e=>{if(e.target.value)setTab(e.target.value);}} style=${{width:'auto',height:30,padding:'0 26px 0 10px',fontSize:12,marginLeft:8,alignSelf:'center',flex:'0 0 auto'}}><option value="">More</option>${MORE_TABS.map(([id,lb])=>h`<option key=${id} value=${id}>${lb}</option>`)}</select>`}</div>
    ${tab==='overview'&&h`<${OverviewTab} c=${client} onUpdate=${updateClient} showToast=${showToast} currentUser=${currentUser} onGoTab=${setTab}/>`}
    ${tab==='brand'&&h`<${BrandTab} c=${client} onUpdate=${updateClient} showToast=${showToast} currentUser=${currentUser}/>`}
    ${tab==='billing'&&h`<${BillingTab} c=${client} onUpdate=${updateClient} showToast=${showToast} isAdmin=${isAdmin}/>`}
    ${tab==='project'&&ProjectTab&&h`<${ProjectTab} c=${client} onUpdate=${updateClient} showToast=${showToast} currentUser=${currentUser}/>`}
    ${tab==='scope'&&h`<${ScopeTab} c=${client} currentUser=${currentUser} showToast=${showToast}/>`}
    ${tab==='sop'&&h`<${ClientSopDocsTab} c=${client} onUpdate=${updateClient} showToast=${showToast} currentUser=${currentUser}/>`}
    ${tab==='reports'&&h`<${ReportsTab} client=${client} showToast=${showToast}/>`}
    ${tab==='seo'&&h`<${ClientSEOTab} c=${client} onUpdate=${updateClient} showToast=${showToast}/>`}
    ${tab==='calendar'&&h`<${ClientContentTab} client=${client} currentUser=${currentUser} showToast=${showToast}/>`}
    ${tab==='stories'&&window.AMS_STORIES&&window.AMS_STORIES.StoriesTab&&h`<${window.AMS_STORIES.StoriesTab} key=${client.id} client=${client}/>`}
    ${tab==='whatsapp'&&waTabOk&&h`<${window.AMS_WA_READER.ClientTab} key=${client.id} client=${client} currentUser=${currentUser} showToast=${showToast}/>`}
    ${tab==='tasks'&&TaskViews&&h`<div style=${{marginTop:12}}><${TaskViews} key=${client.id} scope=${{type:'client',clientId:client.id,title:client.name}} currentUser=${currentUser} showToast=${showToast}/></div>`}
    ${showOnboardingModal&&h`<${SendOnboardingModal} c=${client} currentUser=${currentUser} onClose=${()=>setShowOnboardingModal(false)} onSent=${updateClient} showToast=${showToast}/>`}
    ${!tab&&h`<div style=${{padding:'40px 0',textAlign:'center',color:'var(--t3)',fontSize:13}}><i class="ti ti-loader-2 spinner" style=${{marginRight:6}}></i>Opening ${client.name}…</div>`}
    ${showPortal&&h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)setShowPortal(false);}}>
      <div role="dialog" aria-modal="true" aria-label=${'Client portal of '+client.name} style=${{display:'flex',flexDirection:'column',gap:10,alignItems:'center',maxHeight:'96vh'}}>
        <div style=${{display:'flex',alignItems:'center',gap:10,color:'#fff',fontSize:13,background:'#1A1714',borderRadius:10,padding:'6px 8px 6px 14px',maxWidth:'94vw'}}>
          <span><b style=${{fontWeight:600}}>${client.name}</b>${' · what the client sees on their phone'}</span>
          <button onClick=${()=>setShowPortal(false)} aria-label="Close" style=${{background:'rgba(255,255,255,.16)',border:0,borderRadius:8,width:30,height:30,color:'#fff',cursor:'pointer',display:'inline-flex',alignItems:'center',justifyContent:'center'}}><i class="ti ti-x" style=${{fontSize:16}}></i></button>
        </div>
        <div style=${{display:'flex',gap:18,alignItems:'flex-start',justifyContent:'center',flexWrap:'wrap',overflowY:'auto',maxHeight:'88vh'}}>
          <iframe key=${portalKey} title=${'Client portal of '+client.name} src=${window.location.pathname+'?portal_preview='+encodeURIComponent(client.id)}
            style=${{width:'min(400px,94vw)',height:'min(820px,86vh)',border:'8px solid #1A1714',borderRadius:28,background:'#fff',boxShadow:'0 20px 60px rgba(0,0,0,.35)'}}></iframe>
          <${PortalBoardPanel} client=${client} showToast=${showToast} onChanged=${()=>setPortalKey(k=>k+1)}/>
        </div>
      </div>
    </div>`}
    ${showLeft&&h`<${ClientLeftModal} c=${client} onClose=${()=>setShowLeft(false)} onDone=${updateClient} showToast=${showToast}/>`}
    ${showContractModal&&h`<${SendContractModal} c=${client} currentUser=${currentUser} onClose=${()=>setShowContractModal(false)} onSent=${updateClient} showToast=${showToast}/>`}
    ${toast&&h`<${Toast} key=${toast.k} msg=${toast.msg}/>`}
  </div>`;
}

    // ── AddClientModal ──
// Short form (21 Dec 2026 clean-up, R15): name, services and manager only. Contact details, brand,
// deliverables and billing are filled on the client page / onboarding, where they already live.
// The same client_create call with the same starting values as before, so a new client is set up
// exactly as it was (lists, colours, posting days). "Convert lead" details still ride along unseen.
function AddClientModal({onClose,onAdd,showToast,prefill}){
  const[saving,setSaving]=useState(false);
  // prefill (e.g. "Convert lead to client") only fills known, non-empty string/number fields.
  const cleanPrefill=()=>{const out={};if(prefill&&typeof prefill==='object'){for(const k of ['name','industry','contact_name','contact_email','contact_phone','website','instagram_handle','brand_brief']){const v=prefill[k];if(v!=null&&String(v).trim()!=='')out[k]=typeof v==='string'?v.trim():v;}if(!out.brand_brief&&prefill.notes)out.brand_brief=String(prefill.notes).trim();}return out;};
  const[form,setForm]=useState(()=>({status:'active',retainer_type:'retainer',payment_status:'active',payment_terms:'monthly',invoice_day:1,brand_color_primary:'#1A1A1A',brand_color_secondary:'#787774',monthly_reels:0,monthly_creatives:0,monthly_carousels:0,monthly_extra:0,posting_days:'Mon,Tue,Wed,Thu,Fri,Sat',...cleanPrefill()}));
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const teamNames=useTeamNames();
  const autoIni=(name)=>{if(!name)return'';const words=name.trim().split(/\s+/).filter(Boolean);return words.length>=2?words[0][0].toUpperCase()+words[words.length-1][0].toUpperCase():name.trim().slice(0,2).toUpperCase();};
  const picked=(form.services||'').split(',').map(s=>s.trim()).filter(Boolean);
  const submit=async()=>{if(saving)return;if(!form.name?.trim()){showToast('Name required');return;}setSaving(true);try{const payload={...form,name:form.name.trim(),initials:autoIni(form.name),color:form.brand_color_primary||'#1A1A1A'};const rows=await rpcCall('client_create',{p_data:payload});onAdd(rows[0]);showToast(`${payload.name} added ✓`);onClose();}catch(e){console.error('Add client failed',e);const m=String(e.message||e.code||'');showToast(m.includes('plan.limit_clients')?'⚠️ Client limit reached for your plan. Upgrade from the Subscription tab to add more clients.':`Failed: ${e.message||e}`);}finally{setSaving(false);}};
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose()}}>
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Add new client">
      <div class="modal-head"><div><div style=${{fontSize:16,fontWeight:600}}>Add new client</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Just the basics. The rest is filled on the client page.</div></div><button class="icon-btn" onClick=${onClose} aria-label="Close"><i class="ti ti-x"></i></button></div>
      <div class="modal-body">
        <div class="fi-group"><div class="fi-lbl">Brand name *</div><input class="fi" type="text" autoFocus placeholder="e.g. Blu Walker, Krishna Tea..." value=${form.name||''} onInput=${e=>set('name',e.target.value)} onKeyDown=${e=>{if(e.key==='Enter')submit();}}/></div>
        <div class="fi-group"><div class="fi-lbl">Services</div><div style=${{display:'flex',gap:6,flexWrap:'wrap',marginTop:4}}>${SERVICES.map(sv=>{const on=picked.includes(sv);return h`<button key=${sv} type="button" aria-pressed=${on} class=${'fb'+(on?' on':'')} style=${{fontSize:12}} onClick=${()=>set('services',on?picked.filter(s=>s!==sv).join(','):[...picked,sv].join(','))}>${sv}</button>`;})}</div><div style=${{fontSize:11.5,color:'var(--t3)',marginTop:6}}>The client page shows only the tabs for these services.</div></div>
        <div class="fi-group"><div class="fi-lbl">Account manager</div><select class="fi fi-select" value=${form.manager||''} onChange=${e=>set('manager',e.target.value)}><option value="">Assign manager...</option>${teamNames.map(n=>h`<option key=${n} value=${n}>${n}</option>`)}</select></div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose}>Cancel</button>
        <button class="btn-pri" onClick=${submit} disabled=${saving||!form.name?.trim()}>${saving?h`<i class="ti ti-loader-2 spinner"></i> Creating...`:'Create client'}</button>
      </div>
    </div>
  </div>`;
}

    // ── CCard ──
function CCard({c,onClick,openTasks=0,nextPost,oosCount=0}){
  const total=(c.monthly_reels||0)+(c.monthly_creatives||0)+(c.monthly_carousels||0)+(c.monthly_extra||0);
  const col=c.brand_color_primary||c.color||'#4F46E5';
  // Show onboarding pill when active (form_sent / contract_sent / etc.) so
  // admin sees pipeline state at a glance. For fresh clients created in the
  // last 14 days but never onboarded, show a soft "Send onboarding →" prompt
  // so they don't slip through the cracks. Older "not_started" clients are
  // assumed legacy and stay quiet.
  const showOBPill=c.onboarding_status&&!['not_started','onboarded'].includes(c.onboarding_status);
  const isFreshNotOnboarded=(!c.onboarding_status||c.onboarding_status==='not_started')&&c.created_at&&((Date.now()-new Date(c.created_at).getTime())<14*86400000);
  return h`<div class="card" onClick=${()=>onClick(c)}>
    <div class="ct">
      <div class="ci">
        <${Av} i=${c.initials||(c.name.slice(0,2).toUpperCase())} c=${col} s=${44}/>
        <div style=${{display:'flex',flexDirection:'column',gap:3}}>
          <div style=${{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}><div class="cn">${c.name}</div>${oosCount>0&&h`<span class="oos-pill" title=${oosCount+' out-of-scope task'+(oosCount>1?'s':'')+' this month'}><i class="ti ti-alert-octagon" style=${{fontSize:10}}></i>${oosCount} OOS</span>`}</div>
          <div class="cind">${c.industry||'—'}</div>
        </div>
      </div>
      <div style=${{display:'flex',alignItems:'center',gap:5,flexShrink:0}}>
        ${showOBPill&&h`<${OBPill} status=${c.onboarding_status}/>`}
        ${isFreshNotOnboarded&&h`<span class="pill" style=${{background:'rgba(255,0,238,.08)',color:'#ff00ee',fontSize:10,fontWeight:600,letterSpacing:'.02em',border:'1px dashed rgba(255,0,238,.35)'}} title="This client was created recently but hasn't been onboarded yet — open them to send the onboarding wizard."><i class="ti ti-send" style=${{fontSize:10,marginRight:3}}></i>Send onboarding</span>`}
        <${CPill} status=${c.status}/>
      </div>
    </div>
    <div class="cstats">
      <div class="cstat"><i class="ti ti-clipboard-list"></i><span><strong>${openTasks}</strong> open</span></div>
      ${nextPost?h`<div class="cstat"><i class="ti ti-calendar-event"></i><span>Next <strong>${fmtS(nextPost)}</strong></span></div>`:h`<div class="cstat"><i class="ti ti-calendar-off" style=${{color:'var(--t3)'}}></i><span style=${{color:'var(--t3)'}}>No upcoming</span></div>`}
    </div>
    <div class="cf"><span>${c.manager||'—'}</span><span>${total>0?total+' posts/mo':c.retainer_type}</span></div>
  </div>`;
}

    // ── ScopeReportModal ──
function ScopeReportModal({clients,onClose}){
  const cur=currentScopePeriod();
  const[month,setMonth]=useState(cur.month);
  const[year,setYear]=useState(cur.year);
  const[rows,setRows]=useState([]); // [{client, inScope, oos, flagged, notes, instanceId}]
  const[loading,setLoading]=useState(true);
  const[saving,setSaving]=useState(false);
  const start=`${year}-${String(month).padStart(2,'0')}-01`;
  const last=new Date(year,month,0).getDate();
  const end=`${year}-${String(month).padStart(2,'0')}-${String(last).padStart(2,'0')}`;

  useEffect(()=>{
    setLoading(true);
    Promise.all([
      db('content',`&post_date=gte.${start}&post_date=lte.${end}&select=id,client_id,is_out_of_scope,scope_line_item_id`).catch(()=>[]),
      db('monthly_scope_instances',`&month=eq.${month}&year=eq.${year}`).catch(()=>[]),
    ]).then(([posts,instances])=>{
      const byClient={};
      (posts||[]).forEach(p=>{
        if(!p.client_id)return;
        if(!byClient[p.client_id])byClient[p.client_id]={inScope:0,oos:0};
        if(p.is_out_of_scope)byClient[p.client_id].oos++;
        else if(p.scope_line_item_id)byClient[p.client_id].inScope++;
      });
      const instById={};(instances||[]).forEach(i=>{instById[i.client_id]=i;});
      const out=clients.map(c=>({
        client:c,
        inScope:byClient[c.id]?.inScope||0,
        oos:byClient[c.id]?.oos||0,
        flagged:!!instById[c.id]?.billing_flagged,
        notes:instById[c.id]?.billing_notes||'',
        instanceId:instById[c.id]?.id||null,
      }));
      setRows(out);
    }).finally(()=>setLoading(false));
  },[month,year,clients.length]);

  const setFlag=async(row,flag)=>{
    setSaving(true);
    setRows(rs=>rs.map(r=>r.client.id===row.client.id?{...r,flagged:flag}:r));
    try{
      if(row.instanceId){
        await dbPatch('monthly_scope_instances',row.instanceId,{billing_flagged:flag});
      }else{
        const ins=await dbInsert('monthly_scope_instances',[{client_id:row.client.id,month,year,line_items:[],billing_flagged:flag}]);
        setRows(rs=>rs.map(r=>r.client.id===row.client.id?{...r,instanceId:ins[0]?.id}:r));
      }
    }catch(e){console.warn('[scope-report] flag failed',e);}
    finally{setSaving(false);}
  };
  const setNotes=async(row,notes)=>{
    setRows(rs=>rs.map(r=>r.client.id===row.client.id?{...r,notes}:r));
    try{
      if(row.instanceId)await dbPatch('monthly_scope_instances',row.instanceId,{billing_notes:notes});
      else{const ins=await dbInsert('monthly_scope_instances',[{client_id:row.client.id,month,year,line_items:[],billing_notes:notes}]);setRows(rs=>rs.map(r=>r.client.id===row.client.id?{...r,instanceId:ins[0]?.id}:r));}
    }catch(e){console.warn('[scope-report] notes failed',e);}
  };

  const exportCSV=()=>{
    const esc=(s)=>{const v=String(s??'');return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
    const header=['Client','In-scope tasks','Out-of-scope tasks','Flagged for billing','Notes'];
    const lines=[header.join(',')];
    rows.forEach(r=>lines.push([r.client.name,r.inScope,r.oos,r.flagged?'yes':'no',r.notes].map(esc).join(',')));
    const blob=new Blob([lines.join('\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=`scope-report-${year}-${String(month).padStart(2,'0')}.csv`;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  };
  const printPDF=()=>{
    const periodLabel=scopePeriodLabel(month,year);
    const rowsHtml=rows.map(r=>`<tr><td>${r.client.name}</td><td style="text-align:center">${r.inScope}</td><td style="text-align:center;${r.oos>0?'color:#B45309;font-weight:600':''}">${r.oos}</td><td style="text-align:center">${r.flagged?'⚑ Flagged':'—'}</td><td style="font-size:11px;color:#787774">${(r.notes||'').replace(/</g,'&lt;')}</td></tr>`).join('');
    const html=`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Scope Report — ${periodLabel}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:32px;color:#1A1A1A}h1{font-size:20px;margin:0 0 4px}p.sub{color:#787774;margin:0 0 22px;font-size:13px}table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;background:#F7F6F3;padding:10px 12px;font-weight:600;color:#1A1A1A;font-size:11px;text-transform:uppercase;letter-spacing:.04em}td{padding:10px 12px;border-top:1px solid #E8E8E5}@media print{@page{size:A4 landscape;margin:14mm}}</style></head><body><h1>Scope Report — ${periodLabel}</h1><p class="sub">Advance Media Solution · Generated ${new Date().toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}</p><table><thead><tr><th>Client</th><th style="text-align:center">In-scope</th><th style="text-align:center">Out of scope</th><th style="text-align:center">Billing flag</th><th>Notes</th></tr></thead><tbody>${rowsHtml}</tbody></table><script>window.onload=()=>window.print();<\/script></body></html>`;
    const win=window.open('','_blank');win.document.write(html);win.document.close();
  };

  const totalOos=rows.reduce((a,r)=>a+r.oos,0);
  const flaggedCount=rows.filter(r=>r.flagged).length;
  const years=[year-1,year,year+1];

  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose()}}>
    <div class="modal-box" style=${{maxWidth:980}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600,display:'flex',alignItems:'center',gap:8}}><i class="ti ti-file-analytics" style=${{color:'#B45309',fontSize:18}}></i>Scope Report</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${scopePeriodLabel(month,year)} · ${rows.length} clients · ${totalOos} OOS task${totalOos===1?'':'s'} · ${flaggedCount} flagged</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div style=${{display:'flex',gap:8,alignItems:'center',marginBottom:14,flexWrap:'wrap'}}>
          <select class="fi fi-select" value=${month} onChange=${e=>setMonth(parseInt(e.target.value))} style=${{minWidth:140,fontSize:13}}>${MONTHS.map((m,i)=>h`<option key=${i} value=${i+1}>${m}</option>`)}</select>
          <select class="fi fi-select" value=${year} onChange=${e=>setYear(parseInt(e.target.value))} style=${{minWidth:90,fontSize:13}}>${years.map(y=>h`<option key=${y} value=${y}>${y}</option>`)}</select>
          <div style=${{flex:1}}></div>
          <button class="btn-sec" onClick=${exportCSV} style=${{padding:'8px 14px',fontSize:13}}><i class="ti ti-file-spreadsheet"></i>Export CSV</button>
          <button class="btn-sec" onClick=${printPDF} style=${{padding:'8px 14px',fontSize:13}}><i class="ti ti-printer"></i>Print / PDF</button>
        </div>
        ${loading?h`<div style=${{display:'flex',flexDirection:'column',gap:8}}>${[...Array(5)].map((_,i)=>h`<${Skel} key=${i} h=${44}/>`)}</div>`:h`<div class="ltbl-wrap"><table class="ltbl">
          <thead><tr><th>Client</th><th style=${{textAlign:'center',width:90}}>In-scope</th><th style=${{textAlign:'center',width:110}}>Out of scope</th><th style=${{textAlign:'center',width:110}}>Bill flag</th><th>Notes</th></tr></thead>
          <tbody>
            ${rows.map(r=>h`<tr key=${r.client.id} style=${{background:r.flagged?'rgba(251,191,36,.08)':r.oos>0?'rgba(245,158,11,.05)':''}}>
              <td><div style=${{display:'flex',alignItems:'center',gap:8}}><${Av} i=${r.client.initials||r.client.name.slice(0,2)} c=${r.client.brand_color_primary||r.client.color||'#FF00EE'} s=${28}/><span style=${{fontWeight:500}}>${r.client.name}</span></div></td>
              <td style=${{textAlign:'center'}}>${r.inScope}</td>
              <td style=${{textAlign:'center'}}>${r.oos>0?h`<span class="oos-pill">${r.oos}</span>`:h`<span style=${{color:'var(--t3)'}}>0</span>`}</td>
              <td style=${{textAlign:'center'}}><label style=${{display:'inline-flex',alignItems:'center',gap:6,cursor:'pointer'}}><input type="checkbox" checked=${r.flagged} disabled=${saving} onChange=${e=>setFlag(r,e.target.checked)}/>${r.flagged?h`<span style=${{fontSize:11,color:'#B45309',fontWeight:600}}>Flagged</span>`:''}</label></td>
              <td><input class="fi" type="text" placeholder="Add billing note…" value=${r.notes} onBlur=${e=>setNotes(r,e.target.value)} onChange=${e=>setRows(rs=>rs.map(x=>x.client.id===r.client.id?{...x,notes:e.target.value}:x))} style=${{fontSize:12,padding:'5px 8px'}}/></td>
            </tr>`)}
          </tbody>
        </table></div>`}
      </div>
      <div class="modal-foot"><button class="btn-sec" onClick=${onClose}>Close</button></div>
    </div>
  </div>`;
}

    // ── ContentPlaybookCard ──
// The playbook now lives in Docs (migration 097). ContentPlaybookDoc renders that doc inline so
// there is ONE editor; the legacy ContentPlaybookModal wrote agency_settings.content_playbook
// directly and would silently overwrite — or be overwritten by — the doc on the next save.
// Falls back to the legacy card+modal only when docs.js isn't loaded.
// Collapsed to a one-line bar by default so it doesn't push the client grid down; open state is remembered.
function ContentPlaybookDoc({currentUser,showToast}){
  const[open,setOpen]=useState(()=>{try{return localStorage.getItem('ams_playbook_open')==='1';}catch(e){return false;}});
  const toggle=()=>setOpen(v=>{const n=!v;try{localStorage.setItem('ams_playbook_open',n?'1':'0');}catch(e){}return n;});
  return h`<div style=${{marginBottom:open?18:12}}>
    <button type="button" onClick=${toggle} aria-expanded=${open}
      style=${{display:'flex',alignItems:'center',gap:8,width:'100%',padding:'7px 12px',fontSize:13,border:'1px solid rgba(255,0,238,.22)',borderRadius:8,background:'rgba(255,0,238,.05)',color:'var(--t2)',cursor:'pointer',textAlign:'left'}}>
      <i class="ti ti-sparkles" style=${{fontSize:15,color:'#ff00ee'}}></i>
      <span style=${{fontWeight:600,color:'var(--t1)'}}>Content Playbook</span>
      <span style=${{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',color:'var(--t3)'}}>House style for every AI calendar</span>
      <span style=${{fontSize:12,color:'var(--t3)',whiteSpace:'nowrap'}}>${open?'Hide':'Open'}</span>
      <i class=${'ti '+(open?'ti-chevron-up':'ti-chevron-down')} style=${{fontSize:14,color:'var(--t3)'}}></i>
    </button>
    ${open&&h`<div style=${{marginTop:8}}><${ClientDocTab} client=${null} kind="playbook" currentUser=${currentUser} showToast=${showToast}/></div>`}
  </div>`;
}

function ContentPlaybookCard({playbook,canEdit,onEdit}){
  const isSet=!!(playbook&&playbook.trim());
  const preview=isSet?playbook.trim().replace(/\s+/g,' ').slice(0,118):'';
  return h`<div onClick=${canEdit?onEdit:null} style=${{display:'flex',alignItems:'center',gap:14,padding:'13px 16px',marginBottom:18,borderRadius:'var(--r)',cursor:canEdit?'pointer':'default',background:'linear-gradient(90deg,rgba(255,0,238,.07),rgba(255,0,238,.015))',border:'1px solid rgba(255,0,238,.26)',boxShadow:'inset 0 1px 0 rgba(255,255,255,.5),0 4px 16px rgba(255,0,238,.07)'}}>
    <div style=${{width:38,height:38,borderRadius:10,flexShrink:0,display:'grid',placeItems:'center',background:'linear-gradient(135deg,#FF00EE,#A8009C)',boxShadow:'0 4px 12px rgba(255,0,238,.35)'}}><i class="ti ti-sparkles" style=${{fontSize:19,color:'#fff'}}></i></div>
    <div style=${{flex:1,minWidth:0}}>
      <div style=${{display:'flex',alignItems:'center',gap:8}}>
        <span style=${{fontSize:14,fontWeight:600,color:'var(--t1)'}}>AMS Content Playbook</span>
        <span style=${{fontSize:9.5,fontWeight:700,letterSpacing:.4,textTransform:'uppercase',padding:'2px 7px',borderRadius:20,background:isSet?'rgba(15,128,61,.12)':'rgba(180,83,9,.12)',color:isSet?'#15803D':'#B45309'}}>${isSet?'Active':'Not set'}</span>
      </div>
      <div style=${{fontSize:12,color:'var(--t2)',marginTop:2,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${isSet?preview+'…':'The house style applied to every AI-generated calendar — voice, hooks, hashtags, cadence. Applies to all clients.'}</div>
    </div>
    ${canEdit&&h`<button class="btn-sec" style=${{flexShrink:0,padding:'7px 14px',height:34,fontSize:13}} onClick=${e=>{e.stopPropagation();onEdit();}}><i class="ti ti-pencil"></i>${isSet?'Edit':'Set up'}</button>`}
  </div>`;
}

    // ── ContentPlaybookModal ──
function ContentPlaybookModal({initial,captionInitial,onClose,onSaved,showToast}){
  const[text,setText]=useState(initial||'');const[capText,setCapText]=useState(captionInitial||'');const[saving,setSaving]=useState(false);
  const save=async()=>{setSaving(true);try{
    await rpcCall('agency_settings_update',{p_patch:{content_playbook:text.trim()||null,caption_prompt_default:capText.trim()||null}});
    logActivity({action:'update',table_name:'agency_settings',record_id:'1',record_label:'Content playbook',changes:{content_playbook:'(updated)',caption_prompt_default:'(updated)'}});
    onSaved(text.trim(),capText.trim());showToast('House style saved ✓');onClose();
  }catch(e){showToast('Save failed: '+(e?.message||'unknown'));}finally{setSaving(false);}};
  const ph='e.g.\nVOICE: warm, confident, never salesy. 2–4 short lines per caption, one emoji max.\nHOOKS: open with a question or a bold claim — never "Check out our…".\nHASHTAGS: 6–8, mix of brand + niche + 1–2 broad. lowercase.\nCADENCE: ≥1 reel/week; rotate pillars across Mon/Wed/Fri.\nDO: India-aware references, festivals, regional moments.\nDON\'T: generic stock phrasing, hashtag stuffing, ALL CAPS.\n\nEXAMPLE POST (reel):\nTitle: …\nHook: …\nCaption: …';
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose()}}>
    <div class="modal-box" style=${{maxWidth:680}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600,display:'flex',alignItems:'center',gap:8}}><i class="ti ti-sparkles" style=${{fontSize:18,color:'#FF00EE',filter:'drop-shadow(0 0 6px rgba(255,0,238,.45))'}}></i>AMS Content Playbook</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>House style for every AI-generated calendar · applies to all clients</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div style=${{fontSize:12,color:'var(--t2)',lineHeight:1.6,marginBottom:12,padding:'10px 12px',background:'rgba(255,0,238,.06)',border:'1px solid rgba(255,0,238,.2)',borderRadius:'var(--r)'}}><i class="ti ti-info-circle" style=${{color:'#A8009C'}}></i> Describe <strong>how AMS builds a month</strong> — caption voice & length, hook style, emoji/hashtag rules, pillar rotation & cadence, note format, hard do's & don'ts. Paste a worked example or two of real posts. Each brand's own voice still comes from its brand brief.</div>
        <textarea class="fi" rows="14" style=${{resize:'vertical',lineHeight:1.6,fontFamily:'inherit'}} placeholder=${ph} value=${text} onInput=${e=>setText(e.target.value)}></textarea>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:6}}>${text.length} characters · takes effect on the next generation</div>

        <div style=${{height:1,background:'var(--bd)',margin:'18px 0 14px'}}></div>
        <div style=${{fontSize:13,fontWeight:600,color:'var(--t1)',display:'flex',alignItems:'center',gap:7,marginBottom:6}}><i class="ti ti-sparkles" style=${{fontSize:15,color:'#A8009C'}}></i>Default caption prompt</div>
        <div style=${{fontSize:12,color:'var(--t2)',lineHeight:1.55,marginBottom:10}}>Used by the per-post <strong>"Generate with AI"</strong> button when a client has no caption prompt of its own. AI reads the post's creative and writes the caption following these rules. A client's own prompt (Brand tab) always wins.</div>
        <textarea class="fi" rows="6" style=${{resize:'vertical',lineHeight:1.6,fontFamily:'inherit'}} placeholder=${'e.g.\n2–4 short lines, warm and confident. One emoji max.\nOpen with a hook tied to what\'s in the image.\nEnd with a soft CTA (no "DM us now!").\nNever generic stock phrasing or ALL CAPS.'} value=${capText} onInput=${e=>setCapText(e.target.value)}></textarea>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:6}}>${capText.length} characters</div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${saving}>${saving?h`<i class="ti ti-loader-2 spinner"></i> Saving...`:h`<i class="ti ti-check"></i> Save house style`}</button>
      </div>
    </div>
  </div>`;
}

    // ── ClientHealthTable ── (A8: one row per active client, worst first; migration 263)
function ClientHealthTable({clients,onClient,search}){
  const[data,setData]=useState(undefined);
  const[sort,setSort]=useState({key:'worst',dir:-1});
  const load=useCallback(()=>{rpcCall('clients_health',{},{silentAuth:true}).then(r=>setData(r&&Array.isArray(r.rows)?r:null)).catch(()=>setData(d=>d||null));},[]);
  useEffect(()=>{load();},[load]);
  if(window.amsUseLive)window.amsUseLive(['content','clients','invoices','tasks'],load,{delay:3000}); // live (212)
  const money=(n)=>'₹'+Math.round(Number(n)||0).toLocaleString('en-IN');
  if(data===undefined)return h`<div style=${{padding:'30px 0',textAlign:'center',color:'var(--t3)',fontSize:13}}><i class="ti ti-loader-2 spinner"></i> Loading client health…</div>`;
  if(data===null)return h`<div class="empty"><i class="ti ti-heart-rate-monitor"></i><div class="empty-t">Client health could not load</div><div class="empty-s">Refresh the page. If it stays like this, tell the admin.</div></div>`;
  const isAdmin=!!data.is_admin;
  // How far the month has run, to tell "behind" from "on track".
  const td=new Date((data.today||todayISO())+'T00:00:00');const dim=new Date(td.getFullYear(),td.getMonth()+1,0).getDate();const frac=td.getDate()/dim;
  const scopeOf=(r)=>{const s=r.scope||{};const tg=Number(s.target)||0,dn=Number(s.done)||0;return{tg,dn,pct:tg>0?dn/tg:null,behind:tg>0?Math.max(0,tg*frac-dn)/tg:0};};
  // Worst first: late posts, then long waits on the client, overdue money, a contract that is ending, delivery behind the month.
  const worst=(r)=>(Number(r.late)||0)*10+(Number(r.waiting_days)||0)*2+(Number(r.waiting)||0)+(Number(r.overdue)>0?15:0)+(r.contract_days!=null?(r.contract_days<0?8:r.contract_days<=30?5:0):0)+scopeOf(r).behind*10;
  const val={worst,name:r=>(r.name||'').toLowerCase(),late:r=>Number(r.late)||0,waiting:r=>(Number(r.waiting_days)||0)*1000+(Number(r.waiting)||0),scope:r=>{const p=scopeOf(r).pct;return p==null?2:p;},unpaid:r=>(Number(r.overdue)||0)*1e6+(Number(r.unpaid)||0),contract:r=>r.contract_days==null?99999:Number(r.contract_days)};
  const q=(search||'').trim().toLowerCase();
  const rows=data.rows.filter(r=>!q||(r.name||'').toLowerCase().includes(q)).slice().sort((a,b)=>{const f=val[sort.key]||worst;const x=f(a),y=f(b);return(x<y?-1:x>y?1:0)*sort.dir||(a.name||'').localeCompare(b.name||'');});
  // First click on a column shows its worst end first.
  const firstDir={worst:-1,name:1,late:-1,waiting:-1,scope:1,unpaid:-1,contract:1};
  const setKey=(k)=>setSort(s=>s.key===k?{key:k,dir:-s.dir}:{key:k,dir:firstDir[k]||-1});
  const th=(k,label,right)=>h`<th onClick=${()=>setKey(k)} title="Sort" style=${{textAlign:right?'right':'left',padding:'9px 10px',fontSize:11.5,fontWeight:600,color:sort.key===k?'#A8009C':'var(--t3)',textTransform:'uppercase',letterSpacing:'.04em',cursor:'pointer',whiteSpace:'nowrap',borderBottom:'1px solid var(--bd2)',userSelect:'none'}}>${label}${sort.key===k?h` <i class=${'ti '+(sort.dir<0?'ti-arrow-down':'ti-arrow-up')} style=${{fontSize:11}}></i>`:''}</th>`;
  const td_={padding:'10px 10px',fontSize:13,borderBottom:'1px solid var(--bd)',verticalAlign:'middle'};
  const byId={};(clients||[]).forEach(c=>{byId[c.id]=c;});
  const dash=h`<span style=${{color:'var(--t3)'}}>—</span>`;
  const totLate=data.rows.reduce((a,r)=>a+(Number(r.late)||0),0),totWait=data.rows.reduce((a,r)=>a+(Number(r.waiting)||0),0);
  return h`<div>
    <div style=${{display:'flex',gap:14,flexWrap:'wrap',alignItems:'center',margin:'4px 0 10px',fontSize:12.5,color:'var(--t2)'}}>
      <span><strong style=${{color:'var(--t1)'}}>${data.rows.length}</strong> active clients</span>
      <span><strong style=${{color:totLate?'#DC2626':'var(--t1)'}}>${totLate}</strong> late posts</span>
      <span><strong style=${{color:'var(--t1)'}}>${totWait}</strong> waiting on clients</span>
      <button type="button" onClick=${()=>setSort({key:'worst',dir:-1})} style=${{marginLeft:'auto',background:'none',border:'none',padding:'4px 6px',fontSize:12,fontWeight:600,color:sort.key==='worst'?'var(--t3)':'#A8009C',cursor:'pointer'}}>${sort.key==='worst'?'Worst first':'Back to worst first'}</button>
    </div>
    ${rows.length===0?h`<div class="empty"><i class="ti ti-search-off"></i><div class="empty-t">No clients found</div><div class="empty-s">Only active clients are listed here.</div></div>`
    :h`<div style=${{overflowX:'auto',border:'1px solid var(--bd)',borderRadius:'var(--r)',background:'var(--surface)'}}>
      <table style=${{width:'100%',borderCollapse:'collapse',minWidth:isAdmin?820:700}}>
        <thead><tr>${th('name','Client')}${th('late','Late posts',true)}${th('waiting','Waiting on client')}${th('scope','Delivered this month')}${isAdmin&&th('unpaid','Unpaid',true)}${th('contract','Contract ends')}</tr></thead>
        <tbody>${rows.map(r=>{
          const c=byId[r.client_id];const sc=scopeOf(r);const items=(r.scope&&r.scope.items)||[];
          const late=Number(r.late)||0,wait=Number(r.waiting)||0,wd=Number(r.waiting_days)||0;
          const cd=r.contract_days;
          const cText=r.contract_end?fmt(r.contract_end):null;
          const cNote=cd==null?null:cd<0?'ended '+(-cd)+' day'+(cd===-1?'':'s')+' ago':cd===0?'ends today':cd<=30?'in '+cd+' day'+(cd===1?'':'s'):null;
          return h`<tr key=${r.client_id} onClick=${()=>c&&onClient&&onClient(c)} style=${{cursor:c?'pointer':'default'}}>
            <td style=${{...td_,fontWeight:600,color:'var(--t1)',maxWidth:240}}><div style=${{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${r.name}</div></td>
            <td style=${{...td_,textAlign:'right',whiteSpace:'nowrap'}}>${late>0?h`<span title=${(Number(r.late_make)||0)+' not made yet · '+(Number(r.late_review)||0)+' waiting for our review'} style=${{fontWeight:700,color:'#DC2626'}}>${late}</span>`:h`<span style=${{color:'#15803D'}}>0</span>`}</td>
            <td style=${{...td_,whiteSpace:'nowrap'}}>${wait>0?h`<span><strong>${wait}</strong> post${wait===1?'':'s'} · <span style=${{color:waitCol(wd),fontWeight:600}}>${wd<=0?'sent today':'longest '+wd+' day'+(wd===1?'':'s')}</span></span>`:dash}</td>
            <td style=${td_}>${items.length?h`<div style=${{minWidth:170}}><div style=${{fontSize:12.5,color:sc.behind>0.25?'#B45309':'var(--t1)',marginBottom:4}}>${meterText(r.scope)}</div><${MeterBar} done=${sc.dn} target=${sc.tg}/></div>`:h`<span style=${{color:'var(--t3)',fontSize:12.5}}>No scope set</span>`}</td>
            ${isAdmin&&h`<td style=${{...td_,textAlign:'right',whiteSpace:'nowrap'}}>${Number(r.unpaid)>0?h`<span><span style=${{fontWeight:700,color:Number(r.overdue)>0?'#DC2626':'#B45309'}}>${money(r.unpaid)}</span>${Number(r.overdue)>0?h`<div style=${{fontSize:11,color:'#DC2626'}}>${money(r.overdue)} overdue</div>`:h`<div style=${{fontSize:11,color:'var(--t3)'}}>not late yet</div>`}</span>`:h`<span style=${{color:'#15803D'}}>All paid</span>`}</td>`}
            <td style=${{...td_,whiteSpace:'nowrap'}}>${cText?h`<span>${cText}${cNote&&h`<div style=${{fontSize:11,fontWeight:600,color:cd<0?'#DC2626':'#B45309'}}>${cNote}</div>`}</span>`:h`<span style=${{color:'var(--t3)',fontSize:12.5}}>Not set</span>`}</td>
          </tr>`;})}</tbody>
      </table>
    </div>`}
    <div class="ce-hint" style=${{marginTop:8}}>Active clients only. Late posts are the same ones the 9 AM late-work alert counts (not made yet, or waiting for our review). Delivered counts this month’s posts that are approved, scheduled or posted. Click a column to sort, click a client to open it.</div>
  </div>`;
}

    // ── TeamLoadTable ── (A14: posts per maker per week for the next 4 weeks; migration 263)
function TeamLoadTable(){
  const[data,setData]=useState(undefined);
  const load=useCallback(()=>{rpcCall('team_load',{},{silentAuth:true}).then(r=>setData(r&&Array.isArray(r.rows)?r:null)).catch(()=>setData(d=>d||null));},[]);
  useEffect(()=>{load();},[load]);
  if(window.amsUseLive)window.amsUseLive(['content','team_members'],load,{delay:3000}); // live (212)
  if(data===undefined)return h`<div style=${{padding:'30px 0',textAlign:'center',color:'var(--t3)',fontSize:13}}><i class="ti ti-loader-2 spinner"></i> Loading team load…</div>`;
  if(data===null)return h`<div class="empty"><i class="ti ti-users"></i><div class="empty-t">Team load could not load</div><div class="empty-s">Refresh the page. If it stays like this, tell the admin.</div></div>`;
  const weeks=data.weeks||[];
  const dm=(iso)=>{const d=new Date(iso+'T00:00:00');return d.getDate()+' '+MONTHS[d.getMonth()].slice(0,3);};
  const thS={padding:'9px 10px',fontSize:11.5,fontWeight:600,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.04em',whiteSpace:'nowrap',borderBottom:'1px solid var(--bd2)',textAlign:'left'};
  const td_={padding:'10px 10px',fontSize:13,borderBottom:'1px solid var(--bd)',verticalAlign:'middle'};
  const cell=(w,cap)=>{
    const tot=Number(w.total)||0,open=Number(w.open)||0;
    if(!cap)return h`<span style=${{fontWeight:600,color:tot?'#B45309':'var(--t3)'}}>${tot||'—'}</span>`;
    const ratio=tot/cap;const col=ratio>1?'#DC2626':ratio>=0.85?'#B45309':'#15803D';
    return h`<div style=${{minWidth:92}}>
      <div style=${{display:'flex',justifyContent:'space-between',gap:6,fontSize:12.5}}><span><strong style=${{color:tot?col:'var(--t3)'}}>${tot}</strong><span style=${{color:'var(--t3)'}}> of ${cap}</span></span>${tot>0&&h`<span style=${{color:'var(--t3)',fontSize:11.5}}>${open} to make</span>`}</div>
      <div style=${{height:5,borderRadius:3,background:'var(--bd)',overflow:'hidden',marginTop:4}}><div style=${{height:'100%',width:Math.min(100,Math.round(ratio*100))+'%',background:col,borderRadius:3}}></div></div>
    </div>`;};
  const anyDefault=data.rows.some(r=>r.name&&!r.capacity_set);
  return h`<div>
    ${data.rows.length===0?h`<div class="empty"><i class="ti ti-users"></i><div class="empty-t">No posts planned</div><div class="empty-s">Nothing is planned for the next 4 weeks yet.</div></div>`
    :h`<div style=${{overflowX:'auto',border:'1px solid var(--bd)',borderRadius:'var(--r)',background:'var(--surface)',marginTop:6}}>
      <table style=${{width:'100%',borderCollapse:'collapse',minWidth:680}}>
        <thead><tr><th style=${thS}>Maker</th>${weeks.map((w,i)=>h`<th key=${w.start} style=${thS}>${i===0?'This week':dm(w.start)+' – '+dm(w.end)}</th>`)}<th style=${{...thS,textAlign:'right'}}>Late now</th></tr></thead>
        <tbody>${data.rows.map((r,i)=>h`<tr key=${r.name||'none-'+i}>
          <td style=${{...td_,fontWeight:600,color:r.name?'var(--t1)':'#B45309',whiteSpace:'nowrap'}}>${r.name||'No maker yet'}${r.name&&h`<div style=${{fontSize:11,fontWeight:400,color:'var(--t3)'}}>${r.capacity} a week${r.capacity_set?'':' (default)'}</div>`}</td>
          ${(r.weeks||[]).map((w,j)=>h`<td key=${j} style=${td_}>${cell(w,r.name?Number(r.capacity)||0:0)}</td>`)}
          <td style=${{...td_,textAlign:'right'}}>${Number(r.late)>0?h`<span style=${{fontWeight:700,color:'#DC2626'}}>${r.late}</span>`:h`<span style=${{color:'var(--t3)'}}>${r.name?'0':'—'}</span>`}</td>
        </tr>`)}</tbody>
      </table>
    </div>`}
    <div class="ce-hint" style=${{marginTop:8}}>Posts by their “Ready by” date (the posting date when there is none), Monday to Sunday. Red means more posts than the person can make in a week. ${anyDefault?'People with no number of their own are counted at '+(data.default_capacity||25)+' posts a week; set it in Settings → Team members. ':''}Stories, posts on hold and inactive clients are left out.</div>
  </div>`;
}

    // ── ClientsView ──
function ClientsView({clients,loading,onClient,onAddClient,currentUser,showToast}){
  const[f,setF]=useState('active');const[svc,setSvc]=useState('all');const[search,setSearch]=useState('');
  const[postStats,setPostStats]=useState({});
  const[oosByClient,setOosByClient]=useState({});
  const[showReport,setShowReport]=useState(false);
  const[playbook,setPlaybook]=useState(undefined);const[capDefault,setCapDefault]=useState('');const[showPlaybook,setShowPlaybook]=useState(false);
  const isAdmin=currentUser?.role_level==='admin';
  const canEditPlaybook=currentUser?.role_level==='admin'||currentUser?.role_level==='manager';
  // Cards / Health / Team load (migration 263). Health and Team load are for admin + manager.
  const canHealth=canEditPlaybook;
  const[view,setViewRaw]=useState(()=>{try{const v=localStorage.getItem('ams_clients_view');return v==='health'||v==='load'?v:'cards';}catch(_){return'cards';}});
  const setView=(v)=>{setViewRaw(v);try{localStorage.setItem('ams_clients_view',v);}catch(_){}};
  const mode=canHealth?view:'cards';
  const loadPlaybook=useCallback(()=>{rpcCall('agency_settings_get').then(r=>{setPlaybook(r?.content_playbook||'');setCapDefault(r?.caption_prompt_default||'');}).catch(()=>setPlaybook(''));},[]);
  useEffect(()=>{loadPlaybook();},[loadPlaybook]);
  const loadPostStats=useCallback(()=>{
    const today=todayISO();const future=new Date();future.setDate(future.getDate()+90);
    const fstr=`${future.getFullYear()}-${String(future.getMonth()+1).padStart(2,'0')}-${String(future.getDate()).padStart(2,'0')}`;
    db('content',`&post_date=gte.${today}&post_date=lte.${fstr}&workflow_status=neq.posted&type=neq.story&order=post_date.asc`).then(posts=>{
      const stats={};
      posts.forEach(p=>{if(!p.client_id)return;if(!stats[p.client_id])stats[p.client_id]={open:0,next:null};stats[p.client_id].open++;if(!stats[p.client_id].next)stats[p.client_id].next=p.post_date;});
      setPostStats(stats);
    }).catch(_loadFail('client-post-stats'));
  },[]);
  useEffect(()=>{loadPostStats();},[loadPostStats]);
  const loadOos=useCallback(()=>{
    const{month,year}=currentScopePeriod();
    const start=`${year}-${String(month).padStart(2,'0')}-01`;
    const last=new Date(year,month,0);
    const end=`${year}-${String(month).padStart(2,'0')}-${String(last.getDate()).padStart(2,'0')}`;
    db('content',`&is_out_of_scope=eq.true&post_date=gte.${start}&post_date=lte.${end}&select=client_id`).then(rows=>{
      const counts={};(rows||[]).forEach(r=>{if(r.client_id)counts[r.client_id]=(counts[r.client_id]||0)+1;});
      setOosByClient(counts);
    }).catch(()=>setOosByClient({}));
  },[]);
  useEffect(()=>{loadOos();},[loadOos]);
  if(window.amsUseLive)window.amsUseLive(['content'],()=>{loadPostStats();loadOos();},{delay:2000}); // live (212)
  if(window.amsUseLive)window.amsUseLive(['agency_settings'],()=>{if(!showPlaybook)loadPlaybook();}); // live (212)
  const act=clients.filter(c=>c.status==='active'||c.status==='onboarding');const inact=clients.filter(c=>c.status!=='active'&&c.status!=='onboarding');
  const base=f==='active'?act:f==='inactive'?inact:clients;
  const bySvc=svc==='all'?base:base.filter(c=>(c.services||'').split(',').map(s=>s.trim()).includes(svc));
  const shown=search?bySvc.filter(c=>c.name.toLowerCase().includes(search.toLowerCase())||(c.industry||'').toLowerCase().includes(search.toLowerCase())):bySvc;
  return h`<div>
    <div style=${{display:'flex',alignItems:'flex-start',justifyContent:'space-between',marginBottom:6,flexWrap:'wrap',gap:12}}>
      <div><div class="greeting" style=${{fontSize:26,marginBottom:4}}>Clients</div><div class="gsub" style=${{marginBottom:0}}>${clients.length} brands · ${act.length} active</div></div>
      <div class="cl-tools" style=${{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
        ${isAdmin&&h`<button class="btn-sec" onClick=${()=>setShowReport(true)} style=${{whiteSpace:'nowrap',padding:'8px 14px',height:38,fontSize:13}}><i class="ti ti-file-analytics" style=${{color:'#B45309'}}></i>Scope Report</button>`}
        <select class="fi fi-select" value=${svc} onChange=${e=>setSvc(e.target.value)} style=${{height:38,paddingRight:28,width:'auto',flex:'0 1 160px',fontSize:13}}>
          <option value="all">All services</option>
          ${SERVICES.map(sv=>h`<option key=${sv} value=${sv}>${sv}</option>`)}
        </select>
        <button class="add-client-btn" onClick=${onAddClient} style=${{whiteSpace:'nowrap'}}><i class="ti ti-plus"></i>Add client</button>
      </div>
    </div>
    <div style=${{display:'flex',gap:8,margin:'14px 0 4px'}}>
      <div style=${{position:'relative',flex:1}}>
        <i class="ti ti-search" style=${{position:'absolute',left:10,top:'50%',transform:'translateY(-50%)',fontSize:14,color:'var(--t3)',pointerEvents:'none'}}></i>
        <input class="fi" placeholder="Search clients by name or industry…" value=${search} onInput=${e=>setSearch(e.target.value)} style=${{paddingLeft:32}}/>
      </div>
      ${search&&h`<button class="btn-sec" style=${{padding:'0 12px',height:38}} onClick=${()=>setSearch('')}><i class="ti ti-x" style=${{fontSize:13}}></i></button>`}
    </div>
    ${canHealth&&h`<div style=${{display:'inline-flex',gap:2,padding:3,margin:'10px 0 2px',border:'1px solid var(--bd)',borderRadius:10,background:'var(--surface)'}}>${[['cards','ti-layout-grid','Cards'],['health','ti-heart-rate-monitor','Health'],['load','ti-users','Team load']].map(([id,ic,lb])=>h`<button type="button" key=${id} onClick=${()=>setView(id)} aria-pressed=${mode===id} style=${{display:'inline-flex',alignItems:'center',gap:6,padding:'6px 12px',fontSize:13,fontWeight:600,border:'none',borderRadius:8,cursor:'pointer',background:mode===id?'rgba(255,0,238,.12)':'transparent',color:mode===id?'#A8009C':'var(--t2)'}}><i class=${'ti '+ic} style=${{fontSize:15}}></i>${lb}</button>`)}</div>`}
    ${mode==='health'&&h`<${ClientHealthTable} clients=${clients} onClient=${onClient} search=${search}/>`}
    ${mode==='load'&&h`<${TeamLoadTable}/>`}
    ${mode==='cards'&&h`<div class="filters" style=${{marginTop:8}}>${[['all',`All — ${clients.length}`],['active',`Active — ${act.length}`],['inactive',`Inactive — ${inact.length}`]].map(([id,lb])=>h`<button key=${id} class=${'fb'+(f===id?' on':'')} onClick=${()=>setF(id)}>${lb}</button>`)}</div>`}
    ${mode==='cards'&&(ClientDocTab
      ?h`<div style=${{marginTop:12}}><${ContentPlaybookDoc} currentUser=${currentUser} showToast=${showToast}/></div>`
      :(playbook!==undefined&&h`<div style=${{marginTop:16}}><${ContentPlaybookCard} playbook=${playbook} canEdit=${canEditPlaybook} onEdit=${()=>setShowPlaybook(true)}/></div>`))}
    ${mode!=='cards'?null:loading?h`<div class="cg2">${[...Array(8)].map((_,i)=>h`<${Skel} key=${i}/>`)}</div>`
    :shown.length===0?h`<div class="empty"><i class="ti ti-search-off"></i><div class="empty-t">No clients found</div><div class="empty-s">Try a different search or filter</div></div>`
    :h`<div class="cg2">${shown.map(c=>h`<${CCard} key=${c.id} c=${c} onClick=${onClient} openTasks=${postStats[c.id]?.open||0} nextPost=${postStats[c.id]?.next} oosCount=${oosByClient[c.id]||0}/>`)} </div>`}
    ${showReport&&h`<${ScopeReportModal} clients=${clients} onClose=${()=>setShowReport(false)}/>`}
    ${showPlaybook&&h`<${ContentPlaybookModal} initial=${playbook||''} captionInitial=${capDefault||''} onClose=${()=>setShowPlaybook(false)} onSaved=${(pb,cap)=>{setPlaybook(pb);setCapDefault(cap);}} showToast=${showToast}/>`}
  </div>`;
}


    return { OverviewTab,BrandTab,ScopeLineEditor,ScopeTab,SOPTab,ClientDetail,AddClientModal,CCard,ScopeReportModal,ContentPlaybookCard,ContentPlaybookModal,ClientsView };
  }
  window.AMS_CLIENTS = { buildClients };
})();
