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
 window.QuizBeamer={create,fit};
})();
