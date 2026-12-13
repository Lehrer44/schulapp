/* Quiz Studio · link between the teacher window and an optional projector window (?view=beamer).
   The projector reports itself when it opens and when it closes over a BroadcastChannel; the teacher view
   switches only on these messages, never on timers (browsers slow timers down in hidden windows).
   Used by the party games; the classic quiz (live.html) keeps its own copy of the same protocol. */
(function(){
 'use strict';
 // Shrinks the text of each [data-fit] area (via --fit) until it fits: nothing is cut off, nothing scrolls.
 function fit(root){
  (root||document).querySelectorAll('[data-fit]').forEach(el=>{
   let value=1;el.style.setProperty('--fit','1');
   while(value>0.35&&(el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1)){value-=0.05;el.style.setProperty('--fit',value.toFixed(2));}
  });
 }
 function create({session,beamer,onChange,onRefresh}){
  let channel=null,win=null,open=false;
  const set=on=>{if(open===on)return;open=on;onChange?.(on);};
  if(session&&'BroadcastChannel' in window){
   channel=new BroadcastChannel('quiz-beamer-'+session);
   channel.onmessage=e=>{
    const m=e.data||{};
    if(beamer){
     if(m.type==='close')window.close();
     if(m.type==='ping')channel.postMessage({type:'beamer-open'});
     if(m.type==='refresh')onRefresh?.();
    }else{
     if(m.type==='beamer-open')set(true);
     if(m.type==='beamer-closed'){win=null;set(false);}
    }
   };
   if(beamer){channel.postMessage({type:'beamer-open'});window.addEventListener('pagehide',()=>channel.postMessage({type:'beamer-closed'}));}
   else channel.postMessage({type:'ping'});
  }
  if(beamer){
   document.body.dataset.quizBeamer='';
   // Browsers only allow fullscreen after a click inside the window itself.
   document.addEventListener('click',()=>{if(!document.fullscreenElement)document.documentElement.requestFullscreen?.().catch(()=>{});});
   document.addEventListener('fullscreenchange',()=>document.querySelectorAll('[data-beamer-hint]').forEach(h=>{h.hidden=!!document.fullscreenElement;}));
   setTimeout(()=>document.body.setAttribute('data-beamer-hint-done',''),20000);
   let timer=null;window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(()=>fit(document),80);});
   document.fonts?.ready.then(()=>fit(document));
  }else{
   // A projector window closed by the browser itself (crash, window manager) is noticed through its handle.
   setInterval(()=>{if(open&&win&&win.closed){win=null;set(false);}},1000);
  }
  return {
   isOpen:()=>open,
   // window.open runs first, still inside the teacher's click; moving to the other screen needs the
   // browser's window-management permission (Chrome, Edge) and is skipped without it.
   async open(url){
    win=window.open(url,'quiz-beamer-'+session,'popup=yes,width=1280,height=720');
    if(!win)return false;
    set(true);
    try{
     if('getScreenDetails' in window){
      const details=await window.getScreenDetails(),other=details.screens.find(x=>x!==details.currentScreen&&!x.isPrimary)||details.screens.find(x=>x!==details.currentScreen);
      if(other&&win&&!win.closed){win.moveTo(other.availLeft,other.availTop);win.resizeTo(other.availWidth,other.availHeight);}
     }
    }catch(e){/* no permission: the window stays where the browser put it */}
    return true;
   },
   close(){channel?.postMessage({type:'close'});try{win?.close();}catch(e){}win=null;set(false);},
   refresh(){channel?.postMessage({type:'refresh'});},
   hint(){return document.fullscreenElement||document.body.hasAttribute('data-beamer-hint-done')?'':'<p class="beamer-hint" data-beamer-hint>Einmal in dieses Fenster klicken für Vollbild (oder F11)</p>';},
   url(){const u=new URL(location.href);u.search='';u.hash='';u.searchParams.set('session',session);u.searchParams.set('view','beamer');return u.href;},
   fit
  };
 }
 // Shared projector screens for the party games: lobby, round (content left, ranking right) and final ranking.
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function lobby({title,code,url,names}){
  const u=new URL(url);
  return '<div class="beamer-screen beamer-lobby"><section class="beamer-join" data-fit><h1 class="beamer-title">'+esc(title)+'</h1><div class="beamer-qr" data-beamer-qr></div><p class="beamer-url">'+esc(u.host+u.pathname)+'</p><p class="beamer-code-label">Code</p><div class="beamer-code">'+esc(code)+'</div></section><section class="beamer-players" data-fit><h2>'+names.length+' dabei</h2><div class="beamer-names">'+(names.length?names.map(n=>'<span class="beamer-name'+(n.away?' away':'')+'">'+esc(n.name)+'</span>').join(''):'<p class="beamer-wait">Wartet auf die ersten Namen …</p>')+'</div></section></div>';
 }
 function round({main,ranking}){return '<div class="beamer-screen same-beamer"><section class="beamer-main" data-fit>'+main+'</section><aside class="panel ranking-panel beamer-side" data-fit><h2>Rangliste</h2>'+ranking+'</aside></div>';}
 function final({title,ranking}){return '<div class="beamer-screen beamer-final"><h1 class="beamer-title">'+esc(title)+'</h1><section class="panel ranking-panel bluff-final-result same-beamer-final" data-fit><h2>Endplatzierung</h2><div class="bluff-final-ranking">'+ranking+'</div></section></div>';}
 function show(app,link,markup,qrUrl){
  app.innerHTML='<div class="beamer-stage beamer-window">'+markup+'</div>'+link.hint();app.setAttribute('aria-busy','false');
  app.querySelectorAll('[data-beamer-qr]').forEach(el=>{if(typeof QRCode==='function'){new QRCode(el,{text:qrUrl,width:360,height:360,colorDark:'#329a77',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});el.removeAttribute('title');}});
  fit(app);
 }
 function button(on){return '<button class="beamer-toggle'+(on?' is-on':'')+'" data-action="'+(on?'beamer-close':'beamer')+'" aria-pressed="'+on+'" title="'+(on?'Beamer-Fenster schließen und zur normalen Ansicht zurückkehren':'Reine Anzeige für den Beamer in einem eigenen Fenster öffnen')+'">'+(on?'Beamer schließen':'Beamer-Fenster')+'</button>';}
 window.QuizBeamer={create,fit,lobby,round,final,show,button};
})();
