// Pin pictures with a full class: the picture travels once per question, re-renders keep it, live start shrinks it.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results');fs.mkdirSync(out,{recursive:true});
const server=http.createServer((req,res)=>{const name=decodeURIComponent(new URL(req.url,'http://local').pathname).replace(/^\/SchulApp/,'');const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return}try{res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(file))}catch{res.writeHead(404);res.end()}});
// A large, detailed PNG (4000 × 2000 px, several MB as data URL), like a photographed map.
function fixtures(){
 const canvas=document.createElement('canvas');canvas.width=4000;canvas.height=2000;const c=canvas.getContext('2d');
 const img=c.createImageData(4000,2000);for(let i=0;i<img.data.length;i+=4){const v=(i*2654435761>>>0)%255;img.data[i]=v;img.data[i+1]=(v*7)%255;img.data[i+2]=(v*13)%255;img.data[i+3]=255;}c.putImageData(img,0,0);
 const data=canvas.toDataURL('image/png');
 const pin={id:'pin1',type:'pin',text:'Wo liegt der gesuchte Ort?',points:3,pinAspect:2,pinTarget:{x:60,y:30,radius:10},media:{type:'image',data,name:'Karte.png'}};
 const quiz={id:'quiz1',title:'Pin mit großem Bild',questions:[pin,{id:'q2',type:'truefalse',text:'Zweite Frage',points:1,correct:true}]};
 const owner='00000000-0000-4000-8000-000000000001';let polls=0;window.__calls=[];window.__bigSize=data.length;
 window.__session={id:'live',owner_id:owner,quiz_title:quiz.title,quiz_snapshot:quiz,current_index:0,status:'running',join_code:'ABCDE',question_states:[{mode:'classic',locked:false,revealed:false,opened_at:new Date().toISOString()},{mode:'classic',locked:false,revealed:false}],updated_at:'initial'};
 window.__client={auth:{async getUser(){return {data:{user:{id:owner}}}}},storage:{from(){return {async download(){return {error:{statusCode:404}}}}}},from(){const filters={};return {select(){return this},eq(k,v){filters[k]=v;return this},async maybeSingle(){return {data:{revision:1,payload:{quizzes:[structuredClone(quiz)]}}}},async single(){return {data:window.__session}}}},async rpc(name,args){
  window.__calls.push({name,args:name==='quiz_live_create'?{size:JSON.stringify(args).length,media:args.p_quiz.questions[0].media.data}:args});const session=window.__session;
  if(name==='classroom_join')return {data:{ok:true,session_id:'live',participant_id:'p1',join_code:'ABCDE'}};
  // The new server sends only a fingerprint; every poll changes the ranking, as when classmates answer.
  if(name==='quiz_live_student_state_secure'){polls++;const q={id:'pin1',type:'pin',text:pin.text,points:3,pinAspect:2,media_id:'abc123',media_name:'Karte.png'};return {data:{ok:true,status:'running',current_index:0,question_count:2,question:q,question_state:session.question_states[0],round_open:true,play_mode:'classic',locked:false,revealed:false,own_response:null,leaderboard:Array.from({length:27},(_,i)=>({name:'Kind '+i,score:0,answered:i<polls%27}))}};}
  if(name==='quiz_live_pin_media')return {data:{ok:true,question_index:args.p_question_index,media_id:'abc123',media:{type:'image',name:'Karte.png',data}}};
  if(name==='quiz_live_create')return {data:{ok:true,session_id:'created',title:quiz.title,join_code:'FGHIJ'}};
  if(name==='quiz_live_teacher_state')return {data:{ok:true,session,leaderboard:[],responses:[]}};
  return {data:{ok:true}};
 }};
}
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port+'/SchulApp';
 const browser=await chromium.launch({args:['--no-sandbox']}),context=await browser.newContext({viewport:{width:390,height:844}}),errors=[];
 try{
  await context.addInitScript(fixtures);await context.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:'window.supabase={createClient:()=>window.__client}'}));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/apps/quiz-studio/student.html?code=ABCDE');await page.locator('#studentName').fill('Ada');await page.locator('#joinForm button').click();
  const img=page.locator('[data-quiz-pin] .quiz-pin-board img');await img.waitFor();
  await page.waitForFunction(()=>{const i=document.querySelector('[data-quiz-pin] img');return i&&i.complete&&i.naturalWidth>0;});
  assert.match(await img.getAttribute('src'),/^blob:/,'The picture is kept as an object URL');
  await page.evaluate(()=>{window.__pinImg=document.querySelector('[data-quiz-pin] img');});
  // Ten more polls with a changing ranking: the picture is not fetched again and the element is not rebuilt.
  const before=await page.evaluate(()=>window.__calls.filter(c=>c.name==='quiz_live_student_state_secure').length);
  await page.waitForFunction(n=>window.__calls.filter(c=>c.name==='quiz_live_student_state_secure').length>=n+10,before,{timeout:30000});
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='quiz_live_pin_media').length),1,'Picture loaded exactly once');
  assert(await page.evaluate(()=>document.querySelector('[data-quiz-pin] img')===window.__pinImg&&window.__pinImg.isConnected),'Same picture element across re-renders (no flicker)');
  await page.locator('[data-quiz-pin] .quiz-pin-board').click({position:{x:120,y:40}});await page.locator('.quiz-pin-own:not([hidden])').waitFor();
  await page.screenshot({path:path.join(out,'pin-media-student.png'),fullPage:true});
  // Live start shrinks the picture before it is stored in the session.
  const teacher=await context.newPage();teacher.on('pageerror',e=>errors.push(e.message));await teacher.setViewportSize({width:1280,height:900});
  await teacher.goto(base+'/apps/quiz-studio/live.html?quiz=quiz1');
  await teacher.waitForFunction(()=>window.__calls.some(c=>c.name==='quiz_live_create'));
  const created=await teacher.evaluate(()=>window.__calls.find(c=>c.name==='quiz_live_create').args);
  const big=await teacher.evaluate(()=>window.__bigSize);
  assert.match(created.media,/^data:image\/jpeg;base64,/);assert(created.media.length<big/3,'Picture shrank from '+big+' to '+created.media.length+' characters');
  const dims=await teacher.evaluate(src=>new Promise(r=>{const i=new Image();i.onload=()=>r([i.naturalWidth,i.naturalHeight]);i.src=src;}),created.media);
  assert.deepEqual(dims,[1600,800],'Longest side 1600 px, aspect ratio unchanged');
  assert.deepEqual(errors,[]);
  console.log('PASS: pin picture fetched once per question, kept across re-renders, shrunk at live start ('+Math.round(big/1024)+' KB → '+Math.round(created.media.length/1024)+' KB)');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exit(1)});
