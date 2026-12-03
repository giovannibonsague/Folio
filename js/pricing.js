import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,onAuthStateChanged}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
import{getDatabase,ref,set}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-database.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const app=initializeApp(cfg),auth=getAuth(app),db=getDatabase(app);
try{const t=localStorage.getItem('folio_theme');if(t&&t!=='dark')document.body.classList.add('theme-'+t)}catch(e){}
let billing='m',user=null,ready=false;
const buttons=document.querySelectorAll('[data-plan]'),msg=document.getElementById('wait-msg');
buttons.forEach(b=>b.disabled=true);
onAuthStateChanged(auth,u=>{user=u;if(!ready){ready=true;buttons.forEach(b=>b.disabled=false)}});
document.querySelectorAll('[data-billing]').forEach(b=>b.addEventListener('click',()=>{
  billing=b.dataset.billing;
  document.querySelectorAll('[data-billing]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',x===b)});
  document.querySelectorAll('[data-m]').forEach(el=>el.textContent=el.dataset[billing]);
}));
buttons.forEach(b=>b.addEventListener('click',async()=>{
  if(!user){
    try{sessionStorage.setItem('folio_next','pricing.html')}catch(e){}
    location.href='login.html';return;
  }
  b.disabled=true;msg.textContent='Saving…';msg.style.color='var(--text2)';
  try{
    await set(ref(db,`users/${user.uid}/waitlist`),{plan:b.dataset.plan,billing:billing==='y'?'yearly':'monthly',email:user.email,ts:Date.now()});
    msg.textContent=`You're on the ${b.dataset.plan==='pro'?'Pro':'Ultra'} waitlist.`;msg.style.color='var(--success)';
  }catch(e){msg.textContent="Couldn't save that. Please try again.";msg.style.color='var(--danger)'}
  b.disabled=false;
}));
