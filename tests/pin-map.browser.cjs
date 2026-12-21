const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(require.resolve('playwright',{paths:[process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,__dirname].filter(Boolean)}));
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results');fs.mkdirSync(out,{recursive:true});
const types={'.js':'text/javascript','.css':'text/css','.json':'application/json','.html':'text/html'};
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return}try{res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file))}catch{res.writeHead(404);res.end()}});
// Mocked Supabase: one quiz with a map pin (radius 60 km around Augsburg). The student state hides mapTarget until the reveal.
function fixtures(){
 const pin={id:'mp1',type:'pin',pinSource:'map',text:'Wo liegt Augsburg?',points:2,mapTarget:{lat:48.37,lng:10.9,view:{lat:49,lng:10,zoom:5},area:{type:'radius',km:60}}};
 const quiz={id:'quiz1',title:'Karten-Pin',questions:[pin,{id:'q2',type:'truefalse',text:'Zweite Frage',points:1,correct:true}]};
 const owner='00000000-0000-4000-8000-000000000001';let own=null;window.__calls=[];
 window.__session={id:'live',owner_id:owner,quiz_title:quiz.title,quiz_snapshot:quiz,current_index:0,status:'running',join_code:'ABCDE',question_states:[{mode:'classic',locked:false,revealed:false,opened_at:new Date().toISOString()}],updated_at:'initial'};
 window.__client={auth:{async getUser(){return {data:{user:{id:owner}}}}},storage:{from(){return {async download(){return {error:{statusCode:404}}}}}},from(table){const filters={};return {select(){return this},eq(k,v){filters[k]=v;return this},async maybeSingle(){return {data:{revision:1,payload:{quizzes:[structuredClone(quiz)]}}}},async single(){return {data:window.__session}}}},async rpc(name,args){window.__calls.push({name,args});const session=window.__session,st=session.question_states[0];
 if(name==='save_teacher_library')return {data:{ok:true,revision:2}};
 if(name==='classroom_join')return {data:{ok:true,session_id:'live',participant_id:'p1',join_code:'ABCDE'}};
 if(name==='quiz_live_submit_response_secure'){own={answer:args.p_answer,is_correct:true,awarded_points:2};return {data:{ok:true}};}
 if(name==='quiz_live_student_state_secure'){const q={id:pin.id,type:'pin',text:pin.text,points:pin.points,pinSource:'map',mapView:pin.mapTarget.view};if(st.revealed)q.mapTarget={lat:48.37,lng:10.9,area:{type:'radius',km:60}};return {data:{ok:true,status:session.status,current_index:0,question_count:2,question:q,question_state:st,round_open:true,play_mode:'classic',locked:st.locked,revealed:st.revealed,own_response:own,leaderboard:[]}};}
 if(name==='quiz_live_teacher_state')return {data:{ok:true,session,leaderboard:[{participant:{id:'p1',name:'Ada'},score:2,answered:true},{participant:{id:'p2',name:'Ben'},score:0,answered:true}],responses:st.revealed?[{id:'r1',participant_id:'p1',question_index:0,answer:{lat:48.4,lng:10.8},is_correct:true,awarded_points:2},{id:'r2',participant_id:'p2',question_index:0,answer:{lat:52.52,lng:13.4},is_correct:false,awarded_points:0}]:[]}};
 if(name==='quiz_live_reveal_question'){st.revealed=true;st.locked=true;session.updated_at='revealed';return {data:{ok:true}};}
 return {data:{ok:true}};
 }};
}
const lastSaved=page=>page.evaluate(()=>window.__calls.filter(x=>x.name==='save_teacher_library').at(-1)?.args.p_payload.quizzes[0].questions);
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']}),context=await browser.newContext({viewport:{width:1280,height:900}}),errors=[];
 try{
 await context.addInitScript(fixtures);await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>window.__client}'}));
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 // Editor: a new pin question first asks for the source; the map offers place, radius and country.
 await page.goto(base+'/apps/quiz-studio/index.html');await page.locator('[data-action="open-quiz"]').click();
 const existing=page.locator('.qcard').first();await existing.locator('.closer-map .leaflet-control-attribution').first().waitFor();
 assert.equal(await existing.locator('[data-pin-source="map"]').getAttribute('aria-pressed'),'true');assert.equal(await existing.locator('[data-media-input]').count(),0);
 assert.equal(await existing.locator('input[value="radius"]').isChecked(),true);assert.match(await existing.locator('[data-pin-map-state]').innerText(),/Umkreis 60 km/);
 await page.locator('[data-action="add-question"][data-type="pin"]').click();
 let card=page.locator('.qcard').last();assert.equal(await card.locator('.pin-map-editor').count(),0);assert.equal(await card.locator('[data-media-input]').count(),0);assert.match(await card.innerText(),/Wähle zuerst/);
 await card.locator('[data-pin-source="image"]').click();card=page.locator('.qcard').last();assert.equal(await card.locator('[data-media-input]').count(),1);
 await card.locator('[data-pin-source="map"]').click();card=page.locator('.qcard').last();await card.locator('.closer-map .leaflet-control-attribution').first().waitFor();assert.equal(await card.locator('[data-media-input]').count(),0);
 assert.equal(await card.locator('input[value="point"]').isChecked(),true);
 await card.locator('[data-pin-map-coords]').fill('48.137, 11.575');await page.waitForFunction(()=>window.__calls.filter(x=>x.name==='save_teacher_library').at(-1)?.args.p_payload.quizzes[0].questions.at(-1).mapTarget?.lat===48.137,null,{timeout:5000});
 let q=(await lastSaved(page)).at(-1);assert.equal(q.pinSource,'map');assert.equal(q.mapTarget.area,null);assert.equal(q.mapTarget.lng,11.575);
 await card.locator('input[value="radius"]').check();await card.locator('[data-pin-map-km]').fill('25');
 await page.waitForFunction(()=>window.__calls.filter(x=>x.name==='save_teacher_library').at(-1)?.args.p_payload.quizzes[0].questions.at(-1).mapTarget?.area?.km===25,null,{timeout:5000});
 await card.locator('input[value="country"]').check();
 await page.waitForFunction(()=>window.__calls.filter(x=>x.name==='save_teacher_library').at(-1)?.args.p_payload.quizzes[0].questions.at(-1).mapTarget?.area?.type==='country',null,{timeout:8000});
 q=(await lastSaved(page)).at(-1);assert.equal(q.mapTarget.area.name,'Germany');assert(q.mapTarget.area.rings.length>0);assert.match(await card.locator('[data-pin-map-state]').innerText(),/Land: Germany/);
 // The map survives a re-render of the question list (no new Leaflet map, the drawn country stays).
 const before=await card.locator('.closer-map').evaluate(el=>(el.dataset.mark='kept'));await page.locator('[data-action="move-question"][data-dir="-1"]').last().click();
 assert.equal(await page.locator('.closer-map[data-mark="kept"]').count(),1);card=page.locator('.qcard').nth(1);assert.equal(await card.locator('.closer-map[data-mark="kept"]').count(),1);
 await card.locator('[data-pin-map-view="use"]').click();await page.screenshot({path:path.join(out,'pin-map-editor.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'editor fits a phone');await page.setViewportSize({width:1280,height:900});
 // Student: tap the map, submit, then see the solution with the own pin.
 await page.goto(base+'/apps/quiz-studio/student.html?code=ABCDE');await page.locator('#studentName').fill('Ada');await page.locator('#joinForm button').click();
 const map=page.locator('.quiz-pin-map');await map.locator('.leaflet-control-attribution').first().waitFor();assert.match(await page.locator('.main h1').innerText(),/Augsburg/);
 const box=await map.boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await page.waitForTimeout(300);
 await page.waitForTimeout(1800);assert.equal(await page.locator('.quiz-pin-map .closer-pin.is-own').count(),1,'pin stays after a poll');
 await page.locator('#submitAnswer').click();await page.waitForFunction(()=>window.__calls.some(c=>c.name==='quiz_live_submit_response_secure'));
 const answer=await page.evaluate(()=>window.__calls.find(c=>c.name==='quiz_live_submit_response_secure').args.p_answer);assert(Math.abs(answer.lat-49)<1.5&&Math.abs(answer.lng-10)<2.5,JSON.stringify(answer));
 await page.screenshot({path:path.join(out,'pin-map-student.png'),fullPage:true});
 await page.evaluate(()=>{window.__session.question_states[0].revealed=true;window.__session.question_states[0].locked=true;});
 await page.waitForSelector('.quiz-pin-map[data-area="radius"]');assert.match(await page.locator('.result').innerText(),/Richtig/);assert.match(await page.locator('.closer-map-legend').innerText(),/Gesuchtes Gebiet/);
 // Teacher: the start view while answering, then every pin with names and the circle.
 await page.goto(base+'/apps/quiz-studio/live.html?session=live');await page.locator('.quiz-pin-map .leaflet-control-attribution').first().waitFor();
 await page.locator('[data-action="reveal"]').click();await page.waitForSelector('.quiz-pin-map[data-area="radius"]');
 assert.equal(await page.locator('.quiz-pin-map .closer-pin.is-guess').count(),2);assert.match(await page.locator('.quiz-pin-map').innerText(),/Ada[\s\S]*Ben|Ben[\s\S]*Ada/);
 await page.screenshot({path:path.join(out,'pin-map-live.png'),fullPage:true});
 // Projector window: the map fills the free space without scrolling.
 const beamer=await context.newPage();beamer.on('pageerror',e=>errors.push(e.message));await beamer.setViewportSize({width:1280,height:720});
 await beamer.addInitScript(()=>{const t=setInterval(()=>{if(window.__session){window.__session.question_states[0].revealed=true;window.__session.question_states[0].locked=true;clearInterval(t);}},5);});
 await beamer.goto(base+'/apps/quiz-studio/live.html?session=live&view=beamer');await beamer.waitForSelector('.beamer-main .quiz-pin-map.is-beamer[data-area="radius"]');
 assert.equal(await beamer.locator('.quiz-pin-map .closer-pin.is-guess').count(),2);const mb=await beamer.locator('.quiz-pin-map').boundingBox();assert(mb.height>250,'map uses the projector height: '+mb.height);
 assert(await beamer.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth),'projector does not scroll');
 await beamer.screenshot({path:path.join(out,'pin-map-beamer.png')});await beamer.close();
 assert.deepEqual(errors,[]);console.log('PASS: quiz map pins: source choice, place/radius/country editor, kept map, student tap and reveal, teacher pins with names, projector');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
