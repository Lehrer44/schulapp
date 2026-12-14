// Test-only RPC bridge to actual PostgreSQL. No live project or credentials.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {chromium}=require('playwright'),root=path.resolve(__dirname,'..'),output=path.join(root,'test-results');fs.mkdirSync(output,{recursive:true});
const teacher='11111111-1111-4111-8111-111111111111',lit=s=>"'"+String(s).replace(/'/g,"''")+"'";
const signatures={closer_question_list:[],closer_question_save:['p_id','p_question','p_answer','p_unit'],closer_question_delete:['p_id'],closer_quiz_list:[],closer_quiz_save:['p_id','p_name','p_question_ids'],closer_quiz_delete:['p_id'],closer_quiz_start:['p_id'],closer_create:['p_round_count','p_question_ids'],closer_join:['p_code','p_name','p_token'],closer_host_state:['p_session_id'],closer_player_state:['p_session_id','p_player_id','p_token'],closer_host_action:['p_session_id','p_round','p_phase','p_action'],closer_guess:['p_session_id','p_player_id','p_token','p_round','p_value'],closer_map_question_save:['p_id','p_question','p_lat','p_lng','p_view','p_area'],closer_map_guess:['p_session_id','p_player_id','p_token','p_round','p_lat','p_lng'],classroom_resolve_code:['p_join_code','p_kind_hint'],classroom_kick_player:['p_kind','p_session_id','p_player_id'],classroom_presence:['p_kind','p_session_id','p_player_id','p_token','p_away'],classroom_presence_list:['p_kind','p_session_id']};
const participant=new Set(['classroom_presence','closer_join','closer_player_state','closer_guess','closer_map_guess','classroom_resolve_code']);
function value(v){if(v==null)return 'null';if(Array.isArray(v))return 'array['+v.map(Number).join(',')+']::bigint[]';if(typeof v==='object')return lit(JSON.stringify(v))+'::jsonb';return typeof v==='number'?String(v):lit(v);}
let serial=Promise.resolve();
const sql=query=>execFileSync('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim().split('\n').filter(Boolean).at(-1);
async function rpc(name,args,host){
 if(!signatures[name]){if(['bluff_quiz_list','rather_quiz_list','same_quiz_list','yesno_game_list'].includes(name))return {ok:true,quizzes:[],games:[],sessions:[]};throw Error('Unknown RPC '+name);}
 if(!host&&!participant.has(name))throw Error('RPC denied');
 return JSON.parse(sql('begin;'+(host?"select set_config('request.jwt.claim.sub',"+lit(teacher)+",true);set local role authenticated;":'set local role anon;')+'select public.'+name+'('+signatures[name].map(k=>k+'=>'+value(args[k])).join(',')+');commit;'));
}
(async()=>{
 sql('insert into auth.users(id) values('+lit(teacher)+') on conflict do nothing');
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){let raw='';for await(const c of req)raw+=c;const {name,args={},host}=JSON.parse(raw);const task=serial.then(()=>rpc(name,args,host));serial=task.catch(()=>{});try{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:await task}));}catch(e){console.error(name,e);res.end(JSON.stringify({error:{message:e.message}}));}return;}
  const url=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+url);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}try{res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':file.endsWith('.woff2')?'font/woff2':'text/html');res.end(fs.readFileSync(file));}catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox']}),contexts=[],errors=[];
 async function page(host,viewport){const c=await browser.newContext({viewport});contexts.push(c);await c.addInitScript(host=>{
  window.__payloads=[];window.supabase={createClient:()=>({from(){const q={select(){return q},eq(){return q},async maybeSingle(){return {data:{revision:1,payload:{quizzes:[{id:'classic',title:'Klassisches Quiz',questions:[]}]}}}}};return q;},auth:{async getUser(){return {data:{user:host?{id:'11111111-1111-4111-8111-111111111111'}:null}}}},async rpc(name,args){const r=await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args,host})});const payload=await r.json();window.__payloads.push({name,payload});return payload;},channel(){const c={on(){return c},subscribe(cb){cb('SUBSCRIBED');return c;}};return c;},removeChannel(){}})};
 },host);await c.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:''}));const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());return p;}
 const shot=async(p,name)=>{assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+name);await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:path.join(output,'closer-map-'+name+'.png'),fullPage:true});};

 try{
  // Catalogue: ten map starters next to the ten number starters, marked as map questions.
  const host=await page(true,{width:1280,height:900});await host.goto(base+'/apps/quiz-studio/closer/index.html');await host.locator('[data-action="edit-question"]').first().waitFor();
  assert.equal(await host.locator('[data-action="edit-question"]').count(),20);
  assert.equal(await host.locator('.collection-row .closer-kind').count(),10,'Ten map starters');
  await host.locator('.collection-row').filter({hasText:'Wo liegt Berlin?'}).getByText('52,52° N, 13,405° O').waitFor();
  // New map question: the place comes from pasted Google-Maps coordinates or a click on the outline map.
  await host.locator('[data-action="new-question"]').click();await host.locator('#questionText').fill('Wo liegt München?');
  await host.getByLabel('Ort auf der Karte').check();await host.locator('#editorMap.leaflet-container').waitFor();assert(await host.locator('#numberFields').isHidden());
  await host.waitForFunction(()=>document.querySelector('#editorMap .leaflet-overlay-pane canvas')&&!document.querySelector('#editorMap').dataset.error);
  assert.equal((await host.locator('#editorMap .leaflet-map-pane').innerText()).trim(),'','The map carries no labels');
  await host.locator('#questionForm [type="submit"]').click();await host.getByText('Lege den gesuchten Ort fest: auf die Karte klicken oder Koordinaten eingeben, z. B. 52.52, 13.405.',{exact:true}).waitFor();
  await host.locator('#questionPlace').fill('Hauptstadt');await host.getByText('Koordinaten nicht erkannt. Beispiel: 52.52, 13.405',{exact:true}).waitFor();
  await host.locator('#questionPlace').fill('48.137154, 11.576124');await host.getByText('✓ Gesuchter Ort: 48,1372° N, 11,5761° O',{exact:true}).waitFor();
  const box=await host.locator('#editorMap').boundingBox();await host.mouse.click(box.x+box.width/2+80,box.y+box.height/2);
  assert.notEqual(await host.locator('#questionPlace').inputValue(),'48.137154, 11.576124','A click moves the place');
  await host.locator('#questionPlace').fill('48.137154, 11.576124');await host.locator('[data-action="use-view"]').click();await host.getByText(/^Startausschnitt: festgelegt/).waitFor();
  await shot(host,'editor-desktop');
  await host.locator('#questionForm [type="submit"]').click();await host.locator('.collection-row').filter({hasText:'Wo liegt München?'}).locator('.closer-kind').waitFor();
  const saved=JSON.parse(sql("select json_build_object('lat',lat,'lng',lng,'view',view,'kind',kind) from private.closer_questions where question='Wo liegt München?'"));
  assert.deepEqual([saved.kind,saved.lat,saved.lng],['map',48.13715,11.57612]);assert(Math.abs(saved.view.lat-48.137)<0.01&&saved.view.zoom>=5,'Start view saved');
  await host.locator('.collection-row').filter({hasText:'Wo liegt München?'}).locator('[data-action="edit-question"]').click();
  assert(await host.getByLabel('Ort auf der Karte').isChecked());assert.equal(await host.locator('#questionPlace').inputValue(),'48.13715, 11.57612');await host.locator('[data-action="cancel-edit"]').click();
  // A whole country: coordinates of a place inside select the country, every tap inside counts as a hit.
  await host.locator('[data-action="new-question"]').click();await host.locator('#questionText').fill('Wo liegt Deutschland?');await host.getByLabel('Ort auf der Karte').check();
  await host.getByLabel('Ein ganzes Land').check();await host.getByText(/^Jeder Tipp im Land zählt als genau getroffen/).waitFor();
  await host.locator('#questionForm [type="submit"]').click();await host.getByText('Bitte wähle ein Land auf der Karte bzw. einen Umkreis zwischen 1 und 5000 km.',{exact:true}).waitFor();
  await host.locator('#questionPlace').fill('51.31, 9.48');await host.getByText('✓ Gewähltes Land: Germany',{exact:true}).waitFor();
  await host.locator('[data-action="use-view"]').click();await shot(host,'editor-country');
  await host.locator('#questionForm [type="submit"]').click();await host.locator('.collection-row').filter({hasText:'Wo liegt Deutschland?'}).getByText('Land: Germany').waitFor();
  assert.equal(sql("select area->>'id'||':'||jsonb_array_length(area->'rings')::text||':'||(lat between 47 and 55)::text from private.closer_questions where question='Wo liegt Deutschland?'"),'276:6:true');
  // A place with a radius (regions, mountains, lakes).
  await host.locator('[data-action="new-question"]').click();await host.locator('#questionText').fill('Wo liegen die Alpen?');await host.getByLabel('Ort auf der Karte').check();
  await host.getByLabel('Ort mit Umkreis').check();await host.locator('#questionRadius').fill('300');await host.locator('#questionPlace').fill('46.5, 10.5');
  await host.getByText('✓ Gesuchter Ort: 46,5° N, 10,5° O · Umkreis 300 km',{exact:true}).waitFor();await host.waitForFunction(()=>document.querySelector('#editorMap path.leaflet-interactive,#editorMap .leaflet-overlay-pane canvas'));
  await host.locator('#questionForm [type="submit"]').click();await host.locator('.collection-row').filter({hasText:'Wo liegen die Alpen?'}).getByText('Umkreis: 300 km um 46,5° N, 10,5° O').waitFor();
  // Editing keeps the area choice.
  await host.locator('.collection-row').filter({hasText:'Wo liegt Deutschland?'}).locator('[data-action="edit-question"]').click();
  assert(await host.getByLabel('Ein ganzes Land').isChecked());await host.getByText('✓ Gewähltes Land: Germany',{exact:true}).waitFor();await host.locator('[data-action="cancel-edit"]').click();
  await host.locator('.collection-row').filter({hasText:'Wo liegen die Alpen?'}).locator('[data-action="edit-question"]').click();
  assert(await host.getByLabel('Ort mit Umkreis').isChecked());assert.equal(await host.locator('#questionRadius').inputValue(),'300');await host.locator('[data-action="cancel-edit"]').click();
  // Game: the new map question, Germany, then a number question.
  const ids=sql("select string_agg(id::text,',' order by kind) from private.closer_questions where owner_id='11111111-1111-4111-8111-111111111111' and (question='Wo liegt München?' or id=(select min(id) from private.closer_questions where kind='number' and owner_id='11111111-1111-4111-8111-111111111111'))").split(',').map(Number);
  const germany=Number(sql("select id from private.closer_questions where question='Wo liegt Deutschland?'"));const game=await rpc('closer_create',{p_round_count:3,p_question_ids:[ids[0],germany,ids[1]]},true);assert(game.ok,JSON.stringify(game));
  await host.goto(base+'/apps/quiz-studio/closer/live.html?session='+game.session_id);await host.locator('.bluff-start-card').waitFor();
  const code=JSON.parse(sql('select json_build_object(\'c\',join_code) from private.closer_sessions where id='+lit(game.session_id))).c;
  const players=[];
  for(const name of ['Ada','Ben','Cleo']){const p=await page(false,{width:390,height:844});players.push(p);await p.goto(base+'/apps/quiz-studio/closer/student.html?code='+code);await p.locator('#playerName').fill(name);await p.locator('#joinForm [type="submit"]').click();await p.getByText('Wartelobby',{exact:true}).waitFor();}
  await host.locator('.bluff-score').filter({hasText:'Cleo'}).waitFor();await host.locator('[data-action="start"]').click();
  await host.getByText('Kartenfrage: Die Schüler tippen den Ort auf ihrer Karte an.',{exact:true}).waitFor();
  const tap=async(p,dx)=>{const b=await p.locator('.closer-map.leaflet-container').boundingBox();await p.mouse.click(b.x+b.width/2+dx,b.y+b.height/2);};
  for(const p of players){await p.locator('.closer-map.leaflet-container').waitFor();await p.waitForFunction(()=>document.querySelector('.closer-map .leaflet-overlay-pane canvas'));assert(await p.locator('#sendPoint').isDisabled());}
  await shot(players[0],'guess-empty-mobile');
  // Ada first taps far away, sends, then moves the pin onto the city and changes the guess.
  await tap(players[0],150);await players[0].getByText('Ort gewählt – jetzt „Tipp abgeben“ drücken.',{exact:true}).waitFor();await players[0].locator('#sendPoint').click();
  await players[0].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();assert.equal(await players[0].locator('#sendPoint').innerText(),'Tipp ändern');
  await tap(players[0],0);await players[0].locator('#sendPoint:not([disabled])').click();await players[0].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  // Cleo's unsent pin survives the refresh caused by Ben's guess: the map is not rebuilt.
  await tap(players[2],140);await players[2].evaluate(()=>document.querySelector('.closer-map').dataset.marker='kept');
  await tap(players[1],50);await players[1].locator('#sendPoint').click();await players[1].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await players[2].waitForFunction(()=>window.__payloads.filter(x=>x.name==='closer_player_state').some(x=>x.payload.data?.players?.filter(p=>p.guessed).length===2));await players[2].waitForTimeout(300);
  assert.equal(await players[2].locator('.closer-map[data-marker="kept"] .closer-pin.is-own').count(),1,'Pin and map kept');assert(!(await players[2].locator('#sendPoint').isDisabled()));
  await players[2].locator('#sendPoint').click();await players[2].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await players[0].reload();await players[0].locator('.closer-map .closer-pin.is-own').waitFor();await players[0].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await shot(players[2],'guess-mobile');
  await host.waitForFunction(()=>window.__payloads.some(x=>x.name==='closer_host_state'&&x.payload.data?.phase==='guess'&&x.payload.data.players.every(p=>p.guessed)));
  for(const p of [host,...players])assert(await p.evaluate(()=>window.__payloads.filter(x=>/closer_(host|player)_state/.test(x.name)&&x.payload.data?.phase==='guess').every(x=>x.payload.data.target==null&&x.payload.data.answer==null&&x.payload.data.results.length===0)),'Place and distances hidden before the reveal');
  // Projector window shows the reveal map too.
  const beamer=await page(true,{width:1280,height:720});await beamer.goto(base+'/apps/quiz-studio/closer/live.html?session='+game.session_id+'&view=beamer');await beamer.locator('.beamer-count').waitFor();
  await host.locator('[data-action="reveal"]').click();await host.locator('.closer-map .closer-pin.is-target').waitFor();
  assert.deepEqual(await host.locator('.closer-result-name').allTextContents(),['Ada','Ben','Cleo']);
  assert.deepEqual(await host.locator('.closer-result-points').allTextContents(),['+3 P','+2 P','+1 P']);
  assert((await host.locator('.closer-result-value').allTextContents()).every(t=>/^[\d.,]+ km$/.test(t)));
  assert.equal(await host.locator('.closer-map .closer-pin.is-guess').count(),3);assert.deepEqual(await host.locator('.closer-map .closer-pin b').allTextContents(),['Ada','Ben','Cleo']);
  const inside=await host.locator('.closer-map').evaluate(m=>{const b=m.getBoundingClientRect();return [...m.querySelectorAll('.closer-pin')].every(p=>{const r=p.getBoundingClientRect();return r.left>=b.left-2&&r.right<=b.right+2&&r.top>=b.top-30&&r.bottom<=b.bottom+2;});});assert(inside,'Target and all pins are in view');
  await shot(host,'reveal-desktop');
  await players[0].locator('.closer-map-legend').waitFor();await players[0].locator('.closer-map .closer-pin.is-target').waitFor();assert.equal(await players[0].locator('.closer-map .closer-pin.is-own').count(),1);assert.equal(await players[0].locator('.closer-map .closer-pin.is-guess').count(),2);await shot(players[0],'reveal-mobile');
  await beamer.locator('.closer-map.is-beamer .closer-pin.is-target').waitFor();
  const fits=await beamer.evaluate(()=>{const m=document.querySelector('.closer-map.is-beamer').getBoundingClientRect(),r=document.querySelector('.beamer-main .closer-results').getBoundingClientRect();return m.height>150&&r.bottom<=innerHeight+1&&document.documentElement.scrollHeight<=innerHeight+1;});assert(fits,'Beamer shows map and results without scrolling');
  await beamer.screenshot({path:path.join(output,'closer-map-beamer.png')});
  // Germany: taps inside count as hits and share the first place; the country is filled at the reveal.
  await host.locator('[data-action="next"]').click();for(const p of players){await p.locator('#sendPoint').waitFor();await p.locator('.closer-map.leaflet-container').waitFor();}
  for(const p of players)await p.waitForFunction(()=>document.querySelector('.closer-map .leaflet-overlay-pane canvas'));
  await tap(players[0],0);await players[0].locator('#sendPoint').click();await players[0].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  await tap(players[1],30);await players[1].locator('#sendPoint').click();await players[1].getByText('✓ Dein Tipp ist gespeichert · bis zur Auflösung änderbar.',{exact:true}).waitFor();
  assert(await players[0].evaluate(()=>!JSON.stringify(window.__payloads.filter(x=>x.payload.data?.phase==='guess')).includes('Germany')),'The country stays hidden');
  await host.waitForFunction(()=>window.__payloads.some(x=>x.name==='closer_host_state'&&x.payload.data?.round_index===1&&x.payload.data.players.filter(p=>p.guessed).length===2));
  await host.locator('[data-action="reveal"]').click();await host.locator('.closer-map[data-area="country"]').waitFor();
  assert.equal(await host.locator('.closer-map-legend').innerText().then(t=>t.includes('Gesuchtes Land')),true);
  assert.deepEqual(await host.locator('.closer-result-distance').allTextContents(),['im Land','im Land']);assert.deepEqual(await host.locator('.closer-result-points').allTextContents(),['+3 P','+3 P']);
  assert.equal(await host.locator('.closer-map .closer-pin.is-target').count(),0,'The filled country replaces the place pin');
  await shot(host,'reveal-country');await beamer.locator('.closer-map.is-beamer[data-area="country"]').waitFor();await beamer.screenshot({path:path.join(output,'closer-map-beamer-country.png')});
  // Next round is a number question again: the map disappears.
  await host.locator('[data-action="next"]').click();await players[0].locator('#guessValue').waitFor();assert.equal(await players[0].locator('.closer-map').count(),0);
  assert.equal(await host.locator('.bluff-score').first().locator('b').innerText(),'6 P');
  assert.deepEqual(errors,[]);console.log('PASS: map questions (point, radius, country): starters, editor with pasted coordinates, click and start view, unlabeled zoomable player map, kept pins, hidden place, km scoring, reveal map on laptop, phone and projector');
 }catch(e){for(const c of contexts)for(const p of c.pages()){console.error('Page:',p.url(),await p.locator('#appMessage,#questionSaveState').allTextContents());await p.screenshot({path:path.join(output,'closer-map-failure-'+contexts.indexOf(c)+'.png'),fullPage:true}).catch(()=>{});}throw e;}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
