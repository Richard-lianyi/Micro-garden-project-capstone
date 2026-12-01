'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const profiles = require('./dashboard/plant-profiles.json');
const port = process.env.ARDUINO_PORT || 'COM5';
if (!/^COM\d+$/i.test(port)) throw new Error('Invalid COM port');
const lightCommands = new Map([
  ['auto', {byte: 'A', ack: 'ACK,LIGHT_AUTO', message: 'Arduino switched the grow light to Auto.'}],
  ['on', {byte: 'L', ack: 'ACK,LIGHT_ON', message: 'Arduino switched the grow light on.'}],
  ['off', {byte: 'O', ack: 'ACK,LIGHT_OFF', message: 'Arduino switched the grow light off.'}],
]);
let connected = false, error = 'Waiting for Arduino', lastSample = null, lastAt = 0;
function parse(line) {
  if (!line.startsWith('DATA,')) return null;
  const data = Object.fromEntries(line.slice(5).split(',').map(part => part.split('=')));
  const soil = (data.SOIL_RAW || '').split('|').map(Number);
  const number = value => value === 'null' ? null : Number(value);
  if (soil.length !== 4 || soil.some(v => !Number.isFinite(v) || v < 0 || v > 1023)) return null;
  for (const key of ['TEMP_C','HUM_PCT','LIGHT_RAW','PUMP','LIGHT','SETTLING','WATER_LOCK','AUTO_LIGHT_ENABLED']) {
    if (!(key in data) || (data[key] !== 'null' && !Number.isFinite(Number(data[key])))) return null;
  }
  const remainingMs = Number(data.WATER_REMAINING_MS);
  const waterRemainingMs = Number.isSafeInteger(remainingMs) && remainingMs >= 0 ? remainingMs : null;
  const zone2 = ['PUMP2','SETTLING2','WATER_LOCK2'].every(key => /^[01]$/.test(data[key])) ? {
    pump:data.PUMP2==='1', settling:data.SETTLING2==='1', locked:data.WATER_LOCK2==='1',
    waterRemainingMs:Number(data.WATER_REMAINING_MS2) || 0
  } : null;
  const mask = Number(data.PUMP2_MASK);
  const pump2Mask = Number.isInteger(mask) && mask >= 0 && mask <= 15 ? mask : null;
  const rules = /^[0-3]$/.test(data.RULES) ? Number(data.RULES) : null;
  const causes = [Number(data.CAUSE1), Number(data.CAUSE2)];
return {soil, clock:data.CLOCK === undefined ? null : Number(data.CLOCK), profile:/^[0-6]$/.test(data.GROUP) ? Number(data.GROUP) : null, rules, causes, calibration:data.CAL || null, pump2Mask, zone2, waterRemainingMs, temperature:number(data.TEMP_C), humidity:number(data.HUM_PCT), light:number(data.LIGHT_RAW), pump:data.PUMP==='1', lightOn:data.LIGHT==='1', settling:data.SETTLING==='1', locked:data.WATER_LOCK==='1', mode:data.LIGHT_MODE, autoLight:data.AUTO_LIGHT_ENABLED==='1'};
}
function automaticActivity(line) {
  if (line === 'EVENT,LIGHT,ON') return 'Automatic · Grow light switched on.';
  if (line === 'EVENT,LIGHT,OFF') return 'Automatic · Grow light switched off.';
  const event = /^EVENT,(WATER|LOCK),([12]),(\d{1,2}),(\d{1,4})$/.exec(line);
  if (!event) return null;
  const [,kind,pump,mask,threshold] = event;
  if (+mask < 1 || +mask > 15 || +threshold > 1023) return null;
  const probes = [0,1,2,3].filter(i => (+mask & (1 << i)) !== 0).map(i => 'A'+(i+1));
  const action = kind === 'LOCK' ? 'locked after 3 cycles' : 'started a 2-second watering cycle';
  return 'Automatic · Pump '+pump+' '+action+' · '+probes.join(', ')+' above '+threshold+' ADC.';
}
function start() {
  const events = [];
  const eventSession = require('node:crypto').randomUUID();
  let eventId = 0;
  const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'serial-reader.ps1'),'-PortName',port], {windowsHide:true});
  let calibrating = false;
  let settingTime = false;
  let movePending = false;
  let watering = null;
  let lighting = null;
  const fresh = () => connected && lastAt > 0 && Date.now() - lastAt < 5000;

  function reply(res, status, message) {
    res.writeHead(status, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({message}));
  }

  function finishWatering(status, message) {
    if (!watering) return;
    clearTimeout(watering.timer);
    if (!watering.res.writableEnded) reply(watering.res, status, message);
    watering = null;
  }

  function finishLighting(status, message) {
    if (!lighting) return;
    clearTimeout(lighting.timer);
    if (!lighting.res.writableEnded) reply(lighting.res, status, message);
    lighting = null;
  }

  function isDashboardRequest(req, action) {
    return ['127.0.0.1:3000', 'localhost:3000'].includes(req.headers.host) &&
      req.headers.origin === 'http://' + req.headers.host &&
      req.headers['x-micro-garden'] === action;
  }

  function requestWatering(req, res, reset, second = false) {
    if (!isDashboardRequest(req, reset ? 'reset-water-lock' : 'water')) {
      return reply(res, 403, 'Open the local dashboard to control irrigation.');
    }
    if (!fresh() || !child.stdin.writable) return reply(res, 503, 'Arduino telemetry is unavailable.');
    if (watering) return reply(res, 409, 'A previous watering request is awaiting confirmation.');
    const zone = second ? lastSample.zone2 : lastSample;
    if (!zone) return reply(res, 409, 'Upload dual-zone firmware to use Zone 2.');
    if (reset && !zone.locked) return reply(res, 409, 'Watering is already unlocked.');
    if (!reset && zone.locked) return reply(res, 409, 'Arduino watering is locked.');
    if (zone.pump || zone.settling) return reply(res, 409, 'Arduino is watering or waiting for water to soak in.');
    const timer = setTimeout(() => {
      // Re-enable controls only after another sample reports the physical controller state.
      watering.timedOut = true;
      reply(res, 504, reset
        ? 'Arduino did not confirm the reset. Check the pump status before trying again.'
        : 'Arduino did not confirm watering. Check the pump status before trying again.');
    }, 4000);
    watering = {res, timer, reset, second};
    child.stdin.write(second ? (reset ? 'S' : 'X') : (reset ? 'R' : 'W'), err => {
      if (err) finishWatering(503, 'Unable to send the command to Arduino.');
    });
  }

  function requestLighting(req, res, mode) {
    if (!isDashboardRequest(req, 'light')) return reply(res, 403, 'Open the local dashboard to control the grow light.');
    const command = lightCommands.get(mode);
    if (!command) return reply(res, 400, 'Choose Auto, On, or Off.');
    if (!fresh() || !child.stdin.writable) return reply(res, 503, 'Arduino telemetry is unavailable.');
    if (lighting) return reply(res, 409, 'A previous light command is awaiting confirmation.');
    if (mode === 'auto' && !lastSample.autoLight) return reply(res, 409, 'Automatic lighting is disabled in the Arduino sketch.');
    const timer = setTimeout(() => {
      finishLighting(504, 'Arduino did not confirm the light command. Check the displayed light mode.');
    }, 4000);
    lighting = {res, timer, command};
    child.stdin.write(command.byte, err => {
      if (err) finishLighting(503, 'Unable to send the light command to Arduino.');
    });
  }

  child.stdin.on('error', () => {
    finishWatering(503, 'Arduino command connection closed.');
    finishLighting(503, 'Arduino command connection closed.');
  });
  let buffer = '';
  child.stdout.on('data', chunk => {
    buffer += chunk.toString();
    let end;
    while ((end=buffer.indexOf('\n'))>=0) {
      const line=buffer.slice(0,end).trim(); buffer=buffer.slice(end+1);
      const message = automaticActivity(line);
      if (message) {
        events.push({id:++eventId, at:Date.now(), message});
        if (events.length > 30) events.shift();
      }
      if(line==='STATUS,CONNECTED') { connected=true; error='Waiting for telemetry'; lastAt=0; }
      else if(line.startsWith('STATUS,ERROR,')) {
        connected=false; error=line.slice(13); console.error(error);
        finishWatering(503, 'Arduino disconnected before confirming watering.');
        finishLighting(503, 'Arduino disconnected before confirming the light command.');
      }
      if (lighting && line === lighting.command.ack) {
        finishLighting(200, lighting.command.message);
      } else if (lighting && line === 'ERR,AUTO_LIGHT_NOT_CONFIGURED' && lighting.command.byte === 'A') {
        finishLighting(409, 'Automatic lighting is disabled in the Arduino sketch.');
      }
      if (line === (watering?.second ? 'ACK,RESET_WATER_LOCK_2' : 'ACK,RESET_WATER_LOCK') && watering?.reset) {
        lastAt = 0;
        finishWatering(200, 'Watering unlocked. Arduino may water automatically if the soil is dry.');
      } else if (line === (watering?.second ? 'ACK,WATER_NOW_2' : 'ACK,WATER_NOW') && watering && !watering.reset) {
        lastAt = 0;
        finishWatering(200, 'Arduino started a 2-second watering cycle.');
      } else if (line === 'ERR,WATER_LOCKED' || line === 'ERR,WATER_BUSY') {
        lastAt = 0;
        finishWatering(409, line === 'ERR,WATER_LOCKED' ? 'Arduino watering is locked.' : 'Arduino is watering or waiting for water to soak in.');
      }
      const sample=parse(line);
      if(sample) {
        lastSample=sample; lastAt=Date.now(); error='';
        if (watering?.timedOut) {
          clearTimeout(watering.timer);
          watering = null;
        }
      }
    }
    if(buffer.length>16384) buffer='';
  });
  child.stderr.on('data',chunk=>{error=chunk.toString().slice(0,500); console.error(error);});
  child.on('error',err=>{connected=false;error=err.message;});
  child.on('exit',()=>{
    connected=false;error='Serial reader stopped. Restart the server.';
    finishWatering(503, error);
    finishLighting(503, error);
  });
  const server=http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const clock = /^\/api\/clock\/(\d{1,4})$/.exec(req.url);
    if (req.method === 'POST' && clock) {
      if (!isDashboardRequest(req,'clock')) return reply(res,403,'Open the local dashboard.');
      const minute = Number(clock[1]);
      if (minute >= 1440) return reply(res,400,'Choose a valid time.');
      if (!fresh() || lastSample.clock == null) return reply(res,503,'Connect Arduino with clock firmware.');
      if (settingTime) return reply(res,409,'Time update in progress.');
      settingTime = true;
      const started = Date.now();
      child.stdin.write('T'+minute+'\n');
      const timer = setInterval(()=>{
        const confirmed = fresh() && lastAt > started && lastSample.clock === minute;
        if (!confirmed && connected && Date.now()-started < 6000) return;
        clearInterval(timer); settingTime = false;
        reply(res,confirmed ? 200 : 503,confirmed ? 'Arduino time updated.' : 'Time update was not confirmed.');
      },100);
      return;
    }
    const calibration = /^\/api\/calibration\/(\d{1,4})\/(\d{1,4})\/(\d{1,2})$/.exec(req.url);
    if (req.method === 'POST' && calibration) {
      if (!isDashboardRequest(req,'calibrate')) return reply(res,403,'Open the local dashboard.');
      const [low,high,percent] = calibration.slice(1).map(Number);
      if (low >= high || high > 1023 || percent < 1 || percent > 95) return reply(res,400,'Check the calibration values.');
      if (!fresh() || !lastSample.calibration) return reply(res,503,'Connect Arduino with calibration firmware.');
      if (calibrating) return reply(res,409,'Another calibration is being saved.');
      calibrating = true;
      const started = Date.now(), expected = [low,high,percent].join('|');
      child.stdin.write('C'+[low,high,percent].join(',')+'\n');
      const timer = setInterval(()=>{
        const ok = fresh() && lastAt > started && lastSample.calibration === expected;
        if (!ok && connected && Date.now()-started < 6000) return;
        clearInterval(timer); calibrating = false;
        reply(res,ok ? 200 : 503,ok ? 'Calibration saved on Arduino.' : 'Arduino did not confirm. Check the connection.');
      },100);
      return;
    }
    const plant = /^\/api\/profile\/([0-6])$/.exec(req.url);
    if (req.method === 'POST' && plant) {
      if (!isDashboardRequest(req,'profile')) return reply(res,403,'Open the local dashboard.');
      if (!fresh() || lastSample.profile == null) return reply(res,503,'Connect Arduino with plant profile firmware.');
      if (movePending) return reply(res,409,'Another setting is being saved.');
      const id=Number(plant[1]), started=Date.now();
      movePending=true;
      child.stdin.write(String.fromCharCode(112+id));
      const timer=setInterval(()=>{
        const saved=fresh() && lastAt>started && lastSample.profile===id;
        if (!saved && connected && Date.now()-started<6000) return;
        clearInterval(timer); movePending=false;
        reply(res,saved?200:503,saved?profiles[id].name+' active.':'Arduino did not confirm the profile.');
      },100);
      return;
    }
    if(req.method==='GET' && req.url==='/api/profiles'){
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(profiles));
    }
    const move = /^\/api\/sensors\/([1-4])\/pump\/([12])$/.exec(req.url);
    const rule = /^\/api\/pumps\/([12])\/rule\/(any|all)$/.exec(req.url);
    if (req.method === 'POST' && (move || rule)) {
      if (!isDashboardRequest(req, rule ? 'rule' : 'move')) return reply(res,403,'Open the local dashboard.');
      if (!fresh() || (rule ? lastSample.rules : lastSample.pump2Mask) == null) return reply(res,503,'Connect Arduino with compatible firmware.');
      if (movePending) return reply(res,409,'Another setting is being saved.');
      const index = Number((rule || move)[1]) - 1;
      const value = rule ? Number(rule[2] === 'all') : Number(move[2]) - 1;
      const command = rule ? String.fromCharCode(97 + index*2 + value) : String(index*2 + value);
      movePending = true;
      const started = Date.now();
      const timer = setInterval(() => {
        const confirmed = fresh() && lastAt > started && (((rule ? lastSample.rules : lastSample.pump2Mask) >> index) & 1) === value;
        if (!confirmed && connected && Date.now() - started < 5000) return;
        clearInterval(timer);
        movePending = false;
        reply(res, confirmed ? 200 : 503, confirmed ? (rule ? 'Watering rule saved.' : 'Sensor assignment saved.') : 'Arduino did not confirm the change.');
      }, 100);
      child.stdin.write(command, () => {});
      return;
    }
    if (req.method === 'POST' && ['/api/water/2','/api/water/2/reset'].includes(req.url)) return requestWatering(req, res, req.url.endsWith('/reset'), true);
    if (req.method === 'POST' && req.url === '/api/water') return requestWatering(req, res, false);
    if (req.method === 'POST' && req.url === '/api/water/reset') return requestWatering(req, res, true);
    if (req.method === 'POST' && req.url.startsWith('/api/light/')) return requestLighting(req, res, req.url.slice('/api/light/'.length));
    if(req.method!=='GET') {res.writeHead(405);return res.end();}
    if(req.url==='/api/status') {
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({port,connected,fresh:fresh(),wateringPending:!!watering,lightingPending:!!lighting,error,lastAt,sample:lastSample,eventSession,events}));
    }
    const files={'/':'index.html','/index.html':'index.html','/app.js':'app.js'};
    const file=files[req.url];
    if(!file) {res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
    fs.readFile(path.join(__dirname,'dashboard',file),(err,data)=>{if(err){res.writeHead(500);res.end('Unable to read dashboard');}else res.end(data);});
  });
  server.on('error',err=>{console.error(err.message);child.kill();process.exitCode=1;});
  server.listen(3000,'127.0.0.1',()=>console.log(`Dashboard: http://127.0.0.1:3000 | ${port} at 9600 baud`));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{child.kill();server.close();});
}
module.exports={parse};
if(require.main===module)start();
