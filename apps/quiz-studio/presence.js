/* Quiz Studio · "away" marker for the party games. The player page reports when it becomes hidden (other app
   or tab, home screen, locked screen) and visible again; the host fetches who is away with each refresh and
   shows those rows in blue, in the ranking and on the projector. Only changes are sent. */
(function(){
 'use strict';
 function player({client,kind,ids}){
  let sent=null;
  function send(){
   const id=ids();if(!id)return;
   const away=document.visibilityState==='hidden';if(away===sent)return;sent=away;
   client.rpc('classroom_presence',{p_kind:kind,p_session_id:id.session,p_player_id:id.player,p_token:id.token,p_away:away}).then(r=>{if(r.error||r.data?.ok===false)sent=null;},()=>{sent=null;});
  }
  document.addEventListener('visibilitychange',send);
  window.addEventListener('pageshow',()=>{sent=null;send();});
  return {reset(){sent=null;send();}};
 }
 // Returns the set of away player ids, or null when unavailable (then the previous state is kept).
 async function host({client,kind,session}){
  try{const r=await client.rpc('classroom_presence_list',{p_kind:kind,p_session_id:session});if(r.error||!r.data?.ok)return null;return new Set(r.data.away||[]);}catch(e){return null;}
 }
 const legend='<p class="away-legend"><span aria-hidden="true"></span>Blau: hat die Spielseite gerade verlassen</p>';
 window.QuizPresence={player,host,legend};
})();
