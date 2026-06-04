import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getFirestore, doc, getDoc, setDoc, onSnapshot,
  collection, getDocs, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

// ============ FIREBASE ============
const firebaseConfig = {
  apiKey: "AIzaSyDo_74q__VT249nTBhmJ7BYKOW06uViUkQ",
  authDomain: "volleylab-tournament.firebaseapp.com",
  projectId: "volleylab-tournament",
  storageBucket: "volleylab-tournament.firebasestorage.app",
  messagingSenderId: "368984394811",
  appId: "1:368984394811:web:84c7da699ae3cfcbc8201e"
};
const fbApp = initializeApp(firebaseConfig);
const db    = getFirestore(fbApp);

// Tournament ID from URL param ?t=  (default: "default")
const TID   = new URLSearchParams(location.search).get('t') || 'default';
const T_REF = doc(db, "open_tournaments", TID);
const STORE = `vl_open_${TID}_v1`;

let firebaseReady    = false;
let applyingRemote   = false;

// ============ CONSTANTS ============
const PW   = 'volleylab';
const PILLS = ['p1','p2','p3','p4'];
const DEF_CFG = { courts:2, numGroups:2, advPerGroup:2, startTime:'08:00', gameDur:30, breakDur:0, courtOffset:0 };

// ============ STATE ============
// S.meta      — tournament meta (title, date, paymentLink, regOpen)
// S.categories — array of { id, name, cfg, roster, groups, sched, ko }
let S = {
  meta: { title: 'VolleyLab Tournament', date: '', paymentLink: '', regOpen: false },
  categories: []
};

let admin       = false;
let activeCatId = 'all';  // 'all' or category id
let activeCourt = 'all';
let schedFilter = '';
let editTarget  = null;
let regFilter   = 'all';  // 'all' | 'pending' | 'approved' | 'rejected'
let registrations = [];   // loaded separately

// ============ HELPERS ============
function t2m(t){ const [h,m]=(t||'00:00').split(':').map(Number); return h*60+m; }
function m2t(m){ return `${String(Math.floor(m/60)%24).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`; }
function addM(t,m){ return m2t(t2m(t)+m); }
function uid(){ return Math.random().toString(36).slice(2,10); }

function isValidScore(a,b){
  if(isNaN(a)||isNaN(b))return false;
  const hi=Math.max(a,b),lo=Math.min(a,b);
  if(hi<21||hi===lo)return false;
  if(hi===21)return hi-lo>=2;
  return hi-lo===2;
}
function scoreError(a,b){
  if(a===''||b==='')return null;
  const sa=parseInt(a),sb=parseInt(b);
  if(isNaN(sa)||isNaN(sb))return null;
  const hi=Math.max(sa,sb),lo=Math.min(sa,sb);
  if(hi<21)return `Score must reach at least 21`;
  if(hi===lo)return `Scores can't be equal`;
  if(hi===21&&hi-lo<2)return `Need 2-point lead · e.g. 21–${21-2}`;
  if(hi>21&&hi-lo!==2)return `Above 21: exactly 2 apart`;
  return null;
}
function roundName(n){
  if(n===2)return'Final';if(n===4)return'Semifinals';
  if(n===8)return'Quarterfinals';if(n===16)return'Round of 16';
  return`Round of ${n}`;
}
function getKORoundName(cat,ri){
  if(!cat||!cat.ko||!cat.ko[ri])return'';
  return roundName(cat.ko[ri].length*2);
}
function getCat(id){ return S.categories.find(c=>c.id===id); }
function getActiveCats(){
  return activeCatId==='all' ? S.categories : S.categories.filter(c=>c.id===activeCatId);
}
function distributeGroups(nc,ng){
  const base=Math.floor(nc/ng),extra=nc%ng,sizes=[];
  for(let i=0;i<ng;i++)sizes.push(base+(i<extra?1:0));
  return sizes;
}

// ============ FIREBASE SERIALISE ============
function koToFb(ko){ const o={}; ko.forEach((r,i)=>{o[`r${i}`]=r;}); return o; }
function koFromFb(o){ if(!o)return[]; return Object.keys(o).sort((a,b)=>+a.slice(1)-+b.slice(1)).map(k=>o[k]); }

function stateToFb(){
  return {
    meta: S.meta,
    categories: S.categories.map(c=>({
      id:c.id, name:c.name, cfg:c.cfg,
      roster:c.roster||[],
      groups:c.groups||[],
      sched:c.sched||[],
      ko:koToFb(c.ko||[])
    })),
    updatedAt: serverTimestamp()
  };
}

function stateFromFb(data){
  S.meta = data.meta || S.meta;
  S.categories = (data.categories||[]).map(c=>({
    id:    c.id||uid(),
    name:  c.name||'Category',
    cfg:   c.cfg||{...DEF_CFG},
    roster:c.roster||[],
    groups:c.groups||[],
    sched: c.sched||[],
    ko:    koFromFb(c.ko)
  }));
}

async function pushToCloud(){
  if(!firebaseReady||applyingRemote)return;
  try{ await setDoc(T_REF, stateToFb(), {merge:true}); }
  catch(e){ console.error('Save error',e); }
}

function save(){
  try{ localStorage.setItem(STORE, JSON.stringify({meta:S.meta, categories:S.categories.map(c=>({...c,ko:koToFb(c.ko||[])}))})); }catch(e){}
  pushToCloud();
}

function load(){
  try{
    const d=localStorage.getItem(STORE);
    if(!d)return;
    const p=JSON.parse(d);
    if(p.meta)S.meta={...S.meta,...p.meta};
    if(p.categories&&p.categories.length){
      S.categories=p.categories.map(c=>({...c,ko:koFromFb(c.ko||{})}));
    }
  }catch(e){}
}

// ============ FIREBASE INIT ============
async function initCloud(){
  try{
    const snap=await getDoc(T_REF);
    applyingRemote=true;
    if(snap.exists()&&snap.data().categories){
      stateFromFb(snap.data());
      localStorage.setItem(STORE,JSON.stringify({meta:S.meta,categories:S.categories.map(c=>({...c,ko:koToFb(c.ko||[])}))}));
    } else {
      // First time: push defaults
      await pushToCloud();
    }
    applyingRemote=false;
    firebaseReady=true;
  }catch(e){
    console.error(e);
    firebaseReady=true;
  }
  // Real-time sync
  onSnapshot(T_REF, snap=>{
    if(!snap.exists()||applyingRemote)return;
    const data=snap.data();
    if(!data.categories)return;
    applyingRemote=true;
    stateFromFb(data);
    applyingRemote=false;
    renderAll();
  });
}

// ============ ADMIN ============
function adminClick(){
  if(admin){admin=false;refreshA();rerender();return;}
  document.getElementById('pw-modal').classList.remove('h');
  setTimeout(()=>document.getElementById('pw-inp').focus(),80);
}
function tryLogin(){
  if(document.getElementById('pw-inp').value===PW){
    admin=true; closeLogin(); refreshA(); rerender();
  } else {
    document.getElementById('pw-err').classList.remove('h');
    document.getElementById('pw-inp').value='';
    document.getElementById('pw-inp').focus();
  }
}
function closeLogin(){
  document.getElementById('pw-modal').classList.add('h');
  document.getElementById('pw-inp').value='';
  document.getElementById('pw-err').classList.add('h');
}
function refreshA(){
  document.body.classList.toggle('admin-mode',admin);
  const txt=document.getElementById('adm-txt');
  const btn=document.getElementById('abtn');
  const bar=document.getElementById('mode-bar');
  const mtxt=document.getElementById('mode-text');
  if(txt)txt.textContent=admin?'Admin on':'Admin';
  if(btn)btn.classList.toggle('on',admin);
  if(bar)bar.className='mode-bar '+(admin?'mode-admin':'mode-view');
  if(mtxt)mtxt.textContent=admin
    ?'Admin mode — edit teams, scores, settings'
    :'View only — tap Admin to manage the tournament';
  // Redirect away from admin-only pages when logging out
  ['registrations','couples','settings'].forEach(p=>{
    const el=document.getElementById('page-'+p);
    if(el&&!admin&&el.classList.contains('on'))goPage('standings');
  });
}

// ============ CATEGORY FILTER ============
function renderCatFilter(){
  const el=document.getElementById('div-filter');
  if(!el)return;
  const all=`<button class="div-filter-btn${activeCatId==='all'?' on':''}" onclick="setcat('all')">All</button>`;
  const cats=S.categories.map(c=>
    `<button class="div-filter-btn${activeCatId===c.id?' on':''}" onclick="setcat('${c.id}')">${c.name}</button>`
  ).join('');
  el.innerHTML=all+cats;
}
function setcat(id){
  activeCatId=id; activeCourt='all'; schedFilter='';
  const inp=document.getElementById('sched-search'); if(inp)inp.value='';
  renderCatFilter(); rerender();
}

// ============ NAV ============
function goPage(p){
  if(['registrations','couples','settings'].includes(p)&&!admin)p='standings';
  document.querySelectorAll('.pg').forEach(e=>e.classList.remove('on'));
  document.querySelectorAll('.tab').forEach(e=>e.classList.remove('on'));
  const pageEl=document.getElementById('page-'+p);
  if(!pageEl)return;
  pageEl.classList.add('on');
  const tab=document.getElementById('tab-'+p);
  if(tab)tab.classList.add('on');
  if(p==='standings')     renderStandings();
  if(p==='schedule')      renderSchedulePage();
  if(p==='bracket')       {updateKO();renderBracket();}
  if(p==='registrations') renderRegistrations();
  if(p==='couples')       renderCouplesPage();
  if(p==='settings')      renderSettings();
}

function rerender(){
  renderCatFilter();
  const active=['standings','schedule','bracket','registrations','couples','settings'].find(p=>{
    const el=document.getElementById('page-'+p);
    return el&&el.classList.contains('on');
  });
  if(active==='standings')     renderStandings();
  if(active==='schedule')      renderSchedulePage();
  if(active==='bracket')       {updateKO();renderBracket();}
  if(active==='registrations') renderRegistrations();
  if(active==='couples')       renderCouplesPage();
  if(active==='settings')      renderSettings();
  renderStats();
}

function renderAll(){
  refreshA();
  renderCatFilter();
  renderStandings();
  renderSchedulePage();
  updateKO(); renderBracket();
  renderRegistrations();
  renderCouplesPage();
  renderSettings();
  renderStats();
  // Update header title
  const ht=document.getElementById('header-title');
  if(ht&&S.meta.title){
    const words=S.meta.title.trim().split(' ');
    const last=words.pop();
    ht.innerHTML=(words.length?words.join(' ')+' ':'')+`<em>${last}</em>`;
  }
  // Update page title
  if(S.meta.title) document.title=S.meta.title;
}

// ============ TIME UTILS ============
function rr(teams){
  if(teams.length<2)return[];
  const list=teams.length%2===0?[...teams]:[...teams,'BYE'];
  const half=list.length/2; const games=[];
  for(let r=0;r<list.length-1;r++){
    for(let i=0;i<half;i++){
      const a=list[i],b=list[list.length-1-i];
      if(a!=='BYE'&&b!=='BYE')games.push([a,b]);
    }
    list.splice(1,0,list.pop());
  }
  return games;
}

// ============ SCHEDULE GENERATION ============
function generateScheduleForCat(cat){
  const cfg=cat.cfg;
  const slotDur=cfg.gameDur+cfg.breakDur;
  const nc=cfg.courts||2;
  const offset=cfg.courtOffset||0;
  const courtQueues={};
  cat.groups.forEach((grp,gi)=>{
    const court=(gi%nc)+1+offset;
    if(!courtQueues[court])courtQueues[court]=[];
    rr(grp.teams).forEach(([a,b])=>{
      courtQueues[court].push({type:'g',catId:cat.id,gi,gn:grp.name,a,b,sa:'',sb:'',court});
    });
  });
  const courts=Object.keys(courtQueues).map(Number).sort((a,b)=>a-b);
  const maxGames=Math.max(...courts.map(c=>courtQueues[c].length));
  const scheduled=[];
  for(let si=0;si<maxGames;si++){
    courts.forEach(court=>{
      if(si<courtQueues[court].length){
        const g=courtQueues[court][si];
        g.si=si; g.time=addM(cfg.startTime,si*slotDur);
        scheduled.push(g);
      }
    });
  }
  cat.sched=scheduled;

  // KO
  const adv=cfg.advPerGroup||0;
  const ng=cat.groups.length;
  if(adv<1){cat.ko=[];return;}
  const koSeeds=[];
  for(let rank=1;rank<=adv;rank++) for(let g=0;g<ng;g++) koSeeds.push(`${String.fromCharCode(65+g)}${rank}`);
  let bracketSize=1;
  while(bracketSize<koSeeds.length)bracketSize*=2;
  while(koSeeds.length<bracketSize)koSeeds.push('TBD');
  cat.ko=[];
  const lastSi=scheduled.length?Math.max(...scheduled.map(g=>g.si)):0;
  let rs=lastSi+1;
  const firstRound=[];
  for(let i=0;i<bracketSize/2;i++){
    firstRound.push({a:koSeeds[i],b:koSeeds[bracketSize-1-i],seedA:koSeeds[i],seedB:koSeeds[bracketSize-1-i],sa:'',sb:'',catId:cat.id});
  }
  firstRound.forEach((g,gi)=>{
    g.court=(gi%nc)+1+offset;
    g.si=rs+Math.floor(gi/nc);
    g.time=addM(cfg.startTime,g.si*slotDur);
  });
  rs+=Math.ceil(firstRound.length/2);
  cat.ko.push(firstRound);
  let matches=firstRound.length/2;
  while(matches>=1){
    const prevName=getKORoundName(cat,cat.ko.length-1);
    const round=[];
    for(let i=0;i<matches;i++){
      round.push({a:`Winner of ${prevName} ${i*2+1}`,b:`Winner of ${prevName} ${i*2+2}`,
        sa:'',sb:'',catId:cat.id,
        court:(i%nc)+1+offset,
        si:rs+Math.floor(i/nc),
        time:addM(cfg.startTime,(rs+Math.floor(i/nc))*slotDur)
      });
    }
    rs+=Math.ceil(round.length/2);
    cat.ko.push(round);
    matches=Math.floor(matches/2);
  }
}

// ============ STANDINGS ============
function getStandings(cat,gi){
  const grp=cat.groups[gi];
  const rec={};
  grp.teams.forEach(t=>rec[t]={w:0,l:0,pts:0,scored:0,against:0});
  cat.sched.filter(g=>g.type==='g'&&g.gi===gi).forEach(g=>{
    const sa=parseInt(g.sa),sb=parseInt(g.sb);
    if(!isNaN(sa)&&!isNaN(sb)&&g.sa!==''&&g.sb!==''){
      if(rec[g.a]){rec[g.a].scored+=sa;rec[g.a].against+=sb;}
      if(rec[g.b]){rec[g.b].scored+=sb;rec[g.b].against+=sa;}
      if(sa>sb){if(rec[g.a]){rec[g.a].w++;rec[g.a].pts+=2;}if(rec[g.b]){rec[g.b].l++;rec[g.b].pts+=1;}}
      else if(sb>sa){if(rec[g.b]){rec[g.b].w++;rec[g.b].pts+=2;}if(rec[g.a]){rec[g.a].l++;rec[g.a].pts+=1;}}
    }
  });
  return grp.teams.map(t=>({name:t,...rec[t],diff:rec[t].scored-rec[t].against}))
    .sort((a,b)=>b.pts-a.pts||b.w-a.w||b.diff-a.diff||b.scored-a.scored);
}

function makeStandingsCard(cat,gi){
  const grp=cat.groups[gi];
  const adv=cat.cfg.advPerGroup||1;
  const st=getStandings(cat,gi);
  const played=cat.sched.filter(g=>g.gi===gi&&isValidScore(parseInt(g.sa),parseInt(g.sb))).length;
  const card=document.createElement('div');
  card.className='scard';
  const rows=st.map((t,i)=>{
    const isWinner=i<adv&&played>0;
    const diff=t.diff||0;
    const diffStr=diff>0?`+${diff}`:String(diff);
    const diffClass=diff>0?'diff-pos':diff<0?'diff-neg':'diff-zero';
    const ti=cat.groups[gi].teams.indexOf(t.name);
    const adminCtrls=admin?`<td class="scard-admin-cell">
      <button class="gedit-btn" onclick="openEdit('${cat.id}',${gi},${ti})">Edit</button>
      <button class="team-del" onclick="deleteTeam('${cat.id}',${gi},${ti})">&#215;</button></td>`:'';
    return`<tr class="${isWinner?'winner':''}">
      <td><span class="rnk">#${i+1}</span>${t.name}</td>
      <td>${t.w}</td><td>${t.l}</td>
      <td class="${diffClass}">${diff!==0||t.w>0||t.l>0?diffStr:'—'}</td>
      <td class="pts-val">${t.pts}</td>${adminCtrls}</tr>`;
  }).join('');
  const addRow=admin?`<div class="add-team-row">
    <input class="add-team-input" id="new-team-${cat.id}-${gi}" placeholder="Add couple…"
      onkeydown="if(event.key==='Enter')addTeam('${cat.id}',${gi})"/>
    <button class="add-team-btn" onclick="addTeam('${cat.id}',${gi})">+ Add</button></div>`:'';
  const adminTh=admin?'<th></th>':'';
  card.innerHTML=`<div class="scard-head">
    <span class="scard-name">GROUP ${grp.name}</span>
    <span class="ghead-div-tag">${cat.name.slice(0,2).toUpperCase()}</span>
  </div>
  <table class="stbl">
    <thead><tr><th>Team</th><th>W</th><th>L</th><th>+/−</th><th>Pts</th>${adminTh}</tr></thead>
    <tbody>${rows}</tbody>
  </table>${addRow}`;
  return card;
}

function renderStandings(){
  const grid=document.getElementById('standings-grid');
  if(!grid)return;
  grid.innerHTML='';
  const cats=getActiveCats();
  if(cats.length===0){
    grid.innerHTML=`<div class="empty"><h3>No categories yet</h3><p>Go to Settings to add categories, then use Couples to draw groups.</p></div>`;
    return;
  }
  cats.forEach(cat=>{
    if(activeCatId==='all'){
      const hdr=document.createElement('div');
      hdr.className='div-section-header';
      hdr.textContent=cat.name.toUpperCase();
      grid.appendChild(hdr);
    }
    if(!cat.groups||cat.groups.length===0){
      const msg=document.createElement('div');
      msg.className='empty';
      msg.innerHTML=`<h3>No groups yet</h3><p>Add couples in the <strong>Couples</strong> tab and hit Draw.</p>`;
      grid.appendChild(msg);
      return;
    }
    const sub=document.createElement('div');
    sub.className='stnds-subgrid';
    cat.groups.forEach((_,gi)=>sub.appendChild(makeStandingsCard(cat,gi)));
    grid.appendChild(sub);
  });
}

// ============ TEAM EDIT ============
function openEdit(catId,gi,ti){
  if(!admin)return;
  editTarget={catId,gi,ti};
  const cat=getCat(catId);
  const name=cat.groups[gi].teams[ti];
  const parts=name.split('/').map(s=>s.trim());
  document.getElementById('edit-p1').value=parts[0]||'';
  document.getElementById('edit-p2').value=parts[1]||'';
  document.getElementById('edit-modal-title').textContent=`Edit — Group ${cat.groups[gi].name}`;
  document.getElementById('edit-modal').classList.remove('h');
  document.getElementById('edit-p1').focus();
}
function closeEdit(){ document.getElementById('edit-modal').classList.add('h'); editTarget=null; }
function saveEdit(){
  if(!admin||!editTarget)return;
  const p1=document.getElementById('edit-p1').value.trim();
  const p2=document.getElementById('edit-p2').value.trim();
  const name=p2?`${p1} / ${p2}`:p1;
  if(!name)return;

  if(editTarget.rosterIdx!==undefined){
    const cat=getCat(editTarget.catId);
    cat.roster[editTarget.rosterIdx]=name;
    closeEdit(); save(); renderCouplesPage(); return;
  }
  const cat=getCat(editTarget.catId);
  const old=cat.groups[editTarget.gi].teams[editTarget.ti];
  cat.groups[editTarget.gi].teams[editTarget.ti]=name;
  cat.sched.forEach(g=>{if(g.a===old)g.a=name;if(g.b===old)g.b=name;});
  cat.ko.forEach(r=>r.forEach(g=>{if(g.a===old)g.a=name;if(g.b===old)g.b=name;}));
  closeEdit(); save(); renderStandings();
}
function addTeam(catId,gi){
  if(!admin)return;
  const inp=document.getElementById(`new-team-${catId}-${gi}`);
  if(!inp)return;
  const name=inp.value.trim();
  if(!name)return;
  const cat=getCat(catId);
  cat.groups[gi].teams.push(name);
  inp.value='';
  save(); renderStandings();
}
function deleteTeam(catId,gi,ti){
  if(!admin)return;
  const cat=getCat(catId);
  if(cat.groups[gi].teams.length<=1){alert('Need at least 1 team');return;}
  cat.groups[gi].teams.splice(ti,1);
  save(); renderStandings();
}

// ============ SCORE SETTERS ============
function setGS(catId,idx,k,v){
  if(!admin)return;
  const cat=getCat(catId);
  cat.sched[idx][k]=v;
  const g=cat.sched[idx];
  const err=scoreError(g.sa,g.sb);
  const errEl=document.getElementById(`gerr-${catId}-${idx}`);
  if(errEl){errEl.textContent=err||'';errEl.style.display=err?'block':'none';}
  if(!err){
    updateKOForCat(cat); save();
    if(document.getElementById('page-standings').classList.contains('on'))renderStandings();
    if(document.getElementById('page-bracket').classList.contains('on'))renderBracket();
    renderStats();
  }
}
function setKS(catId,ri,gi,k,v){
  if(!admin)return;
  const cat=getCat(catId);
  cat.ko[ri][gi][k]=v;
  const g=cat.ko[ri][gi];
  const err=scoreError(g.sa,g.sb);
  const errEl=document.getElementById(`kerr-${catId}-${ri}-${gi}`);
  if(errEl){errEl.textContent=err||'';errEl.style.display=err?'block':'none';}
  if(!err){updateKOForCat(cat);save();if(document.getElementById('page-bracket').classList.contains('on'))renderBracket();}
}

// ============ SCHEDULE PAGE ============
function filterSchedule(){
  const inp=document.getElementById('sched-search');
  const query=(inp?inp.value:'').trim().toLowerCase();
  if(!query){schedFilter='';renderScheduleContent();return;}
  let found=null;
  outer:for(const cat of getActiveCats()){
    for(const grp of cat.groups){
      for(const t of grp.teams){
        if(t.toLowerCase().includes(query)){found=t;break outer;}
      }
    }
  }
  schedFilter=found||'';
  renderScheduleContent();
}
function filterTeams(){ filterSchedule(); }

function renderStats(){
  const el=document.getElementById('sbar');
  if(!el)return;
  let totalPool=0,donePool=0,totalKO=0;
  let lastTime='08:00',lastDur=30;
  getActiveCats().forEach(cat=>{
    totalPool+=cat.sched.length;
    donePool+=cat.sched.filter(g=>isValidScore(parseInt(g.sa),parseInt(g.sb))).length;
    totalKO+=cat.ko.reduce((s,r)=>s+r.length,0);
    const src=cat.ko.length?cat.ko[cat.ko.length-1]:null;
    const last=src?src[0]:(cat.sched.length?cat.sched[cat.sched.length-1]:null);
    if(last&&t2m(last.time||'00:00')>t2m(lastTime)){lastTime=last.time;lastDur=cat.cfg.gameDur;}
  });
  if(!totalPool){el.innerHTML='';return;}
  const end=addM(lastTime,lastDur);
  el.innerHTML=`
    <div class="sc"><div class="sl">Pool Games</div><div class="sv">${donePool}/${totalPool}</div></div>
    <div class="sc"><div class="sl">KO Games</div><div class="sv">${totalKO}</div></div>
    <div class="sc"><div class="sl">Est. End</div><div class="sv a">${end}</div></div>`;
}

function renderCourtFilter(){
  const el=document.getElementById('court-filter');
  if(!el)return;
  const courts=new Set();
  getActiveCats().forEach(cat=>{
    const off=cat.cfg.courtOffset||0;
    for(let i=1;i<=(cat.cfg.courts||2);i++)courts.add(i+off);
  });
  const sorted=[...courts].sort((a,b)=>a-b);
  el.innerHTML=`<button class="cf-btn cf-all${activeCourt==='all'?' on':''}" onclick="setCourt('all')">All Courts</button>`
    +sorted.map(c=>`<button class="cf-btn cf-${c}${activeCourt===c?' on':''}" onclick="setCourt(${c})">Court ${c}</button>`).join('');
}
function setCourt(c){activeCourt=c;renderCourtFilter();renderScheduleContent();}

function buildGameRow(cat,g,idx,isKO){
  const done=isValidScore(parseInt(g.sa),parseInt(g.sb));
  const pc=PILLS[(g.court-1)%4];
  const err=scoreError(g.sa,g.sb);
  const wrap=document.createElement('div');
  const row=document.createElement('div');
  row.className='gc'+(done?' done':'');
  const catId=cat.id;
  if(isKO){
    row.innerHTML=`
      <span class="pill ${pc}">Court ${g.court}</span>
      <span class="gt">${g.a}</span><span class="gvs">vs</span><span class="gt r">${g.b}</span>
      <span class="sw">${admin
        ?`<input class="si" type="number" min="0" placeholder="—" value="${g.sa}" onchange="setKS('${catId}',${g.ri},${g.gi},'sa',this.value)"/>
           <span class="ssep">:</span>
           <input class="si" type="number" min="0" placeholder="—" value="${g.sb}" onchange="setKS('${catId}',${g.ri},${g.gi},'sb',this.value)"/>`
        :`<span class="ssep">${done?`${g.sa} : ${g.sb}`:'— : —'}</span>`
      }</span>`;
    const errD=document.createElement('div');
    errD.id=`kerr-${catId}-${g.ri}-${g.gi}`;errD.className='score-err';
    errD.style.display=err?'block':'none';errD.textContent=err||'';
    wrap.appendChild(row);wrap.appendChild(errD);
  } else {
    row.innerHTML=`
      <span class="pill ${pc}">Court ${g.court}</span>
      <span class="gt">${g.a}<span class="gtag">${g.gn}</span></span><span class="gvs">vs</span><span class="gt r">${g.b}</span>
      <span class="sw">${admin
        ?`<input class="si" type="number" min="0" max="99" placeholder="—" value="${g.sa}" onchange="setGS('${catId}',${idx},'sa',this.value)"/>
           <span class="ssep">:</span>
           <input class="si" type="number" min="0" max="99" placeholder="—" value="${g.sb}" onchange="setGS('${catId}',${idx},'sb',this.value)"/>`
        :`<span class="ssep">${done?`${g.sa} : ${g.sb}`:'— : —'}</span>`
      }</span>`;
    const errD=document.createElement('div');
    errD.id=`gerr-${catId}-${idx}`;errD.className='score-err';
    errD.style.display=err?'block':'none';errD.textContent=err||'';
    wrap.appendChild(row);wrap.appendChild(errD);
  }
  return wrap;
}

function renderSchedulePage(){ renderStats(); renderCourtFilter(); renderScheduleContent(); }

function renderScheduleContent(){
  const el=document.getElementById('schedule-content');
  if(!el)return;
  const cats=getActiveCats();
  const hasAny=cats.some(c=>c.sched.length>0);
  if(!hasAny){
    el.innerHTML=`<div class="empty"><h3>No schedule yet</h3><p>Go to Couples and click Draw &amp; Create Tournament</p></div>`;
    return;
  }
  el.innerHTML='';

  // Unified view (all cats, no search)
  if(activeCatId==='all'&&!schedFilter){
    const allPool=[];
    cats.forEach(cat=>{
      cat.sched.filter(g=>activeCourt==='all'||g.court===activeCourt)
        .forEach(g=>allPool.push({...g,_cat:cat,_idx:cat.sched.indexOf(g)}));
    });
    if(allPool.length){
      const sec=document.createElement('div');
      sec.innerHTML='<div class="sec-title">Pool Stage</div>';
      const byTime={};
      allPool.forEach(g=>{if(!byTime[g.time])byTime[g.time]=[];byTime[g.time].push(g);});
      Object.keys(byTime).sort((a,b)=>t2m(a)-t2m(b)).forEach(time=>{
        const block=document.createElement('div');block.className='tblock';
        block.innerHTML=`<div class="thdr"><span class="tlbl">${time}</span><div class="tline"></div></div>`;
        byTime[time].forEach(g=>block.appendChild(buildGameRow(g._cat,g,g._idx,false)));
        sec.appendChild(block);
      });
      el.appendChild(sec);
    }
    const allKO=[];
    cats.forEach(cat=>{
      cat.ko.flatMap((r,ri)=>r.map((g,gi)=>({...g,ri,gi,_cat:cat})))
        .filter(g=>activeCourt==='all'||g.court===activeCourt)
        .forEach(g=>allKO.push(g));
    });
    if(allKO.length){
      const sec=document.createElement('div');
      sec.innerHTML='<div class="sec-title" style="margin-top:8px">Knockout Stage</div>';
      const byTime={};
      allKO.forEach(g=>{if(!byTime[g.time])byTime[g.time]=[];byTime[g.time].push(g);});
      Object.keys(byTime).sort((a,b)=>t2m(a)-t2m(b)).forEach(time=>{
        const rn=getKORoundName(allKO.find(g=>g.time===time)._cat,allKO.find(g=>g.time===time).ri);
        const block=document.createElement('div');block.className='tblock';
        block.innerHTML=`<div class="thdr"><span class="tlbl">${time}</span><div class="tline"></div><span class="rtag">${rn}</span></div>`;
        byTime[time].forEach(g=>block.appendChild(buildGameRow(g._cat,g,-1,true)));
        sec.appendChild(block);
      });
      el.appendChild(sec);
    }
    return;
  }

  // Per-category view
  cats.forEach(cat=>{
    if(!cat.sched.length&&!cat.ko.length)return;
    const divSec=document.createElement('div');
    const poolGames=cat.sched.filter(g=>
      (activeCourt==='all'||g.court===activeCourt)&&
      (!schedFilter||g.a===schedFilter||g.b===schedFilter)
    );
    if(poolGames.length){
      const sec=document.createElement('div');
      sec.innerHTML='<div class="sec-title">Pool Stage</div>';
      const bySlot={};
      poolGames.forEach(g=>{if(!bySlot[g.si])bySlot[g.si]=[];bySlot[g.si].push(g);});
      Object.keys(bySlot).sort((a,b)=>a-b).forEach(si=>{
        const games=bySlot[si];
        const block=document.createElement('div');block.className='tblock';
        block.innerHTML=`<div class="thdr"><span class="tlbl">${games[0].time}</span><div class="tline"></div></div>`;
        games.forEach(g=>block.appendChild(buildGameRow(cat,g,cat.sched.indexOf(g),false)));
        sec.appendChild(block);
      });
      divSec.appendChild(sec);
    }
    if(cat.ko.length){
      const koGames=cat.ko.flatMap((r,ri)=>r.map((g,gi)=>({...g,ri,gi})))
        .filter(g=>(activeCourt==='all'||g.court===activeCourt)&&(!schedFilter||g.a===schedFilter||g.b===schedFilter));
      if(koGames.length){
        const sec=document.createElement('div');
        sec.innerHTML='<div class="sec-title" style="margin-top:8px">Knockout Stage</div>';
        const byRound={};
        koGames.forEach(g=>{if(!byRound[g.ri])byRound[g.ri]=[];byRound[g.ri].push(g);});
        Object.keys(byRound).sort((a,b)=>a-b).forEach(ri=>{
          const games=byRound[ri];
          const rn=getKORoundName(cat,parseInt(ri));
          const block=document.createElement('div');block.className='tblock';
          block.innerHTML=`<div class="thdr"><span class="tlbl">${games[0].time}</span><div class="tline"></div><span class="rtag">${rn}</span></div>`;
          games.forEach(g=>block.appendChild(buildGameRow(cat,g,-1,true)));
          sec.appendChild(block);
        });
        divSec.appendChild(sec);
      }
    }
    if(divSec.children.length)el.appendChild(divSec);
  });
}

// ============ KO UPDATE ============
function getKOWinner(game){
  if(!game)return null;
  const sa=parseInt(game.sa),sb=parseInt(game.sb);
  return isValidScore(sa,sb)?(sa>sb?game.a:game.b):null;
}
function resolvePoolSeed(cat,seed){
  const m=String(seed||'').match(/^([A-Z])(\d+)$/);
  if(!m)return{label:seed||'TBD',known:false};
  const gi=m[1].charCodeAt(0)-65,rank=parseInt(m[2]);
  if(gi<0||gi>=cat.groups.length)return{label:seed,known:false};
  const grp=cat.groups[gi];
  const total=(grp.teams.length*(grp.teams.length-1))/2;
  const done=cat.sched.filter(g=>g.gi===gi&&isValidScore(parseInt(g.sa),parseInt(g.sb))).length;
  if(done!==total)return{label:seed,known:false};
  const st=getStandings(cat,gi);
  if(!st[rank-1])return{label:seed,known:false};
  return{label:st[rank-1].name,known:true};
}
function updateKOForCat(cat){
  if(!cat.ko.length)return;
  const adv=cat.cfg.advPerGroup,ng=cat.groups.length;
  const koSeeds=[];
  for(let rank=1;rank<=adv;rank++) for(let g=0;g<ng;g++) koSeeds.push(`${String.fromCharCode(65+g)}${rank}`);
  const nKO=koSeeds.length;
  const paired=[];
  for(let i=0;i<Math.floor(nKO/2);i++) paired.push([koSeeds[i],koSeeds[nKO-1-i]]);
  if(cat.ko[0]){
    paired.forEach(([sA,sB],i)=>{
      if(!cat.ko[0][i])return;
      const rA=resolvePoolSeed(cat,sA),rB=resolvePoolSeed(cat,sB);
      cat.ko[0][i].a=rA.known?rA.label:sA;
      cat.ko[0][i].b=rB.known?rB.label:sB;
      cat.ko[0][i].seedA=sA;cat.ko[0][i].seedB=sB;
    });
  }
  for(let ri=1;ri<cat.ko.length;ri++){
    cat.ko[ri].forEach((g,gi)=>{
      const wa=getKOWinner(cat.ko[ri-1][gi*2]),wb=getKOWinner(cat.ko[ri-1][gi*2+1]);
      const rndName=getKORoundName(cat,ri-1);
      g.a=wa||`Winner of ${rndName} ${gi*2+1}`;
      g.b=wb||`Winner of ${rndName} ${gi*2+2}`;
    });
  }
}
function updateKO(){ getActiveCats().forEach(cat=>updateKOForCat(cat)); }

// ============ BRACKET ============
const HG=90,GAP=12;
function renderBracketForCat(cat,container){
  if(activeCatId==='all'){
    const hdr=document.createElement('div');
    hdr.className='div-section-header';hdr.textContent=cat.name.toUpperCase();
    container.appendChild(hdr);
  }
  const done=cat.sched.filter(g=>isValidScore(parseInt(g.sa),parseInt(g.sb))).length;
  const total=cat.sched.length;
  const info=document.createElement('div');
  info.className='binfo';
  info.innerHTML=!total?'Generate the schedule first to see the knockout bracket.'
    :`Pool stage: <span>${done}/${total} games played</span> — bracket updates live as scores are entered`;
  container.appendChild(info);
  if(!cat.ko.length)return;
  const adv=cat.cfg.advPerGroup||0,ng=cat.groups.length;
  const koSeeds=[];
  for(let rank=1;rank<=adv;rank++) for(let g=0;g<ng;g++) koSeeds.push(`${String.fromCharCode(65+g)}${rank}`);
  const nKO=koSeeds.length;
  const seedPairs=[];
  for(let i=0;i<Math.floor(nKO/2);i++) seedPairs.push([koSeeds[i],koSeeds[nKO-1-i]]);
  const scroll=document.createElement('div');scroll.className='bscroll';
  const tree=document.createElement('div');tree.className='btree';
  scroll.appendChild(tree);
  cat.ko.forEach((round,ri)=>{
    const col=document.createElement('div');col.className='bround';
    col.innerHTML=`<div class="brnd-title">${getKORoundName(cat,ri)}</div>`;
    const matchesEl=document.createElement('div');matchesEl.className='brnd-matches';
    const colPadTop=ri===0?0:((Math.pow(2,ri)-1)*HG/2);
    const matchGap=(Math.pow(2,ri)-1)*HG+GAP;
    matchesEl.style.paddingTop=colPadTop+'px';
    round.forEach((g,gi)=>{
      const wrap=document.createElement('div');wrap.className='bmatch-wrap';
      if(gi>0)wrap.style.marginTop=matchGap+'px';
      const sa=parseInt(g.sa),sb=parseInt(g.sb);
      const hs=isValidScore(sa,sb);
      const wa=hs&&sa>sb,wb=hs&&sb>sa;
      let labelA,labelB,codeA='',codeB='',knownA=false,knownB=false;
      if(ri===0){
        const pair=gi<seedPairs.length?seedPairs[gi]:[g.seedA||'TBD',g.seedB||'TBD'];
        const seedA=resolvePoolSeed(cat,pair[0]),seedB=resolvePoolSeed(cat,pair[1]);
        labelA=seedA.known?seedA.label:pair[0];labelB=seedB.known?seedB.label:pair[1];
        codeA=seedA.known?pair[0]:'';codeB=seedB.known?pair[1]:'';
        knownA=seedA.known;knownB=seedB.known;
      } else {
        const srcRound=getKORoundName(cat,ri-1);
        labelA=g.a&&!g.a.startsWith('Winner of')?g.a:`Winner of ${srcRound} ${gi*2+1}`;
        labelB=g.b&&!g.b.startsWith('Winner of')?g.b:`Winner of ${srcRound} ${gi*2+2}`;
        knownA=!!(g.a&&!g.a.startsWith('Winner of'));
        knownB=!!(g.b&&!g.b.startsWith('Winner of'));
      }
      const box=document.createElement('div');box.className='bmatch-box';
      box.innerHTML=`<div class="bmatch">
        <div class="bteam ${wa?'win':''} ${knownA?'':'tbd'}">
          <span class="bname">${labelA}</span>
          ${codeA?`<span class="bsc seed-tag">${codeA}</span>`:''}
          ${hs?`<span class="bsc">${g.sa}</span>`:''}
        </div>
        <div class="bteam ${wb?'win':''} ${knownB?'':'tbd'}">
          <span class="bname">${labelB}</span>
          ${codeB?`<span class="bsc seed-tag">${codeB}</span>`:''}
          ${hs?`<span class="bsc">${g.sb}</span>`:''}
        </div>
      </div>`;
      wrap.appendChild(box);matchesEl.appendChild(wrap);
    });
    col.appendChild(matchesEl);tree.appendChild(col);
  });
  container.appendChild(scroll);
  const fin=cat.ko[cat.ko.length-1][0];
  if(fin){
    const fsa=parseInt(fin.sa),fsb=parseInt(fin.sb);
    if(isValidScore(fsa,fsb)){
      const w=fsa>fsb?fin.a:fin.b;
      const champEl=document.createElement('div');
      champEl.innerHTML=`<div class="champ-wrap"><div class="ci">★ CHAMPION</div><div class="champ-name">${w}</div></div>`;
      container.appendChild(champEl);
    }
  }
}
function renderBracket(){
  const c=document.getElementById('bracket-container');
  if(!c)return;
  c.innerHTML='';
  getActiveCats().forEach(cat=>renderBracketForCat(cat,c));
}

// ============ REGISTRATIONS ============
async function loadRegistrations(){
  if(!admin)return;
  try{
    const snap=await getDocs(collection(db,'open_tournaments',TID,'registrations'));
    registrations=[];
    snap.forEach(d=>registrations.push({id:d.id,...d.data()}));
    registrations.sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0));
    renderRegistrations();
  }catch(e){console.error(e);}
}

async function setRegPaid(regId,paid){
  if(!admin)return;
  await updateDoc(doc(db,'open_tournaments',TID,'registrations',regId),{paid});
  const r=registrations.find(r=>r.id===regId);
  if(r)r.paid=paid;
  renderRegistrations();
}

async function approveReg(regId){
  if(!admin)return;
  await updateDoc(doc(db,'open_tournaments',TID,'registrations',regId),{status:'approved'});
  const r=registrations.find(r=>r.id===regId);
  if(r){
    r.status='approved';
    // Add to category roster
    const cat=S.categories.find(c=>c.id===r.categoryId);
    if(cat){
      const name=r.player2?`${r.player1} / ${r.player2}`:r.player1;
      if(!cat.roster.includes(name))cat.roster.push(name);
      save();
    }
  }
  renderRegistrations();
}

async function rejectReg(regId){
  if(!admin)return;
  await updateDoc(doc(db,'open_tournaments',TID,'registrations',regId),{status:'rejected'});
  const r=registrations.find(r=>r.id===regId);
  if(r)r.status='rejected';
  renderRegistrations();
}

async function unapproveReg(regId){
  if(!admin)return;
  await updateDoc(doc(db,'open_tournaments',TID,'registrations',regId),{status:'pending'});
  const r=registrations.find(r=>r.id===regId);
  if(r)r.status='pending';
  renderRegistrations();
}

function setRegFilter(f){regFilter=f;renderRegistrations();}

function renderRegistrations(){
  const container=document.getElementById('registrations-content');
  if(!container)return;

  if(!admin){container.innerHTML='';return;}

  const regLink=`${location.origin}${location.pathname.replace('index.html','')}register.html?t=${TID}`;
  const pending=registrations.filter(r=>r.status==='pending').length;
  const approved=registrations.filter(r=>r.status==='approved').length;
  const total=registrations.length;

  const filtered=registrations.filter(r=>{
    if(regFilter==='pending')return r.status==='pending';
    if(regFilter==='approved')return r.status==='approved';
    if(regFilter==='rejected')return r.status==='rejected';
    return true;
  });

  container.innerHTML='';

  // Payment link setter
  const plRow=document.createElement('div');
  plRow.className='payment-link-row';
  plRow.innerHTML=`
    <label style="font-size:12px;font-weight:600;color:var(--text2);white-space:nowrap;text-transform:uppercase;letter-spacing:.08em">Payment Link</label>
    <input type="url" id="payment-link-inp" placeholder="https://bit.ly/pay-link" value="${S.meta.paymentLink||''}"/>
    <button onclick="savePaymentLink()">Save</button>`;
  container.appendChild(plRow);

  // Registration link
  const linkRow=document.createElement('div');
  linkRow.className='reg-link-wrap';
  linkRow.innerHTML=`
    <div style="font-size:12px;font-weight:600;color:var(--text2);text-transform:uppercase;letter-spacing:.08em;white-space:nowrap">Reg. Link</div>
    <div class="reg-link-url">${regLink}</div>
    <button class="copy-btn" onclick="navigator.clipboard.writeText('${regLink}').then(()=>{this.textContent='Copied!';setTimeout(()=>this.textContent='Copy',1500)})">Copy</button>
    <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;white-space:nowrap">
      <input type="checkbox" id="reg-open-chk" ${S.meta.regOpen?'checked':''} onchange="toggleRegOpen(this.checked)"/>
      Registration open
    </label>`;
  container.appendChild(linkRow);

  // Stats
  const stats=document.createElement('div');
  stats.className='reg-stats';
  stats.innerHTML=`
    <div class="reg-stat"><div class="reg-stat-label">Total</div><div class="reg-stat-val">${total}</div></div>
    <div class="reg-stat"><div class="reg-stat-label">Pending</div><div class="reg-stat-val amber">${pending}</div></div>
    <div class="reg-stat"><div class="reg-stat-label">Approved</div><div class="reg-stat-val green">${approved}</div></div>`;
  container.appendChild(stats);

  // Filter
  const filterEl=document.createElement('div');
  filterEl.className='reg-filter';
  ['all','pending','approved','rejected'].forEach(f=>{
    filterEl.innerHTML+=`<button class="rf-btn${regFilter===f?' on':''}" onclick="setRegFilter('${f}')">${f.charAt(0).toUpperCase()+f.slice(1)}</button>`;
  });
  container.appendChild(filterEl);

  // List
  if(filtered.length===0){
    const empty=document.createElement('div');
    empty.className='empty';
    empty.innerHTML=`<h3>No registrations yet</h3><p>Share the registration link above</p>`;
    container.appendChild(empty);
    return;
  }

  const list=document.createElement('div');
  list.className='reg-list';
  filtered.forEach(r=>{
    const card=document.createElement('div');
    card.className=`reg-card ${r.status||'pending'}`;
    const timeStr=r.createdAt?new Date(r.createdAt.seconds*1000).toLocaleDateString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
    const actionBtns=r.status==='approved'
      ?`<button class="reg-unapprove-btn" onclick="unapproveReg('${r.id}')">Undo</button>`
      :r.status==='rejected'
        ?`<button class="reg-approve-btn" onclick="approveReg('${r.id}')">Approve</button>`
        :`<button class="reg-approve-btn" onclick="approveReg('${r.id}')">Approve</button>
           <button class="reg-reject-btn"  onclick="rejectReg('${r.id}')">Reject</button>`;
    card.innerHTML=`
      <div class="reg-names">
        <div class="reg-p1">${r.player1||'—'}</div>
        <div class="reg-p2">${r.player2||''}</div>
      </div>
      <div class="reg-meta">
        <div class="reg-email">${r.email||''}</div>
        <div class="reg-phone">${r.phone||''}</div>
      </div>
      <span class="reg-cat-badge">${r.categoryName||r.categoryId||'?'}</span>
      <div class="reg-status">
        <button class="reg-paid-toggle ${r.paid?'paid':''}" onclick="setRegPaid('${r.id}',${!r.paid})">${r.paid?'✓ Paid':'Mark paid'}</button>
        <div class="reg-actions">${actionBtns}</div>
        <div class="reg-time">${timeStr}</div>
      </div>`;
    list.appendChild(card);
  });
  container.appendChild(list);
}

function savePaymentLink(){
  if(!admin)return;
  const val=document.getElementById('payment-link-inp')?.value.trim()||'';
  S.meta.paymentLink=val;
  save();
}
function toggleRegOpen(open){
  if(!admin)return;
  S.meta.regOpen=open;
  save();
}

// ============ COUPLES PAGE ============
function renderCouplesPage(){
  const container=document.getElementById('couples-container');
  if(!container)return;
  container.innerHTML='';
  const cats=getActiveCats();
  if(cats.length===0){
    container.innerHTML=`<div class="empty"><h3>No categories yet</h3><p>Add categories in Settings first.</p></div>`;
    return;
  }
  cats.forEach(cat=>{
    if(activeCatId==='all'){
      const hdr=document.createElement('div');
      hdr.className='div-section-header';hdr.textContent=cat.name.toUpperCase();
      container.appendChild(hdr);
    }
    const sub=document.createElement('div');
    sub.className='couples-subgrid';
    sub.appendChild(makeCouplesCard(cat));
    container.appendChild(sub);
  });
}

function makeCouplesCard(cat){
  const roster=cat.roster||[];
  const nc=cat.cfg.numCouples||roster.length||8;
  const countClass=roster.length===nc?'count-ok':roster.length>nc?'count-over':'';
  const itemsHTML=roster.map((name,i)=>`
    <div class="team-item">
      <span class="team-rank">${i+1}</span>
      <span class="team-name-display">${name}</span>
      ${admin?`<button class="gedit-btn" onclick="openEditRoster('${cat.id}',${i})">Edit</button>
      <button class="team-del" onclick="deleteFromRoster('${cat.id}',${i})">&#215;</button>`:''}
    </div>`).join('');
  const addRow=admin?`<div class="add-team-row">
    <input class="add-team-input" id="new-couple-${cat.id}" placeholder="Add couple…"
      onkeydown="if(event.key==='Enter')addToRoster('${cat.id}')"/>
    <button class="add-team-btn" onclick="addToRoster('${cat.id}')">+ Add couple</button>
  </div>`:'';
  const drawArea=admin?`<div class="draw-btn-wrap">
    <button class="draw-btn" onclick="drawAndCreate('${cat.id}')">🎲 Draw &amp; Create Tournament</button>
  </div>`:'';
  const card=document.createElement('div');
  card.className='scard';
  card.innerHTML=`
    <div class="scard-head">
      <span class="scard-name">${cat.name.toUpperCase()}</span>
      <span class="couple-count ${countClass}" style="margin-left:auto">${roster.length} couples</span>
    </div>
    <div class="team-list">${itemsHTML}</div>
    ${addRow}${drawArea}`;
  return card;
}

function openEditRoster(catId,idx){
  if(!admin)return;
  editTarget={catId,rosterIdx:idx};
  const cat=getCat(catId);
  const name=cat.roster[idx];
  const parts=name.split('/').map(s=>s.trim());
  document.getElementById('edit-p1').value=parts[0]||'';
  document.getElementById('edit-p2').value=parts[1]||'';
  document.getElementById('edit-modal-title').textContent='Edit Couple';
  document.getElementById('edit-modal').classList.remove('h');
  document.getElementById('edit-p1').focus();
}
function addToRoster(catId){
  if(!admin)return;
  const inp=document.getElementById(`new-couple-${catId}`);
  if(!inp)return;
  const name=inp.value.trim();if(!name)return;
  const cat=getCat(catId);
  cat.roster.push(name);
  inp.value='';
  save();renderCouplesPage();
}
function deleteFromRoster(catId,idx){
  if(!admin)return;
  const cat=getCat(catId);
  cat.roster.splice(idx,1);
  save();renderCouplesPage();
}
function shuffle(arr){
  const a=[...arr];
  for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
  return a;
}
function drawAndCreate(catId){
  if(!admin)return;
  const cat=getCat(catId);
  if(cat.sched.length&&!confirm(`Clear current schedule for "${cat.name}" and draw new groups?`))return;
  const cfg=cat.cfg;
  const ng=cfg.numGroups||2;
  const nc=cfg.numCouples||cat.roster.length;
  let pool=shuffle(cat.roster);
  while(pool.length<nc)pool.push('TBD / TBD');
  pool=pool.slice(0,nc);
  const sizes=distributeGroups(nc,ng);
  cat.groups=[];
  let idx=0;
  for(let g=0;g<ng;g++){
    cat.groups.push({name:String.fromCharCode(65+g),teams:pool.slice(idx,idx+sizes[g])});
    idx+=sizes[g];
  }
  cat.sched=[];cat.ko=[];
  generateScheduleForCat(cat);
  save();renderAll();goPage('standings');
}

// ============ SETTINGS ============
const SETT_LIMITS={courts:[1,8],numGroups:[2,16],advPerGroup:[1,8],gameDur:[10,120],breakDur:[0,60],numCouples:[4,64]};

function adjSetting(catId,key,delta){
  if(!admin)return;
  const cat=getCat(catId);
  const[mn,mx]=SETT_LIMITS[key];
  cat.cfg[key]=Math.min(mx,Math.max(mn,(cat.cfg[key]||mn)+delta));
  save();renderSettings();
}
function updateTimeSetting(catId,key,val){
  if(!admin)return;
  const cat=getCat(catId);
  cat.cfg[key]=val;save();renderSettings();
}
function updateCatName(catId,val){
  if(!admin)return;
  const cat=getCat(catId);
  cat.name=val;save();renderCatFilter();
}
function deleteCat(catId){
  if(!admin)return;
  if(!confirm('Delete this category and all its data?'))return;
  S.categories=S.categories.filter(c=>c.id!==catId);
  if(activeCatId===catId)activeCatId='all';
  save();renderAll();
}
function openCatModal(){
  if(!admin)return;
  document.getElementById('cat-name-inp').value='';
  document.getElementById('cat-modal').classList.remove('h');
  document.getElementById('cat-name-inp').focus();
}
function closeCatModal(){ document.getElementById('cat-modal').classList.add('h'); }
function saveNewCat(){
  if(!admin)return;
  const name=document.getElementById('cat-name-inp').value.trim();
  if(!name)return;
  const offset=S.categories.length*2; // auto court offset
  S.categories.push({id:uid(),name,cfg:{...DEF_CFG,courtOffset:offset},roster:[],groups:[],sched:[],ko:[]});
  closeCatModal();save();renderAll();
}

function renderSettingsForCat(cat){
  const cfg=cat.cfg;
  const ng=cfg.numGroups||2,nc=cfg.numCouples||8;
  const sizes=distributeGroups(nc,ng);
  const totalGG=sizes.reduce((s,sz)=>s+(sz*(sz-1))/2,0);
  const koTeams=ng*(cfg.advPerGroup||0);
  let bSize=1;while(bSize<koTeams)bSize*=2;
  const koGames=bSize>1?bSize-1:0;
  const slot=cfg.gameDur+cfg.breakDur;
  const poolSlots=Math.ceil(totalGG/(cfg.courts||2));
  const koSlots=Math.ceil(koGames/(cfg.courts||2));
  const [sh,sm]=cfg.startTime.split(':').map(Number);
  const endMins=sh*60+sm+(poolSlots+koSlots)*slot;
  const endH=String(Math.floor(endMins/60)%24).padStart(2,'0');
  const endM=String(endMins%60).padStart(2,'0');
  return`
    <div class="sett-grid">
      <div class="sett-card">
        <div class="sett-card-title">Category</div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Name</span><span class="sett-desc">Display name shown to participants</span></div>
          <div class="sett-ctrl"><input class="text-inp" style="width:160px" value="${cat.name}" oninput="updateCatName('${cat.id}',this.value)"/></div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Court offset</span><span class="sett-desc">First court number for this category</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','courtOffset',-1)">−</button>
            <span class="num-val">${cfg.courtOffset||0}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','courtOffset',1)">+</button>
          </div>
        </div>
      </div>
      <div class="sett-card">
        <div class="sett-card-title">Format</div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Couples</span><span class="sett-desc">Total couples in draw</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','numCouples',-1)">−</button>
            <span class="num-val">${cfg.numCouples||8}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','numCouples',1)">+</button>
          </div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Groups</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','numGroups',-1)">−</button>
            <span class="num-val">${cfg.numGroups}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','numGroups',1)">+</button>
          </div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Advance per group</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','advPerGroup',-1)">−</button>
            <span class="num-val">${cfg.advPerGroup}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','advPerGroup',1)">+</button>
          </div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Courts</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','courts',-1)">−</button>
            <span class="num-val">${cfg.courts}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','courts',1)">+</button>
          </div>
        </div>
      </div>
      <div class="sett-card">
        <div class="sett-card-title">Time</div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Start time</span></div>
          <div class="sett-ctrl"><input type="time" class="time-inp" value="${cfg.startTime}" onchange="updateTimeSetting('${cat.id}','startTime',this.value)"/></div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Game duration (min)</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','gameDur',-5)">−</button>
            <span class="num-val">${cfg.gameDur}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','gameDur',5)">+</button>
          </div>
        </div>
        <div class="sett-row">
          <div class="sett-label"><span class="sett-name">Break (min)</span></div>
          <div class="sett-ctrl">
            <button class="num-btn" onclick="adjSetting('${cat.id}','breakDur',-5)">−</button>
            <span class="num-val">${cfg.breakDur}</span>
            <button class="num-btn" onclick="adjSetting('${cat.id}','breakDur',5)">+</button>
          </div>
        </div>
      </div>
    </div>
    <div class="sett-preview">
      <div class="sett-preview-grid">
        <div class="prev-item"><div class="prev-label">Groups</div><div class="prev-val">${ng}</div></div>
        <div class="prev-item"><div class="prev-label">Pool games</div><div class="prev-val">${totalGG}</div></div>
        <div class="prev-item"><div class="prev-label">KO games</div><div class="prev-val">${koGames}</div></div>
        <div class="prev-item accent"><div class="prev-label">Est. end</div><div class="prev-val">${endH}:${endM}</div></div>
      </div>
    </div>
    <div class="sett-danger">
      <div class="sett-card-title" style="color:var(--red)">Danger Zone</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
        <button class="danger-btn" onclick="resetCat('${cat.id}')">Reset scores</button>
        <button class="danger-btn" onclick="deleteCat('${cat.id}')">Delete category</button>
      </div>
    </div>`;
}

function renderSettings(){
  const container=document.getElementById('settings-container');
  if(!container)return;
  container.innerHTML='';

  // Tournament title
  const titleCard=document.createElement('div');
  titleCard.className='sett-card';
  titleCard.style.marginBottom='20px';
  titleCard.innerHTML=`
    <div class="sett-card-title">Tournament</div>
    <div class="sett-row">
      <div class="sett-label"><span class="sett-name">Title</span></div>
      <div class="sett-ctrl"><input class="text-inp" style="width:220px" value="${S.meta.title||''}" oninput="updateMetaTitle(this.value)"/></div>
    </div>
    <div class="sett-row">
      <div class="sett-label"><span class="sett-name">Date</span></div>
      <div class="sett-ctrl"><input type="date" class="time-inp" style="width:160px" value="${S.meta.date||''}" onchange="updateMetaDate(this.value)"/></div>
    </div>`;
  container.appendChild(titleCard);

  // Categories section header
  const catHdr=document.createElement('div');
  catHdr.style.cssText='display:flex;align-items:center;justify-content:space-between;margin-bottom:14px';
  catHdr.innerHTML=`
    <div style="font-family:\'Barlow Condensed\',sans-serif;font-weight:800;font-size:18px;color:var(--text);text-transform:uppercase;letter-spacing:1px">Categories</div>
    <button class="add-cat-btn" style="width:auto;padding:8px 20px" onclick="openCatModal()">+ Add Category</button>`;
  container.appendChild(catHdr);

  if(S.categories.length===0){
    const empty=document.createElement('div');
    empty.className='empty';
    empty.innerHTML=`<h3>No categories yet</h3><p>Add a category to get started (e.g. "Open Women", "Mixed", "Masters")</p>`;
    container.appendChild(empty);
    return;
  }

  S.categories.forEach(cat=>{
    const hdr=document.createElement('div');
    hdr.className='div-section-header';
    hdr.textContent=cat.name.toUpperCase();
    container.appendChild(hdr);
    const sec=document.createElement('div');
    sec.innerHTML=renderSettingsForCat(cat);
    container.appendChild(sec);
  });
}

function updateMetaTitle(v){if(!admin)return;S.meta.title=v;save();renderAll();}
function updateMetaDate(v){if(!admin)return;S.meta.date=v;save();}

function resetCat(catId){
  if(!admin)return;
  if(!confirm('Reset all scores for this category?'))return;
  const cat=getCat(catId);
  cat.sched.forEach(g=>{g.sa='';g.sb='';});
  cat.ko.forEach(r=>r.forEach(g=>{g.sa='';g.sb='';}));
  generateScheduleForCat(cat);
  save();rerender();
}

// ============ WINDOW EXPORTS ============
Object.assign(window,{
  adminClick,tryLogin,closeLogin,goPage,setcat,
  openEdit,closeEdit,saveEdit,addTeam,deleteTeam,
  openEditRoster,addToRoster,deleteFromRoster,drawAndCreate,
  filterTeams,filterSchedule,setCourt,
  setGS,setKS,
  adjSetting,updateTimeSetting,updateCatName,
  openCatModal,closeCatModal,saveNewCat,deleteCat,resetCat,
  updateMetaTitle,updateMetaDate,
  savePaymentLink,toggleRegOpen,
  setRegPaid,approveReg,rejectReg,unapproveReg,setRegFilter
});

// ============ BOOT ============
window.addEventListener('load',async()=>{
  load();
  refreshA();
  renderAll();
  await initCloud();
  renderAll();
  if(admin)loadRegistrations();
});
