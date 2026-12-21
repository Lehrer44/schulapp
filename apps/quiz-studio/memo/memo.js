/* Merken: a picture is shown for a few seconds, hidden, then 1 to 3 questions about it.
   Supabase is authoritative for phases, the display time, the hidden picture, solutions and scoring. */
(function(){
 'use strict';
 const client=supabase.createClient('https://mqtcwiiawmuxrpkjfrfc.supabase.co','sb_publishable_eY5NBW8EJHuyO2Ic5S3HBQ_tSwErhp-');
 const app=document.getElementById('app'),message=document.getElementById('appMessage'),mode=document.body.dataset.bluffMode,params=new URLSearchParams(location.search);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const errors={NOT_AUTHENTICATED:'Bitte melde dich mit deinem Lehrerkonto an.',NOT_OWNER:'Dieser Bereich gehört zu einem anderen Lehrerkonto.',INVALID_TASKS:'Bitte prüfe die Fragen: 3 bis 200 Zeichen, eine Lösung je Frage, bei Auswahlfragen 2 bis 4 verschiedene Antworten und eine richtige.',INVALID_SECONDS:'Die Anzeigedauer muss zwischen 1 und 60 Sekunden liegen.',INVALID_IMAGE:'Bitte wähle ein Bild (PNG, JPEG oder WebP).',INVALID_ROUND_COUNT:'Wähle zwischen 1 und 30 Runden.',INVALID_SELECTION:'Wähle unterschiedliche Bilder aus.',NOT_ENOUGH_QUESTIONS:'Die Sammlung enthält dafür noch nicht genügend Bilder. Ergänze Bilder oder verringere die Rundenzahl.',NAME_TAKEN:'Dieser Name wird bereits verwendet. Wähle einen anderen Namen.',GAME_ALREADY_STARTED:'Das Spiel läuft bereits. Neue Spieler können erst beim nächsten Spiel beitreten.',ROOM_FULL:'Der Raum ist voll (maximal 50 Personen).',INVALID_JOIN_INPUT:'Prüfe Code und Namen.',SESSION_NOT_FOUND:'Dieser Raum ist nicht mehr verfügbar.',INVALID_PARTICIPANT_TOKEN:'Die Teilnahme konnte nicht bestätigt werden. Tritt bitte mit einem neuen Namen bei.',NEED_PLAYERS:'Zum Start muss mindestens eine Person beigetreten sein.',PHASE_CHANGED:'Die Spielphase hat sich geändert. Die Ansicht wird aktualisiert.',INVALID_ANSWER:'Bitte beantworte mindestens eine Frage. Zahlen bitte als Zahl eingeben, z. B. 7 oder 2,5.',IMAGE_HIDDEN:'Das Bild ist gerade ausgeblendet.',JOIN_RATE_LIMITED:'Zu viele Beitrittsversuche. Warte bitte eine Minute.',INVALID_ACTION:'Diese Aktion ist in der aktuellen Phase nicht möglich.'};
 const kinds={number:'Zahl',text:'Text',pin:'Pin auf dem Bild',choice:'Auswahl'};
 let state=null,room=params.get('session')||'',credentials=null,questions=[],busy=false,refreshing=false,channel=null,poll=null,lastSignature='',editing=null,draftTasks=[],draftImage=null,clockOffset=0,tick=null,expiredAt='';
 const thumbs=new Map(),drafts={};let picture=null; // picture: {key,url} of the current round while it may be shown
 const BEAMER=mode==='host'&&params.get('view')==='beamer';let beamerLink=null;
 let awayIds=new Set();const presence=mode==='player'&&window.QuizPresence?QuizPresence.player({client,kind:'memo',ids:()=>room&&credentials?.player?{session:room,player:credentials.player,token:credentials.token}:null}):null;
 function setConnectionStatus(status,text){
  const el=document.getElementById('bluffConnectionStatus');if(!el)return;
  if(!navigator.onLine){status='error';text='Offline. Die Synchronisation mit Supabase ist unterbrochen.';}
  el.dataset.state=status;el.textContent=status==='ready'?'Mit Supabase verbunden':text;
 }
 window.addEventListener('offline',()=>setConnectionStatus('error','Offline. Synchronisation nicht möglich.'));
 function say(text,success=false){message.textContent=text||'';message.classList.toggle('is-success',success);}
 function errorText(e){return errors[e.message]||e.message||'Verbindung fehlgeschlagen. Bitte erneut versuchen.';}
 async function rpc(name,args={}){
  let result;
  try{result=await client.rpc(name,args);if(result.error)throw Error(result.error.message);}
  catch(e){setConnectionStatus('error','Synchronisation mit Supabase fehlgeschlagen: '+errorText(e));throw e;}
  if(result.data?.ok===false)throw Error(result.data.error||'Aktion fehlgeschlagen');return result.data;
 }
 function parseNumber(text){const t=String(text??'').trim().replace(/\s/g,'').replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.');return /^-?\d+(\.\d+)?$/.test(t)?t:null;}
 function formatNumber(value){const n=Number(value);return Number.isFinite(n)?n.toLocaleString('de-DE',{maximumFractionDigits:3,useGrouping:Math.abs(n)>=10000}):'';}
 function header(sub,actions=''){if(mode==='player')return '';return '<header class="studio-header"><div class="studio-identity"><span class="studio-icon" aria-hidden="true">◉</span><div><h1 class="studio-title">Merken</h1>'+(sub?'<p class="bluff-subtitle">'+esc(sub)+'</p>':'')+'</div></div><div class="studio-actions">'+actions+'<a class="studio-home" href="../../../index.html" title="Zum Hauptdashboard" aria-label="Zum Hauptdashboard"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 9.5V20h5v-5.5h3V20h5V9.5"/></svg></a></div></header>';}
 function rules(){return '<ol class="bluff-rules"><li>Ein Bild wird für ein paar Sekunden gezeigt. Präge es dir gut ein!</li><li>Danach verschwindet das Bild und es kommen 1 bis 3 Fragen dazu: eine Zahl oder ein Wort eingeben, einen Pin auf das leere Bild setzen oder eine Antwort auswählen.</li><li>Richtig: <b>3 Punkte</b> je Frage. Bei Zahlen und Pins bekommt der Tipp, der am nächsten dran ist, ohne genau zu treffen, <b>1 Punkt</b>.</li></ol>';}
 async function requireTeacher(){const {data,error}=await client.auth.getUser();if(error||!data?.user){location.href='../../../login.html?next=apps%2Fquiz-studio%2Fmemo%2Findex.html';return false;}return true;}

 /* ---------- Sammlung (Bilder mit Fragen) ---------- */
 function taskSummary(t){return esc(t.question)+' <small>· '+kinds[t.kind]+(t.kind==='number'?': '+esc(formatNumber(t.answer)+(t.unit?' '+t.unit:'')):t.kind==='text'?': '+esc(t.answers.join(' / ')):t.kind==='choice'?': '+esc(t.options[t.correct]):'')+'</small>';}
 async function thumb(id){if(thumbs.has(id))return thumbs.get(id);const p=rpc('memo_question_image',{p_image_id:id}).then(d=>d.data).catch(()=>{thumbs.delete(id);return '';});thumbs.set(id,p);return p;}
 async function fillThumbs(){for(const img of app.querySelectorAll('img[data-thumb]')){const data=await thumb(img.dataset.thumb);if(data&&img.isConnected)img.src=data;}}
 async function loadLibrary(){const q=await rpc('memo_question_list');questions=q.questions;renderLibrary();setConnectionStatus('ready','Sammlung mit Supabase verbunden.');}
 function questionRows(){return questions.map(q=>'<article class="collection-row memo-row" data-question-id="'+q.id+'"><img class="memo-thumb" data-thumb="'+esc(q.image_id)+'" alt="Bild der Aufgabe" style="aspect-ratio:'+Number(q.aspect)+'"><div><p class="memo-meta">'+q.seconds+' s sichtbar · '+q.tasks.length+(q.tasks.length===1?' Frage':' Fragen')+'</p><ol class="memo-task-list">'+q.tasks.map(t=>'<li>'+taskSummary(t)+'</li>').join('')+'</ol></div><div class="bluff-row"><button data-action="edit-question" data-id="'+q.id+'">Bearbeiten</button><button class="danger" data-action="delete-question" data-id="'+q.id+'">Löschen</button></div></article>').join('')||'<p class="bluff-empty">Noch keine Bilder in der Sammlung.</p>';}
 function renderLibrary(){
  app.setAttribute('aria-busy','false');
  app.innerHTML=header('Sammlung','<a class="btn" href="../index.html">← Quiz Studio</a><button class="studio-primary" data-action="new-question">＋ Bild hinzufügen</button>')+
  '<section class="panel"><div class="library-heading"><h2>Deine Bilder</h2><span class="library-count">'+questions.length+' Bilder</span></div><section class="bluff-editor" id="questionEditor" hidden></section><div id="questionRows">'+questionRows()+'</div></section>';
  fillThumbs();
 }
 const blankTask=kind=>kind==='number'?{kind,question:'',answer:'',unit:''}:kind==='text'?{kind,question:'',answers:''}:kind==='pin'?{kind,question:'',x:null,y:null,radius:6}:{kind,question:'',options:['','',''],correct:0};
 function taskEditor(t,i){
  const head='<div class="memo-task-head"><h4>Frage '+(i+1)+'</h4><label class="memo-kind">Art <select data-task="'+i+'" data-field="kind">'+Object.entries(kinds).map(([k,l])=>'<option value="'+k+'"'+(t.kind===k?' selected':'')+'>'+l+'</option>').join('')+'</select></label>'+(draftTasks.length>1?'<button type="button" class="danger" data-action="remove-task" data-task="'+i+'" aria-label="Frage '+(i+1)+' entfernen">Entfernen</button>':'')+'</div>';
  let body='<label class="bluff-label" for="taskQuestion'+i+'">Frage</label><input id="taskQuestion'+i+'" class="bluff-input" maxlength="200" data-task="'+i+'" data-field="question" value="'+esc(t.question)+'" placeholder="'+(t.kind==='pin'?'z. B. Wo befand sich die Giraffe?':t.kind==='choice'?'z. B. Welche Farbe hatte das Auto?':t.kind==='text'?'z. B. Welches Tier war zu sehen?':'z. B. Wie viele Häuser waren zu sehen?')+'">';
  if(t.kind==='number')body+='<div class="bluff-fields"><div><label class="bluff-label" for="taskAnswer'+i+'">Lösung (Zahl)</label><input id="taskAnswer'+i+'" class="bluff-input" inputmode="decimal" autocomplete="off" data-task="'+i+'" data-field="answer" value="'+esc(t.answer)+'" placeholder="z. B. 4"></div><div><label class="bluff-label" for="taskUnit'+i+'">Einheit (optional)</label><input id="taskUnit'+i+'" class="bluff-input" maxlength="20" data-task="'+i+'" data-field="unit" value="'+esc(t.unit)+'" placeholder="z. B. Häuser"></div></div>';
  if(t.kind==='text')body+='<label class="bluff-label" for="taskAnswers'+i+'">Richtige Antworten (mehrere mit Komma trennen)</label><input id="taskAnswers'+i+'" class="bluff-input" data-task="'+i+'" data-field="answers" value="'+esc(t.answers)+'" placeholder="z. B. Giraffe, eine Giraffe"><p class="bluff-help">Groß-/Kleinschreibung und Leerzeichen spielen keine Rolle.</p>';
  if(t.kind==='choice')body+='<fieldset class="memo-options"><legend class="bluff-label">Antworten (die richtige anklicken)</legend>'+t.options.map((o,j)=>'<div class="memo-option"><input type="radio" name="taskCorrect'+i+'" data-task="'+i+'" data-field="correct" value="'+j+'"'+(t.correct===j?' checked':'')+' aria-label="Antwort '+(j+1)+' ist richtig"><input class="bluff-input" maxlength="100" data-task="'+i+'" data-field="option" data-option="'+j+'" value="'+esc(o)+'" placeholder="Antwort '+(j+1)+'" aria-label="Antwort '+(j+1)+'">'+(t.options.length>2?'<button type="button" class="memo-option-remove" data-action="remove-option" data-task="'+i+'" data-option="'+j+'" aria-label="Antwort '+(j+1)+' entfernen">×</button>':'')+'</div>').join('')+(t.options.length<4?'<button type="button" data-action="add-option" data-task="'+i+'">＋ Antwort</button>':'')+'</fieldset>';
  if(t.kind==='pin')body+=draftImage?'<p class="bluff-help">Die Schüler setzen ihren Pin später auf eine leere Fläche in derselben Größe.</p><div class="memo-pin-editor" data-pin-task="'+i+'">'+QuizPin.markup(pinQuestion(t),{editable:true,editor:true,showTarget:true})+'</div>':'<p class="bluff-help">Wähle zuerst oben ein Bild aus, dann kannst du die gesuchte Stelle festlegen.</p>';
  return '<section class="memo-task" data-task-box="'+i+'">'+head+body+'</section>';
 }
 const pinQuestion=t=>({media:{type:'image',data:draftImage.data,name:'Bild'},pinTarget:t.x!=null?{x:t.x,y:t.y,radius:t.radius}:null,pinAspect:draftImage.aspect});
 function renderEditor(){
  const box=document.getElementById('questionEditor');box.hidden=false;
  box.innerHTML='<h3 id="editorTitle">'+(editing?'Bild bearbeiten':'Neues Bild')+'</h3><form id="questionForm" novalidate><div class="memo-image-field"><div class="memo-preview">'+(draftImage?'<img src="'+esc(draftImage.data)+'" alt="Gewähltes Bild">':'<span>Noch kein Bild</span>')+'</div><div><label class="btn" for="memoImageInput">'+(draftImage?'Anderes Bild wählen':'Bild auswählen')+'</label><input id="memoImageInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden><p class="bluff-help">Oder ein Bild mit Strg+V einfügen. Große Bilder werden automatisch verkleinert.</p><label class="bluff-label" for="memoSeconds">Anzeigedauer in Sekunden</label><input id="memoSeconds" class="bluff-input memo-seconds" type="number" min="1" max="60" step="1" value="'+esc(box.dataset.seconds||8)+'"><p class="bluff-help">So lange ist das Bild sichtbar, bevor die Fragen kommen.</p></div></div>'+
   draftTasks.map(taskEditor).join('')+(draftTasks.length<3?'<button type="button" data-action="add-task">＋ Weitere Frage zu diesem Bild</button>':'')+
   '<div class="bluff-actions"><button class="studio-primary" type="submit">Speichern</button><button type="button" data-action="cancel-edit">Abbrechen</button></div><p id="questionSaveState" class="bluff-status" role="status"></p></form>';
  const form=document.getElementById('questionForm');form.onsubmit=saveQuestion;
  document.getElementById('memoSeconds').oninput=e=>{box.dataset.seconds=e.target.value;};
  document.getElementById('memoImageInput').onchange=e=>{const f=e.target.files?.[0];if(f)useImage(f);};
  form.oninput=form.onchange=e=>{const el=e.target,i=Number(el.dataset.task);if(!el.dataset.field||!draftTasks[i])return;const t=draftTasks[i],f=el.dataset.field;
   if(f==='kind'){if(e.type!=='change')return;draftTasks[i]={...blankTask(el.value),question:t.question};renderEditor();return;}
   if(f==='option')t.options[Number(el.dataset.option)]=el.value;else if(f==='correct')t.correct=Number(el.value);else t[f]=el.value;};
  box.querySelectorAll('[data-pin-task]').forEach(el=>{const i=Number(el.dataset.pinTask),t=draftTasks[i];QuizPin.mount(el.querySelector('[data-quiz-pin]'),pinQuestion(t),{editor:true,editable:true,showTarget:true,onChange:v=>{t.x=v.x;t.y=v.y;t.radius=Math.max(1,v.radius);},onAspect:()=>{}});});
 }
 // Pictures are reduced to at most 1600 px and stored as JPEG (small enough for every device), unless already small.
 function loadImage(src){return new Promise((ok,fail)=>{const img=new Image();img.onload=()=>ok(img);img.onerror=()=>fail(Error('INVALID_IMAGE'));img.src=src;});}
 async function useImage(file){
  if(!/^image\//.test(file.type)){say(errors.INVALID_IMAGE);return;}
  const raw=await new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>fail(Error('INVALID_IMAGE'));r.readAsDataURL(file);});
  const img=await loadImage(raw),w=img.naturalWidth,h=img.naturalHeight;if(!w||!h){say(errors.INVALID_IMAGE);return;}
  let data=raw;
  if(!/^data:image\/(png|jpeg|webp);base64,/.test(raw)||raw.length>700000||Math.max(w,h)>1600){
   const scale=Math.min(1,1600/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.round(w*scale);c.height=Math.round(h*scale);
   const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);data=c.toDataURL('image/jpeg',.85);
  }
  draftImage={data,aspect:Math.round(w/h*10000)/10000,changed:true};
  // Pins were placed on the previous picture; they stay in percent, so only check them again.
  renderEditor();say('Bild übernommen. Vergiss das Speichern nicht.',true);
 }
 async function openEditor(q){
  editing=q?.id??null;const box=document.getElementById('questionEditor');box.dataset.seconds=q?.seconds||8;
  draftTasks=q?q.tasks.map(t=>t.kind==='number'?{...t,answer:formatNumber(t.answer).replace(/\./g,'')}:t.kind==='text'?{...t,answers:t.answers.join(', ')}:t.kind==='choice'?{...t,options:[...t.options]}:{...t}):[blankTask('number')];
  draftImage=null;
  if(q){renderEditor();const data=await thumb(q.image_id);if(data&&editing===q.id)draftImage={data,aspect:Number(q.aspect),changed:false};}
  renderEditor();box.scrollIntoView({block:'start'});document.getElementById('taskQuestion0')?.focus({preventScroll:true});
 }
 function collectTasks(){
  return draftTasks.map(t=>{const base={kind:t.kind,question:String(t.question||'').trim()};
   if(t.kind==='number'){const n=parseNumber(t.answer);if(n===null)throw Error('Frage „'+(base.question||'ohne Text')+'“: Gib die Lösung als Zahl ein, z. B. 4 oder 2,5.');return {...base,answer:n,unit:String(t.unit||'').trim()};}
   if(t.kind==='text'){const answers=String(t.answers||'').split(',').map(s=>s.trim()).filter(Boolean);if(!answers.length)throw Error('Frage „'+(base.question||'ohne Text')+'“: Trage mindestens eine richtige Antwort ein.');return {...base,answers};}
   if(t.kind==='pin'){if(t.x==null)throw Error('Frage „'+(base.question||'ohne Text')+'“: Klicke auf die gesuchte Stelle im Bild.');return {...base,x:t.x,y:t.y,radius:Math.max(1,Math.min(50,Number(t.radius)||6))};}
   const options=t.options.map(o=>String(o||'').trim());if(options.some(o=>!o))throw Error('Frage „'+(base.question||'ohne Text')+'“: Bitte alle Antworten ausfüllen oder leere entfernen.');return {...base,options,correct:t.correct};});
 }
 async function saveQuestion(e){
  e.preventDefault();if(busy)return;const st=document.getElementById('questionSaveState');st.textContent='';
  if(!draftImage){st.textContent=errors.INVALID_IMAGE;return;}
  let tasks;try{tasks=collectTasks();}catch(err){st.textContent=err.message;return;}
  if(tasks.some(t=>t.question.length<3)){st.textContent='Jede Frage braucht mindestens 3 Zeichen.';return;}
  const seconds=Number(document.getElementById('memoSeconds').value);if(!(seconds>=1&&seconds<=60)||!Number.isInteger(seconds)){st.textContent=errors.INVALID_SECONDS;return;}
  busy=true;const button=e.submitter;if(button)button.disabled=true;
  try{await rpc('memo_question_save',{p_id:editing,p_image:draftImage.changed?draftImage.data:null,p_aspect:draftImage.aspect,p_seconds:seconds,p_tasks:tasks});thumbs.clear();await loadLibrary();say('Bild gespeichert.',true);}
  catch(err){st.textContent=errorText(err);}finally{busy=false;if(button)button.disabled=false;}
 }
 document.addEventListener('paste',e=>{if(mode!=='library'||document.getElementById('questionEditor')?.hidden!==false)return;const f=[...(e.clipboardData?.files||[])].find(x=>/^image\//.test(x.type));if(f){e.preventDefault();useImage(f);}});

 /* ---------- Beitreten ---------- */
 function getStored(){try{return JSON.parse(sessionStorage.getItem('memo.credentials.v1')||'null');}catch{return null;}}
 function token(){return [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
 function renderJoin(code=''){app.setAttribute('aria-busy','false');app.innerHTML='<div class="bluff-grid"><section class="panel"><h2>Merken · Beitreten</h2><form id="joinForm"><label class="bluff-label" for="roomCode">Raum-Code</label><input class="bluff-input bluff-code" id="roomCode" maxlength="5" minlength="5" pattern="[A-Za-z0-9]{5}" required autocapitalize="characters" autocomplete="off" value="'+esc((params.get('code')||code||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5))+'"><label class="bluff-label" for="playerName">Dein Name</label><input class="bluff-input" id="playerName" maxlength="40" required autocomplete="off"><button class="bluff-primary" type="submit" style="margin-top:18px">Beitreten →</button></form></section><aside class="panel"><h2>So funktioniert es</h2>'+rules()+'</aside></div>';
  document.getElementById('roomCode').oninput=e=>e.target.value=e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);
  document.getElementById('joinForm').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;e.submitter.disabled=true;try{const t=credentials?.token||token();const d=await rpc('memo_join',{p_code:document.getElementById('roomCode').value,p_name:document.getElementById('playerName').value.trim(),p_token:t});credentials={session:d.session_id,player:d.player_id,token:t,name:d.name,code:d.join_code};try{sessionStorage.setItem('memo.credentials.v1',JSON.stringify(credentials));}catch{}room=d.session_id;lastSignature='';say('');await refresh(true);connect();}catch(err){say(errorText(err));}finally{busy=false;e.submitter.disabled=false;}};
 }
 const kickIcon='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>';
 function kickButton(p){return mode==='host'&&!BEAMER?'<button type="button" class="kick-player" data-action="kick" data-id="'+esc(p.id)+'" aria-label="'+esc(p.name)+' entfernen" title="'+esc(p.name)+' entfernen">'+kickIcon+'</button>':'';}
 async function kickPlayer(id){if(busy||!room)return;busy=true;say('');try{await rpc('classroom_kick_player',{p_kind:'memo',p_session_id:room,p_player_id:id});await refresh(true);}catch(e){say(errorText(e));}finally{busy=false;}}
 function removed(){if(channel)client.removeChannel(channel);channel=null;clearInterval(poll);const code=credentials?.code||'';credentials=credentials?.token?{token:credentials.token,code}:null;try{sessionStorage.setItem('memo.credentials.v1',JSON.stringify(credentials));}catch{}state=null;room='';lastSignature='';dropPicture();renderJoin(code);setConnectionStatus('ready','Verbunden');say('Die Spielleitung hat dich aus dem Spiel entfernt. Du kannst mit einem anderen Namen wieder beitreten.');}

 /* ---------- Spiel ---------- */
 function leaderboard(){if(!state.players.length)return '<div class="bluff-empty">noch keine Teilnehmer</div>';return (state.players.some(p=>awayIds.has(p.id))?QuizPresence.legend:'')+'<div class="bluff-stack">'+state.players.map((p,i)=>{
  const answered=mode==='host'&&state.phase==='answer'&&p.answered;
  return '<div class="bluff-score '+(p.id===credentials?.player?'me ':'')+(awayIds.has(p.id)?'away ':'')+(answered?'has-answer':'')+'" data-player-id="'+esc(p.id)+'"><span>'+(state.phase==='ended'?1+state.players.filter(o=>Number(o.score)>Number(p.score)).length:i+1)+'</span><strong class="bluff-score-name">'+esc(p.name)+(answered?'<span class="visually-hidden"> · Antwort abgegeben</span>':'')+'</strong>'+kickButton(p)+'<b>'+p.score+' P</b></div>';
 }).join('')+'</div>';}
 const remaining=()=>state?.show_until?Math.max(0,(Date.parse(state.show_until)-(Date.now()+clockOffset))/1000):0;
 function countdown(){const s=state,left=remaining();return '<div class="memo-countdown" data-countdown role="timer" aria-label="Verbleibende Zeit"><span class="memo-countdown-bar"><span style="width:'+Math.min(100,100*left/(s.seconds||1)).toFixed(1)+'%"></span></span><b>'+Math.ceil(left)+' s</b></div>';}
 // Who may see the picture right now: devices unless only the projector shows it, the teacher views unless only the devices do.
 const visibleHere=()=>state.phase==='reveal'||(state.phase==='show'&&(mode==='player'?state.display!=='beamer':state.display!=='devices'));
 const pictureKey=()=>room+':'+state.round_index+':'+(state.phase==='reveal'?'reveal':'show');
 function dropPicture(){if(picture?.url?.startsWith('blob:'))URL.revokeObjectURL(picture.url);picture=null;}
 // The picture is fetched only while it may be shown and is forgotten as soon as it disappears.
 async function ensurePicture(){
  if(!state||!visibleHere()){dropPicture();return;}
  const key=pictureKey();if(picture?.key===key)return;dropPicture();picture={key,url:'',loading:true};
  try{const d=await rpc(mode==='host'?'memo_host_image':'memo_player_image',mode==='host'?{p_session_id:room}:{p_session_id:room,p_player_id:credentials.player,p_token:credentials.token});
   if(picture?.key!==key)return;const blob=await (await fetch(d.data)).blob();if(picture?.key!==key)return;picture={key,url:URL.createObjectURL(blob),data:d.data};renderGame();}
  catch(e){if(picture?.key===key)picture=null;}
 }
 function pictureMarkup(extra=''){return picture?.url?'<div class="memo-stage '+extra+'"><img class="memo-picture" src="'+esc(picture.url)+'" alt="Bild zum Einprägen" draggable="false"></div>':'<div class="memo-stage memo-stage-wait '+extra+'"><span>Bild wird geladen …</span></div>';}
 function showMain(){
  const s=state;if(visibleHere())return countdown()+pictureMarkup(BEAMER?'is-beamer':'');
  return countdown()+'<div class="memo-elsewhere"><span aria-hidden="true">'+(mode==='player'?'👀':'📱')+'</span><p>'+(mode==='player'?'Schau jetzt auf die Leinwand und präge dir das Bild ein!':'Das Bild wird gerade nur auf den Geräten der Schüler gezeigt.')+'</p></div>';
 }
 const blanks=new Map();
 // Empty board in the size of the picture for pin answers (grey with a faint grid).
 function blank(aspect){const k=String(aspect);if(blanks.has(k))return blanks.get(k);const c=document.createElement('canvas'),w=800,h=Math.max(40,Math.round(800/aspect));c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle='#eef2f0';g.fillRect(0,0,w,h);g.strokeStyle='#d4ddd8';g.lineWidth=1;for(let x=0;x<=w;x+=80){g.beginPath();g.moveTo(x+.5,0);g.lineTo(x+.5,h);g.stroke();}for(let y=0;y<=h;y+=80){g.beginPath();g.moveTo(0,y+.5);g.lineTo(w,y+.5);g.stroke();}const d=c.toDataURL('image/png');blanks.set(k,d);return d;}
 const pinQ=(src,t)=>({media:{type:'image',data:src,name:'Bild'},pinTarget:t&&t.x!=null?{x:Number(t.x),y:Number(t.y),radius:Number(t.radius)}:null,pinAspect:Number(state.aspect)});
 function draftFor(){const r=state.round_index;if(!drafts[r])drafts[r]=(state.own_answers||state.tasks.map(()=>null)).map(v=>v);return drafts[r];}
 function answerForm(){
  const s=state,d=draftFor(),sent=!!s.own_answers;
  return '<form id="answerForm" class="memo-answers" novalidate>'+s.tasks.map((t,i)=>{const v=d[i],id='answer'+i;let field='';
   if(t.kind==='number')field='<div class="closer-guess-row"><input id="'+id+'" class="bluff-input" inputmode="decimal" autocomplete="off" data-answer="'+i+'" value="'+(v!=null?esc(typeof v==='number'?formatNumber(v).replace(/\./g,''):v):'')+'" placeholder="Zahl eingeben">'+(t.unit?'<span class="closer-unit">'+esc(t.unit)+'</span>':'')+'</div>';
   else if(t.kind==='text')field='<input id="'+id+'" class="bluff-input" maxlength="100" autocomplete="off" data-answer="'+i+'" value="'+esc(v??'')+'" placeholder="Antwort eingeben">';
   else if(t.kind==='choice')field='<div class="memo-choices" role="radiogroup" aria-labelledby="'+id+'label">'+t.options.map((o,j)=>'<label class="memo-choice"><input type="radio" name="'+id+'" value="'+j+'" data-answer="'+i+'"'+(v===j?' checked':'')+'><span>'+esc(o)+'</span></label>').join('')+'</div>';
   else field='<div data-answer-pin="'+i+'" style="--memo-aspect:'+Number(s.aspect)+'">'+QuizPin.markup(pinQ(blank(s.aspect)),{answer:v,editable:true})+'</div>';
   return '<fieldset class="memo-answer"><legend id="'+id+'label"><span class="memo-num">'+(i+1)+'</span>'+(t.kind==='choice'||t.kind==='pin'?esc(t.question):'<label for="'+id+'">'+esc(t.question)+'</label>')+'</legend>'+field+'</fieldset>';}).join('')+
   '<button class="bluff-primary" type="submit" id="sendAnswers">'+(sent?'Antworten ändern':'Antworten abgeben')+'</button><p class="bluff-save-status" role="status">'+(sent?'✓ Gespeichert · bis zur Auflösung änderbar.':'Noch nicht abgegeben.')+'</p></form>';
 }
 function bindAnswers(){
  const form=document.getElementById('answerForm');if(!form)return;const d=draftFor();
  form.oninput=form.onchange=e=>{const el=e.target,i=Number(el.dataset.answer);if(Number.isNaN(i))return;d[i]=el.type==='radio'?Number(el.value):el.value;};
  form.querySelectorAll('[data-answer-pin]').forEach(el=>{const i=Number(el.dataset.answerPin);QuizPin.mount(el.querySelector('[data-quiz-pin]'),pinQ(blank(state.aspect)),{answer:d[i],editable:true,onChange:v=>{d[i]=v;}});});
  form.onsubmit=async e=>{e.preventDefault();let answers;try{answers=state.tasks.map((t,i)=>{const v=d[i];if(v==null||v==='')return null;if(t.kind==='number'){const n=typeof v==='number'?String(v):parseNumber(v);if(n===null)throw Error('Frage '+(i+1)+': '+errors.INVALID_ANSWER);return n;}return v;});}catch(err){say(err.message);return;}
   if(answers.every(v=>v==null)){say('Bitte beantworte mindestens eine Frage.');return;}
   await playerAction('memo_answer',{p_answers:answers});};
 }
 const isOwn=r=>r.id===credentials?.player;
 // Results per task after the reveal: solution, then the answers with points (host: everybody, player: own answer).
 function taskResult(t,i){
  const s=state,rows=s.results.filter(r=>r.answers[i]!==null),own=s.results.find(isOwn),pts=r=>Number(r.points?.[i]||0);
  const head='<h3 class="memo-result-q"><span class="memo-num">'+(i+1)+'</span>'+esc(t.question)+'</h3>';
  const ownLine=mode==='player'?'<p class="memo-own '+(own&&pts(own)?'is-good':'')+'">'+(own&&own.answers[i]!==null?(pts(own)===3?'Richtig! +3 Punkte':pts(own)===1?'Am nächsten dran: +1 Punkt':'Leider nicht richtig.'):'Keine Antwort.')+'</p>':'';
  if(t.kind==='pin'){
   const markers=(mode==='player'?rows.filter(isOwn):rows).map(r=>({id:r.id,name:mode==='player'?'Dein Pin':r.name,answer:r.answers[i],correct:pts(r)===3}));
   return head+(picture?.url?'<div data-result-pin="'+i+'">'+QuizPin.markup(pinQ(picture.data||picture.url,t),{showTarget:true,markers})+'</div>':'<div class="memo-stage memo-stage-wait"><span>Bild wird geladen …</span></div>')+ownLine;
  }
  let solution='';
  if(t.kind==='number')solution=formatNumber(t.answer)+(t.unit?' '+t.unit:'');
  if(t.kind==='text')solution=t.answers.join(' / ');
  if(t.kind==='choice'){
   return head+'<div class="memo-choice-results">'+t.options.map((o,j)=>{const who=rows.filter(r=>r.answers[i]===j);return '<div class="memo-choice-result'+(j===t.correct?' is-correct':'')+(own&&own.answers[i]===j?' is-own':'')+'"><span>'+esc(o)+(j===t.correct?' ✓':'')+'</span><b>'+who.length+'</b>'+(mode!=='player'&&who.length?'<small>'+who.map(r=>esc(r.name)).join(', ')+'</small>':'')+'</div>';}).join('')+'</div>'+ownLine;
  }
  const value=r=>t.kind==='number'?formatNumber(r.answers[i])+(t.unit?' '+t.unit:''):String(r.answers[i]);
  const list=mode==='player'?'':'<div class="closer-results">'+rows.slice().sort((a,b)=>pts(b)-pts(a)).map(r=>'<div class="closer-result'+(pts(r)===3?' is-best':'')+'"><span class="closer-result-name">'+esc(r.name)+'</span><span class="closer-result-value">'+esc(value(r))+'</span><span class="closer-result-distance">'+(pts(r)===3?'richtig':pts(r)===1?'am nächsten':'')+'</span><b class="closer-result-points">+'+pts(r)+' P</b></div>').join('')+'</div>';
  return head+'<p class="closer-answer">Lösung: <strong>'+esc(solution)+'</strong></p>'+(mode==='player'&&own&&own.answers[i]!==null?'<p class="memo-own-value">Deine Antwort: '+esc(value(own))+'</p>':'')+list+ownLine;
 }
 // Solution circles are drawn by QuizPin.mount once the boards are in the page.
 function mountResults(){app.querySelectorAll('[data-result-pin]').forEach(el=>{const t=state.tasks[Number(el.dataset.resultPin)];if(t&&picture?.url)QuizPin.mount(el.querySelector('[data-quiz-pin]'),pinQ(picture.data||picture.url,t),{showTarget:true});});}
 function revealMain(){const s=state,hasPin=s.tasks.some(t=>t.kind==='pin');return (hasPin?'':pictureMarkup(BEAMER?'is-beamer is-small':'is-small'))+s.tasks.map((t,i)=>'<section class="memo-result">'+taskResult(t,i)+'</section>').join('');}
 function questionsPreview(){return '<ol class="memo-question-preview">'+state.tasks.map(t=>'<li>'+esc(t.question)+'</li>').join('')+'</ol>';}
 function displayChoice(){const d=state.display,o=(v,l)=>'<label><input type="radio" name="memoDisplay" value="'+v+'"'+(d===v?' checked':'')+'> '+l+'</label>';return '<fieldset class="memo-display"><legend class="bluff-label">Wo wird das Bild gezeigt?</legend>'+o('both','Leinwand und Geräte')+o('beamer','Nur Leinwand (am fairsten im Klassenraum)')+o('devices','Nur Geräte der Schüler')+'</fieldset>';}
 function phaseActions(){const s=state,last=s.round_index+1>=s.round_count;
  if(s.phase==='show')return '<button class="bluff-primary" data-action="hide">Bild jetzt ausblenden</button>';
  if(s.phase==='answer')return '<button data-action="reshow">Bild nochmal zeigen</button><button class="bluff-primary" data-action="reveal">Auflösen</button>';
  if(s.phase==='reveal')return '<button class="bluff-primary" data-action="next">'+(last?'Endplatzierung anzeigen':'Nächstes Bild →')+'</button>';return '';}
 function roundMain(){
  const s=state;let m='<p class="bluff-help">Bild '+(s.round_index+1)+' von '+s.round_count+'</p>';
  if(s.phase==='show')m+='<h2 class="bluff-question">Präge dir das Bild ein!</h2>'+showMain();
  else if(s.phase==='answer')m+='<h2 class="bluff-question">Was weißt du noch?</h2>'+(mode==='player'?answerForm():questionsPreview()+'<p class="beamer-count">'+s.players.filter(p=>p.answered).length+' von '+s.players.length+' haben geantwortet</p>');
  else m+='<h2 class="bluff-question">Auflösung</h2>'+revealMain();
  return m;
 }
 function joinLink(){const u=new URL('../../../join.html',location.href);u.searchParams.set('code',state.join_code);u.searchParams.set('kind','memo');return u;}
 function presenter(){return mode==='host'&&!BEAMER&&!!beamerLink?.isOpen();}
 function renderBeamer(){
  const s=state,B=window.QuizBeamer;document.title='Beamer · Merken · Quiz Studio';
  const markup=s.phase==='lobby'?B.lobby({title:'Merken',code:s.join_code,url:joinLink().href,names:s.players.map(p=>({name:p.name,away:awayIds.has(p.id)}))}):s.phase==='ended'?B.final({title:'Merken',ranking:leaderboard()}):B.round({main:'<div class="beamer-top"><span>Bild '+(s.round_index+1)+' von '+s.round_count+'</span></div>'+roundMain().replace(/^<p class="bluff-help">[^<]*<\/p>/,''),ranking:leaderboard()});
  B.show(app,beamerLink,markup,joinLink().href);mountResults();
  app.querySelectorAll('.memo-picture,.quiz-pin-board img').forEach(img=>{if(!img.complete)img.addEventListener('load',()=>B.fit?.(app),{once:true});});
 }
 function renderGame(){
  if(!state)return;ensurePicture();
  if(BEAMER){renderBeamer();return;}app.classList.toggle('game-presenter',presenter());const s=state,host=mode==='host';
  const focus=document.activeElement?.id,lobbyHost=host&&s.phase==='lobby';let main='';
  if(s.phase==='ended')main='<h2 class="bluff-question">Endplatzierung</h2><div class="bluff-final-ranking">'+leaderboard()+'</div>';
  else if(s.phase!=='lobby')main=roundMain();
  const controls=host&&s.phase!=='ended'&&s.phase!=='lobby'?'<footer class="bluff-controls"><div class="bluff-actions">'+phaseActions()+'</div></footer>':'';
  const panel=lobbyHost?'<section class="panel memo-lobby">'+displayChoice()+'<button class="panel bluff-start-card" data-action="start" '+(s.players.length<1?'disabled':'')+'>Erstes Bild zeigen</button></section>':s.phase==='lobby'?'':'<section class="panel '+(host?'bluff-host-main':'bluff-player-main')+(s.phase==='ended'?' bluff-final-result':'')+'">'+main+controls+'</section>';
  const ranking=s.phase!=='ended'?'<aside class="bluff-stack '+(host?'live-sidebar':'bluff-player-standings')+'" aria-label="Rangliste"><section class="panel ranking-panel"><h2>Rangliste</h2>'+leaderboard()+'</section></aside>':'';
  app.innerHTML=(host?header(presenter()?'Beamer-Fenster offen':'','<button data-action="participation">Teilnahme</button>'+(window.QuizBeamer?QuizBeamer.button(presenter()):'')+(s.phase!=='ended'?'<button class="bluff-end" data-action="end">Beenden</button>':'<a class="btn" href="../index.html">Quiz Studio</a>')):'')+'<div class="bluff-grid'+(lobbyHost?' bluff-lobby':'')+(!host?' bluff-player-grid':'')+'">'+(!host&&s.phase==='lobby'?'<section class="panel"><h2>Wartelobby</h2><p>Du bist dabei. Gleich erscheint das erste Bild – schau genau hin!</p>'+rules()+'</section>':'')+panel+ranking+'</div>';
  app.setAttribute('aria-busy','false');bindAnswers();mountResults();
  const d=app.querySelector('.memo-display');if(d)d.onchange=e=>hostAction('display-'+e.target.value);
  if(focus){const el=document.getElementById(focus);if(el&&!el.disabled)el.focus({preventScroll:true});}
 }
 // Countdown between polls; when the time is up the next state call hides the picture on the server.
 function startTick(){clearInterval(tick);tick=setInterval(()=>{if(!state||state.phase!=='show')return;const left=remaining();app.querySelectorAll('[data-countdown]').forEach(el=>{el.querySelector('b').textContent=Math.ceil(left)+' s';el.querySelector('.memo-countdown-bar span').style.width=Math.min(100,100*left/(state.seconds||1)).toFixed(1)+'%';});
  const key=state.round_index+':'+state.show_until;if(left<=0&&expiredAt!==key){expiredAt=key;refresh(true);}},200);}
 function showParticipation(){
  const d=document.getElementById('participationDialog'),qr=d.querySelector('.bluff-qr');
  d.querySelector('.bluff-join-code').textContent=state.join_code;qr.replaceChildren();const u=joinLink();
  if(typeof QRCode==='function'){new QRCode(qr,{text:u.href,width:240,height:240,colorDark:'#329a77',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});qr.removeAttribute('title');}
  d.querySelector('[data-join-link]').href=u.href;d.showModal();
  d.querySelector('[data-close]').onclick=()=>{d.close();app.querySelector('[data-action="participation"]')?.focus();};
  d.onclose=()=>app.querySelector('[data-action="participation"]')?.focus();
 }
 async function refresh(force=false){if(refreshing||!room)return;refreshing=true;try{const sent=Date.now();const [next,away]=await Promise.all([rpc(mode==='host'?'memo_host_state':'memo_player_state',mode==='host'?{p_session_id:room}:{p_session_id:room,p_player_id:credentials.player,p_token:credentials.token}),mode==='host'&&window.QuizPresence?QuizPresence.host({client,kind:'memo',session:room}):null]);
  if(next.now)clockOffset=Date.parse(next.now)-(sent+Date.now())/2;
  if(away)awayIds=away;const signature=[[...awayIds].sort().join(','),next.revision,next.phase,next.round_index].join(':');state=next;if(force||signature!==lastSignature){lastSignature=signature;renderGame();if(!BEAMER)beamerLink?.refresh();}setConnectionStatus('ready','Verbunden');}
  catch(e){if(mode==='player'&&e.message==='INVALID_PARTICIPANT_TOKEN'){removed();return;}setConnectionStatus('error','Synchronisation mit Supabase fehlgeschlagen: '+errorText(e)+'. Automatischer erneuter Versuch.');if(!state){app.setAttribute('aria-busy','false');app.innerHTML=header('')+'<section class="panel"><p>Die Ansicht konnte nicht geladen werden.</p><button onclick="location.reload()">Erneut versuchen</button></section>';}}finally{refreshing=false;}}
 function connect(){presence?.reset();if(channel)client.removeChannel(channel);channel=client.channel('memo-signal-'+room).on('postgres_changes',{event:'UPDATE',schema:'public',table:'memo_live_signals',filter:'session_id=eq.'+room},()=>refresh()).subscribe(status=>{if(status==='SUBSCRIBED')refresh();});if(poll)clearInterval(poll);poll=setInterval(()=>refresh(),2000);startTick();}
 async function hostAction(action){if(busy||!state)return;busy=true;say('');const snapshot=state;try{await rpc('memo_host_action',{p_session_id:room,p_round:snapshot.round_index,p_phase:snapshot.phase,p_action:action});await refresh(true);}catch(e){say(errorText(e));await refresh(true);}finally{busy=false;}}
 async function playerAction(name,args){if(busy||!state)return;busy=true;say('');const buttons=[...app.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);try{await rpc(name,{p_session_id:room,p_player_id:credentials.player,p_token:credentials.token,p_round:state.round_index,...args});await refresh(true);say('Antworten gespeichert.',true);}catch(e){say(errorText(e));await refresh(true);}finally{busy=false;if(state)renderGame();}}
 app.addEventListener('click',async e=>{const button=e.target.closest('[data-action]');if(!button)return;const a=button.dataset.action;
  if(mode==='library'){
   const q=questions.find(q=>String(q.id)===button.dataset.id),i=Number(button.dataset.task);
   if(a==='new-question')openEditor(null);if(a==='edit-question')openEditor(q);if(a==='cancel-edit'){document.getElementById('questionEditor').hidden=true;editing=null;}
   if(a==='add-task'&&draftTasks.length<3){draftTasks.push(blankTask('number'));renderEditor();}
   if(a==='remove-task'){draftTasks.splice(i,1);renderEditor();}
   if(a==='add-option'&&draftTasks[i].options.length<4){draftTasks[i].options.push('');renderEditor();}
   if(a==='remove-option'){const t=draftTasks[i],j=Number(button.dataset.option);t.options.splice(j,1);if(t.correct>=t.options.length||t.correct===j)t.correct=0;else if(t.correct>j)t.correct--;renderEditor();}
   if(a==='delete-question'&&!busy&&confirm('Bild mit seinen Fragen wirklich aus deiner Sammlung löschen?')){busy=true;try{await rpc('memo_question_delete',{p_id:q.id});await loadLibrary();say('Bild gelöscht.',true);}catch(err){say(errorText(err));}finally{busy=false;}}
  }else if(mode==='host'){if(a==='kick'){await kickPlayer(button.dataset.id);return;}if(a==='beamer'){if(!await beamerLink?.open(beamerLink.url()))say('Das Beamer-Fenster wurde vom Browser blockiert. Bitte Pop-ups für diese Seite erlauben.');return;}if(a==='beamer-close'){beamerLink?.close();return;}if(a==='participation'){showParticipation();return;}if(a==='end'&&!confirm('Spiel für alle beenden? Bereits vergebene Punkte bleiben erhalten.'))return;await hostAction(a);}
 });
 window.addEventListener('online',()=>{setConnectionStatus('waiting','Verbindung mit Supabase wird erneut geprüft …');if(mode==='library')loadLibrary().catch(e=>setConnectionStatus('error',errorText(e)));else refresh(true);});window.addEventListener('pagehide',()=>{if(channel)client.removeChannel(channel);clearInterval(poll);clearInterval(tick);});
 (async()=>{try{if(mode==='library'){if(await requireTeacher())await loadLibrary();}else if(mode==='host'){if(!await requireTeacher())return;if(!room)throw Error('Wähle zuerst Bilder aus und erstelle eine Lobby.');beamerLink=window.QuizBeamer?.create({session:room,beamer:BEAMER,onChange:()=>{if(state)renderGame();},onRefresh:()=>refresh(true)})||null;await refresh(true);connect();}else{const old=getStored();if(old&&/^[a-f0-9]{64}$/.test(old.token||'')&&(!params.get('code')||old.code===params.get('code').toUpperCase())){credentials=old;room=old.session;await refresh(true);if(state){connect();return;}}credentials=old&&/^[a-f0-9]{64}$/.test(old.token||'')?{token:old.token,code:old.code}:null;room='';lastSignature='';renderJoin(old?.code);}}catch(e){say(errorText(e));setConnectionStatus('error','Verbindung fehlgeschlagen. Bitte erneut versuchen.');app.setAttribute('aria-busy','false');app.innerHTML=header('Gerade nicht erreichbar')+'<section class="panel"><p>Die Ansicht konnte nicht geladen werden. Deine gespeicherten Inhalte bleiben erhalten.</p><button onclick="location.reload()">Erneut versuchen</button></section>';}})();
})();
