import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,onAuthStateChanged}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const auth=getAuth(initializeApp(cfg));
try{const t=localStorage.getItem('folio_theme');if(t&&t!=='dark')document.body.classList.add('theme-'+t)}catch(e){}
let user=null,ready=false;
const buttons=document.querySelectorAll('[data-plan]'),msg=document.getElementById('wait-msg');
buttons.forEach(b=>b.disabled=true);
onAuthStateChanged(auth,u=>{user=u;if(!ready){ready=true;buttons.forEach(b=>b.disabled=false)}});
document.querySelectorAll('[data-billing]').forEach(b=>b.addEventListener('click',()=>{
  const billing=b.dataset.billing;
  document.querySelectorAll('[data-billing]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',x===b)});
  document.querySelectorAll('[data-m]').forEach(el=>el.textContent=el.dataset[billing]);
}));
buttons.forEach(b=>b.addEventListener('click',()=>{
  if(!user){
    try{sessionStorage.setItem('folio_next','pricing.html')}catch(e){}
    location.href='login.html';return;
  }
  // TODO before launch: start checkout here with the chosen plan and billing period
  msg.textContent="Checkout isn't connected yet.";msg.style.color='var(--text2)';
}));
