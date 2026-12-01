'use strict';
const $ = id => document.getElementById(id);
let lastAt=0;
const history=[];
function log(message, at=Date.now()){
 $('logPreview').hidden=true;
 const list=$('log');
 list.hidden=false;
 const item=document.createElement('li');
 item.dataset.at=at;
 item.textContent=new Date(at).toLocaleTimeString()+'  '+message;
 const older=Array.from(list.children).find(entry=>Number(entry.dataset.at)<=at);
 list.insertBefore(item,older || null);
 while(list.children.length>30)list.lastChild.remove();
}
let loggedFirstSample=false;
let eventSession=null, lastEventId=0;
function readAutomaticEvents(status){
 if(eventSession!==status.eventSession){eventSession=status.eventSession;lastEventId=0;}
 for(const event of status.events || []){
  if(event.id<=lastEventId)continue;
  log(event.message,event.at);
  lastEventId=event.id;
 }
}
const lightButtons = [...$('lightButtons').querySelectorAll('button')];
let canControlLight=false, autoLightEnabled=false, sendingLight=false;
let state={}, busy=false, moving=false;
const cards=[];
let profiles=[], previewSelected=false, savingProfile=false, profileFeedback='';
const selector=$('profileSelect');
function timeLabel(minutes){
 return [Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':');
}
const localNow=new Date();
$('clockInput').value=timeLabel(localNow.getHours()*60+localNow.getMinutes());
let settingTime=false;
function renderClock(){
 const hours=profiles[Number(selector.value)]?.hours ?? 16;
 const start=720-hours*30, end=720+hours*30;
 const input=$('clockInput').value;
 const [h,m]=input.split(':').map(Number);
 const minute=h*60+m;
 const live=state.fresh && Date.now()-state.lastAt<5000;
 const clock=live ? state.sample?.clock : null;
 const status=clock==null?'Arduino clock unavailable':clock<0?'Set the clock after startup':'Arduino '+timeLabel(clock);
 $('clockWindow').textContent='Selected light window '+timeLabel(start)+'–'+timeLabel(end)+' · '+status+
  (input?' · Entered time is '+(minute>=start && minute<end?'inside':'outside')+' this window.':'');
 $('setClock').disabled=settingTime || clock==null || !input;
}
$('clockInput').oninput=()=>{ $('clockFeedback').textContent='';renderClock(); };
$('setClock').onclick=async()=>{
 const [h,m]=$('clockInput').value.split(':').map(Number);
 settingTime=true;renderClock();
 try{$('clockFeedback').textContent=await post('/api/clock/'+(h*60+m),'clock');}
 catch{$('clockFeedback').textContent='Could not confirm clock update.';}
 finally{settingTime=false;renderClock();}
};
function renderProfile(){
 const active=state.sample?.profile;
 const online=state.fresh && Date.now()-state.lastAt<5000;
 if(!previewSelected && profiles[active])selector.value=String(active);
 renderClock();
 const chosen=profiles[Number(selector.value)], current=profiles[active] || profiles[0];
 if(!chosen || !current)return;
 const windowLabel=chosen.minHours===chosen.maxHours ? chosen.hours+' h' : chosen.minHours+'–'+chosen.maxHours+' h (using '+chosen.hours+' h)';
 $('profilePreview').textContent=chosen.hours ? chosen.minT+'–'+chosen.maxT+' °C · '+chosen.minRH+'–'+chosen.maxRH+'% RH · Soil '+chosen.minSoil+'–'+chosen.soil+' ADC · Water above '+chosen.soil+' ADC · Daily light window '+windowLabel : 'Use individual pump rules and light controls.';
 $('tempTarget').textContent=current.hours?'Target range '+current.minT+'–'+current.maxT+' °C':'Individual control';
 $('humidityTarget').textContent=current.hours?'Target range '+current.minRH+'–'+current.maxRH+'% RH':'Individual control';
 $('applyProfile').disabled=!online || active==null || savingProfile;
 $('profileStatus').textContent=profileFeedback || (online && active!=null?'Active: '+current.name+'. ':'Preview only. Connect Arduino with profile firmware to apply. ')+'Temperature and humidity are monitored. Soil thresholds are prototype settings.';
}
selector.onchange=()=>{previewSelected=true;profileFeedback='';renderProfile();};
$('applyProfile').onclick=async()=>{
 savingProfile=true;selector.disabled=true;renderProfile();
 try{profileFeedback=await post('/api/profile/'+selector.value,'profile');}
 catch{profileFeedback='Could not confirm profile.';}
 finally{savingProfile=false;selector.disabled=false;renderProfile();}
};
fetch('/api/profiles').then(r=>r.json()).then(data=>{
 profiles=data;profiles.slice(1).forEach((p,i)=>selector.add(new Option(p.name,String(i+1))));renderProfile();
}).catch(()=>{$('profileStatus').textContent='Unable to load plant profiles. Refresh to retry.';});
const savingRules=new Set();
function currentLight(){
 const light=state.sample?.light;
 return state.fresh && Date.now()-state.lastAt<5000 && Number.isInteger(light) && light>=0 && light<=1023 ? light : null;
}
for(const id of ['covered','uncovered']){
 $('capture'+id).onclick=()=>{
  const light=currentLight();if(light===null)return;
  $(id).value=light;$(id).dispatchEvent(new Event('input'));
 };
}
async function post(url, action) {
 const response=await fetch(url,{method:'POST',headers:{'X-Micro-Garden':action}});
 return (await response.json()).message;
}
async function moveSensor(i,pump) {
 if (!cards[i]?.draggable || moving) return;
 moving=true; render();
 try { $('moveFeedback').textContent=await post('/api/sensors/'+(i+1)+'/pump/'+pump,'move'); }
 catch { $('moveFeedback').textContent='Could not confirm the move.'; }
 finally { moving=false; render(); }
}
for(let i=0;i<4;i++){
 const card=document.createElement('div'); card.className='probe';
 card.innerHTML='<strong>Soil sensor A'+(i+1)+'</strong> · <span id="soil'+i+'">—</span> ADC<div class="muted" id="soilState'+i+'"></div><div class="bar"><i id="bar'+i+'"></i></div><button disabled></button>';
 card.addEventListener('dragstart',e=>e.dataTransfer.setData('text/plain',String(i)));
 card.querySelector('button').onclick=()=>moveSensor(i,3-Number(card.parentNode.parentNode.dataset.pump));
 cards.push(card);
}
for(const panel of document.querySelectorAll('.pump')){
 const n=Number(panel.dataset.pump);
 $('rule'+n).onchange=async e=>{
  const rule=e.target.value;
  savingRules.add(n);render();
  try{$('feedback'+n).textContent=await post('/api/pumps/'+n+'/rule/'+rule,'rule');}
  catch{$('feedback'+n).textContent='Could not confirm watering rule.';}
  finally{savingRules.delete(n);render();}
 };
 panel.ondragover=e=>{e.preventDefault();panel.classList.add('over');};
 panel.ondragleave=()=>panel.classList.remove('over');
 panel.ondrop=e=>{e.preventDefault();panel.classList.remove('over');const id=e.dataTransfer.getData('text/plain');if(/^[0-3]$/.test(id))moveSensor(Number(id),n);};
 for(const reset of [false,true]){
  const btn=$( (reset?'reset':'water')+n);
  btn.onclick=async()=>{
   if(btn.disabled)return;
   busy=true;render();
   try { const msg=await post('/api/water'+(n===2?'/2':'')+(reset?'/reset':''),reset?'reset-water-lock':'water');$('feedback'+n).textContent=msg;log(msg); }
   catch { $('feedback'+n).textContent='Could not confirm command.'; }
   finally {busy=false;state.fresh=false;render();}
  };
 }
}
function render(){
 renderProfile();
 const sample=state.sample, live=state.fresh && Date.now()-state.lastAt<5000;
 const soil=sample?.soil;
 $('soilAverage').textContent=live && soil?.length===4 && soil.every(Number.isFinite)
  ? (soil.reduce((sum, reading)=>sum+reading, 0)/4).toFixed(1) : '—';
 for(const id of ['covered','uncovered'])$('capture'+id).disabled=currentLight()===null;
 const mask=sample?.pump2Mask ?? 12;
 cards.forEach((card,i)=>{
  const n=1+((mask>>i)&1), group=$('probes'+n);
  if(card.parentNode!==group)group.append(card);
  card.draggable=!!live && sample?.pump2Mask!=null && !moving;
  const button=card.querySelector('button');button.disabled=!card.draggable;button.textContent='Move A'+(i+1)+' to pump '+(3-n);
 });
 for(const n of [1,2]){
  const z=n===1?sample:sample?.zone2;
  const rule=$('rule'+n);
  rule.disabled=!live || sample?.rules==null || savingRules.has(n);
  if(!savingRules.has(n))rule.value=(sample?.rules & (1<<(n-1)))?'all':'any';
  const cause=sample?.causes?.[n-1];
  const names=[0,1,2,3].filter(i=>cause & (1<<i)).map(i=>'A'+(i+1)).join(', ');
  let reason='Waiting for pump data.';
  if(live && sample?.rules!=null){
   if(z?.locked)reason='Locked after 3 cycles. Dry at lockout: '+names+'.';
   else if(cause===16)reason='Last cycle: manual watering for 2 seconds.';
   else if(names)reason='Last automatic cycle: '+names+' above threshold. Watered for 2 seconds.';
   else reason='No watering cycle since startup.';
   if(!(n===2?mask:15^mask))reason+=' No sensors assigned; automatic watering is idle.';
  }
  $('reason'+n).textContent=reason;
  const ready=live && z && !busy && !state.wateringPending && !z.pump && !z.settling;
  $('water'+n).disabled=!ready||z.locked;
  $('reset'+n).hidden=!z?.locked;$('reset'+n).disabled=!ready||!z.locked;
  const secs=Math.max(0,Math.ceil(((z?.waterRemainingMs||0)-Date.now()+state.lastAt)/1000));
  $('status'+n).textContent=!live||!z?'Waiting for Arduino':z.locked?'Watering locked':z.pump?'Watering · '+secs+' s':z.settling?'Settling · '+secs+' s':'Idle';
 }
}
function updateLightButtons() {
 for (const button of lightButtons) {
  button.disabled = !canControlLight || sendingLight || (button.dataset.mode === 'auto' && !autoLightEnabled);
 }
}

for (const button of lightButtons) {
 button.addEventListener('click', async () => {
  if (button.disabled) return;
  sendingLight = true;
  updateLightButtons();
  $('lightFeedback').textContent = 'Waiting for Arduino to confirm…';
  try {
   const response = await fetch('/api/light/' + button.dataset.mode, {
    method: 'POST',
    headers: {'X-Micro-Garden': 'light'}
   });
   const result = await response.json();
   $('lightFeedback').textContent = result.message;
   log(result.message);
  } catch {
   $('lightFeedback').textContent = 'Could not confirm the command. Check the displayed light mode.';
  } finally {
   sendingLight = false;
   updateLightButtons();
  }
 });
}

const warningStates = new Map();
let monitoredProfile;
function updateWarnings(){
 const output=$('warningDetails');
 const sample=state.sample;
 let message;
 let active=false;
 if(!state.fresh || !sample || Date.now()-state.lastAt>=5000){
  message='Waiting for live readings. Monitoring paused.';
 }else{
  if(monitoredProfile!==sample.profile){
   warningStates.clear();
   monitoredProfile=sample.profile;
  }
  const profile=profiles[sample.profile];
  if(!profile?.hours){
   message='Select and apply a plant group to monitor its temperature and humidity targets.';
  }else{
   const messages=[];
   for(const [label,value,low,high,unit] of [
    ['Air temperature',sample.temperature,profile.minT,profile.maxT,'°C'],
    ['Air humidity',sample.humidity,profile.minRH,profile.maxRH,'% RH']
   ]){
    if(!Number.isFinite(value)){
     messages.push(label+' unavailable. Waiting for a fresh reading.');
     continue;
    }
    const condition=value<low?'low':value>high?'high':'normal';
    const previous=warningStates.get(label);
    if(condition!=='normal'){
     active=true;
     const detail=label+' '+condition+' · '+value+' '+unit+' (target '+low+'–'+high+' '+unit+' for '+profile.name+')';
     messages.push(detail);
     if(previous!==condition)log('Warning · '+detail);
    }else if(previous && previous!=='normal'){
     log('Recovered · '+label+' back in range at '+value+' '+unit+' for '+profile.name);
    }
    warningStates.set(label,condition);
   }
   message=messages.join('\n') || 'Temperature and humidity are within the '+profile.name+' targets.';
  }
 }
 if(output.textContent!==message)output.textContent=message;
 $('warnings').style.borderColor=active?'#b56723':'';
}
async function poll(){
 try {
  const response=await fetch('/api/status',{cache:'no-store'});if(!response.ok)throw Error();
  const status=await response.json();state=status;
  readAutomaticEvents(status);
  if(!loggedFirstSample && status.fresh && status.sample){
   loggedFirstSample=true;
   $('warningPreview').hidden=true;
   log('Receiving live readings from '+status.port);
  }
  canControlLight=status.fresh && !!status.sample && !status.lightingPending;
  autoLightEnabled=!!status.sample?.autoLight;
  $('connection').textContent=status.fresh?'Live · '+status.port:status.connected?'Waiting for data':'Disconnected';
  $('connectionDetail').textContent=status.fresh?'USB telemetry · 9600 baud':status.error||'No recent Arduino data';
  $('badge').textContent=status.fresh?'● Arduino connected · '+status.port:'● Waiting for Arduino · '+status.port;
  $('updated').textContent=status.lastAt?'Last sample '+new Date(status.lastAt).toLocaleTimeString()+(status.fresh?'':' · STALE'):'Waiting for sensor data';
  if(status.fresh && status.sample && status.lastAt!==lastAt){
   const s=status.sample;lastAt=status.lastAt;
   $('temp').textContent=s.temperature===null?'Unavailable':s.temperature.toFixed(1);
   $('hum').textContent=s.humidity===null?'Unavailable':s.humidity.toFixed(1);
   $('ldr').textContent=s.light;
   s.soil.forEach((v,i)=>{$('soil'+i).textContent=v;$('soilState'+i).textContent=v>(profiles[s.profile]?.soil ?? 550)?'Above threshold · Dry':'At or below threshold';$('bar'+i).style.width=(v/1023*100)+'%';});
   $('lightStatus').textContent=s.lightOn?'Light on':'Light off';
   $('lightDetail').textContent='Arduino mode: '+s.mode+' · Automatic light '+(s.autoLight?'enabled':'disabled');
   for (const button of lightButtons) {
    const selected = button.dataset.mode.toUpperCase() === s.mode;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
   }
   if(s.temperature!==null){history.push(s.temperature);if(history.length>60)history.shift();}
   $('trend').setAttribute('points',history.map((v,i)=>`${30+i*460/59},${125-(v-15)*110/15}`).join(' '));
  }
 } catch {state.fresh=false;canControlLight=false;$('connection').textContent='Server offline';$('badge').textContent='Disconnected';}
 finally {updateWarnings();renderCalibration();render();updateLightButtons();setTimeout(poll,500);}
}
const fields=['covered','uncovered','threshold'].map($);
let draft=null, applying=false, calMessage='';
try { draft=JSON.parse(localStorage.getItem('lightCalibrationDraft')); } catch {}
function fillCalibration(values){fields.forEach((field,i)=>field.value=values[i]);}
if(Array.isArray(draft)&&draft.length===3)fillCalibration(draft);else draft=null;
function renderCalibration(){
 const live=state.fresh && Date.now()-state.lastAt<5000;
 const current=live && state.sample?.calibration;
 if(!draft && current)fillCalibration(current.split('|'));
 const [low,high,pct]=fields.map(f=>f.valueAsNumber);
 const valid=fields.every(f=>f.validity.valid) && high>low;
 const threshold=p=>low+(high-low)*p/100;
 $('calPreview').textContent=valid?'Auto turns on at '+pct+'% (≤ '+Math.floor(threshold(pct))+' ADC) and off at '+(pct+5)+'% (≥ '+Math.ceil(threshold(pct+5))+' ADC).':'Enter readings from 0 to 1023, with uncovered above covered, and a threshold from 1 to 95%.';
 $('applyCal').disabled=!valid||!current||applying;
 $('calState').textContent=calMessage || (current?'Arduino settings (covered / uncovered / threshold): '+current.split('|').join(' / '):'Offline draft · Connect Arduino with calibration firmware to apply.');
}
fields.forEach(f=>f.addEventListener('input',()=>{
 draft=fields.map(field=>field.value);calMessage='';
 try {localStorage.setItem('lightCalibrationDraft',JSON.stringify(draft));}catch{}
 renderCalibration();
}));
$('calForm').onsubmit=async e=>{
 e.preventDefault();if($('applyCal').disabled)return;
 applying=true;renderCalibration();
 try{calMessage=await post('/api/calibration/'+fields.map(f=>f.valueAsNumber).join('/'),'calibrate');}
 catch{calMessage='Could not confirm calibration.';}
 finally{applying=false;renderCalibration();}
};
renderCalibration();render();poll();
