/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,onAuthStateChanged}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const auth=getAuth(initializeApp(cfg));
try{const t=localStorage.getItem('folio_theme');if(t&&t!=='dark')document.body.classList.add('theme-'+t)}catch(e){}
let user=null,ready=false;
const buttons=document.querySelectorAll('[data-plan]'),msg=document.getElementById('wait-msg');
buttons.forEach(b=>b.disabled=true);
onAuthStateChanged(auth,u=>{user=u;if(!ready){ready=true;buttons.forEach(b=>b.disabled=false)}});
const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
const group=document.querySelector('.billing'),pill=group.querySelector('.pill');
const movePill=()=>{const a=group.querySelector('.active');pill.style.width=a.offsetWidth+'px';pill.style.transform=`translateX(${a.offsetLeft}px)`};
movePill();addEventListener('resize',movePill);document.fonts?.ready.then(movePill);
// Counts the price from the old figure to the new one.
function count(el,to){
  const from=Number(el.textContent.slice(1)),start=performance.now();
  cancelAnimationFrame(el.frame);
  if(still){el.textContent='$'+to;return}
  const step=now=>{const t=Math.min(1,Math.max(0,(now-start)/450));el.textContent='$'+Math.round(from+(to-from)*(1-(1-t)**3));if(t<1)el.frame=requestAnimationFrame(step)};
  el.frame=requestAnimationFrame(step);
}
document.querySelectorAll('[data-billing]').forEach(b=>b.addEventListener('click',()=>{
  const billing=b.dataset.billing;
  document.querySelectorAll('[data-billing]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',x===b)});
  movePill();
  document.querySelectorAll('.price[data-m]').forEach(el=>count(el,Number(el.dataset[billing])));
  document.querySelectorAll('.per[data-m]').forEach(el=>{el.textContent=el.dataset[billing];el.classList.remove('swap');void el.offsetWidth;el.classList.add('swap')});
}));
// The light on each card follows the pointer.
document.querySelectorAll('.plan').forEach(card=>card.addEventListener('pointermove',e=>{
  const r=card.getBoundingClientRect();card.style.setProperty('--x',e.clientX-r.left+'px');card.style.setProperty('--y',e.clientY-r.top+'px');
}));
const seen=new IntersectionObserver(list=>list.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');seen.unobserve(e.target)}}),{threshold:.2});
document.querySelectorAll('.reveal').forEach(el=>seen.observe(el));
buttons.forEach(b=>b.addEventListener('click',async()=>{
  if(!user){
    try{sessionStorage.setItem('folio_next','pricing.html')}catch(e){}
    location.href='login.html';return;
  }
  const interval=group.querySelector('.active').dataset.billing==='y'?'year':'month';
  buttons.forEach(x=>x.disabled=true);msg.style.color='var(--text2)';msg.textContent='Opening checkout…';
  try{
    const res=await fetch(window.FOLIO_AI_API+'/api/billing/checkout',{method:'POST',headers:{authorization:'Bearer '+await user.getIdToken(),'content-type':'application/json'},body:JSON.stringify({plan:b.dataset.plan,interval})});
    const body=await res.json().catch(()=>({}));
    if(!res.ok||!/^https:\/\//.test(body.url||''))throw new Error(body.message||"Checkout isn't available right now.");
    location.href=body.url;
  }catch(e){msg.textContent=e.message==='Failed to fetch'?"Checkout couldn't be reached. Try again.":e.message;buttons.forEach(x=>x.disabled=false)}
}));
