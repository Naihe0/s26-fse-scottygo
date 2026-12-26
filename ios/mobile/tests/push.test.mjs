import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { APP_URL } from '../navigationPolicy.ts';
import * as policy from '../pushPolicy.ts';

const request = {
  type: 'ride-push', operation: 'watch', id: 'a'.repeat(32),
  stopId: '7117', occurrenceId: '["prt","trip","","",1]', walkMinutes: 4, bufferMinutes: 2
};

test('only the hosted map can request notifications, and messages cannot specify text or URLs', () => {
  const origin = new URL(APP_URL).origin;
  assert.ok(policy.supportedPage(APP_URL + '#/map?stop=7117', origin));
  for (const url of ['about:blank', APP_URL + 'auth', 'http://localhost/', origin+'.elsewhere.com/', 'https://maps.google.com/'])
    assert.equal(policy.supportedPage(url, origin), false);
  assert.deepEqual(policy.parseRideRequest(JSON.stringify({...request, url: 'other', title:'text'})), request);
  for (const override of [{id:'a'}, {device:'b'.repeat(64)}, {token:'abc'}, {operation:'all'}, {walkMinutes:-1}, {stopId:'1?route=2'}, {occurrenceId:'fake'}])
    assert.equal(policy.parseRideRequest(JSON.stringify({...request, ...override})), null);
});

test('notification taps open only live stops or the test panel', () => {
  assert.equal(policy.rideDestination({kind:'ride-change',stopId:'7117',url:'https://external.example'}), '#/map?stop=7117');
  assert.equal(policy.rideDestination({kind:'ride-test'}), '?alerts=lock');
  for (const data of [null, {kind:'other'}, {kind:'ride-change',stopId:'../auth'}, {url:'https://external.example'}])
    assert.equal(policy.rideDestination(data), null);
});

// Exercise the actual native adapter with the OS boundaries replaced.
function native(api, fetch, expoGo = false, store = new Map()) {
  const source = readFileSync(new URL('../ridePush.ts', import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
  }});
  const exports = {};
  const mocks = { './navigationPolicy': { APP_URL }, './pushPolicy': policy,
    'expo-constants': {__esModule:true,default: {executionEnvironment:expoGo?'store':'standalone'}, ExecutionEnvironment:{StoreClient:'store'}},
    'expo-crypto': {getRandomBytesAsync: async n => new Uint8Array(n).fill(0x33)},
    'expo-secure-store': {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device',
      async getItemAsync(key) { return store.get(key) ?? null; },
      async setItemAsync(key, value, options) {
        assert.equal(options.keychainAccessible, 'device');
        store.set(key, value);
      }
    },
    'expo-notifications':api,'react-native':{} };
  new Function('require', 'exports', 'fetch', outputText)(name => mocks[name], exports, fetch);
  return exports;
}

function readReply(script) {
  let result;
  class Event { constructor(name, {detail}) { this.name=name; this.detail=detail; } }
  new Function('window','CustomEvent',script)({dispatchEvent(e){result=e.detail;}}, Event);
  return result;
}

test('cold and warm taps are consumed once and a removed listener cannot reopen the card', () => {
  const urls = [];
  const response = (identifier,stopId)=>({actionIdentifier:'open',notification:{request:{identifier,
    content:{data:{kind:'ride-change',stopId}}}}});
  let receive, cleared=0;
  const host = native({
    DEFAULT_ACTION_IDENTIFIER:'open', setNotificationHandler(){},
    addNotificationResponseReceivedListener(fn){ receive=fn;return {remove(){ receive=null; }}; },
    getLastNotificationResponse:()=>response('first','7117'), clearLastNotificationResponse(){cleared++;}
  });
  const remove=host.receiveRideAlerts(url=>urls.push(url));
  receive(response('first','7117'));
  receive(response('second','4407'));
  remove();
  assert.equal(receive,null);
  assert.equal(cleared,2);
  assert.deepEqual(urls,[APP_URL+'#/map?stop=7117',APP_URL+'#/map?stop=4407']);
});

test('a native opt-in sends the APNs token straight to Render and returns only status to WebKit', async()=>{
  const token='b'.repeat(64), sent=[], replies=[];
  const host=native({
    getPermissionsAsync:async()=>({granted:false,canAskAgain:true}),
    requestPermissionsAsync:async()=>({granted:true}),
    getDevicePushTokenAsync:async()=>({type:'ios',data:token})
  },async(url,opts)=>{sent.push({url,opts});return {status:202};});
  await host.handleRideRequest(APP_URL,JSON.stringify(request),()=>APP_URL,s=>replies.push(s));
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,APP_URL+'ride-alerts/watch');
  const key='3'.repeat(64);
  assert.equal(sent[0].opts.headers.Authorization,'Ride '+key);
  assert.deepEqual(JSON.parse(sent[0].opts.body).target,{kind:'apns',token});
  assert.deepEqual(readReply(replies[0]), {id:request.id,status:202});
  assert.equal(replies[0].includes(token)||replies[0].includes(key),false);
});

test('after a WebView reset the Keychain restores read and clear access without prompting', async()=>{
  const store=new Map(), sent=[], replies=[];
  const api={
    getPermissionsAsync:async()=>({granted:true}),
    getDevicePushTokenAsync:async()=>({type:'ios',data:'bb'.repeat(32)})
  };
  const publicStatus={watch:{routeId:"61C 'Downtown'", stopId:'7117'}};
  const fetch=async(url,opts)=>{
    sent.push({url,opts});
    return {status:{GET:200,DELETE:204,POST:202}[opts.method],json:async()=>publicStatus};
  };
  const call=(host, operation)=>host.handleRideRequest(APP_URL,JSON.stringify({...request,operation}),
    ()=>APP_URL,s=>replies.push(readReply(s)));
  const first=native(api,fetch,false,store);
  await call(first,'status');
  assert.deepEqual(replies[0].data,{});
  assert.equal(store.size,0);
  assert.equal(sent.length,0);
  await call(first,'watch');
  assert.equal(store.size,1);
  const reopened=native({},fetch,false,store);
  await call(reopened,'status');
  await call(reopened,'clear');
  assert.deepEqual(replies[2].data,publicStatus);
  assert.equal(replies[3].status,204);
  assert.deepEqual(sent.map(s=>s.opts.method),['POST','GET','DELETE']);
  assert.equal(new Set(sent.map(s=>s.opts.headers.Authorization)).size,1);
  assert.ok(sent.slice(1).every(s=>s.url===APP_URL+'ride-alerts' && !s.opts.body));
  assert.equal(JSON.stringify(replies).includes('3'.repeat(64)),false);
});

test('denied permission, unrelated frames and Expo Go cannot register a device', async()=>{
  let sent=0;const replies=[];
  for(const expoGo of [true,false]){
    const host=native({getPermissionsAsync:async()=>({granted:false,canAskAgain:false})},()=>{sent++;},expoGo);
    for(const page of [APP_URL,'https://maps.google.com/']){
      await host.handleRideRequest(page,JSON.stringify(request),()=>APP_URL,s=>replies.push(s));
    }
  }
  assert.equal(sent,0);assert.equal(replies.length,1);assert.equal(readReply(replies[0]).status,403);
});
