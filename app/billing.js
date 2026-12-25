// billing.js — invoicing/billing feature: per-client billing (BillingTab/invoices/statements/editor/
// viewer/payments/recurring) + billing dashboard (BillingApp/aging/income/expenses/tax/CSV import),
// extracted from index.html (Phase 3.1 split, done LAST due to live Razorpay payments). The shared
// invoice helpers (InvoiceTemplate/fmtINR/fmtMonthYear/etc., also used by client_portal.js via the
// bridge) stay in index.html and are injected. window.AMS_BILLING.buildBilling(deps) -> { BillingTab, BillingApp, PayPage }.
(function(){
  function buildBilling(deps){
    const {supabase,React,h,createRoot,useState,useEffect,useRef,useCallback,useMemo,Av,EDate,ESelect,EText,EXPENSE_CATEGORIES,invoiceFontsReady,InvoiceTemplate,MONTHS,STATUS_STYLE,_loadFail,buildAgencySnapshot,buildClientSnapshot,calcInvoiceTotals,db,fmt,fmtDateLong,fmtINR,fmtMonthYear,generateAndUploadInvoicePdf,insertNotif,logActivity,numToIndianWords,ordinalDayLocal,rpcCall,sendInvoiceEmail,t,todayISO,uploadInvoiceAttachment,INVOICE_EMAIL_DEFAULTS,INVOICE_EMAIL_TOKENS,INVOICE_COPY_KEYS,mergeInvoiceTemplates} = deps;

    // ── Pay link (migration 265) ──
// Every invoice carries a private key (invoices.pay_token). …/app/?pay=<key> opens PayPage below:
// the client sees the amount and pays by Razorpay, with no login. The payment is recorded by the
// razorpay-webhook function, the same as a payment made from the portal.
const payLinkOf=(inv)=>inv&&inv.pay_token?`${window.location.origin}${window.location.pathname}?pay=${inv.pay_token}`:'';
const canPayOnline=(inv)=>!!(inv&&inv.pay_token&&inv.type!=='credit_note'&&['due','overdue','partial'].includes(inv.status));
const copyPayLink=async(inv,showToast)=>{
  const url=payLinkOf(inv);
  if(!url){showToast?.('This invoice has no pay link yet. Refresh the page and try again.');return;}
  try{await navigator.clipboard.writeText(url);showToast?.('Pay link copied. The client can pay from it without logging in.');}
  catch(_){window.prompt('Copy this pay link:',url);}
};
function loadRazorpayCheckout(){
  return new Promise((resolve,reject)=>{
    if(window.Razorpay)return resolve(window.Razorpay);
    const s=document.createElement('script');
    s.src='https://checkout.razorpay.com/v1/checkout.js';
    s.onload=()=>window.Razorpay?resolve(window.Razorpay):reject(new Error('Razorpay did not load'));
    s.onerror=()=>reject(new Error('Razorpay did not load'));
    document.head.appendChild(s);
  });
}
function PayPage({token}){
  const[info,setInfo]=useState(null);
  const[state,setState]=useState('loading');      // loading | ready | missing | error
  const[paying,setPaying]=useState(false);
  const[msg,setMsg]=useState('');
  const[paidNow,setPaidNow]=useState(null);       // amount just paid on this page
  const pollRef=useRef(null);
  const load=useCallback(async()=>{
    try{
      const{data,error}=await supabase.rpc('invoice_pay_info',{p_token:token});
      if(error)throw error;
      if(!data||!data.ok){setState('missing');return null;}
      setInfo(data);setState('ready');return data;
    }catch(_){setState(s=>s==='ready'?s:'error');return null;}
  },[token]);
  useEffect(()=>{load();return()=>{if(pollRef.current)clearInterval(pollRef.current);};},[load]);
  useEffect(()=>{try{document.title=info&&info.invoice_number?'Pay '+info.invoice_number:'Pay invoice';}catch(_){}},[info&&info.invoice_number]);
  const money=(n)=>'₹'+fmtINR(Number(n)||0,false);
  const doc=info&&info.is_bill?'bill':'invoice';
  const pay=async()=>{
    if(!info||paying)return;
    setPaying(true);setMsg('');
    try{
      const{data,error}=await supabase.functions.invoke('razorpay-create-order',{body:{invoice_id:info.invoice_id,invoice_number:info.invoice_number}});
      if(error)throw error;
      if(!data||!data.order_id||!data.key_id)throw new Error('no_order');
      const Razorpay=await loadRazorpayCheckout();
      const amount=Number(data.amount)/100;      // paise from the server = what is still to pay
      const rzp=new Razorpay({
        key:data.key_id,order_id:data.order_id,amount:data.amount,currency:data.currency||'INR',
        name:info.agency||'Advance Media Solution',
        description:(info.is_bill?'Bill ':'Invoice ')+info.invoice_number,
        prefill:{name:info.client||''},
        theme:{color:'#ff00ee'},
        handler:()=>{
          setPaidNow(amount);setPaying(false);
          // the server records the payment a moment later: look again for up to a minute
          let tries=0;
          if(pollRef.current)clearInterval(pollRef.current);
          pollRef.current=setInterval(async()=>{
            tries++;
            const fresh=await load();
            if((fresh&&!fresh.can_pay)||tries>=20){clearInterval(pollRef.current);pollRef.current=null;}
          },3000);
        },
        modal:{ondismiss:()=>setPaying(false)},
      });
      if(rzp.on)rzp.on('payment.failed',()=>{setMsg('The payment did not go through. Please try again.');setPaying(false);});
      rzp.open();
    }catch(_){
      const fresh=await load();
      if(!fresh||fresh.can_pay)setMsg('We could not start the payment. Please try again in a minute.');
      setPaying(false);
    }
  };
  const wrap={minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:'24px 16px',background:'#f6f5f3',fontFamily:'Inter,system-ui,Arial,sans-serif',color:'#171717'};
  const card={width:'100%',maxWidth:420,background:'#fff',border:'1px solid #e9e6e3',borderRadius:16,padding:'26px 24px',boxShadow:'0 10px 30px rgba(0,0,0,.06)'};
  const line=(label,value,strong)=>h`<div style=${{display:'flex',justifyContent:'space-between',gap:12,padding:'7px 0',fontSize:strong?15:13.5,fontWeight:strong?700:400,color:strong?'#171717':'#4a4a4a'}}><span>${label}</span><span style=${{fontVariantNumeric:'tabular-nums',whiteSpace:'nowrap'}}>${value}</span></div>`;
  if(state==='loading')return h`<div style=${wrap}><div style=${{fontSize:14,color:'#8a8a8a'}}>Opening your invoice…</div></div>`;
  if(state==='missing')return h`<div style=${wrap}><div style=${card}>
    <div style=${{fontSize:18,fontWeight:700,marginBottom:8}}>This pay link does not work</div>
    <div style=${{fontSize:13.5,color:'#4a4a4a',lineHeight:1.6}}>The link may be old or cut short. Please open it again from our latest email or message, or reply to us and we will send a new one.</div>
  </div></div>`;
  if(state==='error')return h`<div style=${wrap}><div style=${card}>
    <div style=${{fontSize:18,fontWeight:700,marginBottom:8}}>We could not open this invoice</div>
    <div style=${{fontSize:13.5,color:'#4a4a4a',lineHeight:1.6,marginBottom:16}}>Please check your internet and try again.</div>
    <button onClick=${()=>{setState('loading');load();}} style=${{padding:'11px 18px',borderRadius:10,border:'1px solid #e9e6e3',background:'#fff',fontSize:14,fontWeight:600,cursor:'pointer'}}>Try again</button>
  </div></div>`;
  const hasTds=Number(info.tds)>0;const hasDed=Number(info.deduction)>0;const hasPaid=Number(info.paid)>0;
  return h`<div style=${wrap}><div style=${card}>
    <div style=${{fontSize:12,letterSpacing:'.08em',textTransform:'uppercase',color:'#8a8a8a',fontWeight:600}}>${info.agency||'Advance Media Solution'}</div>
    <div style=${{fontSize:20,fontWeight:700,marginTop:6}}>${info.is_bill?'Bill':'Invoice'} ${info.invoice_number}</div>
    <div style=${{fontSize:13,color:'#8a8a8a',marginTop:4,lineHeight:1.5}}>${[info.client,info.period].filter(Boolean).join(' · ')}${info.due_date&&h`<div>Due ${fmtDateLong(info.due_date)}</div>`}</div>
    <div style=${{margin:'18px 0 6px',borderTop:'1px solid #f0edea',paddingTop:8}}>
      ${line(info.is_bill?'Bill total':'Invoice total',money(info.amount))}
      ${hasPaid&&line('Already received','− '+money(info.paid))}
      ${hasTds&&line('TDS you deduct','− '+money(info.tds))}
      ${hasDed&&line('Other deduction','− '+money(info.deduction))}
      ${info.can_pay&&h`<div style=${{borderTop:'1px solid #f0edea',marginTop:4}}></div>`}
      ${info.can_pay&&line('To pay now',money(info.balance),true)}
    </div>
    ${paidNow!=null&&h`<div style=${{margin:'12px 0',padding:'12px 14px',borderRadius:10,background:'#DCFCE7',color:'#166534',fontSize:13.5,lineHeight:1.55}}>
      <strong>Payment received. Thank you.</strong><br/>${money(paidNow)} for ${doc} ${info.invoice_number}.${info.can_pay?' It can take a minute to show here.':''}
    </div>`}
    ${msg&&h`<div style=${{margin:'12px 0',padding:'11px 14px',borderRadius:10,background:'#FEE2E2',color:'#991B1B',fontSize:13,lineHeight:1.5}}>${msg}</div>`}
    ${info.can_pay&&paidNow==null&&h`<button onClick=${pay} disabled=${paying} style=${{width:'100%',marginTop:12,padding:'14px 18px',border:'none',borderRadius:12,background:'#ff00ee',color:'#fff',fontSize:15.5,fontWeight:700,cursor:paying?'default':'pointer',opacity:paying?.7:1}}>${paying?'Opening payment…':'Pay '+money(info.balance)}</button>`}
    ${info.can_pay&&paidNow==null&&h`<div style=${{fontSize:11.5,color:'#8a8a8a',marginTop:10,textAlign:'center',lineHeight:1.5}}>UPI, cards and net banking, through Razorpay. You do not need to log in.</div>`}
    ${!info.can_pay&&paidNow==null&&h`<div style=${{margin:'12px 0 0',padding:'12px 14px',borderRadius:10,background:info.status==='paid'?'#DCFCE7':'#F3F4F6',color:info.status==='paid'?'#166534':'#4a4a4a',fontSize:13.5,lineHeight:1.55}}>
      ${info.status==='paid'?'This '+doc+' is paid in full. Thank you.':(info.status==='cancelled'||info.status==='waived')?'This '+doc+' is closed. There is nothing to pay.':'There is nothing to pay on this '+doc+' right now.'}
    </div>`}
  </div></div>`;
}

    // ── BillingTab ──
function BillingTab({c,onUpdate,showToast,isAdmin}){
  if(!isAdmin)return h`<div class="empty"><i class="ti ti-lock"></i><div class="empty-t">Billing is restricted</div><div class="empty-s">Only Nishant can view billing information</div></div>`;
  const save=async(key,value)=>{const clean=value===''?null:value;try{await rpcCall('client_update',{p_client_id:c.id,p_patch:{[key]:clean}});onUpdate({...c,[key]:clean});showToast('Saved');}catch(e){showToast('Save failed');}};
  const contractEnd=c.contract_end?new Date(c.contract_end):null;const today=new Date();const daysLeft=contractEnd?Math.ceil((contractEnd-today)/(1000*60*60*24)):null;
  return h`<div>
    ${daysLeft!==null&&daysLeft<=30&&daysLeft>0&&h`<div class="contract-warn" style=${{background:'var(--amber-bg)',border:'1px solid #FCD34D',color:'var(--amber)'}}><i class="ti ti-alert-triangle" style=${{fontSize:16}}></i>Contract ends in ${daysLeft} days — ${fmt(c.contract_end)}</div>`}
    ${daysLeft!==null&&daysLeft<=0&&h`<div class="contract-warn" style=${{background:'var(--red-bg)',border:'1px solid #FCA5A5',color:'var(--red)'}}><i class="ti ti-alert-circle" style=${{fontSize:16}}></i>Contract ended ${fmt(c.contract_end)} — renewal needed</div>`}
    <div class="fi-group"><div class="fi-lbl">Payment status</div>
      <${ESelect} value=${c.payment_status||'active'}
        options=${[{value:'active',label:'Active — on track'},{value:'pending',label:'Pending — awaiting payment'},{value:'overdue',label:'Overdue — payment missed'},{value:'paused',label:'Paused — on hold'},{value:'cancelled',label:'Cancelled'}]}
        onSave=${v=>save('payment_status',v)}
        colored=${{active:{bg:'#DCFCE7',col:'#15803D'},pending:{bg:'#FEF3C7',col:'#B45309'},overdue:{bg:'#FEE2E2',col:'#DC2626'},paused:{bg:'#F3F4F6',col:'#6B7280'},cancelled:{bg:'#FEE2E2',col:'#DC2626'}}}/>
    </div>
    <div class="fi-grid fi-group"><div><div class="fi-lbl">Contract start</div><${EDate} value=${c.contract_start} onSave=${v=>save('contract_start',v)}/></div><div><div class="fi-lbl">Contract end</div><${EDate} value=${c.contract_end} onSave=${v=>save('contract_end',v)}/></div></div>
    <div class="fi-grid fi-group">
      <div><div class="fi-lbl">Payment terms</div><${ESelect} value=${c.payment_terms||'monthly'} options=${[{value:'monthly',label:'Monthly'},{value:'quarterly',label:'Quarterly'},{value:'annual',label:'Annual'},{value:'project',label:'Project-based'},{value:'advance',label:'Full advance'}]} onSave=${v=>save('payment_terms',v)}/></div>
      <div><div class="fi-lbl">Invoice day</div><${ESelect} value=${c.invoice_day?.toString()||'1'} options=${[{value:'1',label:'1st'},{value:'5',label:'5th'},{value:'10',label:'10th'},{value:'15',label:'15th'},{value:'25',label:'25th'}]} onSave=${v=>save('invoice_day',parseInt(v))}/></div>
    </div>
    <div class="fi-group"><div class="fi-lbl">Billing notes</div><${EText} value=${c.billing_notes} onSave=${v=>save('billing_notes',v)} placeholder="Invoice email, GST, payment terms, follow-up notes..." multiline/></div>

    <div style=${{marginTop:32,paddingTop:24,borderTop:'1px solid var(--bd)'}}>
      <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)',marginBottom:4}}>Tax & billing identity</div>
      <div style=${{fontSize:11.5,color:'var(--t3)',marginBottom:14}}>Shows on every invoice's "Bill To" block. Drives GST split (intra-state CGST+SGST vs inter-state IGST).</div>
      <div class="fi-grid fi-group">
        <div><div class="fi-lbl">GSTIN (leave blank for B2C / unregistered)</div><${EText} value=${c.gstin} onSave=${v=>save('gstin',v?.toUpperCase()||null)} placeholder="09AAFCI6289M1ZR"/></div>
        <div><div class="fi-lbl">PAN</div><${EText} value=${c.pan} onSave=${v=>save('pan',v?.toUpperCase()||null)} placeholder="AAFCI6289M"/></div>
      </div>
      <div class="fi-grid fi-group">
        <div><div class="fi-lbl">State</div><${EText} value=${c.state} onSave=${v=>save('state',v)} placeholder="Uttar Pradesh"/></div>
        <div><div class="fi-lbl">Place of supply</div><${EText} value=${c.place_of_supply} onSave=${v=>save('place_of_supply',v)} placeholder="Uttar Pradesh / Other Countries"/></div>
      </div>
      <div class="fi-group"><div class="fi-lbl">Bill-to address</div><${EText} value=${c.bill_address} onSave=${v=>save('bill_address',v)} placeholder="Full registered address as it should print on the invoice" multiline/></div>
    </div>

    <${RecurringTemplate} client=${c} showToast=${showToast}/>
    <${ClientInvoices} client=${c} showToast=${showToast}/>
  </div>`;
}

    // ── RecurringTemplate ──
function RecurringTemplate({client,showToast}){
  const[tpl,setTpl]=useState(null);
  const[loading,setLoading]=useState(true);
  const[expanded,setExpanded]=useState(false);
  const[saving,setSaving]=useState(false);
  const[form,setForm]=useState(null);
  const load=()=>{
    setLoading(true);
    rpcCall('recurring_list',{p_client_id:client.id})
      .then(rows=>{const r=(rows||[])[0]||null;setTpl(r);setForm(r?{...r,line_items:Array.isArray(r.line_items)?r.line_items:[]}:null);})
      .catch(_loadFail('recurring',()=>setTpl(null)))
      .finally(()=>setLoading(false));
  };
  useEffect(load,[client.id]);
  const startNew=()=>{
    setForm({
      client_id:client.id,
      is_active:true,
      invoice_day:Number(client.invoice_day)||1,
      due_offset_days:7,
      gst_rate:18,
      tds_rate:0,
      hsn_sac:'998314',
      line_items:[{description:`Monthly retainer · ${client.name}`,hsn_sac:'998314',qty:1,rate:''}],
      terms:'Payment due within 7 days of invoice date.',
      starts_on:todayISO(),
      ends_on:null,
    });
    setExpanded(true);
  };
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const updateItem=(i,k,v)=>setForm(f=>({...f,line_items:f.line_items.map((it,j)=>j===i?{...it,[k]:v}:it)}));
  const addItem=()=>setForm(f=>({...f,line_items:[...f.line_items,{description:'',hsn_sac:'998314',qty:1,rate:''}]}));
  const removeItem=(i)=>setForm(f=>({...f,line_items:f.line_items.filter((_,j)=>j!==i)}));
  const save=async()=>{
    if(!form.line_items.length||!form.line_items.every(it=>it.description?.trim()&&Number(it.qty)>0&&Number(it.rate)>=0)){alert('Add at least one valid line item');return;}
    setSaving(true);
    try{
      const payload={
        client_id:client.id,
        is_active:!!form.is_active,
        invoice_day:Number(form.invoice_day)||1,
        due_offset_days:Number(form.due_offset_days)||7,
        gst_rate:Number(form.gst_rate)||0,
        tds_rate:Math.min(30,Math.max(0,Number(form.tds_rate)||0)),
        hsn_sac:form.hsn_sac||'998314',
        line_items:form.line_items.map(it=>({description:it.description.trim(),hsn_sac:it.hsn_sac||'998314',qty:Number(it.qty)||0,rate:Number(it.rate)||0})),
        terms:form.terms||null,
        starts_on:form.starts_on||todayISO(),
        ends_on:form.ends_on||null,
      };
      const saved=await rpcCall('recurring_upsert',{p_data:tpl?{id:tpl.id,...payload}:payload});
      logActivity({action:tpl?'update':'insert',table_name:'recurring_invoice_templates',record_id:String(saved?.id||tpl?.id||''),record_label:'Recurring · '+client.name,changes:null});
      load();showToast('Recurring schedule saved');setExpanded(false);
    }catch(e){console.error('[recurring] save failed',e);showToast('Save failed: '+(e?.message||e));}
    finally{setSaving(false);}
  };
  const remove=async()=>{
    if(!tpl||!confirm('Delete the recurring schedule for '+client.name+'? No invoices created so far will be affected.'))return;
    try{
      await rpcCall('recurring_delete',{p_id:tpl.id});
      logActivity({action:'purge',table_name:'recurring_invoice_templates',record_id:String(tpl.id),record_label:'Recurring · '+client.name,changes:null});
      setTpl(null);setForm(null);setExpanded(false);showToast('Recurring schedule removed');
    }catch(e){showToast('Delete failed');}
  };
  const previewTotal=useMemo(()=>{if(!form?.line_items)return 0;const sub=form.line_items.reduce((s,it)=>s+(Number(it.qty)||0)*(Number(it.rate)||0),0);const tax=sub*((Number(form.gst_rate)||0)/100);return sub+tax;},[form?.line_items,form?.gst_rate]);
  // TDS the client deducts (migration 258): same sum as the invoice form, taxable value x rate.
  const previewTds=useMemo(()=>{if(!form?.line_items)return 0;const sub=form.line_items.reduce((s,it)=>s+(Number(it.qty)||0)*(Number(it.rate)||0),0);return Math.round(sub*(Number(form.tds_rate)||0))/100;},[form?.line_items,form?.tds_rate]);
  // First-run date matches the engine (migration 074): the first invoice goes
  // out on the NEXT occurrence of invoice_day AFTER the schedule is saved
  // (respecting starts_on) — never retroactively for the current period.
  const firstRun=useMemo(()=>{
    const d=Math.min(28,Math.max(1,Number(form?.invoice_day)||1));
    const today=new Date();today.setHours(0,0,0,0);
    let base=today;
    if(form?.starts_on){const s=new Date(form.starts_on+'T00:00:00');if(!isNaN(s)&&s>base)base=s;}
    const next=base.getDate()<d
      ?new Date(base.getFullYear(),base.getMonth(),d)
      :new Date(base.getFullYear(),base.getMonth()+1,d);
    return`${next.getFullYear()}-${String(next.getMonth()+1).padStart(2,'0')}-${String(next.getDate()).padStart(2,'0')}`;
  },[form?.invoice_day,form?.starts_on]);

  if(loading)return null;
  return h`<div style=${{marginTop:32,paddingTop:24,borderTop:'1px solid var(--bd)'}}>
    <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:10,cursor:'pointer'}} onClick=${()=>setExpanded(e=>!e)}>
      <div>
        <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)',display:'flex',alignItems:'center',gap:8}}>
          <i class="ti ti-refresh" style=${{fontSize:16,color:tpl?.is_active?'var(--green)':'var(--t3)'}}></i>
          Recurring billing
          ${tpl?.is_active&&h`<span style=${{padding:'2px 8px',borderRadius:10,fontSize:10,fontWeight:600,background:'var(--green-bg)',color:'var(--green)',letterSpacing:'.04em',textTransform:'uppercase'}}>Active</span>`}
          ${tpl&&!tpl.is_active&&h`<span style=${{padding:'2px 8px',borderRadius:10,fontSize:10,fontWeight:600,background:'#F3F4F6',color:'#6B7280',letterSpacing:'.04em',textTransform:'uppercase'}}>Paused</span>`}
        </div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:2}}>
          ${tpl
            ?`Auto-issues on the ${ordinalDayLocal(tpl.invoice_day)} of every month · last issued ${tpl.last_generated_on?fmt(tpl.last_generated_on):'never'}`
            :'Set this up once and AMS will create the same invoice every month automatically.'}
        </div>
      </div>
      <i class=${'ti '+(expanded?'ti-chevron-up':'ti-chevron-down')} style=${{fontSize:18,color:'var(--t3)'}}></i>
    </div>

    ${!form&&!expanded&&h``}
    ${!form&&expanded&&!tpl&&h`<div style=${{padding:'10px 0',display:'flex',gap:10}}>
      <button class="btn-pri" style=${{padding:'8px 14px',fontSize:12}} onClick=${startNew}><i class="ti ti-plus"></i>Set up recurring billing</button>
    </div>`}

    ${form&&expanded&&h`<div style=${{padding:'12px 0',borderTop:'1px solid var(--bd)',marginTop:6}}>
      <div class="fi-grid fi-group" style=${{gridTemplateColumns:'auto 1fr 1fr 1fr 1fr',alignItems:'end'}}>
        <label style=${{display:'flex',alignItems:'center',gap:6,padding:'8px 12px',background:form.is_active?'rgba(15,128,61,.08)':'var(--bg2)',borderRadius:6,fontSize:12,cursor:'pointer'}}>
          <input type="checkbox" checked=${form.is_active} onChange=${e=>set('is_active',e.target.checked)}/>
          Active
        </label>
        <div><div class="fi-lbl">Invoice day</div><input class="fi" type="number" min="1" max="28" value=${form.invoice_day} onInput=${e=>set('invoice_day',e.target.value)}/></div>
        <div><div class="fi-lbl">Due offset (days)</div><input class="fi" type="number" min="0" max="60" value=${form.due_offset_days} onInput=${e=>set('due_offset_days',e.target.value)}/></div>
        <div><div class="fi-lbl">GST rate (%)</div><input class="fi" type="number" min="0" max="28" step="0.5" value=${form.gst_rate} onInput=${e=>set('gst_rate',e.target.value)}/></div>
        <div><div class="fi-lbl">TDS the client deducts (%)</div><input class="fi" type="number" min="0" max="30" step="0.1" value=${form.tds_rate??0} onInput=${e=>set('tds_rate',e.target.value)}/></div>
      </div>
      <div style=${{fontSize:11,color:'var(--t3)',marginTop:-4}}>TDS: keep 0 if this client pays the full amount. If they deduct TDS, type the rate (usually 2). Each monthly invoice will then show it, and the invoice counts as fully paid once the rest comes in.</div>

      <div class="fi-lbl" style=${{marginTop:12}}>Line items (what gets billed every month)</div>
      <table class="inv-line-tbl">
        <thead><tr>
          <th style=${{width:'48%'}}>Description</th>
          <th style=${{width:90}}>HSN/SAC</th>
          <th class="num" style=${{width:60}}>Qty</th>
          <th class="num" style=${{width:110}}>Rate (₹)</th>
          <th class="num" style=${{width:110}}>Amount</th>
          <th class="rm"></th>
        </tr></thead>
        <tbody>
          ${form.line_items.map((it,i)=>h`<tr key=${i}>
            <td><input value=${it.description||''} placeholder="Monthly retainer" onInput=${e=>updateItem(i,'description',e.target.value)}/></td>
            <td><input value=${it.hsn_sac||''} placeholder="998314" onInput=${e=>updateItem(i,'hsn_sac',e.target.value)}/></td>
            <td class="num"><input type="number" min="0" step="0.5" value=${it.qty||''} onInput=${e=>updateItem(i,'qty',e.target.value)}/></td>
            <td class="num"><input type="number" min="0" step="0.01" value=${it.rate||''} placeholder="0.00" onInput=${e=>updateItem(i,'rate',e.target.value)}/></td>
            <td class="amt">${fmtINR((Number(it.qty)||0)*(Number(it.rate)||0))}</td>
            <td class="rm"><button onClick=${()=>removeItem(i)} title="Remove"><i class="ti ti-x"></i></button></td>
          </tr>`)}
        </tbody>
      </table>
      <button class="btn-sec" style=${{padding:'6px 12px',fontSize:12,marginTop:4}} onClick=${addItem}><i class="ti ti-plus"></i>Add line</button>

      <div class="fi-grid fi-group" style=${{marginTop:14}}>
        <div><div class="fi-lbl">Starts on</div><input class="fi" type="date" value=${form.starts_on||''} onInput=${e=>set('starts_on',e.target.value)}/></div>
        <div><div class="fi-lbl">Ends on (optional)</div><input class="fi" type="date" value=${form.ends_on||''} onInput=${e=>set('ends_on',e.target.value||null)}/></div>
      </div>

      <div style=${{margin:'14px 0',padding:'12px 14px',background:'var(--bg2)',borderRadius:8,fontSize:12,color:'var(--t2)'}}>
        Each invoice will total <strong style=${{color:'#ff00ee',fontSize:14,fontFamily:"'JetBrains Mono',monospace"}}>₹${fmtINR(previewTotal,false)}</strong> (incl. GST). The first one goes out on the next <strong>${ordinalDayLocal(form.invoice_day)}</strong> after you save — <strong>${fmtDateLong(firstRun)}</strong> — then on the ${ordinalDayLocal(form.invoice_day)} of every month, each due <strong>${form.due_offset_days} days</strong> after issue. Nothing is issued retroactively for the current period.${previewTds>0?` The client deducts TDS of ₹${fmtINR(previewTds,false)}, so you receive ₹${fmtINR(previewTotal-previewTds,false)}.`:''}
      </div>

      <div style=${{display:'flex',gap:8,justifyContent:'flex-end'}}>
        ${tpl&&h`<button class="btn-sec" onClick=${remove} style=${{color:'#DC2626',borderColor:'rgba(220,38,38,.3)'}}>Delete schedule</button>`}
        <button class="btn-sec" onClick=${()=>{setExpanded(false);setForm(tpl?{...tpl}:null);}}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${saving}>${saving?'Saving…':tpl?'Save changes':'Activate recurring billing'}</button>
      </div>
    </div>`}
  </div>`;
}

    // ── ClientInvoices ──
function ClientInvoices({client,showToast}){
  const[rows,setRows]=useState([]);
  const[agency,setAgency]=useState(null);
  const[loading,setLoading]=useState(true);
  const[editorOpen,setEditorOpen]=useState(false);
  const[editing,setEditing]=useState(null);
  const[viewing,setViewing]=useState(null);
  const[recordingFor,setRecordingFor]=useState(null);
  const[showStatement,setShowStatement]=useState(false);
  // ✉ no longer fires immediately — it opens the composer so the copy can be
  // edited and the month's reports attached before anything leaves.
  const[emailingFor,setEmailingFor]=useState(null);
  const load=(quiet)=>{
    if(quiet!==true)setLoading(true);
    Promise.all([
      rpcCall('inv_list',{p_client_id:client.id,p_limit:36}),
      rpcCall('agency_settings_get'),
    ]).then(([invRows,aRow])=>{setRows(invRows||[]);setAgency(aRow||null);})
      .catch(quiet===true?()=>{}:_loadFail('invoices',()=>{setRows([]);}))
      .finally(()=>setLoading(false));
  };
  useEffect(load,[client.id]);
  if(window.amsUseLive)window.amsUseLive(['invoices','invoice_payments','agency_settings'],()=>load(true),{match:p=>p.t==='agency_settings'||!(p.cids||[]).length||(p.cids||[]).includes(client.id)}); // live (212)
  const openNew=()=>{setEditing(null);setEditorOpen(true);};
  const openEdit=(inv)=>{setViewing(null);setEditing(inv);setEditorOpen(true);};
  // A brand-new invoice drops straight into the composer — that's the step
  // that used to happen silently behind your back.
  const onSaved=(saved)=>{setEditorOpen(false);setEditing(null);load();showToast(editing?'Invoice updated':'Invoice created');if(!editing&&saved)setEmailingFor(saved);};
  const removeRow=async(inv,e)=>{
    e?.stopPropagation();
    if(!confirm(`Move invoice ${inv.invoice_number} to trash?`))return;
    try{
      await rpcCall('inv_soft_delete',{p_id:inv.id});
      logActivity({action:'delete',table_name:'invoices',record_id:String(inv.id),record_label:inv.invoice_number,changes:null});
      load();showToast('Deleted');
    }catch(e){showToast('Delete failed');}
  };
  const STATUS_STYLE={
    paid:    {col:'#15803D',bg:'#DCFCE7'},
    overdue: {col:'#DC2626',bg:'#FEE2E2'},
    due:     {col:'#B45309',bg:'#FEF3C7'},
    partial: {col:'#1D4ED8',bg:'#DBEAFE'},
    waived:  {col:'#6B7280',bg:'#F3F4F6'},
    cancelled:{col:'#6B7280',bg:'#F3F4F6'},
  };
  return h`<div style=${{marginTop:32,paddingTop:24,borderTop:'1px solid var(--bd)'}}>
    <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:14,gap:8,flexWrap:'wrap'}}>
      <div>
        <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)'}}>Invoices</div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:2}}>Click a row to view the full invoice · the client sees these in their Payments tab.</div>
      </div>
      <div style=${{display:'flex',gap:8}}>
        <button class="btn-sec" style=${{padding:'7px 12px',fontSize:12}} onClick=${()=>setShowStatement(true)} disabled=${rows.length===0}><i class="ti ti-file-text"></i>Statement</button>
        <button class="btn-pri" style=${{padding:'7px 14px',fontSize:12}} onClick=${openNew}><i class="ti ti-plus"></i>New invoice</button>
      </div>
    </div>
    ${loading?h`<div style=${{fontSize:13,color:'var(--t3)'}}>Loading…</div>`
      :rows.length===0?h`<div style=${{fontSize:13,color:'var(--t3)',padding:'18px 0',textAlign:'center',border:'1px dashed var(--bd)',borderRadius:8}}>No invoices yet for this client.</div>`
      :h`<div>${rows.map(r=>{
        const st=STATUS_STYLE[r.status]||STATUS_STYLE.due;
        const paid=Number(r.amount_paid)||0;const total=Number(r.amount)||0;
        return h`<div key=${r.id} class="inv-crow" style=${{display:'grid',gridTemplateColumns:'auto 1fr auto auto',gap:12,alignItems:'center',padding:'10px 12px',background:'var(--bg)',border:'1px solid var(--bd)',borderRadius:8,marginBottom:6,cursor:'pointer'}} onClick=${()=>setViewing(r)}>
          <span style=${{fontSize:11,color:'var(--t3)',letterSpacing:'.04em',fontWeight:500,whiteSpace:'nowrap'}}>${r.invoice_number}${r.tax_kind==='non_gst'&&h`<span title="Non-GST bill" style=${{marginLeft:6,padding:'1px 6px',borderRadius:6,fontSize:9.5,fontWeight:700,letterSpacing:'.04em',color:'#A8009C',background:'rgba(255,0,238,.12)'}}>NON-GST</span>`}</span>
          <div style=${{minWidth:0}}>
            <div style=${{fontSize:13,color:'var(--t1)',fontWeight:500}}>${r.period_label||fmtMonthYear(r.period_start)}</div>
            <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>Due ${fmt(r.due_date)}${r.status==='partial'?` · ₹${fmtINR(paid,false)} paid of ₹${fmtINR(total,false)}`:r.payment_method?' · paid via '+r.payment_method:''}</div>
          </div>
          <span style=${{fontVariantNumeric:'tabular-nums',fontSize:13,fontWeight:500,color:'var(--t1)'}}>₹${fmtINR(total,false)}</span>
          <div style=${{display:'flex',alignItems:'center',gap:6}} onClick=${e=>e.stopPropagation()}>
            <span style=${{padding:'3px 9px',borderRadius:10,fontSize:10.5,fontWeight:600,letterSpacing:'.04em',textTransform:'uppercase',color:st.col,background:st.bg}}>${r.status}</span>
            ${(r.status==='due'||r.status==='overdue'||r.status==='partial'||r.status==='paid')&&h`<button class="icon-btn" style=${{padding:5}} onClick=${()=>setEmailingFor(r)} title="Compose invoice email"><i class="ti ti-mail-forward" style=${{color:'#ff00ee',fontSize:15}}></i></button>`}
            ${canPayOnline(r)&&h`<button class="icon-btn" style=${{padding:5}} onClick=${()=>copyPayLink(r,showToast)} title="Copy pay link (the client pays without logging in)"><i class="ti ti-link" style=${{color:'#ff00ee',fontSize:15}}></i></button>`}
            ${(r.status==='due'||r.status==='overdue'||r.status==='partial')&&h`<button class="icon-btn" style=${{padding:5}} onClick=${()=>setRecordingFor(r)} title="Record payment"><i class="ti ti-cash-banknote" style=${{color:'#15803D',fontSize:15}}></i></button>`}
            <button class="icon-btn" style=${{padding:5}} onClick=${e=>removeRow(r,e)} title="Delete"><i class="ti ti-trash" style=${{color:'var(--red)',fontSize:14}}></i></button>
          </div>
        </div>`;
      })}</div>`}
    ${editorOpen&&h`<${InvoiceEditor} client=${client} agency=${agency} existing=${editing} defaultKind=${lastTaxKind(rows,client.id)} onClose=${()=>{setEditorOpen(false);setEditing(null);}} onSaved=${onSaved}/>`}
    ${viewing&&!editorOpen&&h`<${InvoiceViewer} invoice=${viewing} onClose=${()=>setViewing(null)} onChanged=${(u)=>{setViewing(u);load();}} onEdit=${openEdit} showToast=${showToast}/>`}
    ${recordingFor&&h`<${RecordPaymentModal} invoice=${recordingFor} onClose=${()=>setRecordingFor(null)} onSaved=${()=>{setRecordingFor(null);load();}} showToast=${showToast}/>`}
    ${emailingFor&&h`<${InvoiceEmailComposer} invoice=${emailingFor} client=${client} agency=${agency} onClose=${()=>setEmailingFor(null)} onSent=${()=>{setEmailingFor(null);load();}} showToast=${showToast}/>`}
    ${showStatement&&h`<${StatementOfAccount} client=${client} invoices=${rows} agency=${agency} onClose=${()=>setShowStatement(false)} showToast=${showToast}/>`}
  </div>`;
}

    // ── InvoiceEmailComposer ──
// Opens on the ✉ of an invoice row (and from "Email invoice" in the viewer).
// Everything the client will read is editable here before it goes out, and
// the month's reports can ride along as attachments.
//
// Copy layering (migration 085) — the modal prefills from the same chain the
// Edge Function resolves, so what you see here is what would have been sent:
//     INVOICE_EMAIL_DEFAULTS  <  agency_settings  <  clients  <  your edits
// Hitting Send passes the edited copy as a one-off override; the two "Save as
// default" buttons persist it to the agency row or this client's row instead.

// INVOICE_EMAIL_DEFAULTS / INVOICE_EMAIL_TOKENS / INVOICE_COPY_KEYS /
// mergeInvoiceTemplates come in through the bridge — they're shared with the
// agency-wide editor in Settings (AgencySettingsSection), so they live in
// index.html like every other shared helper.

function InvoiceEmailComposer({invoice,client,agency,onClose,onSent,showToast}){
  const agencyTpl=agency?.invoice_email_template||null;
  const clientTpl=client?.invoice_email_template||null;
  const defaultTo=(invoice?.client_snapshot?.contact_email||client?.contact_email||'').trim();
  const[to,setTo]=useState(defaultTo);
  const[form,setForm]=useState(()=>{
    const merged=mergeInvoiceTemplates(INVOICE_EMAIL_DEFAULTS,agencyTpl,clientTpl);
    // The note box falls through to the invoice's own note when no template
    // sets one — mirrors the server, so what you read here is what would ship.
    const tplNote=clientTpl?.note??agencyTpl?.note;
    merged.note=(tplNote===undefined||tplNote===null)?(invoice?.notes||''):String(tplNote);
    return merged;
  });
  const[showMore,setShowMore]=useState(false);
  const[sending,setSending]=useState(false);
  const[savingTpl,setSavingTpl]=useState('');
  const[attachInvoice,setAttachInvoice]=useState(true);
  const[reports,setReports]=useState([]);
  const[reportsLoading,setReportsLoading]=useState(true);
  const[picked,setPicked]=useState({});
  const[files,setFiles]=useState([]);
  const[dragOver,setDragOver]=useState(false);
  const[progress,setProgress]=useState('');
  const lastField=useRef(null);
  const fileInput=useRef(null);
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));

  // Saved report PDFs for this brand — social first, then SEO, newest first.
  useEffect(()=>{
    if(!client?.id)return;
    let alive=true;
    Promise.all([
      db('monthly_reports',`&client_id=eq.${client.id}&deleted_at=is.null&pdf_url=not.is.null&select=id,month,pdf_url&order=month.desc&limit=12`).catch(()=>[]),
      db('seo_reports',`&client_id=eq.${client.id}&deleted_at=is.null&pdf_url=not.is.null&select=id,period_type,period_key,period_end,pdf_url&order=period_end.desc&limit=12`).catch(()=>[]),
    ]).then(([social,seo])=>{
      if(!alive)return;
      const list=[
        ...(social||[]).map(r=>({
          key:'social-'+r.id,kind:'Social report',
          label:fmtMonthYear(r.month),
          filename:`${(client.name||'Report').replace(/[^\w.\- ]+/g,'_')} - Social report - ${fmtMonthYear(r.month)}.pdf`,
          url:r.pdf_url,
        })),
        ...(seo||[]).map(r=>({
          key:'seo-'+r.id,kind:'SEO report',
          label:r.period_type==='weekly'?`Week ending ${fmt(r.period_end)}`:fmtMonthYear(r.period_end),
          filename:`${(client.name||'Report').replace(/[^\w.\- ]+/g,'_')} - SEO report - ${r.period_key||fmt(r.period_end)}.pdf`,
          url:r.pdf_url,
        })),
      ];
      setReports(list);
    }).finally(()=>{if(alive)setReportsLoading(false);});
    return()=>{alive=false;};
  },[client?.id]);

  // Click a token chip to drop it at the cursor of whichever field you last
  // touched — beats making people memorise the placeholder names.
  const insertToken=(tok)=>{
    const el=lastField.current;
    if(!el||!el.dataset?.k){showToast?.('Click into a field first, then pick a tag');return;}
    const k=el.dataset.k;
    const start=el.selectionStart??el.value.length;
    const end=el.selectionEnd??el.value.length;
    const next=el.value.slice(0,start)+tok+el.value.slice(end);
    set(k,next);
    requestAnimationFrame(()=>{try{el.focus();el.setSelectionRange(start+tok.length,start+tok.length);}catch(_){}});
  };

  const addFiles=(list)=>{
    const incoming=Array.from(list||[]).filter(f=>f&&f.size>0);
    if(!incoming.length)return;
    const tooBig=incoming.filter(f=>f.size>15*1024*1024);
    if(tooBig.length)showToast?.(`${tooBig.length} file(s) over 15MB were skipped`);
    setFiles(prev=>[...prev,...incoming.filter(f=>f.size<=15*1024*1024)]);
  };

  // What gets mailed for THIS send — exactly what's on screen, blanks included.
  const copyPayload=()=>Object.fromEntries(INVOICE_COPY_KEYS.map(k=>[k,form[k]??'']));

  // What gets PERSISTED as a reusable default — not the same thing. Two keys
  // need holding back: `cc` because blank means "no standing CC" rather than
  // "blank it out", and `note` because it's prefilled from this one invoice —
  // saving it would stamp August's note onto every future month.
  const templatePayload=()=>{
    const out={};
    INVOICE_COPY_KEYS.forEach(k=>{
      const v=String(form[k]??'');
      if(k==='cc'&&!v.trim())return;
      if(k==='note'&&(!v.trim()||v===String(invoice?.notes||'')))return;
      out[k]=v;
    });
    return out;
  };

  const saveTemplate=async(scope)=>{
    setSavingTpl(scope);
    try{
      const tpl=templatePayload();
      if(scope==='client'){
        const res=await rpcCall('client_update',{p_client_id:client.id,p_patch:{invoice_email_template:tpl}});
        // client_update v2 (migration 076) reports dropped keys instead of
        // silently lying "Saved" — surface it, it means 085 isn't applied.
        if(Array.isArray(res?.skipped)&&res.skipped.includes('invoice_email_template')){
          showToast?.('Not saved — run migration 085 in Supabase first');return;
        }
        showToast?.(`Saved as the default for ${client.name}`);
      }else{
        await rpcCall('agency_settings_update',{p_patch:{invoice_email_template:tpl}});
        showToast?.('Saved as the agency-wide default');
      }
      logActivity({action:'update',table_name:scope==='client'?'clients':'agency_settings',record_id:String(scope==='client'?client.id:1),record_label:'Invoice email template',changes:null});
    }catch(e){
      console.error('[invoice-email] template save failed',e);
      showToast?.('Could not save the template: '+(e?.message||e));
    }finally{setSavingTpl('');}
  };

  const resetCopy=()=>{
    setForm(mergeInvoiceTemplates(INVOICE_EMAIL_DEFAULTS,agencyTpl,clientTpl));
    showToast?.('Copy reset to the saved default');
  };

  const send=async()=>{
    if(!to.trim()){showToast?.('Add a recipient email');return;}
    if(!String(form.subject||'').trim()){showToast?.('Subject cannot be empty');return;}
    setSending(true);
    try{
      const attachments=[];
      if(attachInvoice){
        setProgress('Rendering the invoice PDF…');
        const out=await generateAndUploadInvoicePdf(invoice);
        if(out?.url)attachments.push({filename:out.filename,url:out.url});
        else showToast?.('Invoice PDF could not be attached — sending without it');
      }
      reports.filter(r=>picked[r.key]).forEach(r=>attachments.push({filename:r.filename,url:r.url}));
      for(let i=0;i<files.length;i++){
        setProgress(`Uploading ${files[i].name}…`);
        const out=await uploadInvoiceAttachment(files[i],invoice.id);
        if(out?.url)attachments.push({filename:out.filename,url:out.url});
        else showToast?.(`Could not attach ${files[i].name}${out?.error==='too_large'?' (over 15MB)':''}`);
      }
      setProgress('Sending…');
      const res=await sendInvoiceEmail(invoice.id,{
        to:to.trim(),
        cc:String(form.cc||'').trim()||undefined,
        template:copyPayload(),
        attachments,
      });
      if(res.ok){
        showToast?.(`Sent to ${res.to||to.trim()}${res.attachments?` · ${res.attachments} attachment${res.attachments===1?'':'s'}`:''} ✓`);
        logActivity({action:'update',table_name:'invoices',record_id:String(invoice.id),record_label:invoice.invoice_number+' · emailed',changes:null});
        onSent?.();
      }else if(res.error==='no email on file for this client'){
        showToast?.(`No email on file for ${client.name} — add a contact email first`);
      }else{
        showToast?.('Email failed: '+(res.error||'unknown'));
      }
    }catch(e){
      console.error('[invoice-email] send failed',e);
      showToast?.('Email failed: '+(e?.message||e));
    }finally{setSending(false);setProgress('');}
  };

  // Plain function, not a component — a component defined inside render gets a
  // fresh identity every keystroke and the textarea would lose focus.
  const TA=({label,k,rows,hint,mono})=>h`<div class="fi-group" key=${k}>
    <div class="fi-lbl">${label}</div>
    <textarea class="fi" data-k=${k} rows=${rows||2}
      value=${form[k]??''}
      onInput=${e=>set(k,e.target.value)}
      onFocus=${e=>{lastField.current=e.target;}}
      style=${{resize:'vertical',lineHeight:1.55,fontFamily:mono?"'JetBrains Mono',monospace":'inherit',fontSize:mono?12:13}}></textarea>
    ${hint&&h`<div style=${{fontSize:11,color:'var(--t3)',marginTop:4}}>${hint}</div>`}
  </div>`;

  const attachCount=(attachInvoice?1:0)+reports.filter(r=>picked[r.key]).length+files.length;

  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget&&!sending)onClose();}}>
    <div class="modal-box" style=${{maxWidth:720}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>Send invoice email</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${invoice?.invoice_number} · ${client?.name||''} · ₹${fmtINR(Number(invoice?.amount)||0,false)}</div>
        </div>
        <button class="icon-btn" onClick=${onClose} disabled=${sending}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">

        <div class="fi-grid fi-group">
          <div>
            <div class="fi-lbl">To</div>
            <input class="fi" type="text" value=${to} onInput=${e=>setTo(e.target.value)} placeholder="billing@brand.com"/>
          </div>
          <div>
            <div class="fi-lbl">CC (optional)</div>
            <input class="fi" type="text" data-k="cc" value=${form.cc||''} onInput=${e=>set('cc',e.target.value)} onFocus=${e=>{lastField.current=e.target;}} placeholder="accounts@brand.com"/>
          </div>
        </div>

        <div class="fi-group">
          <div class="fi-lbl">Subject</div>
          <input class="fi" type="text" data-k="subject" value=${form.subject||''} onInput=${e=>set('subject',e.target.value)} onFocus=${e=>{lastField.current=e.target;}}/>
        </div>

        <div style=${{display:'flex',flexWrap:'wrap',gap:5,margin:'2px 0 14px'}}>
          <span style=${{fontSize:11,color:'var(--t3)',alignSelf:'center',marginRight:2}}>Insert:</span>
          ${INVOICE_EMAIL_TOKENS.map(([tok,desc])=>h`<button key=${tok} type="button" title=${desc}
            onClick=${()=>insertToken(tok)}
            style=${{padding:'3px 8px',fontSize:10.5,fontFamily:"'JetBrains Mono',monospace",borderRadius:6,border:'1px solid var(--bd)',background:'var(--bg2)',color:'var(--t2)',cursor:'pointer'}}>${tok}</button>`)}
        </div>

        ${TA({label:'Greeting (large headline)',k:'greeting',rows:1})}
        ${TA({label:'Opening paragraph',k:'intro',rows:3})}
        ${TA({label:'Highlighted note (leave blank to hide)',k:'note',rows:3,hint:"Prefilled from the invoice's own note. Good place to summarise what the attached reports cover."})}

        <button class="btn-sec" style=${{padding:'6px 11px',fontSize:11.5,marginBottom:showMore?14:4}} onClick=${()=>setShowMore(v=>!v)}>
          <i class=${'ti ti-chevron-'+(showMore?'up':'down')}></i>${showMore?'Hide':'Edit'} the rest of the email
        </button>
        ${showMore&&h`<div style=${{paddingLeft:12,borderLeft:'2px solid var(--bd)'}}>
          ${TA({label:'Portal button label',k:'cta_label',rows:1})}
          ${TA({label:'Payment-timing line',k:'due_line',rows:2})}
          ${TA({label:'"Anything off?" box',k:'reply_note',rows:2})}
          ${TA({label:'Sign-off',k:'signoff',rows:1})}
          ${TA({label:'Sign-off name',k:'signoff_name',rows:1})}
          ${TA({label:'Footer line (under the GSTIN)',k:'footer_note',rows:2})}
          <div style=${{fontSize:11,color:'var(--t3)',marginTop:-4,marginBottom:10}}>
            ${'The invoice table, GST/TDS breakdown, bank & UPI details and the signed-contract link are always included — they\'re built from the invoice itself, not from this copy.'}
          </div>
        </div>`}

        <div style=${{marginTop:18,paddingTop:16,borderTop:'1px solid var(--bd)'}}>
          <div style=${{fontSize:13,fontWeight:600,color:'var(--t1)',marginBottom:2}}>Attachments${attachCount?h` <span style=${{color:'#ff00ee'}}>· ${attachCount}</span>`:''}</div>
          <div style=${{fontSize:11.5,color:'var(--t3)',marginBottom:12}}>Files are uploaded to your report storage, then attached to the email.</div>

          <label style=${{display:'flex',alignItems:'center',gap:9,padding:'9px 11px',border:'1px solid var(--bd)',borderRadius:8,marginBottom:6,cursor:'pointer',fontSize:12.5}}>
            <input type="checkbox" checked=${attachInvoice} onChange=${e=>setAttachInvoice(e.target.checked)}/>
            <i class="ti ti-file-invoice" style=${{color:'#ff00ee',fontSize:15}}></i>
            <span style=${{flex:1}}>Invoice PDF <span style=${{color:'var(--t3)'}}>— generated fresh when you hit Send</span></span>
          </label>

          ${reportsLoading?h`<div style=${{fontSize:12,color:'var(--t3)',padding:'6px 2px'}}>Looking for saved reports…</div>`
            :reports.length===0?h`<div style=${{fontSize:11.5,color:'var(--t3)',padding:'6px 2px'}}>No saved report PDFs for ${client?.name||'this client'} yet — generate one from the Reports or SEO tab and it'll show up here.</div>`
            :reports.map(r=>h`<label key=${r.key} style=${{display:'flex',alignItems:'center',gap:9,padding:'9px 11px',border:'1px solid var(--bd)',borderRadius:8,marginBottom:6,cursor:'pointer',fontSize:12.5}}>
              <input type="checkbox" checked=${!!picked[r.key]} onChange=${e=>setPicked(p=>({...p,[r.key]:e.target.checked}))}/>
              <i class=${'ti '+(r.kind==='SEO report'?'ti-trending-up':'ti-chart-bar')} style=${{color:'var(--t3)',fontSize:15}}></i>
              <span style=${{flex:1,minWidth:0}}>${r.kind} <span style=${{color:'var(--t3)'}}>· ${r.label}</span></span>
            </label>`)}

          <div
            onDragOver=${e=>{e.preventDefault();setDragOver(true);}}
            onDragLeave=${()=>setDragOver(false)}
            onDrop=${e=>{e.preventDefault();setDragOver(false);addFiles(e.dataTransfer?.files);}}
            onClick=${()=>fileInput.current?.click()}
            style=${{marginTop:8,padding:'14px 12px',border:'1px dashed '+(dragOver?'#ff00ee':'var(--bd)'),background:dragOver?'rgba(255,0,238,.06)':'transparent',borderRadius:8,textAlign:'center',cursor:'pointer',fontSize:12,color:'var(--t3)'}}>
            <i class="ti ti-paperclip" style=${{fontSize:15,marginRight:6}}></i>Drop files here or click to browse <span style=${{opacity:.7}}>· up to 15MB each</span>
          </div>
          <input ref=${fileInput} type="file" multiple style=${{display:'none'}} onChange=${e=>{addFiles(e.target.files);e.target.value='';}}/>
          ${files.map((f,i)=>h`<div key=${f.name+i} style=${{display:'flex',alignItems:'center',gap:9,padding:'7px 11px',background:'var(--bg2)',borderRadius:8,marginTop:6,fontSize:12}}>
            <i class="ti ti-file" style=${{color:'var(--t3)',fontSize:14}}></i>
            <span style=${{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${f.name}</span>
            <span style=${{color:'var(--t3)',fontSize:11}}>${(f.size/1024/1024).toFixed(1)} MB</span>
            <button class="icon-btn" style=${{padding:3}} onClick=${()=>setFiles(list=>list.filter((_,j)=>j!==i))}><i class="ti ti-x" style=${{fontSize:13}}></i></button>
          </div>`)}
        </div>

      </div>
      <div class="modal-foot" style=${{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
        <button class="btn-sec" style=${{padding:'7px 11px',fontSize:11.5}} onClick=${()=>saveTemplate('client')} disabled=${!!savingTpl||sending} title=${'Reuse this wording for every future '+(client?.name||'client')+' invoice'}>
          ${savingTpl==='client'?'Saving…':'Save for '+(client?.name||'client')}
        </button>
        <button class="btn-sec" style=${{padding:'7px 11px',fontSize:11.5}} onClick=${()=>saveTemplate('agency')} disabled=${!!savingTpl||sending} title="Reuse this wording for every client's invoice email">
          ${savingTpl==='agency'?'Saving…':'Save as agency default'}
        </button>
        <button class="btn-sec" style=${{padding:'7px 11px',fontSize:11.5}} onClick=${resetCopy} disabled=${sending}>Reset</button>
        <div style=${{flex:1,minWidth:8,fontSize:11.5,color:'var(--t3)',textAlign:'right'}}>${progress}</div>
        <button class="btn-sec" onClick=${onClose} disabled=${sending}>Cancel</button>
        <button class="btn-pri" onClick=${send} disabled=${sending}>
          ${sending?h`<i class="ti ti-loader-2 spinner"></i>Sending…`:h`<i class="ti ti-send"></i>Send${attachCount?` · ${attachCount} file${attachCount===1?'':'s'}`:''}`}
        </button>
      </div>
    </div>
  </div>`;
}

    // ── StatementOfAccount ──
function StatementOfAccount({client,invoices,agency,onClose,showToast}){
  const a=agency||{};
  const rows=useMemo(()=>(invoices||[]).filter(i=>!i.deleted_at&&i.status!=='cancelled'&&i.status!=='waived').slice().sort((a,b)=>(a.issued_on||a.period_start||'').localeCompare(b.issued_on||b.period_start||'')),[invoices]);
  const totals=useMemo(()=>{
    let billed=0,received=0,outstanding=0,tds=0,ded=0;
    rows.forEach(i=>{
      const amt=Number(i.amount)||0;const paid=Number(i.amount_paid)||0;const t=Number(i.tds_amount)||0;const o=Number(i.other_deduction)||0;
      if(i.type==='credit_note'){billed-=amt;received-=paid;return;}
      billed+=amt;received+=paid;tds+=t;ded+=o;
      const bal=amt-paid-t-o;
      if(bal>0&&(i.status==='due'||i.status==='overdue'||i.status==='partial'))outstanding+=bal;
    });
    return{billed,received,outstanding,tds,ded};
  },[rows]);
  const printStmt=()=>{document.body.classList.add('printing-stmt');setTimeout(()=>{window.print();document.body.classList.remove('printing-stmt');},50);};
  const sendWhatsApp=()=>{
    const phone=(client.contact_phone||'').replace(/[^\d]/g,'');
    // Send the client to THEIR portal Payments tab (same route family the
    // invoice WhatsApp share uses) — never the staff #/clients/<id> route.
    const msg=`Statement of account · ${client.name}\nOutstanding balance: ₹${fmtINR(totals.outstanding,false)}\n\nPlease tap the link to view your invoices and pay:\n${window.location.origin}${window.location.pathname}#/payments`;
    const base=phone?`https://wa.me/${phone}`:'https://wa.me/';
    window.open(`${base}?text=${encodeURIComponent(msg)}`,'_blank','noopener,noreferrer');
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box inv-modal">
      <div class="modal-head">
        <div>
          <div style=${{fontSize:14,fontWeight:600}}>Statement of account</div>
          <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:2}}>${client.name} · as of ${fmtDateLong(todayISO())}</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div class="inv-doc" style=${{position:'relative'}}>
          <div class="inv-strip"></div>
          <div class="inv-head">
            <div class="inv-h-l">
              <div class="inv-logo">A</div>
              <div class="inv-co-name">${a.legal_name||'Advance Media Solution'}</div>
              <div class="inv-co-meta" style=${{whiteSpace:'pre-line'}}>${[a.address_line_1,a.address_line_2,[a.city,a.state,a.pincode].filter(Boolean).join(', ')].filter(Boolean).join('\n')}${a.gstin?'\nGSTIN: '+a.gstin:''}</div>
            </div>
            <div class="inv-h-r">
              <div class="inv-title">Statement</div>
              <div class="inv-num">As of ${fmtDateLong(todayISO())}</div>
            </div>
          </div>
          <div class="inv-billto-row">
            <div class="inv-billto">
              <div class="inv-section-lbl">For</div>
              <div class="name">${client.name}</div>
              <div class="addr">${client.bill_address||''}</div>
              ${client.gstin&&h`<div class="gst">GSTIN: ${client.gstin}</div>`}
            </div>
            <div class="inv-billto" style=${{textAlign:'right'}}>
              <div class="inv-section-lbl">Outstanding balance</div>
              <div style=${{fontFamily:"'Fraunces',Georgia,serif",fontSize:32,fontWeight:300,color:totals.outstanding>0?'#B33A1A':'#2D5F3F',letterSpacing:'-.02em',marginTop:6,fontVariationSettings:'"opsz" 96'}}>₹${fmtINR(totals.outstanding)}</div>
              <div style=${{fontSize:12.5,color:'#7A7165',marginTop:4}}>${totals.outstanding>0?'Pending payment':'All clear · paid up'}</div>
            </div>
          </div>
          <table class="inv-items">
            <thead><tr>
              <th style=${{width:28}}>#</th>
              <th style=${{width:78}}>Date</th>
              <th>Invoice</th>
              <th class="num" style=${{width:90}}>Billed</th>
              <th class="num" style=${{width:90}}>Received</th>
              <th class="num" style=${{width:90}}>Balance</th>
            </tr></thead>
            <tbody>
              ${rows.map((i,n)=>{const amt=Number(i.amount)||0;const paid=Number(i.amount_paid)||0;const t=Number(i.tds_amount)||0;const bal=i.status==='paid'?0:(amt-paid-t-(Number(i.other_deduction)||0));const isCN=i.type==='credit_note';return h`<tr key=${i.id}>
                <td class="num">${n+1}</td>
                <td>${fmt(i.issued_on||i.period_start)}</td>
                <td class="desc"><b>${i.invoice_number}</b><span class="sub">${i.period_label||fmtMonthYear(i.period_start)||''}${isCN?' · credit note':''} · ${i.status}</span></td>
                <td class="num">${isCN?'−':''}₹${fmtINR(amt,false)}</td>
                <td class="num">${isCN?'−':''}₹${fmtINR(paid,false)}</td>
                <td class="num">${bal>0?'₹'+fmtINR(bal,false):'—'}</td>
              </tr>`;})}
            </tbody>
          </table>
          <div class="inv-tot-row">
            <div class="inv-tot">
              <div class="l"><span>Total billed</span><span class="v">₹ ${fmtINR(totals.billed)}</span></div>
              <div class="l"><span>Total received</span><span class="v">₹ ${fmtINR(totals.received)}</span></div>
              ${totals.tds>0&&h`<div class="l muted"><span>TDS deducted</span><span class="v">₹ ${fmtINR(totals.tds)}</span></div>`}
              ${totals.ded>0&&h`<div class="l muted"><span>Other deductions</span><span class="v">₹ ${fmtINR(totals.ded)}</span></div>`}
              <div class="l tot"><span>${totals.outstanding>0?'Balance due':'Balance'}</span><span class="v">₹ ${fmtINR(totals.outstanding)}</span></div>
            </div>
          </div>
          <div class="inv-words"><b>In words:</b> ${numToIndianWords(totals.outstanding)}</div>
          <div class="inv-thanks">Generated ${fmtDateLong(todayISO())} · for any queries, contact ${a.contact_email||a.contact_phone||'your account manager'}.</div>
        </div>
      </div>
      <div class="modal-foot" style=${{justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
        <div></div>
        <div class="inv-actions">
          <button class="btn-sec" onClick=${printStmt}><i class="ti ti-printer"></i>Print / Save PDF</button>
          <button class="btn-sec" onClick=${sendWhatsApp} style=${{color:'#25D366'}}><i class="ti ti-brand-whatsapp"></i>WhatsApp</button>
        </div>
      </div>
    </div>
  </div>`;
}

    // ── Billable time → invoice lines (workstream I · migration 099) ──
// "Add billable time" pulls the client's uninvoiced, billable tracked time for a
// period and previews it as ORDINARY line items (hours × hourly rate). GST/TDS
// maths, invoice numbering, the PDF and the email are untouched — this only
// appends rows to form.line_items. Each generated row carries `_time` (the time
// entry ids); that key is stripped before saving and used to mark those entries
// invoiced once the invoice itself exists. Cancelling or deleting the invoice
// releases them again (DB trigger in 099), so nothing is ever billed twice.
// Fails open: if migration 099 isn't applied the button simply never appears.
const isMissingTimeRpc=(e)=>/PGRST202|could not find the function|does not exist|404/i.test(String((e&&(e.code||''))+' '+((e&&(e.message||e.details))||'')));
const TIME_RPC={ok:null};   // null = untested · true = available · false = not applied
const timeErr=(e)=>{
  const s=String((e&&(e.code||''))+' '+((e&&(e.message||e.details))||''));
  if(/time\.already_invoiced/.test(s))return 'Some of that time is already on another invoice.';
  if(/time\.client_mismatch/.test(s))return 'That time belongs to a different client.';
  if(/time\.not_billable/.test(s))return 'That time is marked non-billable.';
  if(/time\.running/.test(s))return 'A timer is still running on that time.';
  if(/invoice\.not_active/.test(s))return 'This invoice is cancelled or in the trash.';
  if(/auth\.forbidden|forbidden/.test(s))return 'Only an admin or manager can bill tracked time.';
  if(/not_found/.test(s))return 'That invoice or time entry is gone — reload.';
  return (e&&e.message)||'Something went wrong';
};
const round2=(n)=>Math.round((Number(n)||0)*100)/100;
const fmtMins=(n)=>{n=Math.round(Number(n)||0);const hh=Math.floor(n/60),mm=n%60;return n<=0?'0m':(hh?hh+'h':'')+(hh&&mm?' ':'')+(mm?mm+'m':'');};
const TIME_GROUPS=[['task','One line per task'],['task_member','Task × person'],['member','One line per person'],['total','A single line']];

function BillableTimeModal({client,agency,periodStart,onClose,onAdd,showToast}){
  const seed=periodStart||todayISO();
  const mStart=String(seed).slice(0,7)+'-01';
  const mEnd=(()=>{const d=new Date(mStart+'T00:00:00');d.setMonth(d.getMonth()+1);d.setDate(0);return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;})();
  const[from,setFrom]=useState(mStart);
  const[to,setTo]=useState(mEnd);
  const[group,setGroup]=useState('task');
  const[onlyApproved,setOnlyApproved]=useState(false);
  const[data,setData]=useState(null);
  const[rows,setRows]=useState([]);
  const[loading,setLoading]=useState(true);
  const[err,setErr]=useState('');
  const load=useCallback(async()=>{
    setLoading(true);setErr('');
    try{
      const d=await rpcCall('time_billable_summary',{p_client_id:client.id,p_from:from,p_to:to,p_group:group,p_only_approved:onlyApproved});
      TIME_RPC.ok=true;
      setData(d||null);
      setRows((d&&Array.isArray(d.lines)?d.lines:[]).map((l,i)=>({
        key:String(l.key||i),on:!l.missing_rate,description:l.description||'Professional services',
        hours:Number(l.hours)||0,minutes:Number(l.minutes)||0,rate:l.rate==null?'':String(l.rate),
        entry_ids:Array.isArray(l.entry_ids)?l.entry_ids:[],missing:!!l.missing_rate,
      })));
    }catch(e){
      if(isMissingTimeRpc(e)){TIME_RPC.ok=false;setErr('missing');}
      else setErr(timeErr(e));
    }finally{setLoading(false);}
  },[client.id,from,to,group,onlyApproved]);
  useEffect(()=>{load();},[load]);
  const setRow=(k,patch)=>setRows(rs=>rs.map(r=>r.key===k?{...r,...patch}:r));
  const amountOf=(r)=>round2(r.hours*(Number(r.rate)||0));
  const chosen=rows.filter(r=>r.on&&Number(r.rate)>0&&r.hours>0);
  const total=chosen.reduce((s,r)=>s+amountOf(r),0);
  const add=()=>{
    if(!chosen.length){alert('Tick at least one line with an hourly rate.');return;}
    onAdd(chosen.map(r=>({
      description:r.description.trim()||'Professional services',
      hsn_sac:agency?.default_hsn_sac||'998314',
      qty:r.hours,rate:Number(r.rate),amount:amountOf(r),
      _time:r.entry_ids,
    })));
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:780}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>Add billable time</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Uninvoiced billable time tracked for ${client.name}. Lines are added as normal invoice lines — GST is worked out exactly as always.</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div class="fi-grid fi-group" style=${{gridTemplateColumns:'1fr 1fr 1fr'}}>
          <div><div class="fi-lbl">From</div><input class="fi" type="date" value=${from} onInput=${e=>setFrom(e.target.value)}/></div>
          <div><div class="fi-lbl">To</div><input class="fi" type="date" value=${to} onInput=${e=>setTo(e.target.value)}/></div>
          <div><div class="fi-lbl">Group as</div>
            <select class="fi fi-select" value=${group} onChange=${e=>setGroup(e.target.value)}>
              ${TIME_GROUPS.map(([k,l])=>h`<option key=${k} value=${k}>${l}</option>`)}
            </select></div>
        </div>
        <label style=${{display:'inline-flex',alignItems:'center',gap:6,fontSize:12,color:'var(--t2)',marginBottom:10}}>
          <input type="checkbox" checked=${onlyApproved} onChange=${e=>setOnlyApproved(e.target.checked)} style=${{accentColor:'#ff00ee'}}/>
          Only time on approved timesheets
        </label>

        ${loading?h`<div style=${{padding:'22px 0',textAlign:'center',color:'var(--t3)',fontSize:13}}>Loading tracked time…</div>`
          :err==='missing'?h`<div style=${{padding:'22px 0',textAlign:'center',color:'var(--t3)',fontSize:13}}>Time tracking isn't switched on yet.</div>`
          :err?h`<div class="err"><i class="ti ti-alert-circle"></i>${err}</div>`
          :rows.length===0?h`<div style=${{padding:'22px 0',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)',borderRadius:8}}>
              No uninvoiced billable time for ${client.name} in this period.</div>`
          :h`<div>
            <table class="inv-line-tbl">
              <thead><tr>
                <th style=${{width:28}}></th>
                <th>Description</th>
                <th class="num" style=${{width:80}}>Hours</th>
                <th class="num" style=${{width:110}}>Rate (₹)</th>
                <th class="num" style=${{width:110}}>Amount</th>
              </tr></thead>
              <tbody>
                ${rows.map(r=>h`<tr key=${r.key} style=${r.on?null:{opacity:.5}}>
                  <td style=${{textAlign:'center'}}><input type="checkbox" checked=${r.on} onChange=${e=>setRow(r.key,{on:e.target.checked})} style=${{accentColor:'#ff00ee'}}/></td>
                  <td><input value=${r.description} onInput=${e=>setRow(r.key,{description:e.target.value})}/>
                    <div style=${{fontSize:10.5,color:'var(--t3)',padding:'2px 6px'}}>${fmtMins(r.minutes)} tracked${r.missing?' · no hourly rate set — type one':''}</div></td>
                  <td class="num">${r.hours}</td>
                  <td class="num"><input type="number" min="0" step="50" value=${r.rate} placeholder="0" onInput=${e=>setRow(r.key,{rate:e.target.value})}/></td>
                  <td class="amt">${fmtINR(amountOf(r))}</td>
                </tr>`)}
              </tbody>
            </table>
            <div style=${{marginTop:12,padding:'10px 12px',background:'var(--bg2)',borderRadius:8,fontSize:12.5,color:'var(--t2)',display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
              <span>${chosen.length} line${chosen.length===1?'':'s'} · ${fmtMins(chosen.reduce((s,r)=>s+r.minutes,0))} of tracked time</span>
              <span>Adds <strong style=${{color:'#ff00ee'}}>₹${fmtINR(total,false)}</strong> before GST</span>
            </div>
            ${data&&data.missing_rate_minutes>0&&h`<div style=${{marginTop:8,fontSize:11.5,color:'#B45309'}}>
              ${fmtMins(data.missing_rate_minutes)} has no hourly rate yet — set rates in Timesheets → Rates, or type a rate above.</div>`}
          </div>`}
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose}>Cancel</button>
        <button class="btn-pri" disabled=${loading||!chosen.length} onClick=${add}>Add ${chosen.length||''} line${chosen.length===1?'':'s'}</button>
      </div>
    </div>
  </div>`;
}

    // ── InvoiceEditor ──
// Two kinds of invoice, each with its own number series (migration 137):
// 'gst' = Tax Invoice (A-series), 'non_gst' = Bill without GST (B-series).
const INVOICE_KINDS={gst:{label:'GST tax invoice',rpc:'inv_get_next_number',ph:'A00107'},non_gst:{label:'Non-GST bill',rpc:'inv_get_next_bill_number',ph:'B00001'}};
// The kind of a client's most recent invoice — the default for their next one.
function lastTaxKind(list,clientId){
  const mine=(list||[]).filter(i=>(!clientId||String(i.client_id)===String(clientId))&&!i.deleted_at&&(i.type||'invoice')==='invoice'&&i.tax_kind);
  mine.sort((a,b)=>String(b.issued_on||'').localeCompare(String(a.issued_on||'')));
  return mine[0]?.tax_kind||null;
}
function InvoiceEditor({client,agency,existing,onClose,onSaved,autoTime,defaultKind}){
  // Defaults: if editing, hydrate from `existing`; if creating, sane defaults.
  const today=new Date();
  const firstOfMonth=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-01`;
  // Default due date (21 Dec 2026): invoice date + the payment days of the client's monthly plan,
  // or + 7 days when there is no plan. Never in the past. Before, it was "the client's invoice
  // day of this month", which was usually already gone, so a new invoice was born overdue.
  const dueFor=(issuedISO,plan)=>{
    const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const base=new Date((issuedISO||todayISO())+'T00:00:00');
    let due;
    if(isNaN(base))due=new Date();
    else if(plan&&plan.due_day)due=new Date(base.getFullYear(),base.getMonth()+1,0); // plan says "last day of the month"
    else{const od=plan&&plan.due_offset_days!=null?Number(plan.due_offset_days):NaN;const days=Number.isFinite(od)&&od>=0?od:7;due=new Date(base.getFullYear(),base.getMonth(),base.getDate()+days);}
    const out=iso(due);const t0=todayISO();
    return out<t0?t0:out;
  };
  const defaultDue=dueFor(todayISO(),null);
  const seedItems=()=>{
    if(existing&&Array.isArray(existing.line_items)&&existing.line_items.length)return existing.line_items.map(it=>({...it}));
    const monthly=client.monthly_retainer||client.retainer_amount||0;
    return[{description:`Monthly retainer · ${fmtMonthYear(firstOfMonth)}`,hsn_sac:agency?.default_hsn_sac||'998314',qty:1,rate:monthly||''}];
  };
  const[form,setForm]=useState(()=>({
    invoice_number:existing?.invoice_number||'',
    tax_kind:existing?.tax_kind||defaultKind||(client.gst_applicable===false?'non_gst':'gst'),
    issued_on:existing?.issued_on||todayISO(),
    period_start:existing?.period_start||firstOfMonth,
    period_label:existing?.period_label||'',
    due_date:existing?.due_date||defaultDue,
    discount_amount:existing?.discount_amount||0,
    gst_rate:existing?.gst_rate??(client.gst_applicable===false?0:Number(agency?.default_gst_rate)||18),
    tds_rate:existing?.tds_rate??(client.gstin?2:0), // default 2% TDS for B2B (client has GSTIN), 0% otherwise
    notes:existing?.notes||'',
    terms:existing?.terms||agency?.invoice_terms||'Payment due within 7 days of invoice date.',
    project_phase:existing?.project_phase||(client.retainer_type==='project'?'advance':''),
    line_items:seedItems(),
  }));
  const[saving,setSaving]=useState(false);
  // New invoice only: the due date follows the invoice date until someone types a due date.
  const dueTouched=useRef(!!existing);
  const planRef=useRef(null);
  useEffect(()=>{
    if(existing)return;
    let off=false;
    rpcCall('recurring_list',{p_client_id:client.id}).then(rows=>{
      if(off)return;
      planRef.current=(rows||[])[0]||null;
      if(planRef.current&&!dueTouched.current)setForm(f=>({...f,due_date:dueFor(f.issued_on,planRef.current)}));
    }).catch(()=>{});
    return()=>{off=true;};
  },[]);
  const[reservedNumber,setReservedNumber]=useState(existing?.invoice_number||null);
  // Billable time (migration 099) — see BillableTimeModal above.
  const[timeOpen,setTimeOpen]=useState(false);
  const[timeAvail,setTimeAvail]=useState(TIME_RPC.ok);
  const[linkedTime,setLinkedTime]=useState(null);   // time already marked against this invoice
  const[linkBusy,setLinkBusy]=useState(false);
  const loadLinkedTime=useCallback(async()=>{
    if(!existing?.id||TIME_RPC.ok===false)return;
    try{
      const d=await rpcCall('time_invoice_entries',{p_invoice_id:existing.id});
      TIME_RPC.ok=true;setTimeAvail(true);setLinkedTime(d||null);
    }catch(e){
      if(isMissingTimeRpc(e)){TIME_RPC.ok=false;setTimeAvail(false);}
      else if(/auth\.forbidden|forbidden/.test(String(e?.code||'')+' '+String(e?.message||'')))setTimeAvail(false);
    }
  },[existing?.id]);
  useEffect(()=>{loadLinkedTime();},[loadLinkedTime]);
  useEffect(()=>{if(autoTime&&TIME_RPC.ok!==false)setTimeOpen(true);},[autoTime]);
  const addTimeLines=(lines)=>{
    setTimeOpen(false);
    if(!lines||!lines.length)return;
    setForm(f=>({...f,line_items:[...f.line_items,...lines]}));
  };
  const releaseTime=async()=>{
    if(!existing?.id||!confirm('Release this tracked time from the invoice? It becomes billable again — the invoice lines stay as they are.'))return;
    setLinkBusy(true);
    try{
      await rpcCall('time_unmark_invoiced',{p_invoice_id:existing.id});
      setLinkedTime({count:0,minutes:0,entries:[]});
    }catch(e){alert('Could not release the time: '+timeErr(e));}
    finally{setLinkBusy(false);}
  };
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const updateItem=(i,k,v)=>setForm(f=>({...f,line_items:f.line_items.map((it,j)=>j===i?{...it,[k]:v}:it)}));
  const addItem=()=>setForm(f=>({...f,line_items:[...f.line_items,{description:'',hsn_sac:agency?.default_hsn_sac||'998314',qty:1,rate:''}]}));
  const removeItem=(i)=>setForm(f=>({...f,line_items:f.line_items.filter((_,j)=>j!==i)}));
  // Reserve the next number from the kind's own series (only when creating).
  // Each kind is reserved at most once, so flipping the switch back and forth
  // doesn't burn numbers.
  const reservedByKind=useRef({});
  useEffect(()=>{
    if(existing)return;
    const kind=form.tax_kind;
    const have=reservedByKind.current[kind];
    if(have){setReservedNumber(have);set('invoice_number',have);return;}
    set('invoice_number','');
    rpcCall(INVOICE_KINDS[kind].rpc).then(data=>{
      if(data){reservedByKind.current[kind]=data;setReservedNumber(data);setForm(f=>f.tax_kind===kind?{...f,invoice_number:data}:f);}
    }).catch(()=>{});
  },[form.tax_kind]);
  const setKind=(kind)=>{
    if(existing||kind===form.tax_kind)return;
    setForm(f=>({...f,tax_kind:kind,gst_rate:kind==='gst'&&!(Number(f.gst_rate)>0)?(Number(agency?.default_gst_rate)||18):f.gst_rate}));
  };
  const isBill=form.tax_kind==='non_gst';
  const totals=useMemo(()=>{
    const t=calcInvoiceTotals({
      lineItems:form.line_items,
      gstRate:form.tax_kind==='non_gst'?0:form.gst_rate,
      discount:form.discount_amount,
      agencyState:agency?.state,
      clientState:client.state,
      placeOfSupply:client.place_of_supply||client.state,
      agencyGstin:agency?.gstin,
      clientGstin:client.gstin,
    });
    // Refine supplyType: B2B if client has GSTIN, else B2C; EXPWOP stays as set.
    if(t.supplyType!=='EXPWOP')t.supplyType=client.gstin?'B2B':'B2C';
    // TDS is computed on the taxable value (pre-GST) per Indian tax convention.
    t.tdsRate=Number(form.tds_rate)||0;
    t.tdsAmount=Math.round(t.taxable*t.tdsRate)/100;
    t.netReceivable=t.total-t.tdsAmount;
    return t;
  },[form.line_items,form.gst_rate,form.tax_kind,form.discount_amount,form.tds_rate,agency?.state,agency?.gstin,client.state,client.place_of_supply,client.gstin]);
  const submit=async()=>{
    if(!form.invoice_number?.trim()){alert('Invoice number required');return;}
    if(form.line_items.length===0){alert('Add at least one line item');return;}
    if(!form.line_items.every(it=>it.description?.trim()&&Number(it.qty)>0&&Number(it.rate)>=0)){alert('Every line needs a description, quantity > 0, and a rate.');return;}
    if(!form.due_date){alert('Due date required');return;}
    setSaving(true);
    try{
      const today=todayISO();
      const baseStatus=existing?.status||(form.due_date<today?'overdue':'due');
      const payload={
        client_id:client.id,
        tax_kind:form.tax_kind,
        invoice_number:form.invoice_number.trim(),
        issued_on:form.issued_on,
        period_start:form.period_start,
        period_label:form.period_label?.trim()||null,
        amount:totals.total,
        subtotal:totals.subtotal,
        discount_amount:totals.discount,
        taxable_value:totals.taxable,
        gst_rate:totals.gstRate,
        cgst_amount:totals.cgst,
        sgst_amount:totals.sgst,
        igst_amount:totals.igst,
        supply_type:totals.supplyType,
        tds_rate:totals.tdsRate,
        tds_amount:totals.tdsAmount,
        hsn_sac:form.line_items[0]?.hsn_sac||agency?.default_hsn_sac||'998314',
        // `_time` (tracked-entry ids on a billable-time line) is a local marker —
        // it never reaches the invoice row, the PDF or the email.
        line_items:form.line_items.map(({_time,...it})=>({...it,qty:Number(it.qty)||0,rate:Number(it.rate)||0,amount:(Number(it.qty)||0)*(Number(it.rate)||0)})),
        due_date:form.due_date,
        project_phase:form.project_phase||null,
        status:baseStatus,
        notes:form.notes?.trim()||null,
        terms:form.terms?.trim()||null,
        place_of_supply:client.place_of_supply||client.state||null,
        agency_snapshot:buildAgencySnapshot(agency),
        client_snapshot:buildClientSnapshot(client),
      };
      let saved;
      if(existing){
        saved=await rpcCall('inv_update',{p_id:existing.id,p_data:payload});
        logActivity({action:'update',table_name:'invoices',record_id:String(existing.id),record_label:form.invoice_number,changes:null});
      }else{
        saved=await rpcCall('inv_create',{p_data:payload});
        logActivity({action:'insert',table_name:'invoices',record_id:String(saved?.id||''),record_label:form.invoice_number,changes:null});
        // Notify client portal
        try{insertNotif(client.name,'🧾 New invoice from AMS','Invoice '+form.invoice_number+' for ₹'+fmtINR(totals.total,false)+' is ready in your Payments tab.','info',client.name,null,'invoice',saved?.id);}catch(_){}
        // The email is NOT fired here any more. It used to go out silently the
        // instant an invoice was created, which meant the client got an
        // attachment-less mail before anyone could add the month's reports —
        // and a second one if you then used the composer. ClientInvoices now
        // opens InvoiceEmailComposer on save instead, so the send is one
        // deliberate click with the reports attached.
      }
      // Now that the invoice exists, stamp the tracked time as invoiced so it
      // can't be billed twice. The invoice is already saved at this point, so a
      // failure here is reported, never rolled back.
      const timeIds=form.line_items.reduce((a,it)=>Array.isArray(it._time)?a.concat(it._time):a,[]);
      if(timeIds.length&&saved?.id){
        try{await rpcCall('time_mark_invoiced',{p_invoice_id:saved.id,p_entry_ids:timeIds});}
        catch(e2){
          console.warn('[invoice] could not mark time invoiced',e2);
          if(!isMissingTimeRpc(e2))alert('Invoice '+form.invoice_number+' was saved, but the tracked time could not be marked as invoiced:\n\n'+timeErr(e2)+'\n\nThe lines are on the invoice — open Timesheets to check that time.');
        }
      }
      onSaved(saved);
    }catch(e){console.error('[invoice] save failed',e);alert('Failed to save: '+(e?.message||e));}
    finally{setSaving(false);}
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:720}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>${existing?(isBill?'Edit non-GST bill':'Edit GST invoice'):(isBill?'New non-GST bill':'New GST invoice')}</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>For ${client.name} ${totals.supplyType==='EXPWOP'?'· Export (zero-rated)':totals.cgst>0?'· Intra-state (CGST + SGST)':totals.igst>0?'· Inter-state (IGST)':'· No GST'}</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div class="fi-group">
          <div class="fi-lbl">Kind</div>
          <div style=${{display:'flex',gap:6,flexWrap:'wrap'}}>
            ${Object.entries(INVOICE_KINDS).map(([k,v])=>h`<button key=${k} type="button" class="btn-sec" disabled=${!!existing&&form.tax_kind!==k} onClick=${()=>setKind(k)} style=${{padding:'6px 12px',fontSize:12,borderColor:form.tax_kind===k?'#ff00ee':'var(--bd)',background:form.tax_kind===k?'rgba(255,0,238,.12)':'transparent',color:form.tax_kind===k?'var(--t1)':'var(--t2)',fontWeight:form.tax_kind===k?600:500}}>${v.label}</button>`)}
          </div>
          <div style=${{fontSize:11,color:'var(--t3)',marginTop:5}}>${isBill?'Bills have their own B-series numbers and carry no GST.':'Tax invoices use the A-series numbers and appear in the GSTR-1 export.'}${existing?' The kind is fixed once saved.':''}</div>
        </div>
        <div class="fi-grid fi-group" style=${{gridTemplateColumns:'1fr 1fr 1fr'}}>
          <div><div class="fi-lbl">${isBill?'Bill number':'Invoice number'}</div><input class="fi" type="text" value=${form.invoice_number} onInput=${e=>set('invoice_number',e.target.value)} placeholder=${INVOICE_KINDS[form.tax_kind].ph}/></div>
          <div><div class="fi-lbl">Issued on</div><input class="fi" type="date" value=${form.issued_on} onInput=${e=>{const v=e.target.value;setForm(f=>({...f,issued_on:v,...(dueTouched.current||!v?{}:{due_date:dueFor(v,planRef.current)})}));}}/></div>
          <div><div class="fi-lbl">Due date</div><input class="fi" type="date" value=${form.due_date} onInput=${e=>{dueTouched.current=true;set('due_date',e.target.value);}}/></div>
        </div>
        ${client.retainer_type==='project'&&h`<div class="fi-group"><div class="fi-lbl"><i class="ti ti-rocket" style=${{fontSize:12,marginRight:4,color:'#A8009C'}}></i>Project milestone</div><select class="fi fi-select" value=${form.project_phase} onChange=${e=>set('project_phase',e.target.value)}><option value="">— Not a milestone —</option><option value="advance">Advance — unlocks the build on payment</option><option value="balance">Balance — unlocks handoff on payment</option></select></div>`}
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Period start</div><input class="fi" type="date" value=${form.period_start} onInput=${e=>set('period_start',e.target.value)}/></div>
          <div><div class="fi-lbl">Period label (optional)</div><input class="fi" type="text" value=${form.period_label} onInput=${e=>set('period_label',e.target.value)} placeholder=${fmtMonthYear(form.period_start)}/></div>
        </div>

        <div class="fi-lbl" style=${{marginTop:14}}>Line items</div>
        <table class="inv-line-tbl">
          <thead><tr>
            <th style=${{width:'45%'}}>Description</th>
            <th style=${{width:90}}>HSN/SAC</th>
            <th class="num" style=${{width:60}}>Qty</th>
            <th class="num" style=${{width:110}}>Rate (₹)</th>
            <th class="num" style=${{width:110}}>Amount</th>
            <th class="rm"></th>
          </tr></thead>
          <tbody>
            ${form.line_items.map((it,i)=>h`<tr key=${i}>
              <td><input value=${it.description||''} placeholder="Monthly retainer · May 2026" onInput=${e=>updateItem(i,'description',e.target.value)}/></td>
              <td><input value=${it.hsn_sac||''} placeholder="998314" onInput=${e=>updateItem(i,'hsn_sac',e.target.value)}/></td>
              <td class="num"><input type="number" min="0" step="0.5" value=${it.qty||''} onInput=${e=>updateItem(i,'qty',e.target.value)}/></td>
              <td class="num"><input type="number" min="0" step="0.01" value=${it.rate||''} placeholder="0.00" onInput=${e=>updateItem(i,'rate',e.target.value)}/></td>
              <td class="amt">${fmtINR((Number(it.qty)||0)*(Number(it.rate)||0))}</td>
              <td class="rm"><button onClick=${()=>removeItem(i)} title="Remove"><i class="ti ti-x"></i></button></td>
            </tr>`)}
          </tbody>
        </table>
        <div style=${{display:'flex',gap:8,marginTop:4,flexWrap:'wrap'}}>
          <button class="btn-sec" style=${{padding:'6px 12px',fontSize:12}} onClick=${addItem}><i class="ti ti-plus"></i>Add line</button>
          ${timeAvail!==false&&h`<button class="btn-sec" style=${{padding:'6px 12px',fontSize:12}} onClick=${()=>setTimeOpen(true)} title="Bill the time your team tracked for this client"><i class="ti ti-clock-play"></i>Add billable time</button>`}
        </div>
        ${form.line_items.some(it=>Array.isArray(it._time)&&it._time.length)&&h`<div style=${{marginTop:8,fontSize:11.5,color:'var(--t3)'}}>
          <i class="ti ti-clock-check" style=${{fontSize:13,marginRight:4,color:'#15803D'}}></i>
          ${form.line_items.reduce((s,it)=>s+(Array.isArray(it._time)?it._time.length:0),0)} tracked time entries will be marked invoiced when you save.
        </div>`}
        ${linkedTime&&linkedTime.count>0&&h`<div style=${{marginTop:8,display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',fontSize:11.5,color:'var(--t2)'}}>
          <i class="ti ti-clock-check" style=${{fontSize:13,color:'#15803D'}}></i>
          ${fmtMins(linkedTime.minutes)} of tracked time (${linkedTime.count} ${linkedTime.count===1?'entry':'entries'}) is already billed on this invoice.
          <button class="btn-sec" style=${{padding:'3px 9px',fontSize:11}} disabled=${linkBusy} onClick=${releaseTime}>Release</button>
        </div>`}

        <div class="fi-grid fi-group" style=${{marginTop:18,gridTemplateColumns:'1fr 1fr 1fr'}}>
          <div><div class="fi-lbl">Discount (₹)</div><input class="fi" type="number" min="0" step="0.01" value=${form.discount_amount||0} onInput=${e=>set('discount_amount',e.target.value)}/></div>
          <div><div class="fi-lbl">GST rate (%) ${isBill?'— none on a bill':''}</div><input class="fi" type="number" min="0" max="28" step="0.5" value=${isBill?0:form.gst_rate} disabled=${isBill} onInput=${e=>set('gst_rate',e.target.value)}/></div>
          <div><div class="fi-lbl">TDS rate (%) ${client.gstin?'— B2B, default 2%':'— B2C, usually 0'}</div><input class="fi" type="number" min="0" max="30" step="0.1" value=${form.tds_rate} onInput=${e=>set('tds_rate',e.target.value)}/></div>
        </div>

        <div style=${{marginTop:14,padding:'12px 14px',background:'var(--bg2)',borderRadius:8,fontSize:12.5,color:'var(--t2)'}}>
          <div style=${{display:'grid',gridTemplateColumns:'1fr auto',rowGap:4,fontVariantNumeric:'tabular-nums'}}>
            <span>Subtotal</span><span>₹ ${fmtINR(totals.subtotal)}</span>
            ${totals.discount>0&&h`<span>− Discount</span><span>₹ ${fmtINR(totals.discount)}</span>`}
            <span>Taxable value</span><span>₹ ${fmtINR(totals.taxable)}</span>
            ${totals.cgst>0&&h`<span>+ CGST @ ${totals.gstRate/2}%</span><span>₹ ${fmtINR(totals.cgst)}</span>`}
            ${totals.sgst>0&&h`<span>+ SGST @ ${totals.gstRate/2}%</span><span>₹ ${fmtINR(totals.sgst)}</span>`}
            ${totals.igst>0&&h`<span>+ IGST @ ${totals.gstRate}%</span><span>₹ ${fmtINR(totals.igst)}</span>`}
            <span style=${{fontWeight:600,color:'var(--t1)',paddingTop:6,borderTop:'1px solid var(--bd)',marginTop:4}}>Invoice total</span><span style=${{fontWeight:600,color:'var(--t1)',paddingTop:6,borderTop:'1px solid var(--bd)',marginTop:4,fontSize:14}}>₹ ${fmtINR(totals.total)}</span>
            ${totals.tdsAmount>0&&h`<span style=${{color:'#B45309'}}>− TDS @ ${totals.tdsRate}% (deducted by client)</span><span style=${{color:'#B45309'}}>₹ ${fmtINR(totals.tdsAmount)}</span>`}
            ${totals.tdsAmount>0&&h`<span style=${{fontWeight:600,color:'#ff00ee',paddingTop:6,borderTop:'1px dashed var(--bd)',marginTop:4}}>Net receivable</span><span style=${{fontWeight:600,color:'#ff00ee',paddingTop:6,borderTop:'1px dashed var(--bd)',marginTop:4,fontSize:14}}>₹ ${fmtINR(totals.netReceivable)}</span>`}
          </div>
          ${totals.tdsAmount>0&&h`<div style=${{marginTop:8,fontSize:11,color:'var(--t3)',fontStyle:'italic',lineHeight:1.4}}>TDS of ₹${fmtINR(totals.tdsAmount)} will be withheld by the client and credited to your PAN. The invoice shows ₹${fmtINR(totals.total)} but you'll receive ₹${fmtINR(totals.netReceivable)}.</div>`}
        </div>

        <div class="fi-group" style=${{marginTop:14}}>
          <div class="fi-lbl">Terms (printed on invoice)</div>
          <input class="fi" type="text" value=${form.terms} onInput=${e=>set('terms',e.target.value)}/>
        </div>
        <div class="fi-group">
          <div class="fi-lbl">Internal notes (not printed)</div>
          <input class="fi" type="text" value=${form.notes} onInput=${e=>set('notes',e.target.value)} placeholder="advance received, holiday discount, etc."/>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${saving}>Cancel</button>
        <button class="btn-pri" onClick=${submit} disabled=${saving}>${saving?'Saving…':existing?'Save changes':isBill?'Create bill':'Create invoice'}</button>
      </div>
      ${timeOpen&&h`<${BillableTimeModal} client=${client} agency=${agency} periodStart=${form.period_start} onClose=${()=>setTimeOpen(false)} onAdd=${addTimeLines}/>`}
    </div>
  </div>`;
}

    // ── RecordPaymentModal ──
function RecordPaymentModal({invoice,onClose,onSaved,showToast}){
  const r2=(n)=>Math.round((Number(n)||0)*100)/100;
  const total=Number(invoice?.amount)||0;
  const paid=Number(invoice?.amount_paid)||0;
  const oldTds=Number(invoice?.tds_amount)||0;
  const oldDed=Number(invoice?.other_deduction)||0;
  // TDS is worked out on the value before GST.
  const taxable=Number(invoice?.taxable_value)||Number(invoice?.subtotal)||total;
  const[tds,setTds]=useState(oldTds>0?String(oldTds):'');     // TDS on the whole invoice, not only this payment
  const[ded,setDed]=useState('');
  const[dedNote,setDedNote]=useState('');
  const[dedOpen,setDedOpen]=useState(false);
  const[typed,setTyped]=useState(null);                       // null = follow the balance
  const[method,setMethod]=useState('UPI');
  const[reference,setReference]=useState('');
  const[paidOn,setPaidOn]=useState(todayISO());
  const[saving,setSaving]=useState(false);
  const tdsN=Math.max(0,r2(tds)),dedN=dedOpen?Math.max(0,r2(ded)):0;
  const toCome=Math.max(0,r2(total-paid-oldDed-tdsN-dedN));   // what should reach the bank
  const amount=typed===null?String(toCome||''):typed;
  const amt=r2(amount);
  const short=r2(toCome-amt);
  const isFull=short<=1&&(amt>0||tdsN!==oldTds||dedN>0);      // the server settles within ₹1
  const tdsPct=taxable>0?Math.round(tdsN/taxable*10000)/100:0;
  const pickTds=(rate)=>setTds(rate?String(r2(taxable*rate/100)):'');
  // Less money typed than the balance: does the gap match a usual TDS rate?
  const gapRate=tdsN===0&&short>1?[1,2,5,10].find(x=>Math.abs(taxable*x/100-short)<=1):null;
  const chip=(on)=>({padding:'5px 11px',borderRadius:999,fontSize:12,fontWeight:500,cursor:'pointer',border:'1px solid '+(on?'#ff00ee':'var(--bd)'),background:on?'rgba(255,0,238,.12)':'var(--bg)',color:on?'#A8009C':'var(--t2)'});
  const save=async()=>{
    if(amt<0||(amt===0&&dedN===0&&tdsN===oldTds)){showToast('Enter an amount greater than 0');return;}
    if(dedN>0&&!dedNote.trim()){showToast('Write what the deduction was for');return;}
    if(tdsN+dedN+oldDed>total){showToast('TDS and deductions are more than the invoice total');return;}
    if(short<-1){if(!confirm(`Amount ₹${amt.toLocaleString('en-IN')} is more than the balance of ₹${toCome.toLocaleString('en-IN')}. Continue anyway?`))return;}
    setSaving(true);
    try{
      const data={invoice_id:invoice.id,amount:amt,paid_on:paidOn,method,reference:reference.trim()||null};
      if(tdsN!==oldTds)data.tds_amount=tdsN;
      if(dedN>0){data.deduction_amount=dedN;data.deduction_note=dedNote.trim();}
      await rpcCall('inv_payment_record',{p_data:data});
      const extra=(tdsN!==oldTds?' · TDS ₹'+tdsN:'')+(dedN>0?' · deduction ₹'+dedN+' ('+dedNote.trim()+')':'');
      logActivity({action:'insert',table_name:'invoice_payments',record_id:String(invoice.id),record_label:invoice.invoice_number+' · ₹'+amt+extra,changes:null});
      // Re-read the invoice (the trigger updated amount_paid/status).
      let fresh=null;
      try{fresh=await rpcCall('inv_get',{p_id:invoice.id});}catch(_){}
      onSaved(fresh||{...invoice,amount_paid:paid+amt,tds_amount:tdsN,other_deduction:oldDed+dedN,status:isFull?'paid':'partial'});
      showToast(isFull?'Paid in full ✓':amt>0?'Partial payment recorded':'Saved');
    }catch(e){console.error('[payment] failed',e);showToast('Failed to record payment: '+(e?.message||e));}
    finally{setSaving(false);}
  };
  const row=(l,v,c,b)=>h`<span style=${b?{fontWeight:600,color:'var(--t1)'}:{}}>${l}</span><span style=${{fontWeight:b?600:500,color:c||'var(--t1)',textAlign:'right'}}>${v}</span>`;
  const inr=(n)=>'₹'+Number(n).toLocaleString('en-IN');
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:440}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>Record payment</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${invoice?.invoice_number} · ${invoice?.client_snapshot?.name||''}</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div style=${{padding:'12px 14px',background:'var(--bg2)',borderRadius:8,marginBottom:14,fontSize:12.5,color:'var(--t2)',display:'grid',gridTemplateColumns:'auto auto',gap:'4px 14px',fontVariantNumeric:'tabular-nums'}}>
          ${row('Invoice total',inr(total))}
          ${paid>0&&row('Already received','− '+inr(paid),'#15803D')}
          ${tdsN>0&&row('TDS ('+tdsPct+'%)','− '+inr(tdsN),'#B45309')}
          ${oldDed+dedN>0&&row('Other deduction','− '+inr(r2(oldDed+dedN)),'#B45309')}
          ${row('Should come to bank',inr(toCome),toCome>0?'#B45309':'#15803D',true)}
        </div>
        <div class="fi-group">
          <div class="fi-lbl">TDS cut by the client</div>
          <div style=${{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
            <button type="button" style=${chip(tdsN===0)} onClick=${()=>pickTds(0)}>No TDS</button>
            ${[1,2,10].map(x=>h`<button type="button" key=${x} style=${chip(tdsN>0&&Math.abs(tdsN-r2(taxable*x/100))<0.01)} onClick=${()=>pickTds(x)}>${x}%</button>`)}
            <input class="fi" type="number" min="0" step="0.01" value=${tds} onInput=${e=>setTds(e.target.value)} placeholder="or ₹ amount" aria-label="TDS amount in rupees" style=${{flex:'1 1 110px',width:'auto',minWidth:100}}/>
          </div>
          <div style=${{fontSize:11,color:'var(--t3)',marginTop:4}}>Total TDS on this invoice, worked out on ${inr(taxable)} (before GST).</div>
        </div>
        <div class="fi-group">
          ${!dedOpen?h`<button type="button" style=${chip(false)} onClick=${()=>setDedOpen(true)}><i class="ti ti-plus" style=${{fontSize:12,marginRight:4}}></i>Other deduction</button>`
          :h`<div class="fi-lbl" style=${{display:'flex',justifyContent:'space-between'}}><span>Other deduction (₹) and what it was for</span><button type="button" onClick=${()=>{setDedOpen(false);setDed('');setDedNote('');}} style=${{background:'none',border:0,padding:0,color:'var(--t3)',cursor:'pointer',fontSize:11.5}}>Remove</button></div>
          <div style=${{display:'grid',gridTemplateColumns:'110px 1fr',gap:8}}>
            <input class="fi" type="number" min="0" step="0.01" value=${ded} onInput=${e=>setDed(e.target.value)} placeholder="₹" aria-label="Deduction amount"/>
            <input class="fi" type="text" value=${dedNote} onInput=${e=>setDedNote(e.target.value)} placeholder="e.g. print cost, bank charge, 1 reel less" aria-label="Reason for the deduction"/>
          </div>`}
        </div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Amount received (₹)</div><input class="fi" type="number" min="0" step="0.01" value=${amount} onInput=${e=>setTyped(e.target.value)} autoFocus/></div>
          <div><div class="fi-lbl">Paid on</div><input class="fi" type="date" value=${paidOn} onInput=${e=>setPaidOn(e.target.value)}/></div>
        </div>
        ${amt>0&&short>1&&h`<div class="fi-group" style=${{padding:'10px 12px',borderRadius:8,background:'rgba(180,83,9,.08)',fontSize:12.5,color:'#B45309',lineHeight:1.5}}>
          ${inr(short)} less than the balance.${gapRate?` That is exactly ${gapRate}% TDS.`:''}
          <div style=${{display:'flex',gap:6,flexWrap:'wrap',marginTop:6}}>
            ${gapRate&&h`<button type="button" style=${chip(true)} onClick=${()=>{setTyped(String(amt));pickTds(gapRate);}}>Mark as ${gapRate}% TDS</button>`}
            <button type="button" style=${chip(false)} onClick=${()=>{setTyped(String(amt));setDedOpen(true);setDed(String(r2(dedN+short)));}}>Mark as other deduction</button>
          </div>
        </div>`}
        <div class="fi-group">
          <div class="fi-lbl">Method</div>
          <select class="fi fi-select" value=${method} onChange=${e=>setMethod(e.target.value)}>
            <option>UPI</option>
            <option>Bank transfer</option>
            <option>Cash</option>
            <option>Cheque</option>
            <option>Razorpay</option>
            <option>Other</option>
          </select>
        </div>
        <div class="fi-group">
          <div class="fi-lbl">Reference (optional)</div>
          <input class="fi" type="text" value=${reference} onInput=${e=>setReference(e.target.value)} placeholder="UPI ref / bank ref / cheque no."/>
        </div>
        <div style=${{marginTop:6,padding:'10px 12px',borderRadius:8,fontSize:12,lineHeight:1.5,background:isFull?'rgba(15,128,61,.08)':amt>0?'rgba(29,78,216,.08)':'var(--bg2)',color:isFull?'#15803D':amt>0?'#1D4ED8':'var(--t3)'}}>
          ${isFull?h`<i class="ti ti-circle-check" style=${{marginRight:6}}></i>This will mark the invoice as <strong>PAID in full</strong>.${short<-1?' The amount is more than the balance.':''}`
            :amt>0?h`<i class="ti ti-info-circle" style=${{marginRight:6}}></i>This will mark as <strong>PARTIAL</strong> · ${inr(short)} will remain pending.`
            :h`<span>Enter an amount to see the new status.</span>`}
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${saving}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${saving||!(amt>0||dedN>0||tdsN!==oldTds)}>${saving?'Saving…':isFull?'Mark paid in full':amt>0?'Record payment':'Save'}</button>
      </div>
    </div>
  </div>`;
}

    // ── PaymentHistory ──
// Lists the individual invoice_payments rows (date / amount / mode / ref) via
// inv_payment_list (migration 060), with an admin-only delete through
// inv_payment_delete so a typo'd payment is correctable without SQL surgery.
// Renders nothing if the list RPC isn't available (older DB) or has no rows.
function PaymentHistory({invoice,canDelete,showToast,onChanged}){
  const[rows,setRows]=useState(null);     // null = loading/hidden
  const[busyId,setBusyId]=useState(null);
  const[canRemove,setCanRemove]=useState(true); // flips off if delete RPC missing
  const load=()=>{
    rpcCall('inv_payment_list',{p_invoice_id:invoice.id})
      .then(r=>setRows(Array.isArray(r)?r:[]))
      .catch(()=>setRows(null));
  };
  useEffect(load,[invoice.id,invoice.amount_paid,invoice.other_deduction]);
  if(window.amsUseLive)window.amsUseLive('invoice_payments',load); // live (212)
  const isFnMissing=(e)=>/PGRST202|could not find|404|function/i.test(String(e?.code||'')+' '+String(e?.message||''));
  const removePayment=async(p)=>{
    const when=p.paid_on?fmt(p.paid_on):'';
    if(!confirm(`Delete this payment of ₹${fmtINR(p.amount,false)}${when?' recorded on '+when:''}?\n\nThe invoice's paid amount and status will be recalculated automatically.${Number(p.deduction_amount)>0?' Its deduction of ₹'+fmtINR(p.deduction_amount,false)+' goes too.':''}${Number(invoice.tds_amount)>0?' TDS stays on the invoice: change it in Record payment if it was wrong.':''}`))return;
    setBusyId(p.id);
    try{
      await rpcCall('inv_payment_delete',{p_payment_id:p.id});
      logActivity({action:'delete',table_name:'invoice_payments',record_id:String(p.id),record_label:invoice.invoice_number+' · ₹'+fmtINR(p.amount,false),changes:null});
      let fresh=null;
      try{fresh=await rpcCall('inv_get',{p_id:invoice.id});}catch(_){}
      if(fresh)onChanged?.(fresh);
      load();
      showToast?.('Payment deleted — invoice recalculated');
    }catch(e){
      console.error('[payment-delete] failed',e);
      if(isFnMissing(e)){setCanRemove(false);showToast?.('Payment delete needs the latest DB migration');}
      else showToast?.('Delete failed: '+(e?.message||e));
    }finally{setBusyId(null);}
  };
  if(!rows||rows.length===0)return null;
  return h`<div style=${{marginTop:18,paddingTop:14,borderTop:'1px solid var(--bd)'}}>
    <div style=${{fontSize:12.5,fontWeight:600,color:'var(--t1)',marginBottom:8}}><i class="ti ti-cash-banknote" style=${{fontSize:14,marginRight:6,color:'#15803D',verticalAlign:'-2px'}}></i>Payments received</div>
    <div style=${{border:'1px solid var(--bd)',borderRadius:8,overflow:'auto',background:'var(--bg)'}}>
      <table style=${{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
        <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:10.5,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
          <th style=${{padding:'8px 12px',textAlign:'left'}}>Date</th>
          <th style=${{padding:'8px 12px',textAlign:'right'}}>Amount</th>
          <th style=${{padding:'8px 12px',textAlign:'left'}}>Mode</th>
          <th style=${{padding:'8px 12px',textAlign:'left'}}>Reference</th>
          ${canDelete&&canRemove&&h`<th style=${{padding:'8px 12px',width:42}}></th>`}
        </tr></thead>
        <tbody>
          ${rows.map(p=>h`<tr key=${p.id} style=${{borderTop:'1px solid var(--bd)'}}>
            <td style=${{padding:'8px 12px',color:'var(--t2)',whiteSpace:'nowrap'}}>${fmt(p.paid_on)}</td>
            <td style=${{padding:'8px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500,color:'var(--t1)'}}>₹${fmtINR(p.amount,false)}${Number(p.deduction_amount)>0&&h`<div style=${{fontSize:11,fontWeight:400,color:'#B45309'}}>− ₹${fmtINR(p.deduction_amount,false)} cut</div>`}</td>
            <td style=${{padding:'8px 12px',color:'var(--t2)'}}>${p.method||'—'}</td>
            <td style=${{padding:'8px 12px',color:'var(--t3)',fontSize:11.5,maxWidth:160,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${p.reference||p.razorpay_payment_id||(p.deduction_note?'':'—')}${p.deduction_note&&h`<div title=${p.deduction_note} style=${{color:'#B45309',overflow:'hidden',textOverflow:'ellipsis'}}>${p.deduction_note}</div>`}</td>
            ${canDelete&&canRemove&&h`<td style=${{padding:'8px 12px',textAlign:'right'}}>
              <button class="icon-btn" style=${{padding:4}} onClick=${()=>removePayment(p)} disabled=${busyId===p.id} title="Delete this payment (recalculates the invoice)">
                ${busyId===p.id?h`<i class="ti ti-loader-2 spinner" style=${{fontSize:13,color:'var(--t3)'}}></i>`:h`<i class="ti ti-trash" style=${{color:'var(--red)',fontSize:13}}></i>`}
              </button>
            </td>`}
          </tr>`)}
        </tbody>
      </table>
    </div>
  </div>`;
}

    // ── InvoiceViewer ──
function InvoiceViewer({invoice,onClose,onChanged,onEdit,onRenumber,showToast,canEdit=true,clients=[]}){
  const [inv,setInv]=useState(invoice);
  useEffect(()=>{setInv(invoice);},[invoice?.id]);
  const[linking,setLinking]=useState(false);
  const[relinkBusy,setRelinkBusy]=useState(false);
  const clientLinked=(clients||[]).some(c=>c.id===inv?.client_id);
  const reassignClient=async(c)=>{
    setRelinkBusy(true);
    try{
      const snap=buildClientSnapshot(c);
      const updated=await rpcCall('inv_reassign_client',{p_id:inv.id,p_client_id:c.id,p_snapshot:snap});
      const fresh={...inv,...(updated||{client_id:c.id,client_snapshot:snap})};
      logActivity({action:'update',table_name:'invoices',record_id:String(inv.id),record_label:inv.invoice_number+' · linked to '+c.name,changes:{client_id:{old:inv.client_id,new:c.id}}});
      setInv(fresh);onChanged?.(fresh);
      setLinking(false);showToast?.('Linked to '+c.name);
    }catch(e){console.error('[inv] reassign failed',e);showToast?.('Failed to link: '+(e?.message||e));}
    finally{setRelinkBusy(false);}
  };
  if(!inv)return null;
  const printIt=()=>{document.body.classList.add('printing-invoice');setTimeout(()=>{window.print();document.body.classList.remove('printing-invoice');},50);};
  const downloadPDF=async()=>{
    // Lazy-load html2pdf only when needed (~200KB).
    try{
      if(!window.html2pdf){
        await new Promise((res,rej)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';s.onload=res;s.onerror=rej;document.head.appendChild(s);});
      }
      const el=document.querySelector('.inv-modal .inv-doc');
      if(!el){showToast?.('Invoice not rendered');return;}
      await invoiceFontsReady();
      await window.html2pdf().from(el).set({margin:0,filename:'Invoice-'+inv.invoice_number+'.pdf',html2canvas:{scale:2,useCORS:true,backgroundColor:'#ffffff'},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}}).save();
    }catch(e){console.error('[pdf] failed',e);showToast?.('Could not generate PDF');}
  };
  const [recording,setRecording]=useState(false);
  const[remBusy,setRemBusy]=useState(false);
  const toggleReminders=async()=>{
    const on=!!inv.no_reminders;   // currently off → turn on
    setRemBusy(true);
    try{
      await rpcCall('billing_invoice_reminders',{p_invoice:inv.id,p_on:on});
      const fresh={...inv,no_reminders:!on};setInv(fresh);onChanged?.(fresh);
      showToast?.(on?'Reminders on for '+inv.invoice_number:'No more automatic reminders for '+inv.invoice_number);
    }catch(e){showToast?.('Failed: '+(e?.message||e));}
    finally{setRemBusy(false);}
  };
  const onPaymentRecorded=(fresh)=>{setRecording(false);setInv(fresh);onChanged?.(fresh);};
  const shareWhatsApp=()=>{
    // an unpaid invoice gets the no-login pay link (265); anything else the portal's invoice page
    const url=canPayOnline(inv)?payLinkOf(inv):`${window.location.origin}${window.location.pathname}#/payments/invoice/${inv.id}`;
    const c=inv.client_snapshot||{};
    const phone=(c.contact_phone||'').replace(/[^\d]/g,'');
    const total=Number(inv.amount)||0;
    const msg=`Hi${c.name?' '+c.name:''} 👋 — your invoice ${inv.invoice_number} for ₹${fmtINR(total,false)} (${inv.period_label||fmtMonthYear(inv.period_start)}) is ready. Tap to view and pay:\n${url}`;
    const base=phone?`https://wa.me/${phone}`:'https://wa.me/';
    window.open(`${base}?text=${encodeURIComponent(msg)}`,'_blank','noopener,noreferrer');
  };
  const cancelInvoice=async()=>{
    if(!confirm('Cancel this invoice? It will be marked CANCELLED and excluded from totals.'))return;
    try{
      const updated=await rpcCall('inv_cancel',{p_id:inv.id});
      logActivity({action:'update',table_name:'invoices',record_id:String(inv.id),record_label:inv.invoice_number+' · cancelled',changes:{status:{old:inv.status,new:'cancelled'}}});
      setInv(i=>({...i,...(updated||{status:'cancelled'})}));
      onChanged?.({...inv,...(updated||{status:'cancelled'})});
      showToast?.('Cancelled');
    }
    catch(e){showToast?.('Failed to cancel');}
  };
  const[creatingCN,setCreatingCN]=useState(false);
  const issueCreditNote=async(amount,reason)=>{
    // Issues a credit note linked to this invoice. Amount must be > 0.
    setCreatingCN(true);
    try{
      const cnNum=await rpcCall('inv_get_next_credit_note_number');
      if(!cnNum)throw new Error('Could not reserve credit note number');
      const a=inv.agency_snapshot||{};const c=inv.client_snapshot||{};
      // Mirror invoice's GST split, scaled to the refund amount
      const total=Number(inv.amount)||1;const ratio=amount/total;
      const cnPayload={
        type:'credit_note',parent_invoice_id:inv.id,
        client_id:inv.client_id,invoice_number:cnNum,
        issued_on:todayISO(),period_start:inv.period_start,period_label:'Credit · '+(inv.period_label||fmtMonthYear(inv.period_start)),
        amount:amount,subtotal:Math.round(Number(inv.subtotal)*ratio*100)/100,discount_amount:0,
        taxable_value:Math.round(Number(inv.taxable_value)*ratio*100)/100,
        gst_rate:inv.gst_rate,
        cgst_amount:Math.round(Number(inv.cgst_amount||0)*ratio*100)/100,
        sgst_amount:Math.round(Number(inv.sgst_amount||0)*ratio*100)/100,
        igst_amount:Math.round(Number(inv.igst_amount||0)*ratio*100)/100,
        supply_type:inv.supply_type,hsn_sac:inv.hsn_sac,place_of_supply:inv.place_of_supply,
        due_date:todayISO(),status:'paid', // credit notes are issued + settled immediately by convention
        amount_paid:amount,paid_at:new Date().toISOString(),
        line_items:[{description:reason||'Credit against '+inv.invoice_number,hsn_sac:inv.hsn_sac||'998314',qty:1,rate:amount,amount}],
        notes:'Credit note for invoice '+inv.invoice_number+(reason?' · '+reason:''),
        terms:'This credit can be adjusted against future invoices or refunded as agreed.',
        agency_snapshot:a,client_snapshot:c,
      };
      const cnRow=await rpcCall('inv_create',{p_data:cnPayload});
      logActivity({action:'insert',table_name:'invoices',record_id:String(cnRow?.id||''),record_label:cnNum+' · credit note',changes:null});
      try{insertNotif(c.name||'Client','🧾 Credit note issued','Credit note '+cnNum+' for ₹'+fmtINR(amount,false)+' has been added to your account.','info',c.name,null,'invoice',cnRow?.id);}catch(_){}
      showToast?.('Credit note '+cnNum+' issued');
      setCreatingCN(false);
      onChanged?.(inv);
    }catch(e){console.error('[credit-note] failed',e);showToast?.('Failed: '+(e?.message||e));setCreatingCN(false);}
  };
  const openCreditNote=()=>{
    const total=Number(inv.amount)||0;const paid=Number(inv.amount_paid)||0;
    const suggested=Math.min(paid||total,total);
    const amtStr=prompt(`Issue a credit note for invoice ${inv.invoice_number}.\n\nAmount to credit (₹):`,String(suggested));
    if(amtStr===null)return;
    const amt=Number(amtStr);
    if(!(amt>0)){showToast?.('Amount must be > 0');return;}
    const reason=prompt('Reason (optional, printed on the note):','')||'';
    issueCreditNote(amt,reason);
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box inv-modal">
      <div class="modal-head">
        <div>
          <div style=${{fontSize:14,fontWeight:600}}>${inv.invoice_number}</div>
          <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:2}}>${inv.client_snapshot?.name||'Client'} · ${fmtMonthYear(inv.period_start)} · ${inv.status?.toUpperCase()}</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <${InvoiceTemplate} invoice=${inv}/>
        ${((Number(inv.amount_paid)||0)>0||(Number(inv.other_deduction)||0)>0)&&h`<${PaymentHistory} invoice=${inv} canDelete=${canEdit} showToast=${showToast} onChanged=${(fresh)=>{setInv(fresh);onChanged?.(fresh);}}/>`}
      </div>
      <div class="modal-foot" style=${{justifyContent:'space-between',gap:8,flexWrap:'wrap'}}>
        <div class="inv-actions">
          <button class="btn-sec" onClick=${downloadPDF}><i class="ti ti-download"></i>Download PDF</button>
          <button class="btn-sec" onClick=${printIt}><i class="ti ti-printer"></i>Print</button>
          <button class="btn-sec" onClick=${shareWhatsApp} style=${{color:'#25D366'}}><i class="ti ti-brand-whatsapp"></i>WhatsApp</button>
          ${canEdit&&canPayOnline(inv)&&h`<button class="btn-sec" onClick=${()=>copyPayLink(inv,showToast)} title="Copy a link the client can pay from without logging in"><i class="ti ti-link" style=${{color:'#ff00ee'}}></i>Copy pay link</button>`}
          ${canEdit&&inv.type!=='credit_note'&&['due','overdue','partial'].includes(inv.status)&&h`<button class="btn-sec" onClick=${toggleReminders} disabled=${remBusy} title=${inv.no_reminders?'Automatic reminders are off for this invoice — tap to turn them on':'Automatic payment reminders are on — tap to stop them for this invoice'}><i class=${'ti '+(inv.no_reminders?'ti-bell-off':'ti-bell-ringing')}></i>${inv.no_reminders?'Reminders off':'Reminders on'}</button>`}
        </div>
        <div class="inv-actions">
          ${canEdit&&onRenumber&&h`<button class="btn-sec" onClick=${()=>onRenumber(inv)} title="Change this invoice's number"><i class="ti ti-hash"></i>Number</button>`}
          ${canEdit&&h`<button class="btn-sec" onClick=${()=>setLinking(true)} disabled=${relinkBusy} style=${clientLinked?{}:{color:'#B45309',borderColor:'rgba(180,83,9,.3)'}}><i class="ti ti-link"></i>${clientLinked?'Change client':'Link to client'}</button>`}
          ${canEdit&&inv.type!=='credit_note'&&(inv.status==='paid'||inv.status==='partial')&&h`<button class="btn-sec" onClick=${openCreditNote} disabled=${creatingCN} style=${{color:'#B45309',borderColor:'rgba(180,83,9,.3)'}}><i class="ti ti-receipt-refund"></i>${creatingCN?'Issuing…':'Issue credit note'}</button>`}
          ${canEdit&&inv.type!=='credit_note'&&inv.status!=='cancelled'&&inv.status!=='paid'&&h`<button class="btn-sec" onClick=${cancelInvoice} style=${{color:'#DC2626',borderColor:'rgba(220,38,38,.3)'}}>Cancel invoice</button>`}
          ${canEdit&&onEdit&&inv.type!=='credit_note'&&inv.status!=='paid'&&inv.status!=='cancelled'&&h`<button class="btn-sec" onClick=${()=>onEdit(inv)}><i class="ti ti-pencil"></i>Edit</button>`}
          ${canEdit&&inv.type!=='credit_note'&&inv.status!=='paid'&&inv.status!=='cancelled'&&h`<button class="btn-pri" onClick=${()=>setRecording(true)}><i class="ti ti-cash-banknote"></i>Record payment</button>`}
        </div>
      </div>
      ${recording&&h`<${RecordPaymentModal} invoice=${inv} onClose=${()=>setRecording(false)} onSaved=${onPaymentRecorded} showToast=${showToast}/>`}
      ${linking&&h`<${ClientPickerModal} clients=${clients} title=${clientLinked?'Change client':'Link this invoice to…'} subtitle=${'Currently: '+(inv.client_snapshot?.name||'unknown')} onClose=${()=>setLinking(false)} onPick=${reassignClient}/>`}
    </div>
  </div>`;
}

    // ── AgingReport ──
function AgingReport({invoices,clients,onOpen}){
  const rows=useMemo(()=>{
    const today=new Date();today.setHours(0,0,0,0);
    return invoices
      .filter(i=>(i.type||'invoice')==='invoice'&&!i.deleted_at&&(i.status==='due'||i.status==='overdue'||i.status==='partial'))
      .map(i=>{
        const due=i.due_date?new Date(i.due_date):null;
        const days=due?Math.floor((today-due)/86400000):0;
        const bal=(Number(i.amount)||0)-(Number(i.amount_paid)||0)-(Number(i.tds_amount)||0)-(Number(i.other_deduction)||0);
        const bucket=days<=0?'current':days<=30?'0-30':days<=60?'31-60':days<=90?'61-90':'90+';
        return{...i,days_overdue:Math.max(0,days),balance:bal,bucket};
      })
      .sort((a,b)=>b.days_overdue-a.days_overdue);
  },[invoices]);
  const totals=useMemo(()=>{
    const t={current:0,'0-30':0,'31-60':0,'61-90':0,'90+':0,all:0};
    rows.forEach(r=>{t[r.bucket]+=r.balance;t.all+=r.balance;});
    return t;
  },[rows]);
  const byClient=useMemo(()=>{
    const m={};rows.forEach(r=>{if(!m[r.client_id])m[r.client_id]={client:clients[r.client_id],rows:[],total:0,oldest:0};m[r.client_id].rows.push(r);m[r.client_id].total+=r.balance;if(r.days_overdue>m[r.client_id].oldest)m[r.client_id].oldest=r.days_overdue;});
    return Object.values(m).sort((a,b)=>b.total-a.total);
  },[rows,clients]);
  const BUCKETS=[['current','Not yet due','var(--t2)'],['0-30','0–30 days','#B45309'],['31-60','31–60 days','#DC2626'],['61-90','61–90 days','#DC2626'],['90+','90+ days','#7F1D1D']];
  if(rows.length===0)return h`<div style=${{padding:'48px 24px',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)',borderRadius:10}}><i class="ti ti-check" style=${{fontSize:32,marginBottom:10,display:'block',color:'var(--green)'}}></i>Nothing outstanding. Everyone's paid up.</div>`;
  return h`<div>
    <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:10,marginBottom:18}}>
      ${BUCKETS.map(([k,lb,col])=>h`<div key=${k} class="crd" style=${{padding:'12px 14px',borderColor:totals[k]>0?col:'var(--bd)'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>${lb}</div>
        <div style=${{fontSize:18,fontWeight:600,color:totals[k]>0?col:'var(--t3)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(totals[k],false)}</div>
      </div>`)}
    </div>
    <div style=${{marginBottom:8,fontSize:13,color:'var(--t2)'}}>Total outstanding · <strong style=${{color:'var(--t1)',fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(totals.all,false)}</strong> across <strong>${rows.length}</strong> invoice${rows.length===1?'':'s'} · <strong>${byClient.length}</strong> client${byClient.length===1?'':'s'}</div>
    <div style=${{border:'1px solid var(--bd)',borderRadius:10,overflow:'auto',background:'var(--surface)'}}>
      <table style=${{width:'100%',borderCollapse:'collapse',fontSize:13}}>
        <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:11,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
          <th style=${{padding:'10px 12px',textAlign:'left'}}>Client</th>
          <th style=${{padding:'10px 12px',textAlign:'right'}}>Outstanding</th>
          <th style=${{padding:'10px 12px',textAlign:'right'}}>Oldest</th>
          <th style=${{padding:'10px 12px',textAlign:'right'}}>Invoices</th>
        </tr></thead>
        <tbody>
          ${byClient.map(g=>h`<tr key=${g.client?.id||'_'} style=${{borderTop:'1px solid var(--bd)'}}>
            <td style=${{padding:'10px 12px',color:'var(--t1)',fontWeight:500}}>${g.client?.name||g.rows[0]?.client_snapshot?.name||h`<em style=${{color:'var(--t3)'}}>missing client</em>`}</td>
            <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:600,color:g.oldest>60?'#DC2626':g.oldest>30?'#B45309':'var(--t1)'}}>₹${fmtINR(g.total,false)}</td>
            <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',color:g.oldest>60?'#DC2626':g.oldest>30?'#B45309':'var(--t3)',fontSize:12}}>${g.oldest===0?'—':g.oldest+' days'}</td>
            <td style=${{padding:'10px 12px',textAlign:'right',color:'var(--t2)'}}>${g.rows.length}</td>
          </tr>
          ${g.rows.map(r=>h`<tr key=${r.id} onClick=${()=>onOpen(r)} style=${{cursor:'pointer',background:'var(--bg)'}}>
            <td style=${{padding:'6px 12px 6px 28px',fontSize:12,color:'var(--t3)'}}>${r.invoice_number} · ${r.period_label||fmtMonthYear(r.period_start)}</td>
            <td style=${{padding:'6px 12px',textAlign:'right',fontSize:12,fontVariantNumeric:'tabular-nums',color:'var(--t2)'}}>₹${fmtINR(r.balance,false)}</td>
            <td style=${{padding:'6px 12px',textAlign:'right',fontSize:11,color:'var(--t3)'}}>${r.days_overdue===0?h`<span style=${{color:'var(--t3)'}}>not due</span>`:h`<span style=${{color:r.days_overdue>60?'#DC2626':r.days_overdue>30?'#B45309':'var(--t2)'}}>${r.days_overdue}d overdue</span>`}</td>
            <td style=${{padding:'6px 12px',textAlign:'right',fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em'}}>${r.status}</td>
          </tr>`)}`)}
        </tbody>
      </table>
    </div>
  </div>`;
}

    // ── FixedCosts (P&L, migration 141) ──
// Rent, utilities, salaries, software — each posts itself into the expenses
// below on its pay day (cron fixed_expenses_tick), with a heads-up 2 days
// before. The top line compares them with what the monthly plans bill.
const FC_CATS=['Salaries','Rent','Utilities','Software','Office','Marketing','Professional fees','Taxes','Other'];
function FixedCostEditor({row,onClose,onSave}){
  const[f,setF]=useState(()=>({name:row.name||'',category:row.category||'Other',amount:row.amount!=null?String(Number(row.amount)):'',
    pay_day:String(row.pay_day||1),starts_on:row.starts_on||todayISO().slice(0,8)+'01',ends_on:row.ends_on||'',is_active:row.is_active!==false}));
  const[busy,setBusy]=useState(false);
  const set=(k,v)=>setF(p=>({...p,[k]:v}));
  const ok=f.name.trim()&&Number(f.amount)>=0&&f.amount!=='';
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:440}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>${row.id?'Edit fixed cost':'New fixed cost'}</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Posted to expenses automatically every month</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div class="fi-group"><div class="fi-lbl">Name</div><input class="fi" type="text" value=${f.name} onInput=${e=>set('name',e.target.value)} placeholder="e.g. Office rent"/></div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Amount per month (₹)</div><input class="fi" type="number" min="0" value=${f.amount} onInput=${e=>set('amount',e.target.value)}/></div>
          <div><div class="fi-lbl">Category</div><select class="fi fi-select" value=${f.category} onChange=${e=>set('category',e.target.value)}>${FC_CATS.map(c=>h`<option key=${c}>${c}</option>`)}</select></div>
        </div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Paid on</div><select class="fi fi-select" value=${f.pay_day} onChange=${e=>set('pay_day',e.target.value)}>
            ${Array.from({length:28},(_,i)=>String(i+1)).map(d=>h`<option key=${d} value=${d}>${ordinalDayLocal?ordinalDayLocal(Number(d)):d} of the month</option>`)}
            <option value="31">Last day of the month</option></select></div>
          <div><div class="fi-lbl">From</div><input class="fi" type="date" value=${f.starts_on} onInput=${e=>set('starts_on',e.target.value)}/></div>
        </div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Until (optional)</div><input class="fi" type="date" value=${f.ends_on} onInput=${e=>set('ends_on',e.target.value)}/></div>
          <div style=${{display:'flex',alignItems:'flex-end',gap:8,paddingBottom:8}}><label style=${{display:'flex',alignItems:'center',gap:8,fontSize:13,cursor:'pointer'}}>
            <input type="checkbox" checked=${f.is_active} onChange=${e=>set('is_active',e.target.checked)}/>Active</label></div>
        </div>
      </div>
      <div class="modal-foot" style=${{justifyContent:'space-between'}}>
        <div>${row.id&&h`<button class="btn-sec" style=${{color:'#DC2626'}} disabled=${busy} onClick=${async()=>{if(!confirm('Delete '+row.name+'? Expenses already posted stay.'))return;setBusy(true);try{await onSave(null);}finally{setBusy(false);}}}>Delete</button>`}</div>
        <div style=${{display:'flex',gap:8}}>
          <button class="btn-sec" onClick=${onClose} disabled=${busy}>Cancel</button>
          <button class="btn-pri" disabled=${busy||!ok} onClick=${async()=>{setBusy(true);try{await onSave({...(row.id?{id:row.id}:{}),...f,amount:Number(f.amount),pay_day:Number(f.pay_day)});}finally{setBusy(false);}}}>${busy?'Saving…':'Save'}</button>
        </div>
      </div>
    </div>
  </div>`;
}
function FixedCosts({showToast,canEdit}){
  const[rows,setRows]=useState(null);
  const[billing,setBilling]=useState(null);
  const[edit,setEdit]=useState(null);
  const[open,setOpen]=useState(true);
  const loadFixed=()=>{
    rpcCall('fixed_exp_list').then(r=>setRows(r||[])).catch(()=>setRows(false));
    rpcCall('billing_auto_get').then(d=>{
      const sum=(d?.plans||[]).filter(p=>p.template&&p.template.is_active).reduce((s,p)=>s+(p.template.line_items||[]).reduce((a,it)=>a+(Number(it.qty)||0)*(Number(it.rate)||0),0),0);
      setBilling(sum);
    }).catch(()=>setBilling(null));
  };
  useEffect(loadFixed,[]);
  if(window.amsUseLive)window.amsUseLive(['fixed_expenses','recurring_invoice_templates'],loadFixed); // live (212)
  if(rows===false||rows===null)return null;
  const today=todayISO();
  const live=rows.filter(r=>r.is_active&&(!r.ends_on||r.ends_on>=today));
  const total=live.reduce((s,r)=>s+(Number(r.amount)||0),0);
  const byCat={};live.forEach(r=>{byCat[r.category]=(byCat[r.category]||0)+Number(r.amount||0);});
  const left=billing!=null?billing-total:null;
  const save=async(data)=>{
    try{
      const fresh=data===null?await rpcCall('fixed_exp_delete',{p_id:edit.id}):await rpcCall('fixed_exp_upsert',{p_data:data});
      setRows(fresh||[]);setEdit(null);showToast?.(data===null?'Deleted':'Saved');
    }catch(e){showToast?.('Failed: '+(e?.message||e));}
  };
  const lbl={fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500};
  return h`<div class="crd" style=${{padding:'16px 18px',marginBottom:18}}>
    <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
      <div style=${{display:'flex',gap:22,flexWrap:'wrap',alignItems:'baseline'}}>
        ${billing!=null&&h`<div><div style=${lbl}>Monthly billing</div><div style=${{fontSize:19,fontWeight:600,fontVariantNumeric:'tabular-nums',marginTop:3}}>₹${fmtINR(billing,false)}</div><div style=${{fontSize:11,color:'var(--t3)'}}>client plans, before GST</div></div>`}
        <div><div style=${lbl}>Fixed costs</div><div style=${{fontSize:19,fontWeight:600,fontVariantNumeric:'tabular-nums',marginTop:3,color:'var(--red)'}}>₹${fmtINR(total,false)}</div><div style=${{fontSize:11,color:'var(--t3)'}}>every month</div></div>
        ${left!=null&&h`<div><div style=${lbl}>Left over</div><div style=${{fontSize:19,fontWeight:600,fontVariantNumeric:'tabular-nums',marginTop:3,color:left>=0?'#15803D':'var(--red)'}}>₹${fmtINR(left,false)}</div><div style=${{fontSize:11,color:'var(--t3)'}}>${billing>0?Math.round(left/billing*100)+'% margin before one-off costs':''}</div></div>`}
      </div>
      <div style=${{display:'flex',gap:6}}>
        <button class="btn-sec" style=${{padding:'6px 12px',fontSize:12}} onClick=${()=>setOpen(o=>!o)}>${open?'Hide list':'Show list ('+rows.length+')'}</button>
        ${canEdit&&h`<button class="btn-pri" style=${{padding:'6px 12px',fontSize:12}} onClick=${()=>setEdit({})}><i class="ti ti-plus"></i>Fixed cost</button>`}
      </div>
    </div>
    ${open&&h`<div style=${{marginTop:12}}>
      <div style=${{display:'flex',gap:8,flexWrap:'wrap',marginBottom:8}}>
        ${Object.entries(byCat).sort((a,b)=>b[1]-a[1]).map(([c,v])=>h`<span key=${c} style=${{fontSize:11.5,padding:'3px 9px',borderRadius:10,background:'var(--bg2)',color:'var(--t2)'}}>${c} ₹${fmtINR(v,false)}</span>`)}
      </div>
      <table style=${{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
        <tbody>${rows.map(r=>{const off=!r.is_active||(r.ends_on&&r.ends_on<today);return h`<tr key=${r.id} style=${{borderTop:'1px solid var(--bd)',opacity:off?.5:1,cursor:canEdit?'pointer':'default'}} onClick=${()=>canEdit&&setEdit(r)}>
          <td style=${{padding:'7px 8px 7px 0',fontWeight:500}}>${r.name}</td>
          <td style=${{padding:7,color:'var(--t3)'}}>${r.category}</td>
          <td style=${{padding:7,color:'var(--t2)'}}>${r.pay_day>=31?'month end':(ordinalDayLocal?ordinalDayLocal(r.pay_day):r.pay_day)}${r.starts_on>today?' · from '+new Date(r.starts_on+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'}):''}${r.ends_on?' · until '+new Date(r.ends_on+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'2-digit'}):''}</td>
          <td style=${{padding:'7px 0',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500}}>₹${fmtINR(r.amount,false)}</td>
        </tr>`;})}</tbody>
      </table>
      <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:8}}>Each one is added to the expenses below on its day, and you get a heads-up 2 days before.</div>
    </div>`}
    ${edit&&h`<${FixedCostEditor} row=${edit} onClose=${()=>setEdit(null)} onSave=${save}/>`}
  </div>`;
}

    // ── IncomeReport ──
function IncomeReport({invoices,clients,showToast,canEdit=true}){
  const[year,setYear]=useState(()=>new Date().getFullYear());
  const[expenses,setExpenses]=useState([]);
  const[expLoading,setExpLoading]=useState(true);
  const[expErr,setExpErr]=useState('');
  const[editing,setEditing]=useState(null); // expense row being edited, or {} for "new"
  const[copyOpen,setCopyOpen]=useState(false);
  const loadExpenses=(quiet)=>{
    if(quiet!==true){setExpLoading(true);setExpErr('');}
    rpcCall('exp_list',{p_limit:5000})
      .then(rows=>{setExpenses(rows||[]);setExpErr('');})
      .catch(e=>{if(quiet!==true)setExpErr(e?.message||'Failed to load expenses');})
      .finally(()=>setExpLoading(false));
  };
  useEffect(loadExpenses,[]);
  if(window.amsUseLive)window.amsUseLive(['company_expenses','fixed_expenses'],()=>loadExpenses(true)); // live (212)

  // Cash-basis revenue: individual payment rows for the selected year, so a
  // June advance on a May invoice counts as JUNE revenue. Falls back to the
  // old paid_at/issued_on attribution if the range RPC isn't deployed yet.
  const[payments,setPayments]=useState(null); // null = unavailable → fallback
  const[payTick,setPayTick]=useState(0);
  useEffect(()=>{
    let alive=true;
    rpcCall('inv_payments_list_range',{p_from:`${year}-01-01`,p_to:`${year}-12-31`})
      .then(rows=>{if(alive)setPayments(Array.isArray(rows)?rows:null);})
      .catch(()=>{if(alive)setPayments(null);});
    return()=>{alive=false;};
  },[year,payTick]);
  if(window.amsUseLive)window.amsUseLive('invoice_payments',()=>setPayTick(n=>n+1)); // live (212)

  const revenue=useMemo(()=>{
    const months=Array.from({length:12},()=>0);
    const byClient={};
    let total=0;
    const invById={};invoices.forEach(i=>{invById[i.id]=i;});
    const add=(amt,when,clientId)=>{
      if(!when||when.getFullYear()!==Number(year))return;
      months[when.getMonth()]+=amt;total+=amt;
      const c=clients[clientId];const name=c?.name||'(unknown client)';
      byClient[name]=(byClient[name]||0)+amt;
    };
    if(payments){
      // Preferred: real payment rows, attributed to paid_on.
      payments.forEach(p=>{
        if(p.deleted_at)return;
        const inv=invById[p.invoice_id];
        // A written-off ('waived') invoice still counts what was actually received.
        if(inv&&((inv.type||'invoice')!=='invoice'||inv.deleted_at||inv.status==='cancelled'))return;
        const amt=Number(p.amount)||0;if(amt<=0)return;
        add(amt,p.paid_on?new Date(p.paid_on):null,inv?.client_id||p.client_id);
      });
    }else{
      invoices.forEach(i=>{
        if((i.type||'invoice')!=='invoice')return;
        if(i.deleted_at||i.status==='cancelled')return;
        const paid=Number(i.amount_paid)||0;
        if(paid<=0)return;
        add(paid,i.paid_at?new Date(i.paid_at):(i.issued_on?new Date(i.issued_on):null),i.client_id);
      });
    }
    // Credit notes (refunds) REDUCE revenue in the month they were issued.
    invoices.forEach(i=>{
      if(i.type!=='credit_note'||i.deleted_at||i.status==='cancelled')return;
      const amt=Number(i.amount)||0;if(amt<=0)return;
      add(-amt,i.paid_at?new Date(i.paid_at):(i.issued_on?new Date(i.issued_on):null),i.client_id);
    });
    const clientRows=Object.entries(byClient).map(([name,sum])=>({name,sum})).sort((a,b)=>b.sum-a.sum);
    return{months,total,clientRows};
  },[invoices,clients,year,payments]);

  const expensesByMonth=useMemo(()=>{
    const months=Array.from({length:12},()=>0);
    const byCategory={};
    let total=0;
    expenses.forEach(e=>{
      if(!e.expense_date)return;
      const d=new Date(e.expense_date);
      if(d.getFullYear()!==Number(year))return;
      const amt=Number(e.amount)||0;
      months[d.getMonth()]+=amt;total+=amt;
      byCategory[e.category||'Other']=(byCategory[e.category||'Other']||0)+amt;
    });
    const catRows=Object.entries(byCategory).map(([name,sum])=>({name,sum})).sort((a,b)=>b.sum-a.sum);
    return{months,total,catRows};
  },[expenses,year]);

  const yearExpenses=useMemo(()=>expenses.filter(e=>e.expense_date&&new Date(e.expense_date).getFullYear()===Number(year)).sort((a,b)=>new Date(b.expense_date)-new Date(a.expense_date)),[expenses,year]);
  const monthsWithExp=useMemo(()=>{const s=new Set();expenses.forEach(e=>{if(e.expense_date){const d=new Date(e.expense_date);s.add(d.getFullYear()+'-'+d.getMonth());}});return[...s].map(k=>{const[y,m]=k.split('-').map(Number);return{y,m};}).sort((a,b)=>(b.y-a.y)||(b.m-a.m));},[expenses]);

  const yearOpts=useMemo(()=>{const ys=new Set([new Date().getFullYear(),Number(year)]);invoices.forEach(i=>{const d=i.paid_at||i.issued_on||i.period_start;if(d)ys.add(new Date(d).getFullYear());});expenses.forEach(e=>{if(e.expense_date)ys.add(new Date(e.expense_date).getFullYear());});return[...ys].sort((a,b)=>b-a);},[invoices,expenses,year]);
  const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const peak=Math.max(...revenue.months,...expensesByMonth.months,1);
  const net=revenue.total-expensesByMonth.total;

  const onSaved=()=>{setEditing(null);loadExpenses();showToast?.('Expense saved');};
  const onDeleted=async(row)=>{
    if(!confirm(`Delete ₹${fmtINR(row.amount,false)} expense (${row.category})?`))return;
    try{await rpcCall('exp_delete',{p_id:row.id});loadExpenses();showToast?.('Expense deleted');}
    catch(e){showToast?.('Delete failed');}
  };
  const onCopied=(rows)=>{setCopyOpen(false);loadExpenses();showToast?.(rows&&rows.length?`Copied ${rows.length} expense${rows.length===1?'':'s'}`:'Nothing new to copy');};

  return h`<div>
    <div style=${{display:'flex',alignItems:'baseline',justifyContent:'space-between',marginBottom:18,gap:14,flexWrap:'wrap'}}>
      <div>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Profit and loss · ${year}</div>
        <div style=${{fontSize:13,color:'var(--t2)',marginTop:4}}>Cash-basis: revenue lands in the month each payment was received, credit notes reduce it, minus company expenses you log below.</div>
      </div>
      <select class="fi fi-select" value=${year} onChange=${e=>setYear(Number(e.target.value))} style=${{width:100}}>${yearOpts.map(y=>h`<option key=${y} value=${y}>${y}</option>`)}</select>
    </div>

    <${FixedCosts} showToast=${showToast} canEdit=${canEdit}/>

    <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))',gap:12,marginBottom:18}}>
      <div class="crd" style=${{padding:'14px 16px'}}>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Revenue</div>
        <div style=${{fontSize:22,fontWeight:600,color:'var(--t1)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(revenue.total,false)}</div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:3}}>collected from clients</div>
      </div>
      <div class="crd" style=${{padding:'14px 16px'}}>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Expenses</div>
        <div style=${{fontSize:22,fontWeight:600,color:'var(--t1)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(expensesByMonth.total,false)}</div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:3}}>${yearExpenses.length} entr${yearExpenses.length===1?'y':'ies'}</div>
      </div>
      <div class="crd" style=${{padding:'14px 16px',background:net>=0?'rgba(21,128,61,.06)':'var(--red-bg)',borderColor:net>=0?'rgba(21,128,61,.2)':'rgba(220,38,38,.2)'}}>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Net P&L</div>
        <div style=${{fontSize:22,fontWeight:600,color:net>=0?'#15803D':'var(--red)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>${net>=0?'':'−'}₹${fmtINR(Math.abs(net),false)}</div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:3}}>${revenue.total>0?Math.round(net/revenue.total*100):0}% margin</div>
      </div>
    </div>

    <div style=${{padding:'18px 18px 14px',border:'1px solid var(--bd)',borderRadius:10,background:'var(--surface)',marginBottom:24}}>
      <div style=${{display:'flex',alignItems:'center',gap:14,marginBottom:14,fontSize:11.5,color:'var(--t2)'}}>
        <div style=${{display:'flex',alignItems:'center',gap:6}}><span style=${{display:'inline-block',width:10,height:10,borderRadius:2,background:'linear-gradient(180deg, #FF66F5 0%, #ff00ee 100%)'}}></span>Revenue</div>
        <div style=${{display:'flex',alignItems:'center',gap:6}}><span style=${{display:'inline-block',width:10,height:10,borderRadius:2,background:'var(--t3)'}}></span>Expenses</div>
      </div>
      <div style=${{display:'grid',gridTemplateColumns:'repeat(12,1fr)',gap:6,alignItems:'end',height:140,marginBottom:6}}>
        ${MONTHS.map((mLb,m)=>{const r=Math.max(0,revenue.months[m]);const ex=expensesByMonth.months[m];return h`<div key=${m} style=${{display:'flex',gap:2,alignItems:'flex-end',justifyContent:'center',height:'100%',position:'relative'}} title=${mLb+' · revenue ₹'+fmtINR(revenue.months[m],false)+' · expenses ₹'+fmtINR(ex,false)}>
          <div style=${{flex:1,background:r>0?'linear-gradient(180deg, #FF66F5 0%, #ff00ee 100%)':'var(--bg2)',height:Math.round(r/peak*100)+'%',minHeight:r>0?4:1,borderRadius:'3px 3px 0 0'}}></div>
          <div style=${{flex:1,background:ex>0?'var(--t3)':'var(--bg2)',height:Math.round(ex/peak*100)+'%',minHeight:ex>0?4:1,borderRadius:'3px 3px 0 0',opacity:.7}}></div>
        </div>`;})}
      </div>
      <div style=${{display:'grid',gridTemplateColumns:'repeat(12,1fr)',gap:6,fontSize:10,color:'var(--t3)',textAlign:'center',textTransform:'uppercase',letterSpacing:'.04em',fontWeight:500}}>
        ${MONTHS.map(m=>h`<div key=${m}>${m}</div>`)}
      </div>
    </div>

    <div style=${{display:'flex',alignItems:'baseline',justifyContent:'space-between',marginBottom:12,gap:10,flexWrap:'wrap'}}>
      <div>
        <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)'}}>Company expenses · ${year}</div>
        <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Track salaries, rent, software, etc. — anything that eats into profit.</div>
      </div>
      <div style=${{display:'flex',gap:8}}>
        ${canEdit&&monthsWithExp.length>0&&h`<button class="btn-sec" style=${{padding:'7px 12px',fontSize:12}} onClick=${()=>setCopyOpen(true)}><i class="ti ti-copy"></i>Copy from a month</button>`}
        ${canEdit&&h`<button class="btn-pri" style=${{padding:'7px 14px',fontSize:12}} onClick=${()=>setEditing({})}><i class="ti ti-plus"></i>Add expense</button>`}
      </div>
    </div>

    ${expErr&&h`<div class="err"><i class="ti ti-alert-circle"></i>${expErr}</div>`}
    ${expLoading?h`<div style=${{padding:24,textAlign:'center',color:'var(--t3)',fontSize:13}}>Loading expenses…</div>`
      :yearExpenses.length===0?h`<div style=${{padding:'36px 24px',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)',borderRadius:10,marginBottom:24}}>
        <i class="ti ti-receipt-tax" style=${{fontSize:32,marginBottom:10,display:'block'}}></i>
        ${canEdit?h`No expenses logged for ${year}. Click <strong>Add expense</strong> to record your first.`:h`No expenses logged for ${year}.`}
      </div>`
      :h`<div style=${{border:'1px solid var(--bd)',borderRadius:10,overflow:'auto',background:'var(--surface)',marginBottom:24}}>
        <table style=${{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:11,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Date</th>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Category</th>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Vendor</th>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Notes</th>
            <th style=${{padding:'10px 12px',textAlign:'right'}}>Amount</th>
            <th style=${{padding:'10px 12px',width:68,textAlign:'right'}}></th>
          </tr></thead>
          <tbody>
            ${yearExpenses.map(e=>h`<tr key=${e.id} onClick=${()=>{if(canEdit)setEditing(e);}} style=${{cursor:canEdit?'pointer':'default',borderTop:'1px solid var(--bd)'}}>
              <td style=${{padding:'10px 12px',color:'var(--t2)',fontSize:12,whiteSpace:'nowrap'}}>${fmt(e.expense_date)}</td>
              <td style=${{padding:'10px 12px',color:'var(--t1)',fontWeight:500}}>${e.category||'Other'}</td>
              <td style=${{padding:'10px 12px',color:'var(--t2)'}}>${e.vendor||h`<span style=${{color:'var(--t3)'}}>—</span>`}</td>
              <td style=${{padding:'10px 12px',color:'var(--t2)',fontSize:12,maxWidth:280,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>${e.notes||h`<span style=${{color:'var(--t3)'}}>—</span>`}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500,color:'var(--t1)'}}>₹${fmtINR(e.amount,false)}</td>
              <td style=${{padding:'10px 12px',textAlign:'right'}} onClick=${ev=>ev.stopPropagation()}>
                ${canEdit&&h`<button class="icon-btn" style=${{padding:5}} onClick=${()=>onDeleted(e)} title="Delete"><i class="ti ti-trash" style=${{color:'var(--red)',fontSize:14}}></i></button>`}
              </td>
            </tr>`)}
            <tr style=${{borderTop:'2px solid var(--bd)',background:'var(--bg2)',fontWeight:600}}>
              <td colSpan="4" style=${{padding:'10px 12px',color:'var(--t2)',textTransform:'uppercase',fontSize:11,letterSpacing:'.05em'}}>Total ${year}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',color:'var(--t1)'}}>₹${fmtINR(expensesByMonth.total,false)}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
      </div>`}

    ${expensesByMonth.catRows.length>0&&h`<div style=${{marginBottom:24}}>
      <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)',marginBottom:10}}>Expenses by category</div>
      <div style=${{border:'1px solid var(--bd)',borderRadius:10,overflow:'auto',background:'var(--surface)'}}>
        <table style=${{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:11,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Category</th>
            <th style=${{padding:'10px 12px',textAlign:'right'}}>Spent</th>
            <th style=${{padding:'10px 12px',textAlign:'right'}}>Share</th>
          </tr></thead>
          <tbody>
            ${expensesByMonth.catRows.map(r=>h`<tr key=${r.name} style=${{borderTop:'1px solid var(--bd)'}}>
              <td style=${{padding:'10px 12px',color:'var(--t1)',fontWeight:500}}>${r.name}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500,color:'var(--t1)'}}>₹${fmtINR(r.sum,false)}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontSize:12,color:'var(--t2)'}}>${expensesByMonth.total>0?Math.round(r.sum/expensesByMonth.total*100):0}%</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
    </div>`}

    ${revenue.clientRows.length>0&&h`<div>
      <div style=${{fontSize:14,fontWeight:600,color:'var(--t1)',marginBottom:10}}>Revenue by client</div>
      <div style=${{border:'1px solid var(--bd)',borderRadius:10,overflow:'auto',background:'var(--surface)'}}>
        <table style=${{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:11,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
            <th style=${{padding:'10px 12px',textAlign:'left'}}>Client</th>
            <th style=${{padding:'10px 12px',textAlign:'right'}}>Collected</th>
            <th style=${{padding:'10px 12px',textAlign:'right'}}>Share</th>
          </tr></thead>
          <tbody>
            ${revenue.clientRows.map(r=>h`<tr key=${r.name} style=${{borderTop:'1px solid var(--bd)'}}>
              <td style=${{padding:'10px 12px',color:'var(--t1)',fontWeight:500}}>${r.name}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500,color:'var(--t1)'}}>₹${fmtINR(r.sum,false)}</td>
              <td style=${{padding:'10px 12px',textAlign:'right',fontSize:12,color:'var(--t2)'}}>${revenue.total>0?Math.round(r.sum/revenue.total*100):0}%</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
    </div>`}

    ${editing&&h`<${ExpenseEditor} expense=${editing} onClose=${()=>setEditing(null)} onSaved=${onSaved} showToast=${showToast}/>`}
    ${copyOpen&&h`<${ExpenseCopyModal} monthsWithExp=${monthsWithExp} onClose=${()=>setCopyOpen(false)} onCopied=${onCopied} showToast=${showToast}/>`}
  </div>`;
}

    // ── ExpenseEditor ──
function ExpenseEditor({expense,onClose,onSaved,showToast}){
  const isNew=!expense?.id;
  const[date,setDate]=useState(expense?.expense_date||new Date().toISOString().slice(0,10));
  const[category,setCategory]=useState(expense?.category||'Salaries');
  const[amount,setAmount]=useState(expense?.amount==null?'':String(expense.amount));
  const[vendor,setVendor]=useState(expense?.vendor||'');
  const[notes,setNotes]=useState(expense?.notes||'');
  const[saving,setSaving]=useState(false);
  const[err,setErr]=useState('');
  const save=async()=>{
    const amt=Number(amount);
    if(!amt||amt<=0){setErr('Amount must be greater than zero');return;}
    if(!date){setErr('Pick a date');return;}
    setSaving(true);setErr('');
    try{
      const payload={expense_date:date,category,amount:amt,vendor:vendor.trim()||null,notes:notes.trim()||null};
      if(isNew){await rpcCall('exp_create',{p_data:payload});}
      else{await rpcCall('exp_update',{p_id:expense.id,p_data:payload});}
      onSaved();
    }catch(e){setErr(e?.message||'Save failed');setSaving(false);}
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:480}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>${isNew?'Add expense':'Edit expense'}</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${isNew?'Log a company spend':'Update this expense'}</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        ${err&&h`<div class="err" style=${{marginBottom:12}}><i class="ti ti-alert-circle"></i>${err}</div>`}
        <div style=${{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
          <div class="fi-group"><div class="fi-lbl">Date</div><input class="fi" type="date" value=${date} onInput=${e=>setDate(e.target.value)}/></div>
          <div class="fi-group"><div class="fi-lbl">Category</div><select class="fi fi-select" value=${category} onChange=${e=>setCategory(e.target.value)}>${EXPENSE_CATEGORIES.map(c=>h`<option key=${c} value=${c}>${c}</option>`)}</select></div>
        </div>
        <div class="fi-group" style=${{marginBottom:12}}>
          <div class="fi-lbl">Amount (₹)</div>
          <input class="fi" type="number" min="0" step="0.01" value=${amount} onInput=${e=>setAmount(e.target.value)} placeholder="0.00" autoFocus=${isNew}/>
        </div>
        <div class="fi-group" style=${{marginBottom:12}}>
          <div class="fi-lbl">Vendor / paid to <span style=${{color:'var(--t3)',fontWeight:400}}>· optional</span></div>
          <input class="fi" type="text" value=${vendor} onInput=${e=>setVendor(e.target.value)} placeholder="e.g. Razorpay, AWS, landlord"/>
        </div>
        <div class="fi-group">
          <div class="fi-lbl">Notes <span style=${{color:'var(--t3)',fontWeight:400}}>· optional</span></div>
          <textarea class="fi" rows="2" value=${notes} onInput=${e=>setNotes(e.target.value)} placeholder="Anything to remember about this expense"></textarea>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${saving}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${saving}>${saving?'Saving…':(isNew?'Add expense':'Save changes')}</button>
      </div>
    </div>
  </div>`;
}

    // ── ExpenseCopyModal ──
function ExpenseCopyModal({monthsWithExp,onClose,onCopied,showToast}){
  const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const now=new Date();
  const[fromKey,setFromKey]=useState(()=>{
    // default to the most recent month that has expenses AND is not the current month
    const candidate=monthsWithExp.find(({y,m})=>!(y===now.getFullYear()&&m===now.getMonth()));
    return candidate?(candidate.y+'-'+candidate.m):(monthsWithExp[0]?(monthsWithExp[0].y+'-'+monthsWithExp[0].m):'');
  });
  const[toY,setToY]=useState(now.getFullYear());
  const[toM,setToM]=useState(now.getMonth());
  const[busy,setBusy]=useState(false);
  const[err,setErr]=useState('');
  const run=async()=>{
    if(!fromKey){setErr('Pick a source month');return;}
    setBusy(true);setErr('');
    try{
      const[fy,fm]=fromKey.split('-').map(Number);
      const rows=await rpcCall('exp_copy_month',{p_from_year:fy,p_from_month:fm+1,p_to_year:Number(toY),p_to_month:Number(toM)+1});
      onCopied(rows);
    }catch(e){setErr(e?.message||'Copy failed');setBusy(false);}
  };
  const yearOpts=Array.from(new Set([now.getFullYear(),now.getFullYear()-1,...monthsWithExp.map(x=>x.y)])).sort((a,b)=>b-a);
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:440}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>Copy expenses</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Clone every expense from one month into another</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        ${err&&h`<div class="err" style=${{marginBottom:12}}><i class="ti ti-alert-circle"></i>${err}</div>`}
        <div class="fi-group" style=${{marginBottom:14}}>
          <div class="fi-lbl">Copy from</div>
          <select class="fi fi-select" value=${fromKey} onChange=${e=>setFromKey(e.target.value)}>
            ${monthsWithExp.map(({y,m})=>h`<option key=${y+'-'+m} value=${y+'-'+m}>${MONTHS[m]} ${y}</option>`)}
          </select>
        </div>
        <div class="fi-group" style=${{marginBottom:12}}>
          <div class="fi-lbl">Copy to</div>
          <div style=${{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
            <select class="fi fi-select" value=${toM} onChange=${e=>setToM(Number(e.target.value))}>${MONTHS.map((m,i)=>h`<option key=${m} value=${i}>${m}</option>`)}</select>
            <select class="fi fi-select" value=${toY} onChange=${e=>setToY(Number(e.target.value))}>${yearOpts.map(y=>h`<option key=${y} value=${y}>${y}</option>`)}</select>
          </div>
        </div>
        <div style=${{fontSize:12,color:'var(--t3)',lineHeight:1.6,padding:'10px 12px',background:'var(--bg2)',borderRadius:8}}>
          <i class="ti ti-info-circle" style=${{marginRight:4}}></i>Rows with the same category, vendor, amount and day-of-month already in the target month are skipped — safe to run twice.
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${busy}>Cancel</button>
        <button class="btn-pri" onClick=${run} disabled=${busy||!fromKey}>${busy?'Copying…':'Copy expenses'}</button>
      </div>
    </div>
  </div>`;
}

    // ── TaxReports ──
function TaxReports({invoices,clients,agency,showToast}){
  const now=new Date();
  const[month,setMonth]=useState(now.getMonth());
  const[year,setYear]=useState(now.getFullYear());
  const[bulkBusy,setBulkBusy]=useState(false);
  const filtered=useMemo(()=>{
    return invoices.filter(i=>{
      // A waived (written-off) invoice was still issued, so it stays in the
      // month it was issued; only a credit note reverses it.
      if(i.deleted_at||i.status==='cancelled')return false;
      const d=i.issued_on?new Date(i.issued_on):(i.period_start?new Date(i.period_start):null);
      if(!d)return false;
      return d.getFullYear()===year&&d.getMonth()===month;
    });
  },[invoices,month,year]);
  const sections=useMemo(()=>{
    const b2b=[],b2cs=[],exp=[],cdnr=[],bills=[];
    filtered.forEach(i=>{
      if(i.tax_kind==='non_gst'){bills.push(i);return;}
      if(i.type==='credit_note'){cdnr.push(i);return;}
      if(i.supply_type==='EXPWOP'){exp.push(i);return;}
      if(i.supply_type==='B2B'||(i.client_snapshot&&i.client_snapshot.gstin)){b2b.push(i);return;}
      b2cs.push(i);
    });
    // Credit notes REDUCE the month's GST liability — sign every sum by type so
    // the header totals match what actually goes into GSTR-1 (invoices − CDNR).
    const sgn=(r)=>r.type==='credit_note'?-1:1;
    const gstDocs=filtered.filter(r=>r.tax_kind!=='non_gst');
    const taxable=gstDocs.reduce((s,r)=>s+sgn(r)*(Number(r.taxable_value)||0),0);
    return{b2b,b2cs,exp,cdnr,bills,gstCount:gstDocs.length,
      billsTotal:bills.reduce((s,r)=>s+(Number(r.amount)||0),0),
      total:taxable,taxable,
      tax:gstDocs.reduce((s,r)=>s+sgn(r)*((Number(r.cgst_amount)||0)+(Number(r.sgst_amount)||0)+(Number(r.igst_amount)||0)),0)};
  },[filtered]);
  const downloadCSV=()=>{
    const fmtNum=(n)=>(Number(n)||0).toFixed(2);
    const csvDate=(d)=>{if(!d)return'';const x=new Date(d);return String(x.getDate()).padStart(2,'0')+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+x.getFullYear();};
    const esc=(s)=>{const v=String(s==null?'':s);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
    const lines=[];
    lines.push(['Section','GSTIN/UIN of Recipient','Recipient Name','Invoice Number','Invoice Date','Invoice Value','Place Of Supply','Reverse Charge','Invoice Type','Rate','Taxable Value','IGST','CGST','SGST','Cess','Notes'].map(esc).join(','));
    const writeRow=(section,i)=>{
      const c=i.client_snapshot||{};
      lines.push([section,c.gstin||'',c.name||'',i.invoice_number,csvDate(i.issued_on||i.period_start),fmtNum(i.amount),c.place_of_supply||c.state||'','N',i.supply_type||'',fmtNum(i.gst_rate),fmtNum(i.taxable_value),fmtNum(i.igst_amount),fmtNum(i.cgst_amount),fmtNum(i.sgst_amount),'0.00',i.type==='credit_note'?'Credit Note':''].map(esc).join(','));
    };
    sections.b2b.forEach(i=>writeRow('B2B',i));
    sections.b2cs.forEach(i=>writeRow('B2CS',i));
    sections.exp.forEach(i=>writeRow('EXP',i));
    sections.cdnr.forEach(i=>writeRow('CDNR',i));
    // Non-GST bills are listed last, in their own section, so the CA sees the
    // whole month and decides how to treat them.
    sections.bills.forEach(i=>writeRow('NON-GST BILL',i));
    const blob=new Blob([lines.join('\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download='GSTR1_'+year+'_'+String(month+1).padStart(2,'0')+'.csv';a.click();
    URL.revokeObjectURL(url);
    showToast?.('GSTR-1 CSV downloaded');
  };
  const downloadTDS=()=>{
    const fmtNum=(n)=>(Number(n)||0).toFixed(2);
    const esc=(s)=>{const v=String(s==null?'':s);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
    const csvDate=(d)=>{if(!d)return'';const x=new Date(d);return String(x.getDate()).padStart(2,'0')+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+x.getFullYear();};
    const lines=[['Invoice','Date','Client','PAN','GSTIN','Invoice Total','TDS Rate %','TDS Deducted','Net Receivable','Status'].map(esc).join(',')];
    filtered.filter(i=>Number(i.tds_amount)>0).forEach(i=>{
      const c=i.client_snapshot||{};
      lines.push([i.invoice_number,csvDate(i.issued_on),c.name||'',c.pan||'',c.gstin||'',fmtNum(i.amount),fmtNum(i.tds_rate),fmtNum(i.tds_amount),fmtNum(Number(i.amount)-Number(i.tds_amount||0)),i.status].map(esc).join(','));
    });
    const blob=new Blob([lines.join('\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download='TDS_'+year+'_'+String(month+1).padStart(2,'0')+'.csv';a.click();
    URL.revokeObjectURL(url);
    showToast?.('TDS register downloaded');
  };
  // Every invoice for the month as one multi-page PDF — what the CA actually
  // wants at filing time, alongside the GSTR-1 CSV. Renders InvoiceTemplate
  // off-screen (the viewer modal is never opened) and lets html2pdf paginate
  // on the .html2pdf__page-break markers, one invoice per A4 page.
  const downloadAllPDF=async()=>{
    if(!filtered.length)return;
    setBulkBusy(true);
    try{
      await downloadMergedInvoicePDF(filtered,'Invoices_'+year+'_'+String(month+1).padStart(2,'0')+'.pdf');
      showToast?.(filtered.length+' invoice'+(filtered.length===1?'':'s')+' downloaded');
    }catch(e){
      console.error('[bulk-pdf] failed',e);
      showToast?.('Could not generate the invoice PDF');
    }finally{setBulkBusy(false);}
  };
  const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const yearOpts=useMemo(()=>{const ys=new Set([new Date().getFullYear()]);invoices.forEach(i=>{const d=i.issued_on||i.period_start;if(d)ys.add(new Date(d).getFullYear());});return[...ys].sort((a,b)=>b-a);},[invoices]);
  const tdsCount=filtered.filter(i=>Number(i.tds_amount)>0).length;
  return h`<div>
    <div style=${{display:'flex',alignItems:'center',gap:10,marginBottom:18,flexWrap:'wrap'}}>
      <select class="fi fi-select" value=${month} onChange=${e=>setMonth(Number(e.target.value))} style=${{width:160}}>${MONTHS.map((m,i)=>h`<option key=${m} value=${i}>${m}</option>`)}</select>
      <select class="fi fi-select" value=${year} onChange=${e=>setYear(Number(e.target.value))} style=${{width:100}}>${yearOpts.map(y=>h`<option key=${y} value=${y}>${y}</option>`)}</select>
      <div style=${{flex:1}}></div>
      <div style=${{fontSize:13,color:'var(--t2)'}}><strong style=${{color:'var(--t1)'}}>${sections.gstCount}</strong> GST document${sections.gstCount===1?'':'s'} · taxable <strong style=${{color:'var(--t1)',fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(sections.taxable,false)}</strong> · tax <strong style=${{color:'var(--t1)',fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(sections.tax,false)}</strong></div>
    </div>

    <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:10,marginBottom:18}}>
      <div class="crd" style=${{padding:'12px 14px'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>B2B</div>
        <div style=${{fontSize:20,fontWeight:600,color:'var(--t1)',marginTop:6}}>${sections.b2b.length}</div>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>with GSTIN — counts for B2B in GSTR-1</div>
      </div>
      <div class="crd" style=${{padding:'12px 14px'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>B2C</div>
        <div style=${{fontSize:20,fontWeight:600,color:'var(--t1)',marginTop:6}}>${sections.b2cs.length}</div>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>unregistered — B2CS section</div>
      </div>
      <div class="crd" style=${{padding:'12px 14px'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Exports</div>
        <div style=${{fontSize:20,fontWeight:600,color:'var(--t1)',marginTop:6}}>${sections.exp.length}</div>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>EXPWOP — zero-rated</div>
      </div>
      <div class="crd" style=${{padding:'12px 14px'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Credit notes</div>
        <div style=${{fontSize:20,fontWeight:600,color:'var(--t1)',marginTop:6}}>${sections.cdnr.length}</div>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>CDNR section</div>
      </div>
      <div class="crd" style=${{padding:'12px 14px'}}>
        <div style=${{fontSize:10.5,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Non-GST bills</div>
        <div style=${{fontSize:20,fontWeight:600,color:'var(--t1)',marginTop:6}}>${sections.bills.length}</div>
        <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>₹${fmtINR(sections.billsTotal,false)} · B-series, listed last in the CSV</div>
      </div>
    </div>

    <div style=${{display:'flex',gap:10,flexWrap:'wrap',marginBottom:18}}>
      <button class="btn-pri" onClick=${downloadCSV} disabled=${filtered.length===0}><i class="ti ti-file-download"></i>Download GSTR-1 CSV</button>
      <button class="btn-sec" onClick=${downloadAllPDF} disabled=${filtered.length===0||bulkBusy}><i class=${'ti '+(bulkBusy?'ti-loader-2 spinner':'ti-files')}></i>${bulkBusy?'Building PDF…':'All invoices PDF ('+filtered.length+')'}</button>
      <button class="btn-sec" onClick=${downloadTDS} disabled=${tdsCount===0}><i class="ti ti-file-spreadsheet"></i>TDS register (${tdsCount})</button>
    </div>

    <div style=${{padding:'14px 16px',background:'rgba(59,130,246,.06)',border:'1px solid rgba(59,130,246,.2)',borderRadius:8,fontSize:12.5,color:'var(--t2)',lineHeight:1.6}}>
      <div style=${{fontWeight:600,color:'var(--t1)',marginBottom:6}}>How to use GSTR-1 CSV</div>
      1. Click <strong>Download GSTR-1 CSV</strong> above.<br/>
      2. Open the file in Excel/Google Sheets to verify rows look right.<br/>
      3. Log in to <a href="https://www.gst.gov.in" target="_blank" style=${{color:'var(--blue)'}}>gst.gov.in</a> → Services → Returns → GSTR-1 → use the offline tool or manually enter values per section (B2B / B2CS / EXP / CDNR).<br/>
      4. The CSV has all data your accountant needs — taxable value, IGST/CGST/SGST split, place of supply.<br/>
      5. <strong>All invoices PDF</strong> gives your CA every invoice for the month as one file, one invoice per page — the supporting document set for the return.
    </div>
  </div>`;
}

    // ── Bulk invoice export (shared: Finance ▸ Invoices + Tax & exports) ──
    // One place that knows how to turn any list of invoice rows into the three
    // things a CA asks for: one merged PDF, per-invoice PDFs in a ZIP, and a
    // flat ledger CSV. PDFs render InvoiceTemplate off-screen — never the
    // viewer modal — so the CA gets exactly the document the client saw.
    const _loadLib=(src)=>new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(new Error('Could not load '+src));document.head.appendChild(s);});
    const ensureHtml2Pdf=async()=>{if(!window.html2pdf)await _loadLib('https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js');return window.html2pdf;};
    const ensureJSZip=async()=>{if(!window.JSZip)await _loadLib('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');return window.JSZip;};
    const saveBlob=(blob,filename)=>{const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);};
    const invDateOf=(i)=>i.issued_on||i.period_start||null;
    // Oldest-first everywhere, so the PDF pack reads in the same order as the CSV.
    const sortInvoices=(list)=>[...list].sort((a,b)=>{
      const da=new Date(invDateOf(a)||0),db=new Date(invDateOf(b)||0);
      return da-db||String(a.invoice_number||'').localeCompare(String(b.invoice_number||''));
    });
    const safeName=(s)=>String(s||'').replace(/[^\w\-. ]+/g,'-').replace(/-+/g,'-').replace(/^-|-$/g,'').slice(0,60);
    const PDF_OPTS=(filename)=>({
      margin:0,filename,image:{type:'jpeg',quality:0.92},
      // scale 1.6 not 2 — a 50-invoice pack at 2x can exhaust canvas memory.
      html2canvas:{scale:1.6,useCORS:true,backgroundColor:'#ffffff'},
      jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},
      pagebreak:{mode:['css','legacy'],before:'.html2pdf__page-break'},
    });
    // Mounts InvoiceTemplate for `list` off-screen, waits for paint, hands the
    // node to fn(), then always tears the mount down.
    async function withRenderedInvoices(list,fn){
      const mount=document.createElement('div');
      mount.style.cssText='position:fixed;left:-99999px;top:0;width:210mm;background:#fff;z-index:-1;pointer-events:none';
      document.body.appendChild(mount);
      const root=createRoot(mount);
      try{
        root.render(h`<div>${list.map((inv,idx)=>h`<div key=${inv.id}>
          ${idx>0&&h`<div class="html2pdf__page-break"></div>`}
          <${InvoiceTemplate} invoice=${inv}/>
        </div>`)}</div>`);
        // createRoot renders concurrently — poll until every .inv-doc has
        // painted rather than guessing a timeout, or html2canvas grabs blanks.
        const ready=await new Promise(res=>{
          let tries=0;
          const poll=()=>{
            if(mount.querySelectorAll('.inv-doc').length>=list.length)return res(true);
            if(++tries>200)return res(false);   // ~10s
            setTimeout(poll,50);
          };
          poll();
        });
        if(!ready)throw new Error('render_timeout');
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        await invoiceFontsReady();
        return await fn(mount);
      }finally{
        try{root.unmount();}catch(_){/* already gone */}
        if(mount.parentNode)mount.parentNode.removeChild(mount);
      }
    }
    // Every invoice as one multi-page PDF, one invoice per A4 page.
    async function downloadMergedInvoicePDF(list,filename){
      if(!list.length)return;
      await ensureHtml2Pdf();
      const rows=sortInvoices(list);
      await withRenderedInvoices(rows,mount=>window.html2pdf().from(mount).set(PDF_OPTS(filename)).save());
    }
    // One PDF per invoice, zipped, with the ledger CSV riding along inside.
    async function downloadInvoiceZip(list,filename,ledgerCsv,onProgress){
      if(!list.length)return;
      await ensureHtml2Pdf();
      const JSZip=await ensureJSZip();
      const rows=sortInvoices(list);
      const zip=new JSZip();
      const used={};
      for(let idx=0;idx<rows.length;idx++){
        const inv=rows[idx];
        onProgress?.(idx+1,rows.length);
        let name=safeName((inv.type==='credit_note'?'CreditNote-':'Invoice-')+inv.invoice_number+'-'+(inv.client_snapshot?.name||''))+'.pdf';
        if(used[name])name=name.replace(/\.pdf$/,'-'+(++used[name])+'.pdf');else used[name]=1;
        const blob=await withRenderedInvoices([inv],mount=>window.html2pdf().from(mount).set(PDF_OPTS(name)).outputPdf('blob'));
        zip.file(name,blob);
      }
      if(ledgerCsv)zip.file('invoice-ledger.csv','\ufeff'+ledgerCsv);
      const out=await zip.generateAsync({type:'blob'});
      saveBlob(out,filename);
    }
    // The flat register a CA works from: one row per invoice, every GST/TDS/
    // payment field spelled out, credit notes signed negative in the total row.
    function invoiceLedgerCSV(list,clientMap){
      const esc=(s)=>{const v=String(s==null?'':s);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
      const num=(n)=>(Number(n)||0).toFixed(2);
      const dt=(d)=>{if(!d)return'';const x=new Date(d);return String(x.getDate()).padStart(2,'0')+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+x.getFullYear();};
      const COLS=['Invoice No','Type','Invoice date','Due date','Client','GSTIN','PAN','State','Place of supply','Supply type','HSN/SAC','Period','Subtotal','Discount','Taxable value','GST %','CGST','SGST','IGST','Invoice total','TDS %','TDS deducted','Other deduction','Amount received','Balance due','Status','Payment date','Payment method','Notes'];
      const lines=[COLS.map(esc).join(',')];
      const tot={sub:0,disc:0,tax:0,cgst:0,sgst:0,igst:0,amt:0,tds:0,ded:0,paid:0,bal:0};
      sortInvoices(list).forEach(i=>{
        const c=i.client_snapshot||clientMap?.[i.client_id]||{};
        const sign=i.type==='credit_note'?-1:1;
        const amount=Number(i.amount)||0,paid=Number(i.amount_paid)||0,tds=Number(i.tds_amount)||0,ded=Number(i.other_deduction)||0;
        const bal=amount-paid-tds-ded;
        tot.sub+=sign*(Number(i.subtotal)||0);tot.disc+=sign*(Number(i.discount_amount)||0);
        tot.tax+=sign*(Number(i.taxable_value)||0);tot.cgst+=sign*(Number(i.cgst_amount)||0);
        tot.sgst+=sign*(Number(i.sgst_amount)||0);tot.igst+=sign*(Number(i.igst_amount)||0);
        tot.amt+=sign*amount;tot.tds+=sign*tds;tot.ded+=sign*ded;tot.paid+=sign*paid;tot.bal+=sign*bal;
        lines.push([
          i.invoice_number,i.type==='credit_note'?'Credit note':'Invoice',
          dt(i.issued_on||i.period_start),dt(i.due_date),
          c.name||clientMap?.[i.client_id]?.name||'',c.gstin||'',c.pan||'',c.state||'',c.place_of_supply||c.state||'',
          i.supply_type||'',i.hsn_sac||'',i.period_label||fmtMonthYear(i.period_start)||'',
          num(i.subtotal),num(i.discount_amount),num(i.taxable_value),num(i.gst_rate),
          num(i.cgst_amount),num(i.sgst_amount),num(i.igst_amount),num(amount),
          num(i.tds_rate),num(tds),num(ded),num(paid),num(bal),
          i.status||'',dt(i.paid_at),i.payment_method||'',
          (i.notes||'').replace(/\s+/g,' ').trim(),
        ].map(esc).join(','));
      });
      lines.push(['TOTAL','','','',String(list.length)+' documents','','','','','','','',
        num(tot.sub),num(tot.disc),num(tot.tax),'',num(tot.cgst),num(tot.sgst),num(tot.igst),num(tot.amt),
        '',num(tot.tds),num(tot.ded),num(tot.paid),num(tot.bal),'','','','credit notes subtracted'].map(esc).join(','));
      return lines.join('\n');
    }

    // ── AutoBilling (Finance → Auto-billing, migration 139) ──
// Monthly invoices are drafted a couple of days before each client's invoice
// day; the owner approves / edits / sends now / skips, and anything untouched
// still goes out on its day. Unpaid ones follow the reminder ladder by email +
// WhatsApp. This screen is the cockpit: switches, drafts, plans, history.
const AB_EVENT={issued:['ti-send','#1D4ED8','Sent'],reminder:['ti-bell','#B45309','Reminder'],escalated:['ti-phone-call','#DC2626','Call task'],received:['ti-circle-check','#15803D','Received']};
const abDay=(iso)=>{if(!iso)return'—';const d=new Date(String(iso).slice(0,10)+'T00:00:00');return d.toLocaleDateString('en-IN',{day:'numeric',month:'short'});};
const abAmount=(items)=>(items||[]).reduce((s,it)=>s+(Number(it.qty)||0)*(Number(it.rate)||0),0);
const abLadder=(cfg)=>{
  const xs=(cfg?.ladder||[]).map(n=>n<0?Math.abs(n)+' days before':n===0?'on the due date':n+' days after');
  return xs.join(' · ')+(cfg?' · then every week':'');
};
function AbSwitch({on,onChange,disabled}){
  return h`<button type="button" disabled=${disabled} onClick=${()=>onChange(!on)} aria-pressed=${on}
    style=${{width:40,height:22,borderRadius:11,border:'none',padding:2,cursor:disabled?'default':'pointer',background:on?'#ff00ee':'var(--bd)',transition:'background .15s',flexShrink:0,opacity:disabled?.5:1}}>
    <span style=${{display:'block',width:18,height:18,borderRadius:9,background:'#fff',transform:on?'translateX(18px)':'none',transition:'transform .15s',boxShadow:'0 1px 2px rgba(0,0,0,.2)'}}></span>
  </button>`;
}
function DraftEditModal({draft,onClose,onSave}){
  const[amount,setAmount]=useState(String(abAmount(draft.line_items)||''));
  const[desc,setDesc]=useState(draft.line_items?.[0]?.description||'');
  const[kind,setKind]=useState(draft.tax_kind||'gst');
  const[label,setLabel]=useState(draft.period_label||'');
  const[sendOn,setSendOn]=useState(draft.send_on||'');
  const[monthEnd,setMonthEnd]=useState(!!draft.due_day);
  const[offset,setOffset]=useState(String(draft.due_offset_days??7));
  const[busy,setBusy]=useState(false);
  const save=async()=>{
    if(!(Number(amount)>0))return;
    setBusy(true);
    try{await onSave({amount:Number(amount),description:desc,tax_kind:kind,period_label:label,send_on:sendOn||'',due_day:monthEnd?'31':'',due_offset_days:Number(offset)||7});}
    finally{setBusy(false);}
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:460}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>Edit draft</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${draft.client_name} · nothing is sent until it issues</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div class="fi-group"><div class="fi-lbl">Type</div>
          <div style=${{display:'flex',gap:6}}>
            ${[['gst','GST tax invoice'],['non_gst','Non-GST bill']].map(([k,lb])=>h`<button key=${k} class=${'fb'+(kind===k?' on':'')} onClick=${()=>setKind(k)} style=${{fontSize:12,padding:'6px 12px',color:kind===k?'#fff':'var(--t2)',background:kind===k?'#A8009C':'var(--bg2)',borderColor:'transparent'}}>${lb}</button>`)}
          </div>
        </div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Amount before GST (₹)</div><input class="fi" type="number" min="0" value=${amount} onInput=${e=>setAmount(e.target.value)}/></div>
          <div><div class="fi-lbl">Period</div><input class="fi" type="text" value=${label} onInput=${e=>setLabel(e.target.value)}/></div>
        </div>
        <div class="fi-group"><div class="fi-lbl">Line description</div><input class="fi" type="text" value=${desc} onInput=${e=>setDesc(e.target.value)}/></div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Goes out on</div><input class="fi" type="date" value=${sendOn} onInput=${e=>setSendOn(e.target.value)}/>
            <div style=${{fontSize:11,color:'var(--t3)',marginTop:4}}>Empty = waits for you to press Send.</div></div>
          <div><div class="fi-lbl">Payment due</div>
            <select class="fi fi-select" value=${monthEnd?'end':offset} onChange=${e=>{if(e.target.value==='end')setMonthEnd(true);else{setMonthEnd(false);setOffset(e.target.value);}}}>
              ${['3','7','10','15','30'].map(n=>h`<option key=${n} value=${n}>${n} days after it's sent</option>`)}
              <option value="end">Last day of that month</option>
            </select></div>
        </div>
        ${kind==='gst'&&h`<div style=${{fontSize:12,color:'var(--t3)'}}>18% GST is added on top of the amount.</div>`}
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${busy}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${busy||!(Number(amount)>0)}>${busy?'Saving…':'Save draft'}</button>
      </div>
    </div>
  </div>`;
}
function PlanEditModal({plan,onClose,onSave}){
  const t=plan.template||{};
  const[active,setActive]=useState(plan.template?t.is_active:true);
  const[amount,setAmount]=useState(String(abAmount(t.line_items)||''));
  const[desc,setDesc]=useState(t.line_items?.[0]?.description||'Monthly retainer · {{month}}');
  const[kind,setKind]=useState(t.tax_kind||'non_gst');
  const[day,setDay]=useState(String(t.invoice_day||1));
  const[monthEnd,setMonthEnd]=useState(!!t.due_day);
  const[offset,setOffset]=useState(String(t.due_offset_days??7));
  const[startsOn,setStartsOn]=useState(t.starts_on||todayISO());
  const[endsOn,setEndsOn]=useState(t.ends_on||'');
  const[wa,setWa]=useState(plan.billing_whatsapp||'');
  const[email,setEmail]=useState(plan.contact_email||'');
  const[rem,setRem]=useState(plan.billing_reminders!==false);
  // TDS on the plan (migration 258): 0 = this client pays the full amount.
  const[tdsOn,setTdsOn]=useState(Number(t.tds_rate)>0);
  const[tdsRate,setTdsRate]=useState(String(Number(t.tds_rate)>0?Number(t.tds_rate):2));
  const[busy,setBusy]=useState(false);
  const hasPlan=Number(amount)>0;
  // A plan with several lines is made on the client's Billing tab. This short form has one
  // amount box, so it must not save the fee or it would squash the lines into one.
  const multi=Array.isArray(t.line_items)&&t.line_items.length>1;
  const tds=tdsOn?Math.min(30,Math.max(0,Number(tdsRate)||0)):0;
  const save=async()=>{
    setBusy(true);
    try{
      const patch={billing_whatsapp:wa,contact_email:email,billing_reminders:rem};
      if(hasPlan||plan.template){
        patch.plan={is_active:hasPlan&&active,tax_kind:kind,invoice_day:Number(day)||1,
          due_offset_days:Number(offset)||7,due_day:monthEnd?'31':'',starts_on:startsOn,ends_on:endsOn||'',tds_rate:tds};
        if(!multi){patch.plan.amount=Number(amount)||0;patch.plan.description=desc;}
      }
      await onSave(patch);
    }finally{setBusy(false);}
  };
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:500}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>${plan.client_name}</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>Monthly plan, contacts and reminders</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body">
        <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,marginBottom:12}}>
          <div><div style=${{fontSize:13,fontWeight:600}}>Monthly invoice</div><div style=${{fontSize:11.5,color:'var(--t3)'}}>Off = no automatic invoice (reminders still work on invoices you make).</div></div>
          <${AbSwitch} on=${active&&hasPlan} disabled=${!hasPlan} onChange=${setActive}/>
        </div>
        <div class="fi-group"><div class="fi-lbl">Type</div>
          <div style=${{display:'flex',gap:6}}>
            ${[['non_gst','Non-GST bill'],['gst','GST tax invoice']].map(([k,lb])=>h`<button key=${k} class=${'fb'+(kind===k?' on':'')} onClick=${()=>setKind(k)} style=${{fontSize:12,padding:'6px 12px',color:kind===k?'#fff':'var(--t2)',background:kind===k?'#A8009C':'var(--bg2)',borderColor:'transparent'}}>${lb}</button>`)}
          </div>
        </div>
        ${multi&&h`<div style=${{padding:'10px 12px',marginBottom:12,background:'var(--amber-bg)',border:'1px solid #FCD34D',borderRadius:8,fontSize:12.5,color:'var(--t1)',lineHeight:1.5}}>
          This plan has several lines. Edit the fee and the lines on the client's Billing tab.
          <a href=${'#/clients/'+plan.client_id+'/billing'} onClick=${onClose} style=${{color:'#A8009C',fontWeight:600,marginLeft:6}}>Open it</a>
          <div style=${{color:'var(--t3)',fontSize:11.5,marginTop:2}}>Everything else here (day, due date, TDS, contacts, reminders) can still be saved.</div>
        </div>`}
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">${multi?'Monthly fee before GST (₹), all lines':'Monthly fee before GST (₹)'}</div><input class="fi" type="number" min="0" value=${amount} disabled=${multi} onInput=${e=>setAmount(e.target.value)} placeholder="e.g. 20000"/></div>
          <div><div class="fi-lbl">Invoice day</div>
            <select class="fi fi-select" value=${day} onChange=${e=>setDay(e.target.value)}>
              ${Array.from({length:28},(_,i)=>String(i+1)).map(d=>h`<option key=${d} value=${d}>${ordinalDayLocal?ordinalDayLocal(Number(d)):d} of the month</option>`)}
            </select></div>
        </div>
        ${!multi&&h`<div class="fi-group"><div class="fi-lbl">Line description</div><input class="fi" type="text" value=${desc} onInput=${e=>setDesc(e.target.value)}/>
          <div style=${{fontSize:11,color:'var(--t3)',marginTop:4}}>${'{{month}}'} becomes the billed month, e.g. “November 2026”.</div></div>`}
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Payment due</div>
            <select class="fi fi-select" value=${monthEnd?'end':offset} onChange=${e=>{if(e.target.value==='end')setMonthEnd(true);else{setMonthEnd(false);setOffset(e.target.value);}}}>
              ${['3','7','10','15','30'].map(n=>h`<option key=${n} value=${n}>${n} days after invoice</option>`)}
              <option value="end">Last day of the month</option>
            </select></div>
          <div><div class="fi-lbl">Starts</div><input class="fi" type="date" value=${startsOn} onInput=${e=>setStartsOn(e.target.value)}/></div>
        </div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Ends (optional)</div><input class="fi" type="date" value=${endsOn} onInput=${e=>setEndsOn(e.target.value)}/></div>
          <div></div>
        </div>
        <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,marginBottom:tdsOn?8:12}}>
          <div><div style=${{fontSize:13,fontWeight:600}}>This client deducts TDS</div><div style=${{fontSize:11.5,color:'var(--t3)'}}>On = each monthly invoice shows the TDS, and it counts as fully paid once the rest comes in. Invoices already made do not change.</div></div>
          <${AbSwitch} on=${tdsOn} onChange=${setTdsOn}/>
        </div>
        ${tdsOn&&h`<div class="fi-grid fi-group">
          <div><div class="fi-lbl">TDS rate (%)</div><input class="fi" type="number" min="0" max="30" step="0.1" value=${tdsRate} onInput=${e=>setTdsRate(e.target.value)}/></div>
          <div style=${{fontSize:12,color:'var(--t2)',alignSelf:'end',paddingBottom:8}}>${Number(amount)>0&&tds>0?`They keep ₹${fmtINR(Math.round(Number(amount)*tds)/100,false)} a month as TDS.`:''}</div>
        </div>`}
        <div style=${{borderTop:'1px solid var(--bd)',margin:'6px 0 12px'}}></div>
        <div class="fi-grid fi-group">
          <div><div class="fi-lbl">Billing WhatsApp</div><input class="fi" type="tel" value=${wa} onInput=${e=>setWa(e.target.value)} placeholder="10-digit or +country"/></div>
          <div><div class="fi-lbl">Billing email</div><input class="fi" type="email" value=${email} onInput=${e=>setEmail(e.target.value)} placeholder="accounts@client.com"/></div>
        </div>
        <div style=${{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10}}>
          <div><div style=${{fontSize:13,fontWeight:600}}>Payment reminders</div><div style=${{fontSize:11.5,color:'var(--t3)'}}>Off for clients on hold or ones you chase yourself.</div></div>
          <${AbSwitch} on=${rem} onChange=${setRem}/>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-sec" onClick=${onClose} disabled=${busy}>Cancel</button>
        <button class="btn-pri" onClick=${save} disabled=${busy}>${busy?'Saving…':'Save'}</button>
      </div>
    </div>
  </div>`;
}
function AutoBilling({data,reload,setData,showToast,canEdit,onIssued}){
  const[busy,setBusy]=useState('');
  const[editDraft,setEditDraft]=useState(null);
  const[editPlan,setEditPlan]=useState(null);
  const[showAllLog,setShowAllLog]=useState(false);
  if(!data)return h`<div style=${{padding:30,color:'var(--t3)',fontSize:13}}>Loading…</div>`;
  if(data.error)return h`<div class="crd" style=${{padding:18,fontSize:13,color:'var(--t2)'}}>Auto-billing isn't available yet (${data.error}).</div>`;
  const cfg=data.config||{};
  const run=async(key,fn,okMsg)=>{
    setBusy(key);
    try{const fresh=await fn();if(fresh)setData(fresh);if(okMsg)showToast(okMsg);}
    catch(e){console.error('[auto-billing]',e);showToast('Failed: '+(e?.message||e));}
    finally{setBusy('');}
  };
  const setCfg=(patch,msg)=>run('cfg',()=>rpcCall('billing_auto_set',{p_patch:patch}),msg);
  const decide=(d,action)=>{
    if(action==='send'&&!confirm(`Send ${d.client_name}'s ${d.tax_kind==='gst'?'GST invoice':'bill'} for ₹${fmtINR(abAmount(d.line_items),false)}${d.tax_kind==='gst'?' + GST':''} now? It gets its number and goes out by email${cfg.wa_enabled?' and WhatsApp':''}.`))return;
    run('d'+d.id,()=>rpcCall('billing_draft_decide',{p_id:d.id,p_action:action}),
      action==='send'?'Sent ✓':action==='approve'?'Approved — goes out on '+abDay(d.send_on):action==='skip'?'Skipped':'Back in the queue')
      .then(()=>{if(action==='send')onIssued?.();});
  };
  const open=(data.drafts||[]).filter(d=>d.status==='pending'||d.status==='approved');
  const closed=(data.drafts||[]).filter(d=>d.status==='issued'||d.status==='skipped');
  const plans=data.plans||[];
  const withPlan=plans.filter(p=>p.template&&p.template.is_active);
  const monthly=withPlan.reduce((s,p)=>s+abAmount(p.template.line_items),0);
  const events=data.events||[];
  const waById={};(data.whatsapp||[]).forEach(w=>{if(w.invoice_id)(waById[w.invoice_id]=waById[w.invoice_id]||[]).push(w);});
  const card={padding:'16px 18px',marginBottom:16};
  const lbl={fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:600};
  return h`<div>
    <div class="crd" style=${{...card,borderColor:cfg.enabled?'rgba(255,0,238,.35)':'var(--bd)'}}>
      <div style=${{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:14}}>
        <div style=${{minWidth:0}}>
          <div style=${{fontSize:15,fontWeight:600}}>Automatic invoices & reminders ${cfg.enabled?h`<span style=${{fontSize:11,fontWeight:600,color:'#A8009C',background:'rgba(255,0,238,.12)',padding:'2px 8px',borderRadius:10,marginLeft:6}}>ON</span>`:h`<span style=${{fontSize:11,fontWeight:600,color:'var(--t3)',background:'var(--bg2)',padding:'2px 8px',borderRadius:10,marginLeft:6}}>OFF</span>`}</div>
          <div style=${{fontSize:12.5,color:'var(--t2)',marginTop:4,lineHeight:1.55}}>
            Each monthly invoice is drafted ${cfg.draft_lead_days} days before its day for your OK, and goes out on the day even if you don't touch it.
            Unpaid ones get a polite reminder ${abLadder(cfg)}. A client with several unpaid invoices gets one reminder that lists them all, not one each. At ${cfg.escalate_after} days late you get one urgent “call them” task per client.
          </div>
        </div>
        ${canEdit&&h`<${AbSwitch} on=${!!cfg.enabled} disabled=${busy==='cfg'} onChange=${v=>{if(v&&!confirm('Turn on automatic invoices and reminders? From tomorrow 9 AM, invoices and reminders go to clients by themselves.'))return;setCfg({enabled:v},v?'Automation on':'Automation off');}}/>`}
      </div>
      <div style=${{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:14,marginTop:14,paddingTop:14,borderTop:'1px solid var(--bd)'}}>
        <div style=${{minWidth:0}}>
          <div style=${{fontSize:13.5,fontWeight:600}}><i class="ti ti-brand-whatsapp" style=${{color:'#25D366',marginRight:6}}></i>WhatsApp to clients</div>
          <div style=${{fontSize:12,color:'var(--t2)',marginTop:3,lineHeight:1.55}}>
            Email always goes. WhatsApp also needs your AiSensy plan active and three approved API campaigns:
            <span style=${{fontFamily:'monospace',fontSize:11.5}}> ${cfg.wa_campaign_invoice} · ${cfg.wa_campaign_reminder} · ${cfg.wa_campaign_received}</span>.
            ${!data.whatsapp_ready&&h`<span style=${{color:'#B45309'}}> WhatsApp is switched off in Settings → WhatsApp.</span>`}
          </div>
        </div>
        ${canEdit&&h`<${AbSwitch} on=${!!cfg.wa_enabled} disabled=${busy==='cfg'} onChange=${v=>setCfg({wa_enabled:v},v?'Client WhatsApp on':'Client WhatsApp off')}/>`}
      </div>
      <div style=${{display:'flex',gap:18,flexWrap:'wrap',marginTop:12,fontSize:12,color:'var(--t3)'}}>
        <span>Signed: <span style=${{color:'var(--t2)'}}>${cfg.signoff}</span></span>
        <span>UPI: <span style=${{color:'var(--t2)',fontFamily:'monospace'}}>${cfg.upi_id||'—'}</span></span>
        <span>Call: <span style=${{color:'var(--t2)'}}>${cfg.call_number||'—'}</span></span>
      </div>
    </div>

    <div class="crd" style=${card}>
      <div style=${{display:'flex',alignItems:'baseline',justifyContent:'space-between',gap:10,marginBottom:10}}>
        <div style=${{fontSize:15,fontWeight:600}}>Waiting for your OK <span style=${{color:'var(--t3)',fontWeight:500}}>· ${open.length}</span></div>
        <div style=${{fontSize:11.5,color:'var(--t3)'}}>Number is taken only when it's sent</div>
      </div>
      ${open.length===0?h`<div style=${{fontSize:12.5,color:'var(--t3)',padding:'6px 0'}}>Nothing waiting. Next drafts appear ${cfg.draft_lead_days} days before each invoice day.</div>`:
        open.map(d=>{const amt=abAmount(d.line_items);const k='d'+d.id;return h`<div key=${d.id} style=${{display:'flex',alignItems:'center',gap:12,padding:'10px 0',borderTop:'1px solid var(--bd)',flexWrap:'wrap'}}>
          <div style=${{flex:'1 1 220px',minWidth:0}}>
            <div style=${{fontSize:13.5,fontWeight:600}}>${d.client_name} <span style=${{fontWeight:500,color:'var(--t2)'}}>· ${d.period_label||''}</span></div>
            <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>
              <span style=${{fontWeight:600,color:d.tax_kind==='gst'?'#1D4ED8':'#A8009C'}}>${d.tax_kind==='gst'?'GST invoice':'Non-GST bill'}</span>
              · ₹${fmtINR(amt,false)}${d.tax_kind==='gst'?' + 18% GST':''}${Number(d.tds_rate)>0?' · TDS '+Number(d.tds_rate)+'%':''}
              · ${d.send_on?(d.status==='approved'?'approved, goes out '+abDay(d.send_on):'goes out '+abDay(d.send_on)+' unless you skip'):h`<span style=${{color:'#B45309'}}>catch-up — waits for you</span>`}
              · ${[d.client_email&&'email',d.client_whatsapp&&'WhatsApp'].filter(Boolean).join(' + ')||h`<span style=${{color:'#DC2626'}}>no email or WhatsApp on file</span>`}
            </div>
          </div>
          ${canEdit&&h`<div style=${{display:'flex',gap:6,flexWrap:'wrap'}}>
            <button class="btn-sec" style=${{padding:'5px 10px',fontSize:12}} disabled=${!!busy} onClick=${()=>setEditDraft(d)}><i class="ti ti-pencil"></i>Edit</button>
            <button class="btn-sec" style=${{padding:'5px 10px',fontSize:12}} disabled=${!!busy} onClick=${()=>decide(d,'skip')}>Skip</button>
            ${d.send_on&&d.status==='pending'&&h`<button class="btn-sec" style=${{padding:'5px 10px',fontSize:12}} disabled=${!!busy} onClick=${()=>decide(d,'approve')}><i class="ti ti-check"></i>Approve</button>`}
            <button class="btn-pri" style=${{padding:'5px 12px',fontSize:12}} disabled=${!!busy} onClick=${()=>decide(d,'send')}>${busy===k?'Sending…':h`<span><i class="ti ti-send"></i>Send now</span>`}</button>
          </div>`}
        </div>`;})}
      ${closed.length>0&&h`<div style=${{marginTop:10,paddingTop:10,borderTop:'1px dashed var(--bd)'}}>
        <div style=${{...lbl,marginBottom:6}}>Last 3 weeks</div>
        ${closed.map(d=>h`<div key=${d.id} style=${{display:'flex',alignItems:'center',gap:10,fontSize:12.5,color:'var(--t2)',padding:'3px 0'}}>
          <i class=${'ti '+(d.status==='issued'?'ti-circle-check':'ti-player-skip-forward')} style=${{color:d.status==='issued'?'#15803D':'var(--t3)'}}></i>
          <span style=${{flex:1,minWidth:0}}>${d.client_name} · ${d.period_label} · ${d.status==='issued'?('sent as '+(d.invoice_number||'')):'skipped'}${d.decided_by?' · '+d.decided_by:''}</span>
          ${canEdit&&d.status==='skipped'&&h`<button class="btn-sec" style=${{padding:'3px 9px',fontSize:11.5}} disabled=${!!busy} onClick=${()=>decide(d,'restore')}>Undo</button>`}
        </div>`)}
      </div>`}
    </div>

    <div class="crd" style=${card}>
      <div style=${{display:'flex',alignItems:'baseline',justifyContent:'space-between',gap:10,marginBottom:8}}>
        <div style=${{fontSize:15,fontWeight:600}}>Monthly plans <span style=${{color:'var(--t3)',fontWeight:500}}>· ${withPlan.length} clients · ₹${fmtINR(monthly,false)}/month before GST</span></div>
      </div>
      <div style=${{overflowX:'auto'}}>
      <table style=${{width:'100%',borderCollapse:'collapse',fontSize:12.5,minWidth:640}}>
        <thead><tr style=${{textAlign:'left',color:'var(--t3)',fontSize:11,textTransform:'uppercase',letterSpacing:'.04em'}}>
          <th style=${{padding:'6px 8px 6px 0',fontWeight:600}}>Client</th><th style=${{padding:6,fontWeight:600}}>Fee</th><th style=${{padding:6,fontWeight:600}}>Type</th>
          <th style=${{padding:6,fontWeight:600}}>Invoice · due</th><th style=${{padding:6,fontWeight:600}}>Reaches them by</th><th style=${{padding:6,fontWeight:600}}>Reminders</th><th></th>
        </tr></thead>
        <tbody>${plans.map(p=>{const t=p.template;const on=t&&t.is_active;return h`<tr key=${p.client_id} style=${{borderTop:'1px solid var(--bd)',opacity:on||p.billing_reminders?1:.6}}>
          <td style=${{padding:'8px 8px 8px 0',fontWeight:500}}>${p.client_name}${p.status==='onboarding'?h`<span style=${{fontSize:10.5,color:'var(--t3)',marginLeft:6}}>onboarding</span>`:''}</td>
          <td style=${{padding:6,fontVariantNumeric:'tabular-nums'}}>${on?'₹'+fmtINR(abAmount(t.line_items),false):h`<span style=${{color:'var(--t3)'}}>no plan</span>`}</td>
          <td style=${{padding:6}}>${on?(t.tax_kind==='gst'?'GST':'Non-GST')+(Number(t.tds_rate)>0?' · TDS '+Number(t.tds_rate)+'%':''):''}</td>
          <td style=${{padding:6,color:'var(--t2)'}}>${on?((ordinalDayLocal?ordinalDayLocal(t.invoice_day):t.invoice_day)+' · '+(t.due_day?'month end':t.due_offset_days+' days')+(t.starts_on>data.today?' · from '+abDay(t.starts_on):'')):''}</td>
          <td style=${{padding:6,color:'var(--t2)'}}>${[p.contact_email&&'email',p.billing_whatsapp&&'WhatsApp'].filter(Boolean).join(' + ')||h`<span style=${{color:'#DC2626'}}>nothing on file</span>`}</td>
          <td style=${{padding:6}}>${p.billing_reminders?h`<span style=${{color:'#15803D'}}>on</span>`:h`<span style=${{color:'var(--t3)'}}>off</span>`}</td>
          <td style=${{padding:'6px 0',textAlign:'right'}}>${canEdit&&h`<button class="btn-sec" style=${{padding:'3px 9px',fontSize:11.5}} onClick=${()=>setEditPlan(p)}>Edit</button>`}</td>
        </tr>`;})}</tbody>
      </table>
      </div>
    </div>

    <div class="crd" style=${card}>
      <div style=${{fontSize:15,fontWeight:600,marginBottom:8}}>Follow-up history</div>
      ${events.length===0?h`<div style=${{fontSize:12.5,color:'var(--t3)'}}>Nothing yet. Every invoice sent, reminder, call task and payment shows up here.</div>`:
        (showAllLog?events:events.slice(0,15)).map(e=>{const[ic,col,lb]=AB_EVENT[e.kind]||['ti-point','var(--t3)',e.kind];const wa=(waById[e.invoice_id]||[]).find(w=>Math.abs(new Date(w.created_at)-new Date(e.created_at))<120000);return h`<div key=${e.id} style=${{display:'flex',gap:10,alignItems:'flex-start',padding:'7px 0',borderTop:'1px solid var(--bd)',fontSize:12.5}}>
          <i class=${'ti '+ic} style=${{color:col,fontSize:15,marginTop:1}}></i>
          <div style=${{flex:1,minWidth:0}}>
            <div><span style=${{fontWeight:600}}>${e.client_name||''}</span> <span style=${{color:col,fontWeight:500}}>· ${lb}</span></div>
            <div style=${{color:'var(--t2)',marginTop:1}}>${e.note}</div>
            ${(e.channels||[]).length>0&&h`<div style=${{color:'var(--t3)',fontSize:11.5,marginTop:2}}>${(e.channels||[]).join(' + ')}${wa?' · WhatsApp '+wa.status+(wa.status==='failed'&&wa.error?' ('+String(wa.error).replace(/^permanent: /,'').slice(0,80)+')':''):''}</div>`}
          </div>
          <div style=${{color:'var(--t3)',fontSize:11.5,whiteSpace:'nowrap'}}>${abDay(e.created_at)}</div>
        </div>`;})}
      ${events.length>15&&h`<button class="btn-sec" style=${{marginTop:8,padding:'5px 12px',fontSize:12}} onClick=${()=>setShowAllLog(v=>!v)}>${showAllLog?'Show less':'Show all '+events.length}</button>`}
    </div>

    ${editDraft&&h`<${DraftEditModal} draft=${editDraft} onClose=${()=>setEditDraft(null)} onSave=${async(patch)=>{await run('edit',()=>rpcCall('billing_draft_update',{p_id:editDraft.id,p_patch:patch}),'Draft saved');setEditDraft(null);}}/>`}
    ${editPlan&&h`<${PlanEditModal} plan=${editPlan} onClose=${()=>setEditPlan(null)} onSave=${async(patch)=>{await run('plan',()=>rpcCall('billing_client_set',{p_client:editPlan.client_id,p_patch:patch}),'Saved');setEditPlan(null);}}/>`}
  </div>`;
}

    // ── BillingApp ──
// canEdit=false is the accounts_head (read-only finance) view: everything is
// visible and exportable, nothing is mutable. The server enforces the same
// split — reads go through _require_billing_read_role, writes through
// _require_billing_role (migration 084) — so this is affordance, not security.
function BillingApp({clients,currentUser,showToast,canEdit=true}){
  const[invoices,setInvoices]=useState([]);
  const[agency,setAgency]=useState(null);
  const[loading,setLoading]=useState(true);
  const[err,setErr]=useState('');
  const[viewing,setViewing]=useState(null);
  const[editing,setEditing]=useState(null);
  const[editorClient,setEditorClient]=useState(null);
  const[picker,setPicker]=useState(false);
  const[importer,setImporter]=useState(false);
  const[recordingFor,setRecordingFor]=useState(null);
  const[autoTime,setAutoTime]=useState(false);   // open "Add billable time" straight away
  // Filters
  const[statusF,setStatusF]=useState('all');
  const[kindF,setKindF]=useState('all');
  const[clientF,setClientF]=useState('all');
  const[searchF,setSearchF]=useState('');
  const[period,setPeriod]=useState(()=>{const d=new Date();return{y:d.getFullYear(),m:'all'};});
  // Bulk export ("everything in one go for the CA"): tick rows, or export
  // whatever the filters currently show when nothing is ticked.
  const[sel,setSel]=useState(()=>new Set());
  const[exportOpen,setExportOpen]=useState(false);
  const[exportBusy,setExportBusy]=useState('');   // '' | 'pdf' | 'zip' | 'csv'
  const[exportProg,setExportProg]=useState('');
  const[renumbering,setRenumbering]=useState(null);   // array of invoices being renumbered
  // Column sort. Default matches what the server sends back (newest first).
  const[sort,setSort]=useState({k:'issued',dir:'desc'});
  const[auto,setAuto]=useState(null);   // Auto-billing cockpit data (migration 139)
  const loadAuto=()=>rpcCall('billing_auto_get').then(setAuto).catch(e=>setAuto({error:e?.message||'not available'}));
  const load=(quiet)=>{
    if(quiet!==true){setLoading(true);setErr('');}
    loadAuto();
    Promise.all([
      rpcCall('inv_list',{p_limit:2000}),
      rpcCall('agency_settings_get'),
    ]).then(([rows,aRow])=>{setInvoices(rows||[]);setAgency(aRow||null);setErr('');})
      .catch(e=>{if(quiet!==true)setErr(e?.message||'Failed to load');})
      .finally(()=>setLoading(false));
  };
  useEffect(load,[]);
  if(window.amsUseLive)window.amsUseLive(['invoices','invoice_payments','recurring_invoice_templates','billing_drafts','agency_settings'],()=>load(true)); // live (212)
  const clientMap=useMemo(()=>{const m={};clients.forEach(c=>{m[c.id]=c;});return m;},[clients]);

  // Dates read off the invoice date (issued_on, falling back to the billed
  // period) — that's what a CA files by, and what the tax exports already use.
  // period.m: 'all' | '0'..'11' | 'fy' (Apr–Mar) | 'q1'..'q4' (fiscal quarters).
  const matchPeriod=useCallback((i)=>{
    const raw=invDateOf(i);
    if(!raw)return false;
    const d=new Date(raw);const py=Number(period.y);
    if(period.m==='fy')return d>=new Date(py,3,1)&&d<new Date(py+1,3,1);
    if(/^q[1-4]$/.test(period.m)){const q=Number(period.m[1]);return d>=new Date(py,3+(q-1)*3,1)&&d<new Date(py,3+q*3,1);}
    if(d.getFullYear()!==py)return false;
    if(period.m!=='all'&&d.getMonth()!==Number(period.m))return false;
    return true;
  },[period]);

  const filtered=useMemo(()=>{
    return invoices.filter(i=>{
      if(statusF!=='all'&&i.status!==statusF)return false;
      if(kindF!=='all'&&(i.tax_kind||'gst')!==kindF)return false;
      if(clientF!=='all'&&String(i.client_id)!==String(clientF))return false;
      if(!matchPeriod(i))return false;
      if(searchF){const q=searchF.toLowerCase();const c=clientMap[i.client_id];if(!String(i.invoice_number||'').toLowerCase().includes(q)&&!String(c?.name||'').toLowerCase().includes(q))return false;}
      return true;
    });
  },[invoices,statusF,kindF,clientF,matchPeriod,searchF,clientMap]);

  // Summary tiles — outstanding + overdue across ALL invoices, not filtered.
  // Balance is net of TDS (the client legally withholds it), so the header
  // agrees with the Aging tab and the Statement of account.
  const totals=useMemo(()=>{
    let outstanding=0,overdueCount=0,overdueSum=0;
    invoices.forEach(i=>{
      const paid=Number(i.amount_paid)||0;
      const total=Number(i.amount)||0;
      const tds=Number(i.tds_amount)||0;
      const bal=total-paid-tds-(Number(i.other_deduction)||0);
      if(i.deleted_at||i.status==='cancelled'||i.status==='waived')return;
      if(i.status==='due'||i.status==='overdue'||i.status==='partial'){outstanding+=bal;}
      if(i.status==='overdue'){overdueCount++;overdueSum+=bal;}
    });
    return{outstanding,overdueCount,overdueSum};
  },[invoices]);

  const openNewInvoice=(client)=>{setEditorClient(client);setEditing(null);setPicker(false);};
  const onSaved=(saved)=>{setEditorClient(null);load();showToast('Invoice created');if(saved)setViewing(saved);};
  const openEdit=(inv)=>{const c=clientMap[inv.client_id];if(!c){showToast('Client missing');return;}setViewing(null);setEditorClient(c);setEditing(inv);};
  const removeRow=async(inv,e)=>{e?.stopPropagation();if(!confirm(`Move invoice ${inv.invoice_number} to trash?`))return;try{await rpcCall('inv_soft_delete',{p_id:inv.id});logActivity({action:'delete',table_name:'invoices',record_id:String(inv.id),record_label:inv.invoice_number,changes:null});load();showToast('Deleted');}catch(e){showToast('Delete failed');}};

  const yearOpts=useMemo(()=>{const ys=new Set();invoices.forEach(i=>{if(i.period_start)ys.add(new Date(i.period_start).getFullYear());});ys.add(new Date().getFullYear());return[...ys].sort((a,b)=>b-a);},[invoices]);

  // ── Selection + bulk download ──────────────────────────────────────────
  // Selection is always intersected with what's on screen, so "3 selected"
  // can never quietly export a row you filtered away.
  const selectedRows=useMemo(()=>filtered.filter(i=>sel.has(i.id)),[filtered,sel]);
  const exportRows=selectedRows.length?selectedRows:filtered;
  const allShownSelected=filtered.length>0&&selectedRows.length===filtered.length;
  const toggleRow=(id)=>setSel(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleAll=()=>setSel(prev=>{
    if(allShownSelected){const n=new Set(prev);filtered.forEach(i=>n.delete(i.id));return n;}
    const n=new Set(prev);filtered.forEach(i=>n.add(i.id));return n;
  });
  const selTotal=useMemo(()=>selectedRows.reduce((s,i)=>s+(i.type==='credit_note'?-1:1)*(Number(i.amount)||0),0),[selectedRows]);
  const MON3=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  // Filename says what's inside — the CA gets "Invoices_All-clients_FY2026-27.zip",
  // not "download (3).zip".
  const exportBase=useMemo(()=>{
    const cl=clientF==='all'?'All-clients':(clientMap[clientF]?.name||'Client').replace(/[^\w]+/g,'-').replace(/^-|-$/g,'');
    const per=period.m==='fy'?('FY'+period.y+'-'+String(Number(period.y)+1).slice(2))
      :/^q[1-4]$/.test(period.m)?(period.m.toUpperCase()+'-FY'+period.y)
      :period.m==='all'?String(period.y)
      :(MON3[Number(period.m)]+'-'+period.y);
    return 'Invoices_'+cl+'_'+per+(selectedRows.length?'_selected':'');
  },[clientF,clientMap,period,selectedRows.length]);
  const periodLabel=period.m==='fy'?('1 Apr '+period.y+' – 31 Mar '+(Number(period.y)+1))
    :/^q[1-4]$/.test(period.m)?(()=>{const q=Number(period.m[1]);const a=new Date(Number(period.y),3+(q-1)*3,1),b=new Date(Number(period.y),3+q*3,0);return MON3[a.getMonth()]+' '+a.getFullYear()+' – '+MON3[b.getMonth()]+' '+b.getFullYear();})()
    :'';
  const runExport=async(kind)=>{
    const rows=exportRows;
    setExportOpen(false);
    if(!rows.length){showToast('Nothing to export');return;}
    if(kind==='csv'){
      // BOM so Excel reads the UTF-8 client names correctly.
      saveBlob(new Blob(['\ufeff'+invoiceLedgerCSV(rows,clientMap)],{type:'text/csv;charset=utf-8'}),exportBase+'.csv');
      showToast(rows.length+' invoice'+(rows.length===1?'':'s')+' exported to CSV');
      return;
    }
    setExportBusy(kind);setExportProg('');
    try{
      if(kind==='pdf')await downloadMergedInvoicePDF(rows,exportBase+'.pdf');
      else await downloadInvoiceZip(rows,exportBase+'.zip',invoiceLedgerCSV(rows,clientMap),(n,t)=>setExportProg(n+'/'+t));
      showToast(rows.length+' invoice'+(rows.length===1?'':'s')+' downloaded');
    }catch(e){
      console.error('[bulk-export] failed',e);
      showToast('Export failed — '+(e?.message||e));
    }finally{setExportBusy('');setExportProg('');}
  };
  // Sorted view of the filtered rows. Invoice numbers compare naturally
  // (A00119 < A00121 < A00129) so the series reads in order when you sort by it.
  const sorted=useMemo(()=>{
    const dir=sort.dir==='asc'?1:-1;
    const txt=(v)=>String(v==null?'':v);
    const val=(i)=>{
      switch(sort.k){
        case'number':return txt(i.invoice_number);
        case'client':return txt(i.client_snapshot?.name||clientMap[i.client_id]?.name);
        case'period':return txt(i.period_start||'');
        case'due':return txt(i.due_date||'');
        case'amount':return Number(i.amount)||0;
        case'status':return txt(i.status);
        default:return txt(invDateOf(i)||'');
      }
    };
    return[...filtered].sort((a,b)=>{
      const x=val(a),y=val(b);
      const c=typeof x==='number'?(x-y):x.localeCompare(y,undefined,{numeric:true,sensitivity:'base'});
      return c*dir||String(a.invoice_number||'').localeCompare(String(b.invoice_number||''),undefined,{numeric:true});
    });
  },[filtered,sort,clientMap]);
  const toggleSort=(k)=>setSort(s0=>s0.k===k?{k,dir:s0.dir==='asc'?'desc':'asc'}:{k,dir:k==='amount'||k==='issued'||k==='due'||k==='period'?'desc':'asc'});
  const EXPORT_ITEMS=[
    ['pdf','ti-file-text','One merged PDF','Every invoice in a single file, one per A4 page'],
    ['zip','ti-file-zip','Separate PDFs (ZIP)','One PDF per invoice + the ledger CSV inside'],
    ['csv','ti-file-spreadsheet','Ledger CSV (Excel)','Every field the CA needs — GST split, TDS, payments'],
  ];
  const STATUS_STYLE={paid:{col:'#15803D',bg:'#DCFCE7'},overdue:{col:'#DC2626',bg:'#FEE2E2'},due:{col:'#B45309',bg:'#FEF3C7'},partial:{col:'#1D4ED8',bg:'#DBEAFE'},waived:{col:'#6B7280',bg:'#F3F4F6'},cancelled:{col:'#6B7280',bg:'#F3F4F6'}};
  const STATUS_LIST=['all','due','overdue','partial','paid','waived','cancelled'];

  // Sub-view: 'invoices' (default list) | 'aging' | 'income' | 'reports'
  const[subView,setSubView]=useState('invoices');

  // Deep links from Home / the shell. Two window events plus a pending
  // `window.__amsBillingIntent`, because the event is dispatched just before the
  // Finance tab mounts and would otherwise land on nobody.
  const VIEW_ALIASES={gst:'reports',tds:'reports',tax:'reports',taxes:'reports',reports:'reports',exports:'reports',
    aging:'aging',ageing:'aging',income:'income',pnl:'income','p&l':'income',invoices:'invoices',list:'invoices',
    auto:'auto',drafts:'auto',reminders:'auto',collections:'auto'};
  const applyIntent=useCallback((kind,detail)=>{
    const d=detail||{};
    if(kind==='new'){
      if(!canEdit)return;
      const c=(clients||[]).find(x=>String(x.id)===String(d.clientId));
      setSubView('invoices');setViewing(null);setEditing(null);
      if(c){setEditorClient(c);setAutoTime(!!(d.withTime||d.billTime));}
      else{setAutoTime(false);setPicker(true);}
      return;
    }
    const v=String(d.view||d.tab||'').toLowerCase();
    if(VIEW_ALIASES[v])setSubView(VIEW_ALIASES[v]);
    if(d.invoiceId){
      const inv=invoices.find(i=>String(i.id)===String(d.invoiceId));
      if(inv){setSubView('invoices');setViewing(inv);}
    }
  },[clients,invoices,canEdit]);
  useEffect(()=>{
    const onNew=(e)=>applyIntent('new',e?.detail);
    const onOpen=(e)=>applyIntent('open',e?.detail);
    window.addEventListener('ams-billing-new-invoice',onNew);
    window.addEventListener('ams-billing-open',onOpen);
    const pending=window.__amsBillingIntent;
    if(pending){
      window.__amsBillingIntent=null;
      const p=pending.detail||pending;
      const isNew=/new/i.test(String(pending.type||pending.event||pending.kind||''))||pending.newInvoice===true||(!!p.clientId&&!p.view);
      applyIntent(isNew?'new':'open',p);
    }
    return()=>{window.removeEventListener('ams-billing-new-invoice',onNew);window.removeEventListener('ams-billing-open',onOpen);};
  },[applyIntent]);

  return h`<div>
    <div style=${{marginBottom:18,display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
      <div>
        <div class="sec-title">Finance</div>
        <div style=${{fontSize:13,color:'var(--t2)',marginTop:4}}>Invoices, ageing, P&L and tax exports across all clients.</div>
      </div>
      <div style=${{display:'flex',gap:4,padding:4,background:'var(--bg2)',borderRadius:10,border:'1px solid var(--bd)',maxWidth:'100%',overflowX:'auto'}}>
        ${[['invoices','Invoices','ti-list'],['auto','Auto-billing','ti-robot'],['aging','Aging','ti-clock-hour-4'],['income','P&L','ti-trending-up'],['reports','Tax & exports','ti-file-export']].map(([k,lb,ic])=>h`<button key=${k} class="btn-sec" style=${{padding:'6px 12px',fontSize:12,border:'none',whiteSpace:'nowrap',flexShrink:0,background:subView===k?'var(--surface)':'transparent',color:subView===k?'var(--t1)':'var(--t2)',fontWeight:subView===k?600:500,boxShadow:subView===k?'var(--shadow-sm)':'none'}} onClick=${()=>setSubView(k)}><i class=${'ti '+ic} style=${{fontSize:13,marginRight:5}}></i>${lb}</button>`)}
      </div>
    </div>

    ${subView==='auto'&&h`<${AutoBilling} data=${auto} setData=${setAuto} reload=${loadAuto} showToast=${showToast} canEdit=${canEdit} onIssued=${load}/>`}
    ${subView==='aging'&&h`<${AgingReport} invoices=${invoices} clients=${clientMap} onOpen=${(i)=>setViewing(i)}/>`}
    ${subView==='income'&&h`<${IncomeReport} invoices=${invoices} clients=${clientMap} showToast=${showToast} canEdit=${canEdit}/>`}
    ${subView==='reports'&&h`<${TaxReports} invoices=${invoices} clients=${clientMap} agency=${agency} showToast=${showToast}/>`}
    ${subView!=='invoices'?'':h`<div>
    ${(()=>{const n=(auto?.drafts||[]).filter(d=>d.status==='pending'||d.status==='approved').length;return n>0&&h`<button onClick=${()=>setSubView('auto')} style=${{display:'flex',alignItems:'center',gap:10,width:'100%',textAlign:'left',padding:'11px 14px',marginBottom:14,borderRadius:10,border:'1px solid rgba(255,0,238,.3)',background:'rgba(255,0,238,.06)',cursor:'pointer',fontSize:13,color:'var(--t1)'}}>
      <i class="ti ti-file-invoice" style=${{color:'#A8009C',fontSize:17}}></i>
      <span style=${{flex:1}}><strong>${n} invoice${n===1?'':'s'} waiting for your OK</strong> — approve, edit, send or skip in Auto-billing.</span>
      <i class="ti ti-chevron-right" style=${{color:'var(--t3)'}}></i>
    </button>`;})()}

    <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12,marginBottom:20}}>
      <div class="crd" style=${{padding:'14px 16px',background:'var(--amber-bg)',borderColor:'rgba(180,83,9,.2)'}}>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Outstanding</div>
        <div style=${{fontSize:22,fontWeight:600,color:'var(--amber)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>₹${fmtINR(totals.outstanding,false)}</div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:3}}>net of TDS · across all unpaid invoices</div>
      </div>
      <div class="crd" style=${{padding:'14px 16px',background:'var(--red-bg)',borderColor:'rgba(220,38,38,.2)'}}>
        <div style=${{fontSize:11,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.05em',fontWeight:500}}>Overdue</div>
        <div style=${{fontSize:22,fontWeight:600,color:'var(--red)',marginTop:6,fontVariantNumeric:'tabular-nums'}}>${totals.overdueCount}<span style=${{fontSize:13,color:'var(--t3)',fontWeight:400,marginLeft:6}}>· ₹${fmtINR(totals.overdueSum,false)}</span></div>
        <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:3}}>past due date, needs chasing</div>
      </div>
    </div>

    <div style=${{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',marginBottom:14}}>
      <input class="fi" type="text" placeholder="Search invoice number or client…" value=${searchF} onInput=${e=>setSearchF(e.target.value)} style=${{flex:'1 1 240px',minWidth:200,maxWidth:360}}/>
      <select class="fi fi-select" value=${clientF} onChange=${e=>setClientF(e.target.value)} style=${{width:170}}>
        <option value="all">All clients</option>
        ${clients.map(c=>h`<option key=${c.id} value=${c.id}>${c.name}</option>`)}
      </select>
      <select class="fi fi-select" value=${period.y} onChange=${e=>setPeriod(p=>({...p,y:e.target.value}))} style=${{width:96}}>
        ${yearOpts.map(y=>h`<option key=${y} value=${y}>${y}</option>`)}
      </select>
      <select class="fi fi-select" value=${period.m} onChange=${e=>setPeriod(p=>({...p,m:e.target.value}))} style=${{width:168}}>
        <option value="all">Whole year</option>
        <optgroup label="Financial year">
          <option value="fy">FY (Apr–Mar)</option>
          <option value="q1">Q1 · Apr–Jun</option>
          <option value="q2">Q2 · Jul–Sep</option>
          <option value="q3">Q3 · Oct–Dec</option>
          <option value="q4">Q4 · Jan–Mar</option>
        </optgroup>
        <optgroup label="Month">
          ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m,i)=>h`<option key=${m} value=${i}>${m}</option>`)}
        </optgroup>
      </select>
      <div style=${{flex:1}}></div>
      <div style=${{position:'relative'}}>
        <button class="btn-sec" style=${{padding:'7px 14px',fontSize:12}} disabled=${!!exportBusy||filtered.length===0} onClick=${()=>setExportOpen(o=>!o)} title="Download invoices for your CA">
          <i class=${'ti '+(exportBusy?'ti-loader-2 spinner':'ti-download')}></i>${exportBusy?('Building… '+exportProg):'Download'+(selectedRows.length?' ('+selectedRows.length+')':' all')}<i class="ti ti-chevron-down" style=${{fontSize:12,marginLeft:4,opacity:.6}}></i>
        </button>
        ${exportOpen&&h`<div>
          <div style=${{position:'fixed',inset:0,zIndex:60}} onClick=${()=>setExportOpen(false)}></div>
          <div style=${{position:'absolute',right:0,top:'calc(100% + 6px)',zIndex:61,width:300,padding:6,background:'var(--surface)',border:'1px solid var(--bd)',borderRadius:10,boxShadow:'var(--shadow-lg)'}}>
            <div style=${{padding:'8px 10px 6px',fontSize:11,color:'var(--t3)',letterSpacing:'.04em',textTransform:'uppercase',fontWeight:600}}>
              ${exportRows.length} ${selectedRows.length?'selected':'filtered'} invoice${exportRows.length===1?'':'s'}
            </div>
            ${EXPORT_ITEMS.map(([k,ic,t1,t2])=>h`<button key=${k} class="dl-item" onClick=${()=>runExport(k)}>
              <i class=${'ti '+ic}></i>
              <span><span class="dl-item-t">${t1}</span><span class="dl-item-s">${t2}</span></span>
            </button>`)}
            <div style=${{padding:'7px 10px 4px',fontSize:11,color:'var(--t3)',lineHeight:1.5,borderTop:'1px solid var(--bd)',marginTop:4}}>Tick rows to export just those. Big packs take a minute — keep this tab open.</div>
          </div>
        </div>`}
      </div>
      ${canEdit&&h`<button class="btn-sec" style=${{padding:'7px 14px',fontSize:12}} onClick=${()=>setImporter(true)}><i class="ti ti-file-import"></i>Import CSV</button>`}
      ${canEdit&&h`<button class="btn-pri" style=${{padding:'7px 14px',fontSize:12}} onClick=${()=>setPicker(true)}><i class="ti ti-plus"></i>New invoice</button>`}
    </div>

    <div style=${{display:'flex',gap:6,flexWrap:'wrap',marginBottom:14}}>
      ${STATUS_LIST.map(s=>{const c=s==='all'?{col:'var(--t2)',bg:'var(--bg2)'}:STATUS_STYLE[s];return h`<button key=${s} class=${'fb'+(statusF===s?' on':'')} onClick=${()=>setStatusF(s)} style=${{fontSize:11.5,padding:'5px 11px',textTransform:'uppercase',letterSpacing:'.04em',color:statusF===s?'#fff':c.col,background:statusF===s?(c.col==='var(--t2)'?'var(--t1)':c.col):c.bg,borderColor:'transparent'}}>${s==='all'?'All':s}</button>`;})}
      <span style=${{width:1,background:'var(--bd)',margin:'2px 4px'}}></span>
      ${[['all','GST + Non-GST'],['gst','GST invoices'],['non_gst','Non-GST bills']].map(([k,lb])=>h`<button key=${k} class=${'fb'+(kindF===k?' on':'')} onClick=${()=>setKindF(k)} style=${{fontSize:11.5,padding:'5px 11px',color:kindF===k?'#fff':'var(--t2)',background:kindF===k?'#A8009C':'var(--bg2)',borderColor:'transparent'}}>${lb}</button>`)}
    </div>

    ${selectedRows.length>0&&h`<div style=${{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',padding:'9px 12px',marginBottom:12,borderRadius:10,background:'rgba(255,0,238,.06)',border:'1px solid rgba(255,0,238,.25)'}}>
      <div style=${{fontSize:12.5,color:'var(--t1)',fontWeight:600}}>${selectedRows.length} selected<span style=${{fontWeight:400,color:'var(--t2)'}}> · ₹${fmtINR(selTotal,false)}</span></div>
      <div style=${{flex:1}}></div>
      ${EXPORT_ITEMS.map(([k,ic,t1])=>h`<button key=${k} class="btn-sec" style=${{padding:'6px 11px',fontSize:11.5}} disabled=${!!exportBusy} onClick=${()=>runExport(k)}><i class=${'ti '+(exportBusy===k?'ti-loader-2 spinner':ic)}></i>${t1}</button>`)}
      ${canEdit&&h`<button class="btn-sec" style=${{padding:'6px 11px',fontSize:11.5}} onClick=${()=>setRenumbering(selectedRows)}><i class="ti ti-list-numbers"></i>Renumber</button>`}
      <button class="btn-sec" style=${{padding:'6px 11px',fontSize:11.5,color:'var(--t2)'}} onClick=${()=>setSel(new Set())}>Clear</button>
    </div>`}

    ${err&&h`<div class="err"><i class="ti ti-alert-circle"></i>${err}</div>`}
    ${loading?h`<div style=${{padding:24,textAlign:'center',color:'var(--t3)',fontSize:13}}>Loading invoices…</div>`
      :filtered.length===0?h`<div style=${{padding:'48px 24px',textAlign:'center',color:'var(--t3)',fontSize:13,border:'1px dashed var(--bd)',borderRadius:10}}>
        ${invoices.length===0?h`<div><i class="ti ti-receipt-off" style=${{fontSize:32,marginBottom:10,display:'block'}}></i>${canEdit?h`No invoices yet. Click <strong>Import CSV</strong> to bring in your historical data, or <strong>New invoice</strong> to create the first.`:'No invoices yet.'}</div>`:'No invoices match these filters.'}
      </div>`
      :h`<div style=${{border:'1px solid var(--bd)',borderRadius:10,overflow:'auto',background:'var(--surface)'}}>
        <table class="inv-main" style=${{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead><tr style=${{background:'var(--bg2)',color:'var(--t3)',fontSize:11,letterSpacing:'.05em',textTransform:'uppercase',fontWeight:500}}>
            <th style=${{padding:'10px 4px 10px 12px',width:30}}><input type="checkbox" title="Select every invoice shown" checked=${allShownSelected} onChange=${toggleAll} style=${{cursor:'pointer',accentColor:'#ff00ee',width:15,height:15}}/></th>
            <${SortTh} k="number" label="Invoice" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="client" label="Client" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="period" label="Period" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="issued" label="Issued" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="due" label="Due" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="amount" label="Amount" align="right" sort=${sort} onSort=${toggleSort}/>
            <${SortTh} k="status" label="Status" sort=${sort} onSort=${toggleSort}/>
            <th style=${{padding:'10px 12px',width:150,textAlign:'right'}}></th>
          </tr></thead>
          <tbody>
            ${sorted.map(i=>{const c=clientMap[i.client_id];const st=STATUS_STYLE[i.status]||STATUS_STYLE.due;const paid=Number(i.amount_paid)||0;const total=Number(i.amount)||0;const on=sel.has(i.id);return h`<tr key=${i.id} onClick=${()=>setViewing(i)} style=${{cursor:'pointer',borderTop:'1px solid var(--bd)',background:on?'rgba(255,0,238,.05)':'transparent'}}>
              <td style=${{padding:'8px 4px 8px 12px'}} onClick=${e=>e.stopPropagation()}><input type="checkbox" checked=${on} onChange=${()=>toggleRow(i.id)} style=${{cursor:'pointer',accentColor:'#ff00ee',width:15,height:15}}/></td>
              <td style=${{padding:'8px 12px',fontSize:12,color:'var(--t2)',fontWeight:500,whiteSpace:'nowrap'}}>${i.invoice_number}${i.tax_kind==='non_gst'&&h`<span title="Non-GST bill" style=${{marginLeft:6,padding:'1px 6px',borderRadius:6,fontSize:9.5,fontWeight:700,letterSpacing:'.04em',color:'#A8009C',background:'rgba(255,0,238,.12)'}}>NON-GST</span>`}</td>
              <td style=${{padding:'8px 12px',color:'var(--t1)',fontWeight:500}}>${c?.name||i.client_snapshot?.name||h`<em style=${{color:'var(--t3)'}}>missing client</em>`}</td>
              <td style=${{padding:'8px 12px',color:'var(--t2)'}}>${i.period_label||fmtMonthYear(i.period_start)}</td>
              <td style=${{padding:'8px 12px',color:'var(--t2)',fontSize:12}}>${fmt(i.issued_on||i.period_start)}</td>
              <td style=${{padding:'8px 12px',color:'var(--t2)',fontSize:12}}>${fmt(i.due_date)}</td>
              <td style=${{padding:'8px 12px',textAlign:'right',fontVariantNumeric:'tabular-nums',fontWeight:500,color:'var(--t1)'}}>
                ₹${fmtINR(total,false)}
                ${i.status==='partial'&&h`<div style=${{fontSize:10.5,color:'var(--t3)',fontWeight:400,marginTop:2}}>₹${fmtINR(paid,false)} paid</div>`}
              </td>
              <td style=${{padding:'8px 12px'}}><span style=${{padding:'3px 9px',borderRadius:10,fontSize:10.5,fontWeight:600,letterSpacing:'.04em',textTransform:'uppercase',color:st.col,background:st.bg}}>${i.status}</span></td>
              <td style=${{padding:'6px 12px'}} onClick=${e=>e.stopPropagation()}>
                <div style=${{display:'flex',alignItems:'center',justifyContent:'flex-end',gap:4}}>
                  ${canEdit&&h`<button class="icon-btn" style=${{width:28,height:28,padding:0}} onClick=${()=>setRenumbering([i])} title="Change invoice number"><i class="ti ti-hash" style=${{color:'var(--t2)',fontSize:14}}></i></button>`}
                  ${canEdit&&canPayOnline(i)&&h`<button class="icon-btn" style=${{width:28,height:28,padding:0}} onClick=${()=>copyPayLink(i,showToast)} title="Copy pay link (the client pays without logging in)"><i class="ti ti-link" style=${{color:'#ff00ee',fontSize:14}}></i></button>`}
                  ${canEdit&&(i.status==='due'||i.status==='overdue'||i.status==='partial')&&h`<button class="icon-btn" style=${{width:28,height:28,padding:0}} onClick=${()=>setRecordingFor(i)} title="Record payment"><i class="ti ti-cash-banknote" style=${{color:'#15803D',fontSize:14}}></i></button>`}
                  ${canEdit&&h`<button class="icon-btn" style=${{width:28,height:28,padding:0}} onClick=${e=>removeRow(i,e)} title="Delete"><i class="ti ti-trash" style=${{color:'var(--red)',fontSize:14}}></i></button>`}
                </div>
              </td>
            </tr>`;})}
          </tbody>
        </table>
      </div>`}

    <div style=${{marginTop:12,fontSize:11.5,color:'var(--t3)'}}>${filtered.length} of ${invoices.length} invoices${periodLabel?' · '+periodLabel:''} · click a column header to sort · tick rows and hit <strong>Download</strong> for the CA pack, <strong>Renumber</strong> to fix the series, or click any row to ${canEdit?'view, print, or record a payment':'view, print, or download'}</div>
    </div>`}

    ${picker&&h`<${ClientPickerModal} clients=${clients} onClose=${()=>setPicker(false)} onPick=${openNewInvoice}/>`}
    ${editorClient&&h`<${InvoiceEditor} client=${editorClient} agency=${agency} existing=${editing} autoTime=${autoTime} defaultKind=${lastTaxKind(invoices,editorClient.id)} onClose=${()=>{setEditorClient(null);setEditing(null);setAutoTime(false);}} onSaved=${(saved)=>{setAutoTime(false);onSaved(saved);}}/>`}
    ${viewing&&!editorClient&&h`<${InvoiceViewer} invoice=${viewing} clients=${clients} onClose=${()=>setViewing(null)} onChanged=${(u)=>{setViewing(u);load();}} onEdit=${openEdit} onRenumber=${(inv)=>{setViewing(null);setRenumbering([inv]);}} showToast=${showToast} canEdit=${canEdit}/>`}
    ${renumbering&&h`<${RenumberModal} targets=${renumbering} allInvoices=${invoices} onClose=${()=>setRenumbering(null)} onDone=${()=>{setRenumbering(null);setSel(new Set());load();}} showToast=${showToast}/>`}
    ${importer&&h`<${CSVImportModal} clients=${clients} agency=${agency} onClose=${()=>setImporter(false)} onImported=${()=>{setImporter(false);load();showToast('Import complete');}} showToast=${showToast}/>`}
    ${recordingFor&&h`<${RecordPaymentModal} invoice=${recordingFor} onClose=${()=>setRecordingFor(null)} onSaved=${(u)=>{setRecordingFor(null);load();}} showToast=${showToast}/>`}
  </div>`;
}

    // ── SortTh ── sortable header cell for the invoice table
function SortTh({k,label,align,sort,onSort}){
  const on=sort.k===k;
  return h`<th style=${{padding:'10px 12px',textAlign:align||'left',cursor:'pointer',userSelect:'none',whiteSpace:'nowrap'}} onClick=${()=>onSort(k)} title=${'Sort by '+label}>
    ${label}<i class=${'ti '+(on?(sort.dir==='asc'?'ti-arrow-up':'ti-arrow-down'):'ti-arrows-sort')} style=${{fontSize:12,marginLeft:4,opacity:on?.9:.35,verticalAlign:'-1px'}}></i>
  </th>`;
}

    // ── RenumberModal ──
// Fixes invoice numbering after the fact. GST expects one consecutive series
// per financial year, but numbers drift — imports land out of order, drafts get
// abandoned, invoices are raised on the wrong day. This edits the number on ANY
// invoice (paid ones included — the number is metadata, not money) either one at
// a time or as a whole run.
//
// Two safety rails: nothing applies until the whole preview is conflict-free
// (checked agency-wide, not just against the DB's per-client unique index), and
// a batch where two invoices swap numbers is written in two passes through a
// temporary name so the unique index can never trip mid-run.
function RenumberModal({targets,allInvoices,onClose,onDone,showToast}){
  const seed=useMemo(()=>{
    const rows=[...targets].sort((a,b)=>{
      const da=new Date(invDateOf(a)||0),db=new Date(invDateOf(b)||0);
      return da-db||String(a.invoice_number||'').localeCompare(String(b.invoice_number||''),undefined,{numeric:true});
    });
    return rows.map(i=>({id:i.id,inv:i,next:i.invoice_number||''}));
  },[targets]);
  const[rows,setRows]=useState(seed);
  const[busy,setBusy]=useState('');
  const[err,setErr]=useState('');
  // Series generator, prefilled from the batch's own numbers (A00119 → "A" + 5 digits).
  const parsed=(()=>{const m=/^(\D*)(\d+)$/.exec(String(seed[0]?.inv?.invoice_number||''));return m?{prefix:m[1],pad:m[2].length,start:Number(m[2])}:{prefix:'A',pad:5,start:1};})();
  const[prefix,setPrefix]=useState(parsed.prefix);
  const[start,setStart]=useState(parsed.start);
  const[pad,setPad]=useState(parsed.pad);
  const[order,setOrder]=useState('date');   // 'date' | 'current'
  const setNext=(id,v)=>setRows(rs=>rs.map(r=>r.id===id?{...r,next:v}:r));
  const fillSeries=()=>{
    const ordered=[...rows].sort((a,b)=>{
      if(order==='current')return String(a.inv.invoice_number||'').localeCompare(String(b.inv.invoice_number||''),undefined,{numeric:true});
      const da=new Date(invDateOf(a.inv)||0),db=new Date(invDateOf(b.inv)||0);
      return da-db||String(a.inv.invoice_number||'').localeCompare(String(b.inv.invoice_number||''),undefined,{numeric:true});
    });
    const map={};ordered.forEach((r,idx)=>{map[r.id]=prefix+String(Number(start)+idx).padStart(Number(pad)||1,'0');});
    setRows(rs=>rs.map(r=>({...r,next:map[r.id]||r.next})));
  };
  // Conflicts: blank, duplicated inside the batch, or already taken by an
  // invoice outside it. Agency-wide on purpose — a CA reading the register
  // shouldn't see the same number twice under two different clients.
  const batchIds=useMemo(()=>new Set(rows.map(r=>r.id)),[rows]);
  const outsideMap=useMemo(()=>{
    const m={};(allInvoices||[]).forEach(i=>{if(!batchIds.has(i.id)&&i.invoice_number)m[String(i.invoice_number).trim().toLowerCase()]=i;});
    return m;
  },[allInvoices,batchIds]);
  const conflicts=useMemo(()=>{
    const seen={},out={};
    rows.forEach(r=>{const k=String(r.next||'').trim().toLowerCase();if(k)seen[k]=(seen[k]||0)+1;});
    rows.forEach(r=>{
      const v=String(r.next||'').trim();const k=v.toLowerCase();
      if(!v)out[r.id]='Required';
      else if(seen[k]>1)out[r.id]='Repeated in this list';
      else if(outsideMap[k])out[r.id]='Already used'+(outsideMap[k].client_snapshot?.name?' by '+outsideMap[k].client_snapshot.name:'');
    });
    return out;
  },[rows,outsideMap]);
  const changed=rows.filter(r=>String(r.next||'').trim()!==String(r.inv.invoice_number||''));
  const blocked=Object.keys(conflicts).length>0;
  const apply=async()=>{
    if(blocked||!changed.length)return;
    setErr('');setBusy('1');
    try{
      // Pass 1 — only rows whose target is currently held by ANOTHER row in the
      // batch (a swap or a shift-by-one run) need parking under a temp name.
      const currentByKey={};rows.forEach(r=>{currentByKey[String(r.inv.invoice_number||'').trim().toLowerCase()]=r.id;});
      const needsTemp=changed.filter(r=>{const holder=currentByKey[String(r.next).trim().toLowerCase()];return holder&&holder!==r.id;});
      for(let n=0;n<needsTemp.length;n++){
        const r=needsTemp[n];
        setBusy('parking '+(n+1)+'/'+needsTemp.length);
        await rpcCall('inv_update',{p_id:r.id,p_data:{invoice_number:'TMP-'+String(r.id).slice(0,8)+'-'+n}});
      }
      for(let n=0;n<changed.length;n++){
        const r=changed[n];
        setBusy((n+1)+'/'+changed.length);
        await rpcCall('inv_update',{p_id:r.id,p_data:{invoice_number:String(r.next).trim()}});
        logActivity({action:'update',table_name:'invoices',record_id:String(r.id),record_label:(r.inv.invoice_number||'—')+' → '+String(r.next).trim(),changes:{invoice_number:{old:r.inv.invoice_number,new:String(r.next).trim()}}});
      }
      showToast?.(changed.length===1?'Invoice number updated':changed.length+' invoices renumbered');
      onDone?.();
    }catch(e){
      console.error('[renumber] failed',e);
      setErr('Stopped partway: '+(e?.message||e)+' — reopen to see where it got to.');
      setBusy('');
    }
  };
  const single=rows.length===1;
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <div class="modal-box" style=${{maxWidth:640,display:'flex',flexDirection:'column',maxHeight:'88vh'}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>${single?'Change invoice number':'Renumber '+rows.length+' invoices'}</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${single?'Works on paid invoices too — the number is a label, not the money.':'Put the series back in order. Nothing is written until every row is conflict-free.'}</div>
        </div>
        <button class="icon-btn" onClick=${onClose} disabled=${!!busy}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body" style=${{flex:1,overflowY:'auto'}}>
        ${!single&&h`<div style=${{display:'flex',gap:8,alignItems:'flex-end',flexWrap:'wrap',padding:'12px 14px',background:'var(--bg2)',borderRadius:10,marginBottom:14}}>
          <div style=${{width:74}}><div class="fi-lbl">Prefix</div><input class="fi" type="text" value=${prefix} onInput=${e=>setPrefix(e.target.value)} placeholder="A"/></div>
          <div style=${{width:96}}><div class="fi-lbl">Start at</div><input class="fi" type="number" min="0" value=${start} onInput=${e=>setStart(e.target.value)}/></div>
          <div style=${{width:78}}><div class="fi-lbl">Digits</div><input class="fi" type="number" min="1" max="10" value=${pad} onInput=${e=>setPad(e.target.value)}/></div>
          <div style=${{width:150}}><div class="fi-lbl">Order by</div>
            <select class="fi fi-select" value=${order} onChange=${e=>setOrder(e.target.value)}>
              <option value="date">Invoice date</option>
              <option value="current">Current number</option>
            </select>
          </div>
          <button class="btn-sec" style=${{padding:'8px 14px',fontSize:12}} onClick=${fillSeries}><i class="ti ti-list-numbers"></i>Fill sequence</button>
        </div>`}
        <table style=${{width:'100%',borderCollapse:'collapse',fontSize:12.5}}>
          <thead><tr style=${{color:'var(--t3)',fontSize:10.5,textTransform:'uppercase',letterSpacing:'.05em'}}>
            <th style=${{textAlign:'left',padding:'6px 8px'}}>Date</th>
            <th style=${{textAlign:'left',padding:'6px 8px'}}>Client</th>
            <th style=${{textAlign:'left',padding:'6px 8px'}}>Current</th>
            <th style=${{textAlign:'left',padding:'6px 8px',width:190}}>New number</th>
          </tr></thead>
          <tbody>
            ${rows.map(r=>h`<tr key=${r.id} style=${{borderTop:'1px solid var(--bd)'}}>
              <td style=${{padding:'6px 8px',color:'var(--t2)',whiteSpace:'nowrap'}}>${fmt(invDateOf(r.inv))}</td>
              <td style=${{padding:'6px 8px',color:'var(--t1)'}}>${r.inv.client_snapshot?.name||'—'}</td>
              <td style=${{padding:'6px 8px',color:'var(--t3)'}}>${r.inv.invoice_number||'—'}</td>
              <td style=${{padding:'6px 8px'}}>
                <input class="fi" type="text" value=${r.next} onInput=${e=>setNext(r.id,e.target.value)} style=${{padding:'6px 9px',fontSize:12.5,borderColor:conflicts[r.id]?'#DC2626':undefined}}/>
                ${conflicts[r.id]&&h`<div style=${{fontSize:10.5,color:'#DC2626',marginTop:3}}>${conflicts[r.id]}</div>`}
              </td>
            </tr>`)}
          </tbody>
        </table>
        ${err&&h`<div class="err" style=${{marginTop:12}}><i class="ti ti-alert-circle"></i>${err}</div>`}
        <div style=${{marginTop:14,fontSize:11.5,color:'var(--t3)',lineHeight:1.55}}>
          Invoices already emailed or downloaded keep the old number in the client's copy — resend from the ✉ composer if the new number matters to them.
        </div>
      </div>
      <div class="modal-foot" style=${{justifyContent:'space-between'}}>
        <div style=${{fontSize:12,color:blocked?'#DC2626':'var(--t3)'}}>${blocked?'Fix the flagged rows to continue':changed.length?changed.length+' number'+(changed.length===1?'':'s')+' will change':'No changes yet'}</div>
        <div style=${{display:'flex',gap:8}}>
          <button class="btn-sec" onClick=${onClose} disabled=${!!busy}>Cancel</button>
          <button class="btn-pri" onClick=${apply} disabled=${blocked||!changed.length||!!busy}>${busy?h`<i class="ti ti-loader-2 spinner"></i>Saving ${busy==='1'?'':busy}`:'Apply'}</button>
        </div>
      </div>
    </div>
  </div>`;
}

    // ── ClientPickerModal ──
function ClientPickerModal({clients,onClose,onPick,title,subtitle}){
  const[q,setQ]=useState('');
  const list=clients.filter(c=>!q||c.name.toLowerCase().includes(q.toLowerCase())||(c.industry||'').toLowerCase().includes(q.toLowerCase()));
  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:420,maxHeight:'80vh',display:'flex',flexDirection:'column'}}>
      <div class="modal-head">
        <div><div style=${{fontSize:16,fontWeight:600}}>${title||'New invoice for…'}</div><div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${subtitle||'Pick a client to bill'}</div></div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body" style=${{flex:1,overflowY:'auto'}}>
        <input class="fi" type="text" placeholder="Search clients…" value=${q} onInput=${e=>setQ(e.target.value)} autoFocus/>
        <div style=${{marginTop:12,display:'flex',flexDirection:'column',gap:4}}>
          ${list.length===0?h`<div style=${{fontSize:13,color:'var(--t3)',padding:14,textAlign:'center'}}>No clients match.</div>`
            :list.map(c=>h`<div key=${c.id} onClick=${()=>onPick(c)} style=${{padding:'10px 12px',borderRadius:8,cursor:'pointer',display:'flex',alignItems:'center',gap:10,background:'var(--bg)',border:'1px solid var(--bd)'}}>
              <${Av} i=${c.initials||c.name.slice(0,2).toUpperCase()} c=${c.brand_color_primary||c.color||'#FF00EE'} s=${28}/>
              <div style=${{flex:1,minWidth:0}}>
                <div style=${{fontSize:13.5,fontWeight:500,color:'var(--t1)'}}>${c.name}</div>
                <div style=${{fontSize:11,color:'var(--t3)',marginTop:2}}>${c.industry||'—'}${c.state?' · '+c.state:''}${c.gstin?' · GSTIN ✓':''}</div>
              </div>
              <i class="ti ti-chevron-right" style=${{color:'var(--t3)'}}></i>
            </div>`)}
        </div>
      </div>
    </div>
  </div>`;
}

    // ── parseInvoiceCSV ──
function parseInvoiceCSV(text){
  // Minimal RFC-4180 parser. Handles quoted fields with embedded commas + escaped quotes.
  const rows=[];let cur=[],field='',q=false,i=0;
  while(i<text.length){const c=text[i];
    if(q){if(c==='"'&&text[i+1]==='"'){field+='"';i+=2;continue;}if(c==='"'){q=false;i++;continue;}field+=c;i++;}
    else{if(c==='"'){q=true;i++;continue;}if(c===','){cur.push(field);field='';i++;continue;}if(c==='\n'){cur.push(field);if(cur.length>1||cur[0]!=='')rows.push(cur);cur=[];field='';i++;continue;}if(c==='\r'){i++;continue;}field+=c;i++;}
  }
  if(field||cur.length){cur.push(field);if(cur.length>1||cur[0]!=='')rows.push(cur);}
  return rows;
}

    // ── CSVImportModal ──
function CSVImportModal({clients,agency,onClose,onImported,showToast}){
  const[stage,setStage]=useState('upload'); // upload → preview → committing → done
  const[rawRows,setRawRows]=useState([]);
  const[header,setHeader]=useState([]);
  const[parsed,setParsed]=useState([]);
  const[autoCreate,setAutoCreate]=useState(true);
  const[committing,setCommitting]=useState(false);
  const[result,setResult]=useState(null);
  const[progress,setProgress]=useState({done:0,total:0});
  const fileRef=useRef();

  const onFile=async(file)=>{
    if(!file)return;
    try{const text=await file.text();const rows=parseInvoiceCSV(text);if(rows.length<2){showToast('CSV looks empty');return;}
      setRawRows(rows);setHeader(rows[0]);
      preview(rows);
    }catch(e){console.error(e);showToast('Could not read file');}
  };
  const onPaste=(text)=>{const rows=parseInvoiceCSV(text);if(rows.length<2){showToast('Need a header row + at least one data row');return;}setRawRows(rows);setHeader(rows[0]);preview(rows);};

  const preview=(rows)=>{
    const head=rows[0].map(s=>String(s).trim());
    const idx={};head.forEach((h,i)=>{idx[h.toLowerCase()]=i;});
    const get=(row,name)=>{const i=idx[name.toLowerCase()];return i==null?'':String(row[i]||'').trim();};
    // Zoho's CSV uses DD-MM-YYYY for dates.
    const parseDMY=(s)=>{if(!s)return null;const m=s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);if(m)return`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;const d=new Date(s);return isNaN(d)?null:d.toISOString().slice(0,10);};
    const statusMap={'PAID':'paid','UNPAID':'due','PARTIAL':'partial','CANCELED':'cancelled','CANCELLED':'cancelled','OVERDUE':'overdue','VOID':'cancelled'};
    const out=[];
    const clientByLcName={};clients.forEach(c=>{clientByLcName[c.name.toLowerCase().trim()]=c;});
    const today=new Date().toISOString().slice(0,10);
    for(let r=1;r<rows.length;r++){
      const row=rows[r];if(!row||row.length<3)continue;
      const inv=get(row,'Invoice');if(!inv)continue;
      const name=get(row,'Billed To');if(!name)continue;
      const billed=clientByLcName[name.toLowerCase().trim()];
      const issued=parseDMY(get(row,'Date'));
      const due=parseDMY(get(row,'Due Date'))||issued||today;
      const amount=Number(get(row,'Amount')||get(row,'Invoice  Amount in INR')||0);
      const paid=Number(get(row,'Amount Paid in INR')||get(row,'Amount Paid')||0);
      const subtotal=Number(get(row,'Sub Total')||amount);
      const taxable=Number(get(row,'Taxable Value')||subtotal);
      const discount=Number(get(row,'Discount')||0);
      const igst=Number(get(row,'IGST')||0),cgst=Number(get(row,'CGST')||0),sgst=Number(get(row,'SGST')||0);
      const gstRateRaw=get(row,'GST Rate')||'';const gstRate=Number(gstRateRaw.replace(/[^\d.]/g,''))||0;
      const pos=get(row,'Place Of Supply')||'';
      const supplyTypeRaw=get(row,'Supply Type')||'';
      const supplyType=supplyTypeRaw==='EXPWOP'?'EXPWOP':supplyTypeRaw==='B2B'?'B2B':supplyTypeRaw==='B2C'?'B2C':(get(row,'GSTIN/UIN of Recipient')?'B2B':'B2C');
      let status=statusMap[get(row,'Status').toUpperCase()]||'due';
      if(status==='due'&&due<today)status='overdue';
      const gstin=get(row,'GSTIN/UIN of Recipient');
      const pan=get(row,'PAN');
      const hsn=get(row,'HSN/SAC list')||'998314';
      out.push({
        invoice_number:inv,
        client_id:billed?.id||null,
        client_name:name,
        client_existing:!!billed,
        client_gstin:gstin,
        client_pan:pan,
        client_state:pos&&pos!=='Other Countries'?pos:null,
        client_place_of_supply:pos,
        issued_on:issued,
        period_start:issued?issued.slice(0,8)+'01':null,
        period_label:issued?new Date(issued).toLocaleDateString('en-IN',{month:'long',year:'numeric'}):null,
        amount,subtotal,discount_amount:discount,taxable_value:taxable,
        gst_rate:gstRate,cgst_amount:cgst,sgst_amount:sgst,igst_amount:igst,
        amount_paid:paid,
        supply_type:supplyType,hsn_sac:hsn,place_of_supply:pos,
        due_date:due,status,
        line_items:[{description:`Services for ${issued?new Date(issued).toLocaleDateString('en-IN',{month:'long',year:'numeric'}):'period'}`,hsn_sac:hsn,qty:1,rate:taxable||amount}],
      });
    }
    setParsed(out);setStage('preview');
  };

  const counts=useMemo(()=>{
    const haveClient=parsed.filter(p=>p.client_existing||autoCreate).length;
    const skipClient=parsed.length-haveClient;
    return{total:parsed.length,haveClient,skipClient,
      paid:parsed.filter(p=>p.status==='paid').length,
      partial:parsed.filter(p=>p.status==='partial').length,
      unpaid:parsed.filter(p=>p.status==='due'||p.status==='overdue').length,
      cancelled:parsed.filter(p=>p.status==='cancelled').length,
    };
  },[parsed,autoCreate]);

  const commit=async()=>{
    setCommitting(true);setProgress({done:0,total:parsed.length});
    let created=0,updated=0,skipped=0,clientsCreated=0,errors=0;
    try{
      // Step 1: auto-create missing clients if opted in (small N, do sequentially)
      const clientLookup={};clients.forEach(c=>{clientLookup[c.name.toLowerCase().trim()]={...c};});
      if(autoCreate){
        const missing=parsed.filter(p=>!p.client_existing);
        const uniqueNames=[...new Set(missing.map(p=>p.client_name))];
        for(const name of uniqueNames){
          const sample=missing.find(p=>p.client_name===name);
          if(!sample)continue;
          try{
            const ini=name.split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase()||name.slice(0,2).toUpperCase();
            const rows=await rpcCall('client_create',{p_data:{name,initials:ini,status:'inactive',gstin:sample.client_gstin||null,pan:sample.client_pan||null,state:sample.client_state||null,place_of_supply:sample.client_place_of_supply||null,color:'#9CA3AF',billing_notes:'Imported from Zoho CSV — fill in details.'}});
            clientLookup[name.toLowerCase().trim()]=rows?.[0];clientsCreated++;
          }catch(e){console.warn('[csv] client create failed for',name,e);}
        }
      }
      // Step 2: lookup existing invoices in one shot.
      const existingRows=await rpcCall('inv_list',{p_limit:2000});
      const existingByKey={};(existingRows||[]).forEach(r=>{existingByKey[r.client_id+'|'+r.invoice_number]=r;});

      const ag=agency?buildAgencySnapshot(agency):null;

      // Step 3: process invoices IN PARALLEL BATCHES of 8 (PostgREST handles this well,
      // total wall time drops from ~60s to ~8s for 88 rows). Sequential for-loop was
      // the cause of the "white screen" — browser appeared frozen during the long run.
      const BATCH=8;
      const work=async(p)=>{
        const c=clientLookup[p.client_name.toLowerCase().trim()];
        if(!c)return{outcome:'skip'};
        const key=c.id+'|'+p.invoice_number;
        const existing=existingByKey[key];
        let payload;
        try{
          payload={
            client_id:c.id,invoice_number:p.invoice_number,issued_on:p.issued_on,period_start:p.period_start,period_label:p.period_label,
            amount:p.amount,subtotal:p.subtotal,discount_amount:p.discount_amount,taxable_value:p.taxable_value,
            gst_rate:p.gst_rate,cgst_amount:p.cgst_amount,sgst_amount:p.sgst_amount,igst_amount:p.igst_amount,
            supply_type:p.supply_type,hsn_sac:p.hsn_sac,place_of_supply:p.place_of_supply,
            due_date:p.due_date,status:p.status,line_items:p.line_items,
            agency_snapshot:ag,client_snapshot:buildClientSnapshot({...c,...{gstin:p.client_gstin||c.gstin,pan:p.client_pan||c.pan,state:p.client_state||c.state,place_of_supply:p.client_place_of_supply||c.place_of_supply}}),
          };
        }catch(e){console.warn('[csv] payload build failed for',p.invoice_number,e);return{outcome:'error'};}
        try{
          if(existing){
            await rpcCall('inv_update',{p_id:existing.id,p_data:payload});
            if(Number(p.amount_paid)>(Number(existing.amount_paid)||0)){
              const diff=Number(p.amount_paid)-(Number(existing.amount_paid)||0);
              await rpcCall('inv_payment_record',{p_data:{invoice_id:existing.id,amount:diff,paid_on:p.issued_on||todayISO(),method:'Imported',reference:'csv:'+p.invoice_number}});
            }
            return{outcome:'update'};
          }
          const created=await rpcCall('inv_create',{p_data:{...payload,amount_paid:0}});
          const newId=created?.id;
          if(newId&&Number(p.amount_paid)>0){
            await rpcCall('inv_payment_record',{p_data:{invoice_id:newId,amount:p.amount_paid,paid_on:p.issued_on||todayISO(),method:'Imported',reference:'csv:'+p.invoice_number}});
          }
          return{outcome:'create'};
        }catch(e){console.warn('[csv] upsert failed for',p.invoice_number,e?.message||e);return{outcome:'error'};}
      };
      let done=0;
      for(let i=0;i<parsed.length;i+=BATCH){
        const slice=parsed.slice(i,i+BATCH);
        const results=await Promise.all(slice.map(work));
        results.forEach(r=>{
          if(r.outcome==='create')created++;
          else if(r.outcome==='update')updated++;
          else if(r.outcome==='skip')skipped++;
          else errors++;
        });
        done+=slice.length;
        setProgress({done,total:parsed.length});
        // Yield to the event loop so React can paint the progress update.
        await new Promise(r=>setTimeout(r,0));
      }
      setResult({created,updated,skipped,clientsCreated,errors});setStage('done');
    }catch(e){console.error('[csv] import failed',e);showToast('Import failed: '+(e?.message||e));}
    finally{setCommitting(false);}
  };

  return h`<div class="modal" onClick=${e=>{if(e.target===e.currentTarget)onClose();}}>
    <div class="modal-box" style=${{maxWidth:760,maxHeight:'90vh',display:'flex',flexDirection:'column'}}>
      <div class="modal-head">
        <div>
          <div style=${{fontSize:16,fontWeight:600}}>Import invoices from CSV</div>
          <div style=${{fontSize:12,color:'var(--t3)',marginTop:2}}>${stage==='upload'?'Drop your Zoho export below':stage==='preview'?`${counts.total} rows parsed — review before committing`:stage==='done'?'Done.':'Importing…'}</div>
        </div>
        <button class="icon-btn" onClick=${onClose}><i class="ti ti-x"></i></button>
      </div>
      <div class="modal-body" style=${{flex:1,overflowY:'auto'}}>
        ${stage==='upload'&&h`<div>
          <div style=${{padding:'18px',background:'rgba(59,130,246,.06)',border:'1px solid rgba(59,130,246,.2)',borderRadius:8,marginBottom:14,fontSize:12.5,color:'var(--t2)',lineHeight:1.6}}>
            <strong style=${{color:'var(--t1)'}}>Idempotent</strong> — safe to re-run. Existing invoices (same number + client) get updated with whatever your CSV says; new ones are created. Status changes propagate (UNPAID → PAID flips the row green).
          </div>
          <input ref=${fileRef} type="file" accept=".csv" onChange=${e=>onFile(e.target.files?.[0])} style=${{padding:'14px',width:'100%',border:'2px dashed var(--bd)',borderRadius:10,background:'var(--bg)',fontSize:13,cursor:'pointer'}}/>
          <div style=${{margin:'14px 0',textAlign:'center',color:'var(--t3)',fontSize:11.5}}>— or paste CSV content —</div>
          <textarea class="fi" rows="6" placeholder="Date,Invoice,Billed To,...&#10;19-05-2026,A00107,..." onPaste=${e=>{setTimeout(()=>onPaste(e.target.value),50);}} style=${{fontFamily:"'JetBrains Mono',monospace",fontSize:11,resize:'vertical'}}/>
          <div style=${{fontSize:11.5,color:'var(--t3)',marginTop:14,lineHeight:1.55}}>Expected columns (from Zoho): <code>Date, Invoice, Billed To, Currency, Amount, Status, Place Of Supply, Due Date, Due Amount, GST Rate, IGST, CGST, SGST, GSTIN/UIN of Recipient, PAN, Sub Total, Discount, Taxable Value, HSN/SAC list, Amount Paid in INR</code>. Extra columns are ignored.</div>
        </div>`}

        ${stage==='preview'&&h`<div>
          <div style=${{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:8,marginBottom:14}}>
            <div class="crd" style=${{padding:'10px 12px'}}>
              <div style=${{fontSize:10,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em'}}>Will import</div>
              <div style=${{fontSize:18,fontWeight:600,color:'var(--t1)',marginTop:4}}>${counts.haveClient}</div>
            </div>
            <div class="crd" style=${{padding:'10px 12px'}}>
              <div style=${{fontSize:10,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em'}}>Paid</div>
              <div style=${{fontSize:18,fontWeight:600,color:'#15803D',marginTop:4}}>${counts.paid}</div>
            </div>
            <div class="crd" style=${{padding:'10px 12px'}}>
              <div style=${{fontSize:10,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em'}}>Partial</div>
              <div style=${{fontSize:18,fontWeight:600,color:'#1D4ED8',marginTop:4}}>${counts.partial}</div>
            </div>
            <div class="crd" style=${{padding:'10px 12px'}}>
              <div style=${{fontSize:10,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em'}}>Unpaid</div>
              <div style=${{fontSize:18,fontWeight:600,color:'#B45309',marginTop:4}}>${counts.unpaid}</div>
            </div>
            ${counts.cancelled>0&&h`<div class="crd" style=${{padding:'10px 12px'}}>
              <div style=${{fontSize:10,color:'var(--t3)',textTransform:'uppercase',letterSpacing:'.06em'}}>Cancelled</div>
              <div style=${{fontSize:18,fontWeight:600,color:'var(--t3)',marginTop:4}}>${counts.cancelled}</div>
            </div>`}
            ${counts.skipClient>0&&!autoCreate&&h`<div class="crd" style=${{padding:'10px 12px',borderColor:'rgba(220,38,38,.2)'}}>
              <div style=${{fontSize:10,color:'#DC2626',textTransform:'uppercase',letterSpacing:'.06em'}}>Will skip</div>
              <div style=${{fontSize:18,fontWeight:600,color:'#DC2626',marginTop:4}}>${counts.skipClient}</div>
              <div style=${{fontSize:10,color:'var(--t3)',marginTop:2}}>missing client</div>
            </div>`}
          </div>
          <label style=${{display:'flex',alignItems:'center',gap:8,padding:'10px 12px',background:'var(--bg2)',borderRadius:8,marginBottom:14,fontSize:13,color:'var(--t1)',cursor:'pointer'}}>
            <input type="checkbox" checked=${autoCreate} onChange=${e=>setAutoCreate(e.target.checked)}/>
            Auto-create missing clients (${parsed.filter(p=>!p.client_existing).length} brand${parsed.filter(p=>!p.client_existing).length===1?'':'s'} not in your clients list)
          </label>
          <div style=${{border:'1px solid var(--bd)',borderRadius:8,overflow:'hidden',maxHeight:'42vh',overflowY:'auto'}}>
            <table style=${{width:'100%',borderCollapse:'collapse',fontSize:12}}>
              <thead style=${{position:'sticky',top:0,background:'var(--bg2)',color:'var(--t3)',fontSize:10,letterSpacing:'.06em',textTransform:'uppercase'}}>
                <tr><th style=${{padding:'8px 10px',textAlign:'left'}}>Invoice</th><th style=${{padding:'8px 10px',textAlign:'left'}}>Client</th><th style=${{padding:'8px 10px',textAlign:'left'}}>Period</th><th style=${{padding:'8px 10px',textAlign:'right'}}>Amount</th><th style=${{padding:'8px 10px',textAlign:'left'}}>Status</th></tr>
              </thead>
              <tbody>
                ${parsed.slice(0,200).map(p=>h`<tr key=${p.invoice_number} style=${{borderTop:'1px solid var(--bd)'}}>
                  <td style=${{padding:'7px 10px',fontFamily:"'JetBrains Mono',monospace"}}>${p.invoice_number}</td>
                  <td style=${{padding:'7px 10px',color:p.client_existing?'var(--t1)':(autoCreate?'#B45309':'#DC2626')}}>${p.client_name}${!p.client_existing&&h`<span style=${{fontSize:10,marginLeft:6,fontWeight:500}}>${autoCreate?'· will create':'· not in list'}</span>`}</td>
                  <td style=${{padding:'7px 10px',color:'var(--t2)'}}>${p.period_label||p.period_start||'—'}</td>
                  <td style=${{padding:'7px 10px',textAlign:'right',fontFamily:"'JetBrains Mono',monospace"}}>₹${fmtINR(p.amount,false)}</td>
                  <td style=${{padding:'7px 10px',textTransform:'uppercase',fontSize:10,letterSpacing:'.04em',fontWeight:600,color:p.status==='paid'?'#15803D':p.status==='partial'?'#1D4ED8':p.status==='overdue'?'#DC2626':p.status==='cancelled'?'var(--t3)':'#B45309'}}>${p.status}</td>
                </tr>`)}
                ${parsed.length>200&&h`<tr><td colSpan="5" style=${{padding:10,textAlign:'center',color:'var(--t3)',fontSize:11.5}}>+ ${parsed.length-200} more (will all be imported)</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`}

        ${stage==='done'&&result&&h`<div style=${{padding:24,textAlign:'center'}}>
          <i class="ti ti-circle-check" style=${{fontSize:48,color:'#15803D',marginBottom:14,display:'block'}}></i>
          <div style=${{fontSize:18,fontWeight:600,marginBottom:8}}>Import complete</div>
          <div style=${{fontSize:13,color:'var(--t2)',lineHeight:1.7}}>
            <div><strong style=${{color:'#15803D'}}>${result.created}</strong> invoices created</div>
            <div><strong style=${{color:'var(--t1)'}}>${result.updated}</strong> invoices updated</div>
            ${result.clientsCreated>0&&h`<div><strong style=${{color:'var(--t1)'}}>${result.clientsCreated}</strong> new clients auto-created</div>`}
            ${result.skipped>0&&h`<div style=${{color:'#B45309'}}>${result.skipped} skipped (no client)</div>`}
            ${result.errors>0&&h`<div style=${{color:'#DC2626'}}>${result.errors} errors — check console</div>`}
          </div>
        </div>`}
      </div>
      <div class="modal-foot">
        ${stage==='upload'&&h`<button class="btn-sec" onClick=${onClose}>Cancel</button>`}
        ${stage==='preview'&&committing&&progress.total>0&&h`<div style=${{flex:1,marginRight:12,display:'flex',alignItems:'center',gap:10}}>
          <div style=${{flex:1,height:6,background:'var(--bg2)',borderRadius:3,overflow:'hidden'}}>
            <div style=${{height:'100%',width:Math.round(progress.done/progress.total*100)+'%',background:'var(--brand)',transition:'width .2s ease'}}></div>
          </div>
          <span style=${{fontSize:11.5,color:'var(--t2)',fontVariantNumeric:'tabular-nums',whiteSpace:'nowrap'}}>${progress.done} / ${progress.total}</span>
        </div>`}
        ${stage==='preview'&&h`<button class="btn-sec" onClick=${()=>setStage('upload')} disabled=${committing}>Back</button>`}
        ${stage==='preview'&&h`<button class="btn-pri" onClick=${commit} disabled=${committing||counts.haveClient===0}>${committing?`Importing ${progress.done}/${progress.total}…`:`Import ${counts.haveClient} invoices`}</button>`}
        ${stage==='done'&&h`<button class="btn-pri" onClick=${onImported}>Done</button>`}
      </div>
    </div>
  </div>`;
}


    return { BillingTab,BillingApp,PayPage };
  }
  window.AMS_BILLING = { buildBilling };
})();
