'use client';
import { VehicleArchive } from '@/components/Extras';
import { useMemo, useState, useEffect } from 'react';
import { Activity, AlertTriangle, BookOpen, ArrowDownRight, ArrowUpRight, Archive, CheckCircle2, ClipboardList, FileText, Gauge, LayoutDashboard, Package, Pencil, Plus, RotateCcw, Search, Settings, Truck, Users, Wrench, X, HardHat, Receipt, ScanLine, Send, Wallet } from 'lucide-react';
import { copy, Lang } from '@/lib/i18n';
import { dateText, numberLocale, roleText, say, sayError, statusText, usageText, useLang, fuels, fuelText, visitText } from '@/lib/language';
import { supabase } from '@/lib/supabase';
import Module from '@/components/Module';
import Inspections from '@/components/Inspections';
import RepairGuides from '@/components/RepairGuides';
import { StageBadge, StagePanel } from '@/components/VehicleStage';
import WorkshopBoard from '@/components/WorkshopBoard';
import TopNav from '@/components/TopNav';
import Bell from '@/components/Bell';
import { useTasks, type Target } from '@/lib/tasks';
import { spotlight } from '@/lib/focus';
import TechnicianWorkOrders from '@/components/TechnicianWorkOrders';
import WorkOrders from '@/components/WorkOrders';
import Track from '@/components/Track';
import Screensaver, { useScreensaver } from '@/components/Screensaver';

import Technicians from '@/components/Technicians';
import Stock from '@/components/Stock';
import Quotes from '@/components/Quotes';
import Payments from '@/components/Payments';
import VisitQuote from '@/components/VisitQuote';
import UsagePlan from '@/components/UsagePlan';
import PlanSummary from '@/components/PlanSummary';
import VehicleParts from '@/components/VehicleParts';
import Customers from '@/components/Customers';
import VehicleFile from '@/components/VehicleFile';
import DriverReports from '@/components/DriverReports';
import { CarPaint, ColorPicker, Plate } from '@/components/CarLook';
import { useVehicles, useAlerts } from '@/lib/db';
import { customerKey } from '@/lib/customers';
import { localDay } from '@/lib/stock';
import { allRows, counted } from '@/lib/rows';
import * as QRCode from 'qrcode';

type Vehicle = { id:string|number; plate:string; make:string; model:string; year:number; engine:string; km:number; status:'Operational'|'Maintenance'|'Attention'|'Archived'; next:string; customer:string; vin:string; usage_category:'CITY'|'HIGHWAY'|'FULL LOAD'; stage?:string; stage_detail?:string; color?:string; fuel?:string; customerId?:string };
const navGroups = [
 {label:"control",items:[{key:"dashboard",icon:LayoutDashboard}]},
 {label:"fleet",items:[{key:"vehicles",icon:Truck}]},
 {label:"service",items:[{key:"maintenance",icon:Wrench},{key:"workOrders",icon:ClipboardList},{key:"stock",icon:Package},{key:"diagnostics",icon:Activity},{key:"inspections",icon:CheckCircle2},{key:"guides",icon:BookOpen}]},
 {label:"clients",items:[{key:"quotes",icon:Send},{key:"payments",icon:Wallet},{key:"customers",icon:Users}]},
 {label:"management",items:[{key:"technicians",icon:HardHat},{key:"parts",icon:Receipt},{key:"reports",icon:FileText},{key:"settings",icon:Settings}]}
] as const;
export default function Home(){
 const [role,setRole]=useState<string|null>(null);
 const [profileName,setProfileName]=useState('');
 const [profileLoading,setProfileLoading]=useState(true);
 const [profileError,setProfileError]=useState('');

 useEffect(()=>{
  let alive=true;
  (async()=>{
   if(!supabase){ if(alive){setProfileError('Lidhja me databazën nuk është konfiguruar.');setProfileLoading(false);} return; }
   const {data:{user},error:authError}=await supabase.auth.getUser();
   if(authError || !user){
    if(alive) window.location.assign('/login');
    return;
   }
   const {data:profile,error}=await supabase.from('profiles')
    .select('role,full_name,active')
    .eq('id',user.id).maybeSingle();
   // Clients have no profile: they have a space of their own.
   if(!error&&!profile){const c=await supabase.rpc('is_client');if(c.data){window.location.replace('/client');return;}}

   if(!alive)return;
   if(error || !profile || !profile.active){
    setProfileError(error?.message || 'Profili nuk është aktiv.');
    setProfileLoading(false);
    return;
   }
   setRole(profile.role);
   setProfileName(profile.full_name || '');
   setSection(profile.role==='technician'?'workOrders':'dashboard');
   setProfileLoading(false);
  })();
  return ()=>{alive=false};
 },[]);
 const [lang]=useLang(); const t=copy[lang]; const [section,setSection]=useState('dashboard'); const [commandMode,setMode]=useState(true); const setCommandMode=(on:boolean)=>{setMode(on);try{localStorage.setItem('karvan-dashboard',on?'circular':'classic')}catch{}}; useEffect(()=>{try{if(localStorage.getItem('karvan-dashboard')==='classic')setMode(false)}catch{}},[]); const [maintenanceView,setMaintenanceView]=useState<'history'|'plans'>('history'); const {vehicles,customers,loaded,add:dbAdd,update:dbUpdate,archive:dbArchive,reload:reloadVehicles}=useVehicles(); const saver=useScreensaver(role==='owner'||role==='admin'); const al=useAlerts(vehicles,saver.mode?'dashboard':section); const activeVehicles=vehicles.filter(v=>v.status!=="Archived"); const fleetTotal=activeVehicles.length; const ok=activeVehicles.filter(v=>v.status==="Operational").length; const maintenanceVehicles=activeVehicles.filter(v=>v.status==="Maintenance").length; const attentionVehicles=activeVehicles.filter(v=>v.status==="Attention").length; const due=al.overdue+al.soon; const att=al.faultVehicles; const [today,setToday]=useState(''); useEffect(()=>{setToday(dateText(new Date(),lang,'full'))},[lang]); const [query,setQuery]=useState(''); const [showAdd,setShowAdd]=useState(false); const [notice,setNotice]=useState(''); 
 const [form,setForm]=useState({plate:'',make:'',model:'',year:'2022',engine:'',km:'0',customer:'',vin:'',usage_category:'CITY',color:'',fuel:''}); const [editingId,setEditingId]=useState<string|null>(null); const [showArchived,setShowArchived]=useState(false); const [openedVehicle,setSelectedVehicle]=useState<Vehicle|null>(null);
 // Always show the latest data, also after an edit or an automatic update.
 const selectedVehicle=openedVehicle&&(vehicles.find(v=>v.id===openedVehicle.id)||openedVehicle);
 const [technicians,setTechnicians]=useState<{id:string;full_name:string}[]>([]); const [technicianId,setTechnicianId]=useState('');
 // Closing the form ends the edit, so "Add vehicle" never overwrites the last edited car.
 useEffect(()=>{if(!showAdd&&editingId){setEditingId(null);setForm({plate:'',make:'',model:'',year:'2022',engine:'',km:'0',customer:'',vin:'',usage_category:'CITY',color:'',fuel:''});}},[showAdd,editingId]);
 useEffect(()=>{if(section==='vehicles'||section==='dashboard')void reloadVehicles();},[section,reloadVehicles]);
 useEffect(()=>{
  if(!showAdd||editingId||!supabase)return;
  supabase.from('profiles').select('id,full_name').eq('role','technician').eq('active',true).order('full_name').then(({data,error})=>{if(error)setNotice(error.message);setTechnicians(data||[]);});
 },[showAdd,editingId]);

 useEffect(()=>{
  if(!loaded || profileLoading || !role) return;
  const params = new URLSearchParams(window.location.search);
  const vehicleId = params.get('vehicle');
  if(!vehicleId) return;

  if(role==='technician'){
   setScannedId(vehicleId);setSection('scan');
   window.history.replaceState({},'',window.location.pathname);
   return;
  }

  const match = vehicles.find(v=>String(v.id)===vehicleId);
  if(match){
   setSelectedVehicle(match);
   setSection('vehicles');
   window.history.replaceState({},'',window.location.pathname);
  } else {
   setNotice('Automjeti nuk u gjet ose nuk keni autorizim për ta parë.');
   window.history.replaceState({},'',window.location.pathname);
  }
 },[loaded,profileLoading,role,vehicles]);
 const visibleNavGroups = role === 'technician'
  ? [{label:'orders',items:[{key:'workOrders',icon:ClipboardList}]},{label:'inspections',items:[{key:'inspections',icon:CheckCircle2}]},{label:'scan',items:[{key:'scan',icon:ScanLine}]}]
  : navGroups;

 useEffect(()=>{
  if(role==='technician' && !['workOrders','inspections','scan'].includes(section)){
   setSection('workOrders');
   setShowAdd(false);
   setSelectedVehicle(null);
  }
 },[role,section]);

 const filtered=useMemo(()=>vehicles.filter(v=>(showArchived?v.status==="Archived":v.status!=="Archived") && (`${v.plate} ${v.make} ${v.model} ${v.customer} ${v.vin}`.toLowerCase().includes(query.trim().toLowerCase())||v.plate.replace(/\s/g,'').toLowerCase().includes(query.replace(/\s/g,'').toLowerCase()))),[vehicles,query,showArchived]);
 const label=(s:string)=>s==='Operational'?t.operational:s==='Maintenance'?(lang==='sq'?'Në servis':'In the workshop'):t.attention;
 const addVehicle=async()=>{if(!technicianId){setNotice(lang==='sq'?'Zgjidhni teknikun për inspektimin fillestar.':'Select the technician for the first inspection.');return;}if(!form.plate||!form.make||!form.model){setNotice(lang==='sq'?'Plotëso targën, markën dhe modelin.':'Please enter plate, make and model.');return;}{let err='';try{err=await dbAdd({plate:form.plate,make:form.make,model:form.model,year:Number(form.year)||2022,engine:form.engine,km:Number(form.km)||0,status:'Operational',next:'',customer:form.customer,vin:form.vin,usage_category:form.usage_category as Vehicle['usage_category'],color:form.color,fuel:form.fuel},technicianId);}catch(e:any){err=e?.message||'Error';}if(err){setNotice(err);return;}}setShowAdd(false);setForm({plate:'',make:'',model:'',year:'2022',engine:'',km:'0',customer:'',vin:'',usage_category:'CITY',color:'',fuel:''});setTechnicianId('');setNotice(lang==='sq'?'Automjeti u ruajt. Inspektimi iu caktua teknikut.':'Vehicle saved. The inspection was assigned to the technician.');};
 const startEdit=(v:Vehicle)=>{setEditingId(String(v.id));setForm({plate:v.plate,make:v.make,model:v.model,year:String(v.year||2022),engine:v.engine,km:String(v.km),customer:v.customer==='Unassigned'?'':v.customer,vin:v.vin,usage_category:v.usage_category||'CITY',color:v.color||'',fuel:v.fuel||''});setShowAdd(true);setNotice('');};
 const saveEdit=async()=>{if(!editingId)return;if(!form.plate||!form.make||!form.model){setNotice(lang==='sq'?'Plotëso targën, markën dhe modelin.':'Please enter plate, make and model.');return;}const err=await dbUpdate(editingId,{plate:form.plate,make:form.make,model:form.model,year:Number(form.year)||2022,engine:form.engine,km:Number(form.km)||0,next:'',customer:form.customer,vin:form.vin,usage_category:form.usage_category as Vehicle['usage_category'],color:form.color,fuel:form.fuel});if(err){setNotice(err);return;}setShowAdd(false);setEditingId(null);setNotice(lang==='sq'?'Automjeti u përditësua.':'Vehicle updated.');};
 const archiveVehicle=async(id:string|number)=>{if(!window.confirm(lang==='sq'?'Të arkivohet ky automjet?':'Archive this vehicle?'))return;const err=await dbArchive(String(id));setNotice(err|| (lang==='sq'?'Automjeti u arkivua.':'Vehicle archived.'));};
 const restoreVehicle=async(v:Vehicle)=>{const err=await dbUpdate(String(v.id),{plate:v.plate,make:v.make,model:v.model,year:v.year,engine:v.engine,km:v.km,status:'Operational',next:v.next,customer:v.customer==='Unassigned'?'':v.customer,vin:v.vin,usage_category:v.usage_category||'CITY'});setNotice(err|| (lang==='sq'?'Automjeti u rikthye.':'Vehicle restored.'));};
 const {tasks,refresh:refreshTasks,checkedAt}=useTasks(role,section,al.items);
 // A step changed, for example the client accepted: the vehicles show it at the same moment as the bell.
 const taskKeys=tasks?.map(x=>x.key).join();
 useEffect(()=>{if(taskKeys!==undefined)void reloadVehicles();},[taskKeys,reloadVehicles]);
 const [target,setTarget]=useState<Target|null>(null);
 const [scannedId,setScannedId]=useState('');
 const [customerId,setCustomerId]=useState('');
 const [usageId,setUsageId]=useState(''); // the usage form of this vehicle, a page of its own
 const openCustomer=(id:string)=>{setNotice('');setCustomerId(id);setSection('customers');window.scrollTo(0,0);};
 // Every notification opens the exact place where the next step is done.
 const openTarget=(to:Target)=>{
  setShowAdd(false);setNotice('');setUsageId('');
  if(to.kind==='vehicle'){
   const car=vehicles.find(v=>String(v.id)===to.id);
   if(car){setSelectedVehicle(car);setSection('vehicles');if(to.focus)spotlight(to.focus);}
   return;
  }
  if(to.kind==='plans'){setMaintenanceView('plans');setTarget({...to});setSection('maintenance');return;}
  if(to.kind==='quotes'){setTarget({...to});setSection('quotes');return;}
  if(to.kind==='payments'){setTarget({...to});setSection('payments');return;}
  if(to.kind==='stock'){setTarget({...to});setSection('stock');return;}
  if(to.kind==='settings'){setSection('settings');if(to.focus)spotlight(to.focus);return;}
  if(to.kind==='assign')setMode(false);
  setTarget({...to});
  setSection(to.kind==='assign'?'dashboard':to.kind==='inspection'?'inspections':'workOrders');
 };
 const nextTask=(id:string|number)=>{const own=(tasks||[]).filter(x=>x.vehicleId===String(id));return own.find(x=>x.mine)||own[0];};
 const jobProps={target,onTargetDone:()=>setTarget(null),onChanged:()=>{void refreshTasks();void reloadVehicles();}};
 const openVehicle=(v:Vehicle)=>{const next=nextTask(v.id);if(next)openTarget(next.target);else{setSelectedVehicle(v);setSection('vehicles')}};
 // The same view is the dashboard and the screen after a time without activity.
 const trackProps={vehicles,loaded,tasks,checkedAt,alerts:al.items,onOpen:openTarget,onVehicle:openVehicle,onReload:()=>void reloadVehicles(),
  onSection:(key:string)=>{if(key==='plans'){setMaintenanceView('plans');setSection('maintenance')}else{setSelectedVehicle(null);setSection(key)}}};
 const bell=<Bell key={role||''} tasks={tasks} account={`${role}-${profileName}`} onOpen={openTarget}/>;
 const title=(key:string)=>key==='inspections'?(lang==='sq'?'Inspektimet':'Inspections'):key==='guides'?(lang==='sq'?'Udhëzuesi i riparimit':'Repair guide'):t[key as keyof typeof t]||key;

 if(profileLoading) return <main className="shell"><div style={{margin:"auto",color:"var(--bronze)"}}>KARVAN — {lang==="sq"?"Po verifikohet profili...":"Checking your profile..."}</div></main>;

 if(profileError) return <main className="shell"><div style={{margin:"auto",padding:30,color:"var(--ink)"}}><h2>{lang==="sq"?"Qasja nuk u verifikua":"Access could not be verified"}</h2><p>{sayError(profileError,lang)}</p><button onClick={()=>{if(supabase) supabase.auth.signOut().then(()=>window.location.assign('/login')); else window.location.assign('/login')}}>{lang==="sq"?"Dil nga llogaria":"Sign out"}</button></div></main>;

 if(role!=='owner' && role!=='admin' && role!=='technician') return <main className="shell"><div style={{margin:"auto",color:"var(--ink)"}}>{lang==="sq"?"Roli nuk ka leje për këtë aplikacion.":"Your role does not have access to this application."}</div></main>;

 return <main className="shell">
<section className="main-area">
<TopNav groups={visibleNavGroups} section={section} title={title} name={profileName} role={role} onLanguage={()=>setNotice('')} onGo={key=>{if(key==="maintenance")setMaintenanceView("history");setSelectedVehicle(null);setTarget(null);setScannedId('');setCustomerId('');setUsageId('');setSection(key)}}>{bell}</TopNav>

   <div className="content">
    {notice&&<div className="notice">{sayError(notice,lang)}<button onClick={()=>setNotice('')}><X size={14}/></button></div>}
    {section==='dashboard'&&role!=='technician'&&commandMode&&!saver.mode&&<Track {...trackProps} onAdd={()=>{setSection('vehicles');setShowAdd(true)}} onClassic={()=>setCommandMode(false)} onFullScreen={saver.start}/>}
    {saver.mode&&<Screensaver mode={saver.mode} onClose={saver.stop}><Track {...trackProps} idle/></Screensaver>}
{section==='dashboard'&&role!=='technician'&&!commandMode&&<>
     <div className="page-heading dashboard-heading">
      <div>
       <div className="eyebrow">KARVAN / {today}</div>
       <h1>{t.fleetOverview}</h1>
       <p>{lang==='sq'?'Qendra e kontrollit teknik dhe operacional të flotës.':'Fleet technical and operations center.'}</p>
      </div>
      <button className="secondary-btn" onClick={()=>setCommandMode(true)}>
       {lang==='sq'?'Pamja e pistës':'Track view'}
      </button>      <button className="primary-btn" onClick={()=>{setSection('vehicles');setShowAdd(true)}}>
       <Plus size={17}/>{t.addVehicle}
      </button>
     </div>

     <WorkshopBoard vehicles={vehicles} tasks={tasks} onOpen={openVehicle}/>

     <div className="stat-grid dashboard-kpis">
      <Stat icon={<Truck/>} label={t.totalVehicles} value={String(fleetTotal).padStart(2,'0')} delta=""/>
      <Stat icon={<CheckCircle2/>} label={t.operational} value={String(ok).padStart(2,'0')} delta={`${vehicles.length?Math.round(ok/fleetTotal*100):0}%`} good/>
      <Stat icon={<Wrench/>} label={t.dueMaintenance} value={String(due).padStart(2,'0')} delta={lang==='sq'?'Kërkon veprim':'Action needed'} warn onClick={()=>{setMaintenanceView("plans");setSection("maintenance")}}/>
      <Stat icon={<ClipboardList/>} label={lang==='sq'?'Urdhra të hapur':'Open work orders'} value={String(al.items.filter(a=>a.kind==="order").length).padStart(2,'0')} delta={lang==='sq'?'Shiko urdhrat':'View orders'} warn onClick={()=>setSection('workOrders')}/>
      <Stat icon={<AlertTriangle/>} label={t.attention} value={String(att).padStart(2,'0')} delta={lang==='sq'?'Kontrollo':'Review'} danger onClick={()=>setSection('diagnostics')}/>
     </div>

     <ServiceCalendar vehicles={vehicles} lang={lang} {...jobProps} onOpenOrder={id=>openTarget({kind:'order',id,focus:'.parts-panel'})} onOpenPlan={id=>openTarget({kind:'plans',id})} onOpenVisit={id=>openTarget({kind:'quotes',id})}/>

     <div className="dashboard-grid dashboard-support-grid">
      <div className="panel fleet-panel">
       <div className="panel-head">
        <div>
         <h2>{lang==='sq'?'Gjendja e flotës':'Fleet condition'}</h2>
         <p>{lang==='sq'?'Përmbledhje e statusit të automjeteve':'Vehicle status summary'}</p>
        </div>
        <button className="text-btn" onClick={()=>setSection('vehicles')}>
         {t.allVehicles} <ArrowUpRight size={15}/>
        </button>
       </div>
       <div className="fleet-bars">
        <HealthBar label={t.operational} value={ok} total={fleetTotal} color="green"/>
        <HealthBar label={lang==='sq'?'Në servis':'In the workshop'} value={maintenanceVehicles} total={fleetTotal} color="amber"/>
        <HealthBar label={t.attention} value={attentionVehicles} total={fleetTotal} color="red"/>
       </div>
       <div className="panel-foot">
        <span><i className="legend green"/> {t.operational}</span>
        <span><i className="legend amber"/> {t.dueMaintenance}</span>
        <span><i className="legend red"/> {t.attention}</span>
       </div>
      </div>

      <div className="panel quick-panel">
       <div className="panel-head">
        <div>
         <h2>{lang==='sq'?'Veprime të shpejta':'Quick actions'}</h2>
         <p>{lang==='sq'?'Shkurtore për operacionet ditore':'Daily operations shortcuts'}</p>
        </div>
       </div>
       <div className="quick-grid">
        <Quick icon={<Plus/>} label={t.addVehicle} onClick={()=>{setSection('vehicles');setShowAdd(true)}}/>
        <Quick icon={<ClipboardList/>} label={t.newWorkOrder} count={al.items.filter(a=>a.kind==="order").length} onClick={()=>setSection('workOrders')}/>
        <Quick icon={<Wrench/>} label={t.recordService} onClick={()=>{setMaintenanceView("history");setSection("maintenance")}}/>
        <Quick icon={<Users/>} label={t.addCustomer} onClick={()=>setSection('customers')}/>
       </div>
      </div>
     </div>
    </>}
    {role!=='technician'&&section==='stock'&&<Stock onOpen={openTarget} {...jobProps}/>}
    {role!=='technician'&&section==='quotes'&&<Quotes onOpen={openTarget} onCustomer={openCustomer} {...jobProps}/>}
    {role!=='technician'&&section==='payments'&&<Payments onOpen={openTarget} onCustomer={openCustomer} {...jobProps}/>}
    {role!=='technician'&&section==='customers'&&<Customers vehicles={vehicles} openId={customerId} onSelect={openCustomer} onOpen={openTarget} onChanged={()=>void reloadVehicles()}/>}
    {role!=='technician'&&section==='technicians'&&<Technicians onOpen={openTarget}/>}
    {section==='vehicles'&&<>{selectedVehicle&&usageId===String(selectedVehicle.id)?<UsagePlan key={`usage-${usageId}`} vehicle={selectedVehicle} onBack={()=>setUsageId('')} onPlanned={()=>{void reloadVehicles();void refreshTasks()}} onOpenPlan={()=>openTarget({kind:'plans',id:usageId,focus:'vehicle'})}/>:selectedVehicle?<><VehicleOverview onOpen={openTarget} onUsage={()=>{setUsageId(String(selectedVehicle.id));window.scrollTo(0,0)}} vehicle={selectedVehicle} lang={lang} onChanged={()=>{void reloadVehicles();void refreshTasks()}} onNext={(()=>{const next=nextTask(selectedVehicle.id);return next&&next.target.kind!=='vehicle'?()=>openTarget(next.target):undefined})()} onBack={()=>setSelectedVehicle(null)} onEdit={()=>startEdit(selectedVehicle)} onDiagnostics={()=>setSection("diagnostics")} onPlan={()=>openTarget({kind:'plans',id:String(selectedVehicle.id),focus:'vehicle'})} onCustomer={selectedVehicle.customerId?()=>openCustomer(selectedVehicle.customerId!):undefined}/><VehicleArchive key={String(selectedVehicle.id)} vehicleId={String(selectedVehicle.id)}/></>:<><div className="page-heading"><div><div className="eyebrow">{lang==="sq"?"REGJISTRI I FLOTËS":"FLEET DATABASE"}</div><h1>{t.vehicles}</h1><p>{lang==='sq'?'Regjistri qendror i automjeteve dhe të dhënave teknike.':'Central register of vehicles and technical data.'}</p></div><button className="primary-btn" onClick={()=>setShowAdd(true)}><Plus size={17}/>{t.addVehicle}</button></div><div className="panel table-panel vehicle-panel"><div className="list-toolbar"><div className="searchbox"><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div><button className="secondary-btn" onClick={()=>setShowArchived(!showArchived)}>{showArchived?(lang==="sq"?"Shfaq aktivët":"Show active"):(lang==="sq"?"Arkivi":"Archive")}</button><span className="muted">{filtered.length} {lang==='sq'?'automjete':'vehicles'}</span></div><VehicleCards vehicles={filtered} t={t} lang={lang} onOpen={setSelectedVehicle} onEdit={startEdit} onArchive={archiveVehicle} onRestore={restoreVehicle}/></div></>}</>}
    {role!=='technician'&&section==='guides'&&<RepairGuides/>}
    {section==='inspections'&&<Inspections lang={lang} admin={role!=='technician'} vehicles={vehicles} {...jobProps}/>}
    {role==='technician'&&section==='scan'&&<VehicleFile key={scannedId} vehicleId={scannedId} onVehicle={setScannedId} onOpen={openTarget}/>}
    {role==='technician'&&section==='workOrders'&&<TechnicianWorkOrders lang={lang} name={profileName} onOpen={openTarget} {...jobProps}/>}
    {role!=='technician'&&section==='workOrders'&&<WorkOrders lang={lang} vehicles={vehicles} onOpen={openTarget} {...jobProps}/>}
    {role!=='technician'&&section!=='dashboard'&&section!=='vehicles'&&section!=='technicians'&&section!=='quotes'&&section!=='payments'&&section!=='customers'&&section!=='stock'&&section!=='inspections'&&section!=='guides'&&section!=='workOrders'&&<><div className="page-heading"><h1>{title(section)}</h1></div><Module key={`${section}-${maintenanceView}`} section={section} lang={lang} vehicles={vehicles} initialTab={maintenanceView} onOpen={openTarget} {...jobProps}/></>}
   </div>
   <footer><span>© 2026 KARVAN Fleet Control</span><span><i className="online-dot"/> {lang==='sq'?'Sistemi aktiv':'System active'} · v1.0.0</span></footer>
  </section>
  {showAdd&&role!=='technician'&&<div className="modal-backdrop" onClick={()=>setShowAdd(false)}><div className="modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><div className="eyebrow">{lang==="sq"?"REGJISTRI I FLOTËS":"FLEET DATABASE"}</div><h2>{editingId?(lang==="sq"?"Ndrysho automjetin":"Edit vehicle"):t.addVehicle}</h2></div><button className="icon-btn" onClick={()=>setShowAdd(false)}><X/></button></div><div className="form-grid">{([['plate',t.plate],['make',lang==='sq'?'Marka':'Make'],['model',lang==='sq'?'Modeli':'Model'],['year',t.year],['engine',t.engine],['km',t.mileage],['customer',t.customer],['vin',t.vin]] as const).map(([key,label])=><label key={key}>{label}<input value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})} placeholder={label} list={key==='customer'?'customer-names':undefined}/>{key==='customer'&&form.customer.trim()&&!customers.some(c=>customerKey(c)===customerKey(form.customer))&&<small>{lang==='sq'?'Klient i ri: do të shtohet kur të ruani.':'New customer: will be added when you save.'}</small>}</label>)}<datalist id="customer-names">{customers.map(c=><option key={c} value={c}/>)}</datalist></div><ColorPicker value={form.color} onChange={color=>setForm({...form,color})}/><label className="usage-field">{lang==='sq'?'Karburanti':'Fuel'}<select value={form.fuel} onChange={e=>setForm({...form,fuel:e.target.value})}><option value="">{lang==='sq'?'Zgjidh karburantin':'Select the fuel'}</option>{fuels.map(x=><option key={x} value={x}>{fuelText(x,lang)}</option>)}</select></label><label className="usage-field">{lang==='sq'?'Kategoria e përdorimit':'Usage category'}<select value={form.usage_category} onChange={e=>setForm({...form,usage_category:e.target.value as Vehicle['usage_category']})}><option value="CITY">{usageText("CITY",lang)}</option><option value="HIGHWAY">{usageText("HIGHWAY",lang)}</option><option value="FULL LOAD">{usageText("FULL LOAD",lang)}</option></select></label>{!editingId&&<label className="usage-field">{lang==='sq'?'Tekniku për inspektimin fillestar':'Technician for the first inspection'}<select value={technicianId} onChange={e=>setTechnicianId(e.target.value)}><option value="">{technicians.length?(lang==='sq'?'Zgjidh teknikun':'Select technician'):(lang==='sq'?'Nuk ka teknik aktiv':'No active technician')}</option>{technicians.map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>}{notice&&<p style={{color:'var(--danger)',margin:'12px 0 0'}}>{sayError(notice,lang)}</p>}<div className="modal-actions"><button className="secondary-btn" onClick={()=>setShowAdd(false)}>{t.cancel}</button><button className="primary-btn" onClick={editingId?saveEdit:addVehicle}>{t.save} {lang==='sq'?'automjetin':'vehicle'}</button></div></div></div>}
 </main>
}
function Stat({icon,label,value,delta,good,warn,danger,onClick}:{icon:React.ReactNode,label:string,value:string,delta:string,good?:boolean,warn?:boolean,danger?:boolean,onClick?:()=>void}){return <div className="stat-card" onClick={onClick} style={onClick?{cursor:'pointer'}:undefined}><div className="stat-top"><span className="stat-icon">{icon}</span><span className={`stat-delta ${good?'good':warn?'warn':danger?'danger':''}`}>{good?<ArrowUpRight size={13}/>:warn||danger?<ArrowDownRight size={13}/>:null}{delta}</span></div><div className="stat-value">{value}</div><div className="stat-label">{label}</div></div>}
function HealthBar({label,value,total,color}:{label:string,value:number,total:number,color:string}){return <div className="health-row"><div className="health-label"><span>{label}</span><b>{value}</b></div><div className="track"><i className={color} style={{width:`${total?value/total*100:0}%`}}/></div></div>}
function Quick({icon,label,onClick,count=0}:{icon:React.ReactNode,label:string,onClick:()=>void,count?:number}){
 return <button className="quick-action" onClick={onClick}>
  <span className="quick-icon-wrap">{icon}{count>0&&<i className="quick-count">{count>99?"99+":count}</i>}</span>
  <b>{label}</b><ArrowUpRight size={14}/>
 </button>;
}
function VehicleCards({vehicles,t,lang,onOpen,onEdit,onArchive,onRestore}:{vehicles:Vehicle[],t:Record<keyof typeof copy.en,string>,lang:Lang,onEdit:(v:Vehicle)=>void,onArchive:(id:string|number)=>void,onRestore:(v:Vehicle)=>void,onOpen:(v:Vehicle)=>void}) {
 const [selectedIds,setSelectedIds]=useState<string[]>([]);
 const [printing,setPrinting]=useState(false);
 const selectedVehicles=vehicles.filter(v=>selectedIds.includes(String(v.id)));
 const allSelected=vehicles.length>0&&vehicles.every(v=>selectedIds.includes(String(v.id)));

 useEffect(()=>{
  setSelectedIds(current=>current.filter(id=>vehicles.some(v=>String(v.id)===id)));
 },[vehicles]);

 const toggle=(id:string,checked:boolean)=>{
  setSelectedIds(current=>checked?[...current.filter(x=>x!==id),id]:current.filter(x=>x!==id));
 };

 return <div>
  <div className="vehicle-batch-toolbar">
   <label><input type="checkbox" checked={allSelected} disabled={!vehicles.length} onChange={e=>setSelectedIds(e.target.checked?vehicles.map(v=>String(v.id)):[])}/>
    {lang==="sq"?"Zgjidh të gjitha":"Select all"} · {selectedIds.length} {lang==="sq"?"të zgjedhura":"selected"}</label>
   <button type="button" className="secondary-btn" disabled={!selectedVehicles.length} onClick={()=>setPrinting(true)}>
    {lang==="sq"?"Printo etiketat e zgjedhura":"Print selected labels"}
   </button>
  </div>
  {!vehicles.length&&<p className="empty">{t.noRecords}</p>}
  <div className="vehicle-grid">
   {vehicles.map(v=><article key={v.id} className={`vehicle-card ${selectedIds.includes(String(v.id))?'picked':''}`}>
    <CarPaint make={v.make} color={v.color}><div className="vehicle-card-top"><StageBadge vehicle={v}/><input type="checkbox" aria-label={(lang==="sq"?"Zgjidh ":"Select ")+v.plate} checked={selectedIds.includes(String(v.id))} onChange={e=>toggle(String(v.id),e.target.checked)}/></div><Plate value={v.plate}/></CarPaint>
    <button type="button" className="vehicle-open" aria-label={`${v.plate} ${v.make} ${v.model}`} onClick={()=>onOpen(v)}><b>{v.make} {v.model}</b><small>{[v.year,v.engine].filter(Boolean).join(' · ')}</small></button>
    <dl>
     <div><dt>{t.mileage}</dt><dd>{v.km.toLocaleString(numberLocale(lang))} km</dd></div>
     <div><dt>{t.customer}</dt><dd>{say(v.customer,lang)}</dd></div>
     <div><dt>{t.nextService}</dt><dd>{v.next?dateText(localDay(v.next),lang):say('Not scheduled',lang)}</dd></div>
    </dl>
    <div className="vehicle-actions">{v.status==="Archived"?<button className="action-btn" onClick={()=>onRestore(v)}><RotateCcw size={16}/>{lang==="sq"?"Rikthe":"Restore"}</button>:<><button className="action-btn" onClick={()=>onEdit(v)}><Pencil size={16}/>{lang==="sq"?"Ndrysho":"Edit"}</button><button className="action-btn danger" onClick={()=>onArchive(v.id)}><Archive size={16}/>{lang==="sq"?"Arkivo":"Archive"}</button></>}</div>
   </article>)}
  </div>
  {printing&&selectedVehicles.length>0&&<div className="vehicle-batch-preview">
   <div className="vehicle-batch-preview-head">
    <b>{lang==="sq"?"Pamja e etiketave":"Label preview"} · {selectedVehicles.length}</b>
    <div>
     <button type="button" className="primary-btn" onClick={()=>window.print()}>{lang==="sq"?"Printo të gjitha":"Print all"}</button>
     <button type="button" className="secondary-btn" onClick={()=>setPrinting(false)}>{lang==="sq"?"Mbyll":"Close"}</button>
    </div>
   </div>
   <div className="vehicle-batch-print">
    <LabelWarning/>
    <div className="vehicle-batch-sheet">
     {selectedVehicles.map(v=><BatchVehicleLabel key={String(v.id)} vehicle={v}/>)}
    </div>
   </div>
  </div>}
 </div>;
}

/** A label printed on this computer's own address cannot be opened by a phone. */
function LabelWarning() {
 const [lang]=useLang();
 const [local,setLocal]=useState(false);
 useEffect(()=>setLocal(["localhost","127.0.0.1"].includes(window.location.hostname)),[]);
 return local?<p role="alert" className="notice label-warning">{lang==="sq"?"Mos i printoni ende etiketat për automjetet: ky kod hap vetëm këtë kompjuter. Printojini pasi aplikacioni të jetë online.":"Do not print labels for the vehicles yet: this code only opens this computer. Print them once the app is online."}</p>:null;
}

function BatchVehicleLabel({vehicle}:{vehicle:Vehicle}) {
 const [lang]=useLang();
 const [qr,setQr]=useState("");
 useEffect(()=>{
  let active=true;
  const url=window.location.origin+"/vehicle/"+encodeURIComponent(String(vehicle.id));
  QRCode.toDataURL(url,{width:240,margin:1,errorCorrectionLevel:"H",color:{dark:"#10201b",light:"#ffffff"}})
   .then(data=>{if(active)setQr(data);})
   .catch(error=>console.error("Batch QR generation failed:",error));
  return ()=>{active=false;};
 },[vehicle.id]);

 return <div className="vehicle-batch-label">
  <div className="vehicle-batch-brand"><strong>KARVAN</strong><span>{lang==="sq"?"KONTROLLI I FLOTËS":"FLEET CONTROL"}</span></div>
  <div className="vehicle-batch-content">
   <div className="vehicle-batch-info">
    <small>{lang==="sq"?"ID E AUTOMJETIT":"VEHICLE ID"}</small><strong>{String(vehicle.id)}</strong>
    <small>{lang==="sq"?"TARGA":"REGISTRATION"}</small><b>{vehicle.plate||"—"}</b>
    <span>{vehicle.make} {vehicle.model}</span>
   </div>
   <div className="vehicle-batch-qr">{qr?<img src={qr} alt={"QR "+String(vehicle.id)}/>:<span>...</span>}</div>
  </div>
  <div className="vehicle-batch-footer">{lang==="sq"?"SKANO PËR TË RAPORTUAR NJË PROBLEM":"SCAN TO REPORT A PROBLEM"}</div>
 </div>;
}
function VehicleOverview({vehicle,lang,onChanged,onNext,onBack,onEdit,onDiagnostics,onPlan,onUsage,onOpen,onCustomer}:{onPlan:()=>void,onUsage:()=>void,onOpen:(target:Target)=>void,onCustomer?:()=>void,vehicle:Vehicle,lang:Lang,onChanged:()=>void,onNext?:()=>void,onBack:()=>void,onEdit:()=>void,onDiagnostics:()=>void}) {
 const sq=lang==="sq";
 const [diagnostics,setDiagnostics]=useState<any[]>([]);
 const [events,setEvents]=useState<any[]>([]);
 const [plans,setPlans]=useState<any[]>([]);
 const [documents,setDocuments]=useState<any[]>([]);
 const [loading,setLoading]=useState(true);
 const [loadError,setLoadError]=useState("");

 useEffect(()=>{
  let alive=true;
  async function loadVehicleData(){
   if(!supabase){setLoadError("Supabase is not connected.");setLoading(false);return;}
   setLoading(true);
   setLoadError("");
   const id=String(vehicle.id);
   const [d,m,p,a]=await Promise.all([
    supabase.from("diagnostic_records").select("id,fault_code,description,observed_at,status").eq("vehicle_id",id).order("observed_at",{ascending:false}),
    supabase.from("maintenance_events").select("id,title,description,performed_at,odometer,next_due,labour_cost,parts_cost").eq("vehicle_id",id).order("performed_at",{ascending:false}),
    supabase.from("maintenance_plans").select("id,name,name_en,next_due_km,next_due_at,expected_at,active").eq("vehicle_id",id).eq("active",true),
    supabase.from("attachments").select("id,file_name,storage_path,mime_type,created_at").eq("vehicle_id",id).eq("mime_type","application/pdf").order("created_at",{ascending:false})
   ]);
   if(!alive)return;
   if(d.error||m.error||p.error){
    setLoadError(d.error?.message||m.error?.message||p.error?.message||"Data loading failed.");
   }else{
    setDiagnostics(d.data||[]);
    setEvents(m.data||[]);
    setPlans(p.data||[]);
    if(a.error){setDocuments([]);setLoadError(a.error.message);}
    else {
     const docs=await Promise.all((a.data||[]).map(async (doc:any)=>{
      const {data,error}=await supabase!.storage.from("inspection-reports").createSignedUrl(doc.storage_path,3600);
      return {...doc,signedUrl:error?null:data?.signedUrl||null};
     }));
     if(alive)setDocuments(docs);
    }
   }
   setLoading(false);
  }
  loadVehicleData();
  return ()=>{alive=false;};
 },[vehicle.id]);

 const openFaults=diagnostics.filter(x=>x.status!=="resolved");
 const totalCost=events.reduce((n,x)=>n+(Number(x.labour_cost)||0)+(Number(x.parts_cost)||0),0);
 const latest=events[0];
 const planProgress=plans.map((x:any)=>{
  const remainingKm=x.next_due_km==null?null:Number(x.next_due_km)-Number(vehicle.km||0);
  const today=new Date();
  today.setHours(0,0,0,0);
  const due=x.expected_at||x.next_due_at,dueDate=due?new Date(String(due).slice(0,10)+"T00:00:00"):null;
  const daysRemaining=dueDate?Math.ceil((dueDate.getTime()-today.getTime())/86400000):null;
  const overdue=(remainingKm!==null&&remainingKm<0)||(daysRemaining!==null&&daysRemaining<0);
  const dueSoon=(remainingKm!==null&&remainingKm<=500)||(daysRemaining!==null&&daysRemaining<=14);
  const priority=remainingKm===null&&daysRemaining===null?"none":overdue?"urgent":dueSoon?"soon":"ok";
  return {...x,name:sq?x.name:x.name_en||x.name,next_due_at:due,remainingKm,daysRemaining,priority};
 }).sort((a:any,b:any)=>(a.daysRemaining??1e9)-(b.daysRemaining??1e9));
 const money=(n:number)=>n.toLocaleString(numberLocale(lang),{minimumFractionDigits:2,maximumFractionDigits:2});
 const date=(v:string|null)=>v?dateText(new Date(v),lang):"—";

 return <div className="vehicle-overview">
  <div className="page-heading">
   <div><div className="eyebrow">KARVAN / {lang==="sq"?"PROFILI I AUTOMJETIT":"VEHICLE PROFILE"}</div><h1>{vehicle.make} {vehicle.model}</h1><p>{sq?"Profili dhe të dhënat teknike të automjetit":"Vehicle profile and technical information"}</p></div>
   <div className="overview-actions"><button className="secondary-btn" onClick={onBack}>{sq?"Kthehu te lista":"Back to vehicles"}</button><button className="primary-btn" onClick={onEdit}><Pencil size={15}/>{sq?"Ndrysho":"Edit"}</button></div>
  </div>
  <CarPaint make={vehicle.make} color={vehicle.color} className="car-hero">
   <div className="car-hero-id"><Plate value={vehicle.plate}/><StageBadge vehicle={vehicle}/></div>
   <div className="overview-km"><Gauge size={20}/><div><strong>{vehicle.km.toLocaleString(numberLocale(lang))} km</strong><small>{sq?"Kilometrazhi aktual":"Current odometer"}</small></div></div>
  </CarPaint>
  <StagePanel vehicle={vehicle} onChanged={onChanged} onNext={onNext}/>
  <DriverReports key={`reports-${vehicle.id}`} vehicleId={String(vehicle.id)} onChanged={onChanged}/>
  <VehicleParts key={`parts-${vehicle.id}-${vehicle.stage}`} vehicleId={String(vehicle.id)} onOpen={onOpen}/>
  {vehicle.status!=='Archived'&&<PlanSummary key={`plan-${vehicle.id}`} vehicleId={String(vehicle.id)} onPlan={onPlan} onUsage={onUsage}/>}
  <div className="panel vehicle-qr-panel" style={{display:"flex",alignItems:"center",gap:24,padding:22,flexWrap:"wrap"}}>
   <div>
    <div className="eyebrow">KARVAN / {lang==="sq"?"ID E AUTOMJETIT":"VEHICLE ID"}</div>
    <h2 style={{margin:"8px 0",fontSize:20}}>{String(vehicle.id)}</h2>
    <p className="overview-note">{sq?"Kodi unik i automjetit":"Unique vehicle identifier"}</p>
    <p className="eyebrow" style={{marginTop:14}}>{lang==="sq"?"SKANO PËR TË RAPORTUAR NJË PROBLEM":"SCAN TO REPORT A PROBLEM"}</p>
   </div>
   <VehicleQr vehicleId={String(vehicle.id)} lang={lang} plate={vehicle.plate} make={vehicle.make} model={vehicle.model}/>
  </div>
  <div className="overview-grid">
   <div className="panel overview-card"><div className="panel-head"><h2>{sq?"Të dhënat teknike":"Technical details"}</h2></div>
    <div className="overview-data"><span>{sq?"Marka":"Make"}</span><b>{vehicle.make||"—"}</b><span>{sq?"Modeli":"Model"}</span><b>{vehicle.model||"—"}</b><span>{sq?"Viti":"Year"}</span><b>{vehicle.year||"—"}</b><span>{sq?"Motori":"Engine"}</span><b>{vehicle.engine||"—"}</b><span>{sq?"Karburanti":"Fuel"}</span><b>{fuelText(vehicle.fuel,lang)||"—"}</b><span>VIN</span><b>{vehicle.vin||"—"}</b><span>{sq?"Klienti":"Customer"}</span><b>{onCustomer?<button type="button" className="text-btn" style={{padding:0,font:"inherit"}} onClick={onCustomer}>{vehicle.customer}</button>:say(vehicle.customer,lang)||"—"}</b></div>
   </div>
   <div className="panel overview-card">
    <div className="panel-head"><h2>{sq?"Diagnoza teknike":"Technical diagnosis"}</h2></div>
    {loading?<p className="overview-note">{sq?"Duke ngarkuar të dhënat...":"Loading data..."}</p>:<>
     <div className="overview-data">
      <span>{sq?"Defekte aktive":"Active faults"}</span><b style={{color:openFaults.length?"var(--warn)":"var(--green)"}}>{openFaults.length}</b>
      <span>{sq?"Gjithsej regjistrime":"Total records"}</span><b>{diagnostics.length}</b>
     </div>
     {openFaults.length>0?<div className="overview-records">{openFaults.slice(0,4).map(x=><div className="overview-record" key={x.id}><b>{x.fault_code||"—"}</b><span>{x.description||"—"}</span><small>{date(x.observed_at)}</small></div>)}</div>:<p className="overview-note">{sq?"Nuk ka defekte aktive të regjistruara.":"No active faults recorded."}</p>}
    </>}
    <button className="secondary-btn" onClick={onDiagnostics}>{sq?"Hap diagnozën":"Open diagnostics"}</button>
   </div>
   <div className="panel overview-card">
    <div className="panel-head"><h2>{sq?"Mirëmbajtja":"Maintenance"}</h2></div>
    {loading?<p className="overview-note">{sq?"Duke ngarkuar të dhënat...":"Loading data..."}</p>:<>
     <div className="overview-data">
      <span>{sq?"Shërbime të regjistruara":"Recorded services"}</span><b>{events.length}</b>
      <span>{sq?"Plane aktive":"Active plans"}</span><b>{plans.length}</b>
      <span>{sq?"Kosto totale (EUR)":"Total cost (EUR)"}</span><b>{money(totalCost)}</b>
      <span>{sq?"Servisi i fundit":"Last service"}</span><b>{latest?date(latest.performed_at):"—"}</b>
     </div>
     {latest&&<p className="overview-note">{sq?"Shërbimi i fundit: ":"Latest service: "}{say(latest.title,lang)} · {latest.odometer?Number(latest.odometer).toLocaleString(numberLocale(lang))+" km":"—"}</p>}
     {planProgress.length>0?<div className="overview-records">{planProgress.slice(0,5).map((x:any)=><div className="overview-record" key={x.id}><b>{x.name}<span className={`maintenance-priority ${x.priority}`}>{x.priority==="urgent"?(sq?"URGJENT":"URGENT"):x.priority==="soon"?(sq?"SË AFËRMI":"DUE SOON"):x.priority==="ok"?(sq?"NË RREGULL":"ON TRACK"):(sq?"PA AFAT":"NO DUE DATE")}</span></b><span>{x.next_due_km!=null?Number(x.next_due_km).toLocaleString(numberLocale(lang))+" km":""} {x.next_due_at?date(x.next_due_at):""}</span><small>{x.remainingKm!==null?(x.remainingKm<0?(sq?"Tejkaluar":"Overdue"):x.remainingKm.toLocaleString(numberLocale(lang))+" km "+(sq?"të mbetura":"remaining")):""}{x.remainingKm!==null&&x.daysRemaining!==null?" · ":""}{x.daysRemaining!==null?(x.daysRemaining<0?(sq?"Afati kaluar":"Date overdue"):x.daysRemaining===0?(sq?"Sot":"Due today"):x.daysRemaining+" "+(sq?"ditë":"days")):""}</small></div>)}</div>:<p className="overview-note">{sq?"Nuk ka plane aktive për këtë automjet.":"No active plans for this vehicle."}</p>}
    </>}
    <button className="secondary-btn" onClick={onPlan}>{sq?"Hap planin e mirëmbajtjes":"Open the maintenance plan"}</button>
   </div>
  </div>
  <div className="panel" style={{marginTop:16}}>
   <div className="panel-head">
    <h2>{sq?"Raportet e skanerit":"Scanner reports"}</h2>
    <span className="overview-note">{documents.length} PDF</span>
   </div>
   {documents.length===0?
    <p className="overview-note">{sq?"Nuk ka raporte skaneri të ngarkuara për këtë automjet.":"No scanner reports uploaded for this vehicle."}</p>
    :
    <div className="overview-records">
     {documents.map((doc:any)=>(
      <div className="overview-record" key={doc.id}>
       <b><FileText size={15} style={{display:"inline",verticalAlign:"middle",marginRight:8}}/>{doc.file_name||(sq?"Raporti i skanerit.pdf":"Scanner report.pdf")}</b>
       <small>{date(doc.created_at)}</small>
       {doc.signedUrl?
        <a className="secondary-btn" href={doc.signedUrl} target="_blank" rel="noreferrer" style={{display:"inline-flex",width:"fit-content",textDecoration:"none",marginTop:8}}>
         {sq?"Hap PDF":"Open PDF"}
        </a>
        :
        <span className="overview-note">{sq?"PDF nuk mund të hapet. Kontrollo aksesin.":"PDF could not be opened. Check access permissions."}</span>
       }
      </div>
     ))}
    </div>
   }
  </div>  {loadError&&<p style={{color:"var(--warn)",fontSize:14}}>{sayError(loadError,lang)}</p>}
 </div>;
}




function VehicleQr({vehicleId,lang,plate,make,model}:{vehicleId:string,lang:Lang,plate:string,make:string,model:string}) {
 const [qr,setQr]=useState("");
 const [error,setError]=useState("");
 const [size,setSize]=useState("100x70");
 const dimensions:Record<string,{width:number,height:number}>={
  "80x50":{width:80,height:50},
  "100x70":{width:100,height:70},
  "120x80":{width:120,height:80}
 };

 useEffect(()=>{
  let active=true;
  const url=window.location.origin+"/vehicle/"+encodeURIComponent(vehicleId);
  QRCode.toDataURL(url,{
   width:300,
   margin:2,
   errorCorrectionLevel:"H",
   color:{dark:"#10201b",light:"#ffffff"}
  }).then(data=>{
   if(active)setQr(data);
  }).catch(()=>{
   if(active)setError("QR generation failed.");
  });
  return ()=>{active=false;};
 },[vehicleId]);

 const d=dimensions[size];

 return <div className="vehicle-label-tools">
  <div className="vehicle-label-controls">
   <label>{lang==="sq"?"Madhësia e etiketës":"Label size"}</label>
   <select value={size} onChange={e=>setSize(e.target.value)}>
    <option value="80x50">80 × 50 mm</option>
    <option value="100x70">100 × 70 mm</option>
    <option value="120x80">120 × 80 mm</option>
   </select>
   <button type="button" className="primary-btn" onClick={()=>window.print()} disabled={!qr}>
    {lang==="sq"?"Printo etiketën":"Print label"}
   </button>
  </div>
  <LabelWarning/>
  <div className="vehicle-label-print" style={{width:`${d.width}mm`,height:`${d.height}mm`}}>
   <div className="vehicle-label-brand">
    <strong>KARVAN</strong>
    <span>{lang==="sq"?"KONTROLLI I FLOTËS":"FLEET CONTROL"}</span>
   </div>
   <div className="vehicle-label-content">
    <div className="vehicle-label-info">
     <small>{lang==="sq"?"ID E AUTOMJETIT":"VEHICLE ID"}</small>
     <strong>{vehicleId}</strong>
     <small>{lang==="sq"?"TARGA":"REGISTRATION"}</small>
     <b>{plate||"—"}</b>
     <span>{make} {model}</span>
    </div>
    <div className="vehicle-label-qr">
     {qr?<img src={qr} alt={(lang==="sq"?"Kodi QR i automjetit ":"Vehicle QR ")+vehicleId}/>:<span>{sayError(error,lang)||"..."}</span>}
    </div>
   </div>
   <div className="vehicle-label-footer">{lang==="sq"?"SKANO PËR TË RAPORTUAR NJË PROBLEM":"SCAN TO REPORT A PROBLEM"}</div>
  </div>
 </div>;
}
type CalendarService = {
 id:string;
 date:string;
 plate:string;
 vehicleLabel:string;
 title:string;
 source:"plan"|"history"|"appointment"|"visit";
 dueKm:number|null;
 visitState?:string;
 status?:string;
 orderNumber?:string;
 technicianName?:string;
 appointmentTime?:string;
 visitType?:string;
 durationMinutes?:number;
 orderId?:string;
 vehicleId?:string;
 second?:boolean;
 visitId?:string;
 place?:string;
 answer?:"waiting"|"expired"|"accepted";
 done?:boolean; // every vehicle of the visit is inspected
};

type AppointmentDraft = {
 vehicleId:string;
 date:string;
 time:string;
 duration:string;
 complaint:string;
};

function ServiceCalendar({vehicles,lang,target,onTargetDone,onChanged,onOpenOrder,onOpenPlan,onOpenVisit}:{vehicles:Vehicle[],lang:Lang,target:Target|null,onTargetDone:()=>void,onChanged:()=>void,onOpenOrder:(id:string)=>void,onOpenPlan:(vehicleId:string)=>void,onOpenVisit:(id:string)=>void}) {
 const sq=lang==="sq";
 const [month,setMonth]=useState(()=>new Date());
 const [selectedDay,setSelectedDay]=useState(()=>{
  const d=new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
 });
 const [entries,setEntries]=useState<CalendarService[]>([]);
 const [mileageOnlyCount,setMileageOnlyCount]=useState(0);
 const [undated,setUndated]=useState<{id:string;plate:string;note:string}[]>([]);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [actionError,setActionError]=useState("");
 const [actionMessage,setActionMessage]=useState("");
 const [appointmentOpen,setAppointmentOpen]=useState(false);
 const [quoteOpen,setQuoteOpen]=useState(false);
 const [saving,setSaving]=useState(false);
 const [refreshKey,setRefreshKey]=useState(0);
 const [technicians,setTechnicians]=useState<{id:string;full_name:string}[]>([]);
 const [techniciansLoading,setTechniciansLoading]=useState(false);
 const [assignmentOpen,setAssignmentOpen]=useState(false);
 const [assignmentEntry,setAssignmentEntry]=useState<CalendarService|null>(null);
 const [assignment,setAssignment]=useState({technicianId:"",instructions:"",checklistText:""});
 const [booking,setBooking]=useState<AppointmentDraft>({
  vehicleId:String(vehicles[0]?.id||""),
  date:selectedDay,
  time:"09:00",
  duration:"60",
  complaint:""
 });

 const vehicleSignature=vehicles.map(v=>String(v.id)).join("|");

 const dateKey=(d:Date)=>{
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
 };

 useEffect(()=>{
  let alive=true;

  async function loadCalendar(){
   if(!supabase){
    setError("Supabase is not connected.");
    setLoading(false);
    return;
   }

   setLoading(true);
   setError("");

   const [p,h,w,made,visits,staff]=await Promise.all([
    allRows(()=>supabase!.from("maintenance_plans")
     .select("id,vehicle_id,name,name_en,last_done_at,next_due_km,next_due_at,expected_at,active",counted)
     .eq("active",true).order("id")),
    allRows(()=>supabase!.from("maintenance_events")
     .select("id,vehicle_id,title,performed_at,odometer,next_due",counted)
     .not("next_due","is",null).order("id")),
    allRows(()=>supabase!.from("work_orders")
     .select("id,vehicle_id,order_number,title,complaint,status,appointment_at,visit_type,duration_minutes,technician_name,second_visit_at,parts_waiting_since,parts_note,planned_service,planned_confirmed_at,appointment_state",counted)
     .or("appointment_at.not.is.null,second_visit_at.not.is.null,parts_waiting_since.not.is.null")
     .neq("status","cancelled")
     .order("appointment_at",{ascending:true}).order("id")),
    // services that already have a work order are shown as that appointment
    allRows(()=>supabase!.from("work_order_plans").select("plan_id,work_orders!inner(status)",counted).not("work_orders.status","in","(completed,cancelled)").order("work_order_id").order("plan_id")),
    // a declined or withdrawn visit does not take place
    allRows(()=>supabase!.from("visit_quotes")
     .select("id,status,visit_at,place,expires_at,technician_id,customers(name),visit_quote_vehicles(vehicle_id),inspections(status,performed_by)",counted)
     .in("status",["sent","accepted"]).not("visit_at","is",null).order("visit_at").order("id")),
    supabase.from("profiles").select("id,full_name").eq("role","technician")
   ]);

   if(!alive)return;

   const failed=p.error||h.error||w.error||made.error||visits.error||staff.error;
   if(failed){
    setError(failed.message||"Calendar data could not be loaded.");
    setLoading(false);
    return;
   }

   const planRows=p.data||[];
   const ordered=new Set((made.data||[]).map((x:any)=>x.plan_id));
   const historyRows=h.data||[];

   const planEntries:CalendarService[]=planRows.flatMap((plan:any)=>{
    const due=plan.expected_at||plan.next_due_at;
    if(!due||ordered.has(plan.id))return [];
    const v=vehicles.find(x=>String(x.id)===String(plan.vehicle_id));
    if(!v)return [];

    return [{
     id:"plan-"+plan.id,
     date:String(due).slice(0,10),
     plate:v.plate,
     vehicleLabel:`${v.make} ${v.model}`,
     title:(sq?plan.name:plan.name_en||plan.name)||(sq?"Servis":"Service"),
     source:"plan" as const,
     vehicleId:String(plan.vehicle_id),
     dueKm:plan.next_due_km==null?null:Number(plan.next_due_km)
    }];
   });

   const historyEntries:CalendarService[]=historyRows.flatMap((event:any)=>{
    if(!event.next_due)return [];
    const v=vehicles.find(x=>String(x.id)===String(event.vehicle_id));
    if(!v)return [];

    const duplicate=planRows.some((plan:any)=>
     String(plan.vehicle_id)===String(event.vehicle_id)&&
     String(plan.name||"").trim().toLowerCase()===String(event.title||"").trim().toLowerCase()&&
     (plan.last_done_at||"")===(event.performed_at||"")&&
     (plan.next_due_at||"")===event.next_due
    );

    if(duplicate)return [];

    return [{
     id:"history-"+event.id,
     date:String(event.next_due).slice(0,10),
     plate:v.plate,
     vehicleLabel:`${v.make} ${v.model}`,
     title:event.title||(sq?"Servis":"Service"),
     source:"history" as const,
     dueKm:null
    }];
   });

   const appointmentEntries:CalendarService[]=(w.data||[]).flatMap((order:any)=>{
    const v=vehicles.find(x=>String(x.id)===String(order.vehicle_id));
    if(!v)return [];
    // A job that waited for parts has two visits.
    return [order.appointment_at,order.second_visit_at].flatMap((at:string|null,n)=>{
     const when=at?new Date(at):null;
     if(!when||Number.isNaN(when.getTime()))return [];
     return [{
      id:order.id+(n?"-second":""),
      orderId:order.id,
      second:n===1,
      date:dateKey(when),
      plate:v.plate,
      vehicleLabel:`${v.make} ${v.model}`,
      title:order.title||(sq?"Urdhër pune":"Work order"),
      source:"appointment" as const,
      dueKm:null,
      status:order.status,
      visitState:order.planned_service&&n===0&&["open","approved"].includes(order.status)?(order.planned_confirmed_at?order.appointment_state:"unconfirmed"):undefined,
      orderNumber:order.order_number,
      appointmentTime:dateText(when,lang,"time"),
      visitType:order.visit_type,
      durationMinutes:order.duration_minutes,
      technicianName:order.technician_name||""
     }];
    });
   });
   // One entry for a visit, with all its vehicles.
   const technicianNames=new Map((staff.data||[]).map(x=>[x.id,x.full_name]));
   const visitEntries:CalendarService[]=(visits.data||[]).map((visit:any)=>{
    const when=new Date(visit.visit_at);
    const cars=visit.visit_quote_vehicles.flatMap((x:any)=>vehicles.find(v=>String(v.id)===String(x.vehicle_id))||[]);
    const appointed=[...new Set(visit.inspections.map((x:any)=>x.performed_by).filter(Boolean))];
    return {
     id:"visit-"+visit.id,
     visitId:visit.id,
     date:dateKey(when),
     plate:visit.customers?.name||"—",
     vehicleLabel:cars.map((v:Vehicle)=>v.plate).join(" · "),
     title:sq?"Vizita dhe diagnostikimi":"Visit and diagnosis",
     source:"visit" as const,
     dueKm:null,
     appointmentTime:dateText(when,lang,"time"),
     place:visit.place||"",
     technicianName:(appointed.length?appointed:[visit.technician_id]).map((id:any)=>technicianNames.get(id)).filter(Boolean).join(", "),
     answer:visit.status==="accepted"?"accepted":new Date(visit.expires_at)<new Date()?"expired":"waiting",
     done:visit.inspections.length>0&&visit.inspections.every((x:any)=>x.status==="closed")
    };
   });
   setUndated((w.data||[]).filter((o:any)=>o.parts_waiting_since&&!o.second_visit_at&&o.status!=="completed").map((o:any)=>({
    id:o.id,plate:vehicles.find(x=>String(x.id)===String(o.vehicle_id))?.plate||"—",note:o.parts_note||""})));

   setEntries([...planEntries,...historyEntries,...[...visitEntries,...appointmentEntries].sort((a,b)=>(a.appointmentTime||"").localeCompare(b.appointmentTime||""))]);
   setMileageOnlyCount(planRows.filter((x:any)=>!x.expected_at&&x.next_due_km!=null).length);
   setLoading(false);
  }

  loadCalendar();
  return ()=>{alive=false;};
 },[vehicleSignature,refreshKey,lang]);

 // Opened from a notification: go to that day and assign the technician.
 useEffect(()=>{
  if(target?.kind!=="assign"||loading)return;
  const entry=entries.find(x=>x.orderId===target.id&&x.status==="draft");
  if(entry){setMonth(new Date(entry.date+"T12:00:00"));setSelectedDay(entry.date);void openAssignment(entry);}
  onTargetDone();
 },[target,loading,entries]);

 const todayKey=dateKey(new Date());
 const year=month.getFullYear();
 const monthIndex=month.getMonth();
 const firstDay=new Date(year,monthIndex,1);
 const offset=(firstDay.getDay()+6)%7;
 const calendarDays=Array.from({length:42},(_,i)=>new Date(year,monthIndex,1-offset+i));

 const selectedEntries=entries.filter(x=>x.date===selectedDay);
 const monthLabel=dateText(month,lang,"month");
 const selectedLabel=dateText(new Date(selectedDay+"T12:00:00"),lang,"full");

 const weekdays=sq
  ?["Hën","Mar","Mër","Enj","Pre","Sht","Die"]
  :["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];

 const changeMonth=(direction:number)=>{
  const next=new Date(year,monthIndex+direction,1);
  setMonth(next);
  setSelectedDay(dateKey(next));
 };

 const openAppointment=()=>{
  setActionError("");
  setActionMessage("");
  setBooking({
   vehicleId:String(vehicles[0]?.id||""),
   date:selectedDay,
   time:"09:00",
   duration:"60",
   complaint:""
  });
  setAppointmentOpen(true);
 };

 const createAppointment=async()=>{
  if(!supabase)return;
  const vehicle=vehicles.find(v=>String(v.id)===booking.vehicleId);

  if(!vehicle||!booking.date||!booking.time){
   setActionError(sq?"Plotësoni automjetin, datën dhe orën.":"Select a vehicle, date and time.");
   return;
  }

  if(booking.date<todayKey){
   setActionError(sq?"Data e vizitës nuk mund të jetë në të kaluarën.":"Appointment date cannot be in the past.");
   return;
  }

  setSaving(true);
  setActionError("");

  try{
   const {data:userData,error:userError}=await supabase.auth.getUser();
   if(userError||!userData.user)throw new Error("Nuk u identifikua përdoruesi aktiv.");

   const {data:profile,error:profileError}=await supabase
    .from("profiles")
    .select("organization_id")
    .eq("id",userData.user.id)
    .single();

   if(profileError||!profile?.organization_id){
    throw new Error(profileError?.message||"Organizata e përdoruesit nuk u gjet.");
   }

   const appointmentAt=new Date(`${booking.date}T${booking.time}:00`).toISOString();
   const title=sq?"Vizitë për ndërhyrje dhe punime":"Repair and workshop visit";

   const {error:insertError}=await supabase.from("work_orders").insert({
    organization_id:profile.organization_id,
    vehicle_id:booking.vehicleId,
    order_number:"WO-"+Date.now().toString(),
    title,
    complaint:booking.complaint.trim()||null,
    status:"draft",
    priority:"info",
    appointment_at:appointmentAt,
    visit_type:"repair",
    duration_minutes:Number(booking.duration),
    odometer_in:vehicle.km||0,
    created_by:userData.user.id
   });

   if(insertError)throw insertError;

   setAppointmentOpen(false);
   setActionMessage(sq?"Vizita u regjistrua. Urdhri pret konfirmimin.":"Appointment saved. Work order is awaiting confirmation.");
   setSelectedDay(booking.date);
   setRefreshKey(x=>x+1);
   onChanged();
  }catch(e:any){
   setActionError(e?.message||"Appointment could not be saved.");
  }finally{
   setSaving(false);
  }
 };

 const openAssignment=async(entry:CalendarService)=>{
  if(!supabase||entry.source!=="appointment")return;

  setActionError("");
  setActionMessage("");
  setAssignmentEntry(entry);

  const defaultChecklist=entry.visitType==="repair"
   ?[
    "Verifiko diagnozën dhe autorizimin",
    "Kontrollo pjesët dhe materialet",
    "Kryej ndërhyrjen sipas procedurës",
    "Kryej testimin pas ndërhyrjes",
    "Dokumento rezultatet dhe materialet"
   ].map(x=>say(x,lang)).join("\n")
   :[
    "Konfirmo ankesën dhe simptomat",
    "Kryej kontrollin vizual",
    "Kryej diagnostikimin elektronik",
    "Regjistro kodet dhe matjet",
    "Dokumento gjetjet dhe rekomandimet"
   ].map(x=>say(x,lang)).join("\n");

  setAssignment({technicianId:"",instructions:"",checklistText:defaultChecklist});
  setAssignmentOpen(true);
  setTechniciansLoading(true);

  const {data,error:e}=await supabase.from("profiles")
   .select("id,full_name")
   .eq("role","technician")
   .eq("active",true)
   .order("full_name");

  if(e){
   setActionError(e.message);
  }else{
   const list=(data||[]).map((x:any)=>({
    id:String(x.id),
    full_name:String(x.full_name||(sq?"Teknik":"Technician"))
   }));
   setTechnicians(list);
   if(list.length){
    setAssignment(prev=>({...prev,technicianId:list[0].id}));
   }
  }

  setTechniciansLoading(false);
 };

 const confirmAppointment=async()=>{
  if(!supabase||!assignmentEntry)return;

  const technician=technicians.find(x=>x.id===assignment.technicianId);
  const checklist=assignment.checklistText
   .split(/\r?\n/)
   .map(x=>x.trim())
   .filter(Boolean)
   .map((text,index)=>({id:`item-${index+1}`,text,done:false}));

  if(!technician){
   setActionError(sq?"Zgjidhni një teknik aktiv.":"Select an active technician.");
   return;
  }
  if(!assignment.instructions.trim()){
   setActionError(sq?"Instruksionet e procedurës janë të detyrueshme.":"Procedure instructions are required.");
   return;
  }
  if(!checklist.length){
   setActionError(sq?"Shtoni të paktën një pikë kontrolli.":"Add at least one checklist item.");
   return;
  }

  setSaving(true);
  setActionError("");

  try{
   const {data,error:e}=await supabase.from("work_orders")
    .update({
     assigned_to:technician.id,
     technician_name:technician.full_name,
     procedure_instructions:assignment.instructions.trim(),
     checklist,
     status:"approved"
    })
    .eq("id",assignmentEntry.id)
    .eq("status","draft")
    .select("id")
    .maybeSingle();

   if(e)throw e;
   if(!data){
    throw new Error(sq
     ?"Urdhri nuk është më në pritje ose nuk mund të konfirmohet."
     :"The work order is no longer pending or cannot be confirmed.");
   }

   setAssignmentOpen(false);
   setAssignmentEntry(null);
   setActionMessage(sq
    ?"Urdhri u delegua dhe u konfirmua me sukses."
    :"Work order assigned and confirmed successfully.");
   setRefreshKey(x=>x+1);
   onChanged();
  }catch(e:any){
   setActionError(e?.message||"Confirmation failed.");
  }finally{
   setSaving(false);
  }
 };

 const appointmentStatus=(status:string|undefined)=>{
  if(status==="draft")return sq?"Në pritje të konfirmimit":"Awaiting confirmation";
  if(status==="approved")return sq?"E konfirmuar":"Confirmed";
  if(status==="in_progress")return sq?"Në proces":"In progress";
  if(status==="completed")return sq?"E përfunduar":"Completed";
  return statusText(status,lang)||"—";
 };

 return <>
  <section className="panel table-panel service-calendar">
   <div className="calendar-toolbar">
    <div>
     <div className="eyebrow">KARVAN / {lang==="sq"?"ORARI I SERVISEVE":"SERVICE SCHEDULE"}</div>
     <h2 style={{color:"var(--ink)",fontSize:17,margin:"5px 0"}}>
      {sq?"Kalendari i serviseve":"Service calendar"}
     </h2>
     <div className="calendar-month">{monthLabel}</div>
    </div>
    <div className="calendar-toolbar-actions">
     <button className="primary-btn" onClick={()=>setQuoteOpen(true)} disabled={!vehicles.length}>
      + {sq?"Planifiko vizitë":"Schedule visit"}
     </button>
     <button className="secondary-btn" onClick={openAppointment} disabled={!vehicles.length}>
      {sq?"Punë pa ofertë":"Work without a quote"}
     </button>
     <div className="calendar-nav">
      <button onClick={()=>changeMonth(-1)} aria-label={lang==="sq"?"Muaji i kaluar":"Previous month"}>‹</button>
      <button onClick={()=>{
       const now=new Date();
       setMonth(now);
       setSelectedDay(dateKey(now));
      }}>{sq?"Sot":"Today"}</button>
      <button onClick={()=>changeMonth(1)} aria-label={lang==="sq"?"Muaji tjetër":"Next month"}>›</button>
     </div>
    </div>
   </div>

   {actionMessage&&<div className="notice">{actionMessage}<button onClick={()=>setActionMessage("")}>×</button></div>}
   {actionError&&<p style={{color:"var(--danger)",fontSize:14,padding:"5px 0"}}>{sayError(actionError,lang)}</p>}

   {loading?<p className="calendar-empty">{sq?"Duke ngarkuar kalendarin...":"Loading calendar..."}</p>:<>
    {undated.length>0&&<div className="undated"><b>{sq?"Vizita e dytë pa datë":"Second visit without a date"}</b>{undated.map(o=><button type="button" className="secondary-btn" key={o.id} onClick={()=>onOpenOrder(o.id)}>{o.plate}{o.note&&` · ${o.note}`} — {sq?"cakto datën":"set date"}</button>)}</div>}
    <div className="calendar-layout">
     <div>
      <div className="calendar-grid">
       {weekdays.map(day=><div className="calendar-weekday" key={day}>{day}</div>)}
       {calendarDays.map(day=>{
        const key=dateKey(day);
        const inMonth=day.getMonth()===monthIndex;
        const dayEntries=entries.filter(x=>x.date===key);
        const overdue=dayEntries.some(x=>x.date<todayKey&&(
         x.source==="visit"?!x.done:x.source!=="appointment"||["draft","approved","in_progress"].includes(x.status||"")
        ));

        return <button
         key={key}
         disabled={!inMonth}
         onClick={()=>setSelectedDay(key)}
         className={[
          "calendar-day",
          !inMonth?"outside":"",
          key===selectedDay?"selected":"",
          key===todayKey?"today":"",
          dayEntries.length?"has-service":"",
          overdue?"has-overdue":""
         ].filter(Boolean).join(" ")}
        >
         <span className="day-number">{day.getDate()}</span>
         {dayEntries.length>0&&<span className="day-count">
          {dayEntries.length} {sq?(dayEntries.length===1?"aktivitet":"aktivitete"):(dayEntries.length===1?"item":"items")}
         </span>}
        </button>;
       })}
      </div>
      <div className="calendar-legend">
       <span><i/> {sq?"Servis ose vizitë":"Service or visit"}</span>
       <span><i className="overdue"/> {sq?"Afat i kaluar":"Overdue"}</span>
      </div>
     </div>

     <div className="calendar-details">
      <h3>{sq?"Aktivitetet e ditës":"Day schedule"}</h3>
      <p>{selectedLabel}</p>

      {selectedEntries.length>0?selectedEntries.map(entry=><div className="calendar-service" key={entry.id}>
       <b>{entry.plate}</b>
       <span>{entry.vehicleLabel}</span>
       <span>{say(entry.title,lang)}</span>

       {entry.source==="appointment"?<>
        <small>{sq?"Urdhri":"Work order"}: {entry.orderNumber}</small>
        <small>{entry.appointmentTime} · {entry.durationMinutes} min</small>
        {entry.technicianName&&<small>{sq?"Tekniku":"Technician"}: {entry.technicianName}</small>}
        <small>{entry.second?(sq?"Vizita e dytë, pas pjesëve":"Second visit, after parts"):entry.visitType==="diagnosis"?(sq?"Diagnozë dhe vlerësim":"Diagnosis and assessment"):(sq?"Ndërhyrje / punime":"Repair / workshop")}</small>
        <small style={{color:entry.status==="draft"||(entry.visitState&&entry.visitState!=="confirmed")?"var(--warn)":entry.status==="approved"?"var(--green)":"var(--muted)"}}>
         {entry.visitState?visitText(entry.visitState,lang):appointmentStatus(entry.status)}
        </small>
        {entry.status==="draft"&&<button
         className="primary-btn"
         style={{marginTop:6,padding:"8px 10px",fontSize:14}}
         onClick={()=>openAssignment(entry)}
        >
         {sq?"Cakto teknikun dhe konfirmo":"Assign technician & confirm"}
        </button>}
        {entry.status!=="draft"&&entry.orderId&&<button className="secondary-btn" onClick={()=>onOpenOrder(entry.orderId!)}>{sq?"Hap urdhrin":"Open order"}</button>}
       </>:entry.source==="visit"?<>
        <small>{[entry.appointmentTime,entry.place].filter(Boolean).join(" · ")}</small>
        {entry.technicianName&&<small>{sq?"Tekniku":"Technician"}: {entry.technicianName}</small>}
        <small style={{color:entry.done||entry.answer==="accepted"?"var(--green)":"var(--warn)"}}>
         {entry.done?(sq?"Inspektimet u kryen":"Inspections done"):entry.answer==="accepted"?(sq?"Klienti e pranoi":"Accepted by the client"):entry.answer==="expired"?(sq?"Oferta skadoi pa përgjigje":"The quote expired without an answer"):(sq?"Në pritje të klientit":"Waiting for client")}
        </small>
        {!entry.done&&entry.date<todayKey&&<small style={{color:"var(--danger)"}}>{sq?"AFAT I KALUAR":"OVERDUE"}</small>}
        <button className="secondary-btn" onClick={()=>onOpenVisit(entry.visitId!)}>{sq?"Hap ofertën":"Open quote"}</button>
       </>:<>
        {entry.dueKm!=null&&<small>{Number(entry.dueKm).toLocaleString(numberLocale(lang))} km</small>}
        <small>{entry.source==="plan"?(sq?"Plan parandalues":"Preventive plan"):(sq?"Afat nga historiku":"Due date from history")}</small>
        {entry.date<todayKey&&<small style={{color:"var(--danger)"}}>{sq?"AFAT I KALUAR":"OVERDUE"}</small>}
        {entry.vehicleId&&<button className="secondary-btn" onClick={()=>onOpenPlan(entry.vehicleId!)}>{sq?"Hap planin":"Open plan"}</button>}
       </>}
      </div>):<div className="calendar-empty">
       {sq?"Nuk ka vizita ose afate për këtë ditë.":"No visits or due services for this day."}
      </div>}
     </div>
    </div>

    {mileageOnlyCount>0&&<p className="calendar-empty">
     {sq
      ?`${mileageOnlyCount} plane kanë afat vetëm sipas kilometrave dhe nuk kanë datë kalendarike.`
      :`${mileageOnlyCount} plans are based on mileage only and have no calendar date.`}
    </p>}
   </>}

   {error&&<p style={{color:"var(--warn)",fontSize:14,marginTop:12}}>{sayError(error,lang)}</p>}
  </section>

  {assignmentOpen&&assignmentEntry&&<div className="modal-backdrop" onClick={()=>!saving&&setAssignmentOpen(false)}>
   <div className="modal" onClick={e=>e.stopPropagation()}>
    <div className="modal-head">
     <div>
      <div className="eyebrow">KARVAN / {lang==="sq"?"DELEGIMI TEKNIK":"TECHNICAL DELEGATION"}</div>
      <h2>{sq?"Delegimi i urdhrit të punës":"Work order delegation"}</h2>
     </div>
     <button className="icon-btn" onClick={()=>setAssignmentOpen(false)} disabled={saving}>×</button>
    </div>

    <div className="overview-data" style={{marginBottom:16}}>
     <span>{sq?"Automjeti":"Vehicle"}</span><b>{assignmentEntry.plate} · {assignmentEntry.vehicleLabel}</b>
     <span>{sq?"Urdhri":"Work order"}</span><b>{assignmentEntry.orderNumber}</b>
     <span>{sq?"Lloji":"Visit type"}</span><b>{assignmentEntry.visitType==="repair"?(sq?"Ndërhyrje / punime":"Repair / workshop"):(sq?"Diagnozë / vlerësim":"Diagnosis / assessment")}</b>
    </div>

    <div className="form-grid">
     <label>{sq?"Tekniku përgjegjës":"Assigned technician"}
      <select
       value={assignment.technicianId}
       disabled={techniciansLoading||!technicians.length}
       onChange={e=>setAssignment({...assignment,technicianId:e.target.value})}
      >
       <option value="">{techniciansLoading?(sq?"Duke ngarkuar...":"Loading..."):(sq?"Zgjidh teknikun":"Select technician")}</option>
       {technicians.map(t=><option key={t.id} value={t.id}>{t.full_name}</option>)}
      </select>
     </label>
    </div>

    {!techniciansLoading&&technicians.length===0&&<p style={{color:"var(--warn)",fontSize:14}}>
     {sq?"Nuk u gjet asnjë teknik aktiv në organizatë. Shtoni ose aktivizoni një profil tekniku në Supabase.":"No active technicians found. Add or activate a technician profile in Supabase."}
    </p>}

    <label className="usage-field">
     {sq?"Instruksionet e procedurës":"Procedure instructions"}
     <textarea
      rows={4}
      className="assignment-textarea"
      value={assignment.instructions}
      onChange={e=>setAssignment({...assignment,instructions:e.target.value})}
      placeholder={sq?"Përshkruani procedurën, hapat teknikë dhe kujdesin e nevojshëm...":"Describe the procedure, technical steps and precautions..."}
     />
    </label>

    <label className="usage-field">
     {sq?"Lista e kontrollit (një detyrë për çdo rresht)":"Work checklist (one task per line)"}
     <textarea
      rows={6}
      className="assignment-textarea"
      value={assignment.checklistText}
      onChange={e=>setAssignment({...assignment,checklistText:e.target.value})}
      placeholder={sq?"Kontrolli vizual&#10;Matjet teknike&#10;Testimi përfundimtar":"Visual inspection&#10;Technical measurements&#10;Final testing"}
     />
    </label>

    <p className="calendar-empty">
     {sq?"Tekniku, procedura dhe të paktën një pikë kontrolli janë të detyrueshme. Urdhri konfirmohet vetëm pasi të ruhen këto të dhëna.":"Technician, procedure and at least one checklist item are required before confirmation."}
    </p>

    {actionError&&<p style={{color:"var(--danger)",fontSize:14}}>{sayError(actionError,lang)}</p>}

    <div className="modal-actions">
     <button className="secondary-btn" onClick={()=>setAssignmentOpen(false)} disabled={saving}>
      {sq?"Anulo":"Cancel"}
     </button>
     <button className="primary-btn" onClick={confirmAppointment} disabled={saving||techniciansLoading||!technicians.length}>
      {saving?(sq?"Duke konfirmuar...":"Confirming..."):(sq?"Ruaj delegimin dhe konfirmo":"Save delegation & confirm")}
     </button>
    </div>
   </div>
  </div>}
  {/* A visit starts with its quote. The day chosen on the calendar is filled in, unless it has passed. */}
  {quoteOpen&&<VisitQuote at={selectedDay<todayKey?undefined:`${selectedDay}T09:00`} onClose={()=>setQuoteOpen(false)} onDone={()=>{setRefreshKey(x=>x+1);onChanged();}}/>}
  {appointmentOpen&&<div className="modal-backdrop" onClick={()=>!saving&&setAppointmentOpen(false)}>
   <div className="modal" onClick={e=>e.stopPropagation()}>
    <div className="modal-head">
     <div>
      <div className="eyebrow">KARVAN / {lang==="sq"?"REZERVIM NË PUNISHTE":"WORKSHOP BOOKING"}</div>
      <h2>{sq?"Punë pa ofertë":"Work without a quote"}</h2>
      <p className="muted">{sq?"Për riparime që nuk kërkojnë miratimin e klientit, p.sh. në garanci.":"For repairs that do not need the client’s approval, for example under warranty."}</p>
     </div>
     <button className="icon-btn" onClick={()=>setAppointmentOpen(false)}>×</button>
    </div>

    <div className="form-grid">
     <label>{sq?"Automjeti":"Vehicle"}
      <select value={booking.vehicleId} onChange={e=>setBooking({...booking,vehicleId:e.target.value})}>
       <option value="">—</option>
       {vehicles.map(v=><option key={v.id} value={String(v.id)}>{v.plate} · {v.make} {v.model}</option>)}
      </select>
     </label>

     <label>{sq?"Data e vizitës":"Appointment date"}
      <input type="date" min={todayKey} value={booking.date} onChange={e=>setBooking({...booking,date:e.target.value})}/>
     </label>

     <label>{sq?"Ora":"Time"}
      <input type="time" value={booking.time} onChange={e=>setBooking({...booking,time:e.target.value})}/>
     </label>

     <label>{sq?"Kohëzgjatja":"Duration"}
      <select value={booking.duration} onChange={e=>setBooking({...booking,duration:e.target.value})}>
       <option value="30">30 min</option>
       <option value="60">1 {sq?"orë":"hour"}</option>
       <option value="90">1.5 {sq?"orë":"hours"}</option>
       <option value="120">2 {sq?"orë":"hours"}</option>
       <option value="180">3 {sq?"orë":"hours"}</option>
       <option value="240">4 {sq?"orë":"hours"}</option>
      </select>
     </label>
    </div>

    <label className="usage-field">
     {sq?"Ankesa / Përshkrimi i kërkesës":"Complaint / Request description"}
     <textarea
      rows={3}
      value={booking.complaint}
      onChange={e=>setBooking({...booking,complaint:e.target.value})}
      placeholder={sq?"Përshkruaj arsyen e vizitës...":"Describe the reason for the visit..."}
     />
    </label>

    {actionError&&<p style={{color:"var(--danger)",fontSize:14}}>{sayError(actionError,lang)}</p>}

    <p className="calendar-empty">
     {sq
      ?"Urdhri do të ruhet si skicë dhe do të presë konfirmimin e përgjegjësit."
      :"The work order will be saved as a draft and will await manager confirmation."}
    </p>

    <div className="modal-actions">
     <button className="secondary-btn" onClick={()=>setAppointmentOpen(false)} disabled={saving}>
      {sq?"Anulo":"Cancel"}
     </button>
     <button className="primary-btn" onClick={createAppointment} disabled={saving||!vehicles.length}>
      {saving?(sq?"Duke ruajtur...":"Saving..."):(sq?"Krijo skicën e urdhrit":"Create draft work order")}
     </button>
    </div>
   </div>
  </div>}
 </>;
}




























