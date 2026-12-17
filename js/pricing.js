/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import{auth,onAuthStateChanged}from'./cloud.js';
try{const t=localStorage.getItem('folio_theme');if(t&&t!=='dark')document.body.classList.add('theme-'+t)}catch(e){}
const TIERS={
  free:{name:'Free',badge:'No card required',tag:'Start reading and organizing',price:{m:'$0',y:'$0'},per:{m:'no payment needed',y:'no payment needed'},storage:'40 MB',ai:'10',decks:'3',
    features:['40 MB storage','PDF, PowerPoint, Word and EPUB reading','Highlighting, notes and spaced review','Read aloud','Folders and favorites','3 flashcard decks','10 AI actions a month']},
  pro:{name:'Pro',badge:'Best for students',tag:'AI help for your coursework',price:{m:'$4',y:'$25'},per:{m:'per month',y:'per year (about $2 a month)'},storage:'1 GB',ai:'150',decks:'Unlimited',
    features:['1 GB storage','Everything in Free','Unlimited flashcard decks','Lots of AI use: 150 actions a month','Chat with your documents, with page citations','Export notes and flashcards','Compare documents and extract pages']},
  ultra:{name:'Ultra',badge:'Heavy libraries',tag:'For heavy libraries',price:{m:'$9',y:'$70'},per:{m:'per month',y:'per year (about $6 a month)'},storage:'5 GB',ai:'300',decks:'Unlimited',
    features:['5 GB storage','Everything in Pro','Heavy AI use: 300 actions a month','Chat searches more of the document per question','Import whole folders']},
};
let user=null,ready=false,tier='pro',period='m';
const $=id=>document.getElementById(id);
const cta=$('d-cta'),msg=$('wait-msg'),ledger=$('ledger');
cta.disabled=true;
onAuthStateChanged(auth,u=>{user=u;if(!ready){ready=true;cta.disabled=false}});
const group=document.querySelector('.billing'),slide=group.querySelector('.slide');
const moveSlide=()=>{const a=group.querySelector('.active');slide.style.width=a.offsetWidth+'px';slide.style.transform=`translateX(${a.offsetLeft}px)`};
moveSlide();addEventListener('resize',moveSlide);document.fonts?.ready.then(moveSlide);
const replay=(el,cls)=>{el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls)};
const CHECK='<svg width="16" height="16" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 7.5l3.5 3.5L12 3.5"/></svg>';
// Everything written into the page here is fixed text from the table above.
function show(change){
  const t=TIERS[tier];
  for(const key of['name','badge','tag','storage','ai','decks'])$('d-'+key).textContent=t[key];
  $('d-price').textContent=t.price[period];$('d-per').textContent=t.per[period];
  cta.textContent=tier==='free'?'Open Fabliau':'Choose '+t.name;
  msg.textContent='';
  if(change==='billing')return replay($('d-price'),'pop');
  $('d-features').innerHTML=t.features.map((f,i)=>`<li class="${change?'in':''}" style="--i:${i}">${CHECK}<span>${f}</span></li>`).join('');
  if(change){ledger.classList.remove('enter');replay(ledger,'swap')}
}
document.querySelectorAll('.tier').forEach(b=>b.addEventListener('click',()=>{
  if(tier===b.dataset.tier)return;
  tier=b.dataset.tier;
  document.querySelectorAll('.tier').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-checked',x===b)});
  show('tier');
}));
document.querySelectorAll('[data-billing]').forEach(b=>b.addEventListener('click',()=>{
  period=b.dataset.billing;
  document.querySelectorAll('[data-billing]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',x===b)});
  moveSlide();
  document.querySelectorAll('.t-price[data-m]').forEach(el=>{el.textContent=el.dataset[period];replay(el,'pop')});
  show('billing');
}));
show();
cta.addEventListener('click',async()=>{
  if(tier==='free'){location.href='index.html';return}
  if(!user){
    try{sessionStorage.setItem('folio_next','pricing.html')}catch(e){}
    location.href='login.html';return;
  }
  cta.disabled=true;msg.textContent='Opening checkout…';
  try{
    const res=await fetch(window.FOLIO_AI_API+'/api/billing/checkout',{method:'POST',headers:{authorization:'Bearer '+await user.getIdToken(),'content-type':'application/json'},body:JSON.stringify({plan:tier,interval:period==='y'?'year':'month'})});
    const body=await res.json().catch(()=>({}));
    if(!res.ok||!/^https:\/\//.test(body.url||''))throw new Error(body.message||"Checkout isn't available right now.");
    location.href=body.url;
  }catch(e){msg.textContent=e.message==='Failed to fetch'?"Checkout couldn't be reached. Try again.":e.message;cta.disabled=false}
});
