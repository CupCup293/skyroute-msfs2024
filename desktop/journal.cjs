'use strict';
const sim=require('../app/sim.js');
const pluginCodes=require('./plugin-install.cjs').MESSAGES;

const EVENT_KEYS=new Set(['app.started','handoff.ready','handoff.unavailable','sim.connection',
  'plugin.install','route.queued','route.claimed','route.result','route.rejected','renderer.load.failed','renderer.stopped','file.operation.failed']);
const LINK_STATES=new Set(['msfs-position','xplane-position','waiting-flight','waiting-data','port-unavailable','not-connected']);
const ROUTE_STATES=new Set(['broadcast','tablet-only','avionics-returned','avionics-different','error']);
const REJECTION_CODES=new Set(['ROUTE_INVALID','ROUTE_BUSY','DESKTOP_CHANNEL_UNAVAILABLE']);

function versionText(value){
  return typeof value==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-preview\.\d{1,3})?$/.test(value)?value:null;
}
function create({limit=100,clock=()=>new Date()}={}){
  const entries=[];
  limit=Number.isInteger(limit)?Math.max(1,Math.min(200,limit)):100;
  let lastLink;
  const stamp=()=>clock().toISOString();
  function record(event,data={}){
    if(!EVENT_KEYS.has(event))return;
    const entry={time:stamp(),event};
    // Data fields are selected here, not spread from renderer or socket input.
    if(LINK_STATES.has(data.link))entry.link=data.link;
    if(ROUTE_STATES.has(data.state))entry.state=data.state;
    if(REJECTION_CODES.has(data.code))entry.code=data.code;
    if(event==='plugin.install'&&Object.prototype.hasOwnProperty.call(pluginCodes,data.pluginCode)&&data.pluginCode!=='checking')
      entry.pluginCode=data.pluginCode;
    if(event==='plugin.install'&&!entry.pluginCode)return;
    const pluginVersion=versionText(data.pluginVersion);
    if(pluginVersion)entry.pluginVersion=pluginVersion;
    if(Number.isSafeInteger(data.operation)&&data.operation>0)entry.operation=data.operation;
    if(Number.isSafeInteger(data.numericCode))entry.numericCode=data.numericCode;
    if(data.expected)entry.expected=sim.normalizeDiagnostic({
      code:'ROUTE_INVALID',stage:'validation',expected:data.expected
    }).expected;
    const diagnostic=sim.normalizeDiagnostic(data.diagnostic);
    if(diagnostic)entry.diagnostic=diagnostic;
    entries.push(entry);
    if(entries.length>limit)entries.shift();
  }
  function link(state,version){
    if(!LINK_STATES.has(state))return;
    const pluginVersion=versionText(version);
    const signature=JSON.stringify([state,pluginVersion]);
    if(signature===lastLink)return;
    lastLink=signature;
    record('sim.connection',{link:state,pluginVersion});
  }
  function report({version,platform,packaged}={}){
    const header=['SkyRoute diagnostics v1',
      'App: '+(versionText(version)||'unknown')+'; platform: '+(/^(win32|darwin|linux)$/.test(platform)?platform:'other')+
        '; packaged: '+(packaged===true?'yes':'no'),
      'Exported (UTC): '+stamp(),
      'This session only. Route airport identifiers, runway and leg counts may be included.',
      'No point/aircraft coordinates, file paths or aircraft identifiers.'];
    return header.concat('',entries.map(entry=>JSON.stringify(entry))).join('\n')+'\n';
  }
  return {record,link,report};
}
module.exports={create};
