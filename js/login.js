/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,createUserWithEmailAndPassword,signInWithEmailAndPassword,onAuthStateChanged,updateProfile}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const auth=getAuth(initializeApp(cfg));
let signingUp=false;
function enterApp(){
  let next='';try{next=sessionStorage.getItem('folio_next')||'';sessionStorage.removeItem('folio_next')}catch(e){}
  // only ever return to one of our own pages
  location.replace(/^(index|files|history|account|pricing|ai|highlights|review)\.html(\?[\w=&%-]*)?$/.test(next)?next:'index.html');
}
onAuthStateChanged(auth,u=>{
  if(u){if(!signingUp)enterApp();return}
  clearTimeout(window._bootTimer);
  document.getElementById('boot-screen').style.display='none';
});

// ═══ LOGIN RATE LIMIT (localStorage) ═══
const LOGIN_LIMIT=300;
const LOGIN_LOCKOUT=2*60*60*1000; // 2 hours
function getLoginAttempts(){return JSON.parse(localStorage.getItem('folio_login_attempts')||'{"count":0,"since":0,"lockedUntil":0}')}
function setLoginAttempts(data){localStorage.setItem('folio_login_attempts',JSON.stringify(data))}
function checkLoginAllowed(){
  const d=getLoginAttempts();
  if(d.lockedUntil&&Date.now()<d.lockedUntil){
    const mins=Math.ceil((d.lockedUntil-Date.now())/60000);
    return{allowed:false,msg:`Too many attempts. Try again in ${mins} minute${mins!==1?'s':''}.`}
  }
  // Reset counter if lockout expired
  if(d.lockedUntil&&Date.now()>=d.lockedUntil){setLoginAttempts({count:0,since:Date.now(),lockedUntil:0})}
  return{allowed:true};
}
function recordLoginAttempt(success){
  if(success){setLoginAttempts({count:0,since:0,lockedUntil:0});return}
  const d=getLoginAttempts();
  d.count=(d.count||0)+1;
  if(!d.since)d.since=Date.now();
  if(d.count>=LOGIN_LIMIT){d.lockedUntil=Date.now()+LOGIN_LOCKOUT}
  setLoginAttempts(d);
  return{count:d.count,remaining:LOGIN_LIMIT-d.count,locked:d.count>=LOGIN_LIMIT};
}
function getRemainingAttempts(){
  const d=getLoginAttempts();return Math.max(0,LOGIN_LIMIT-(d.count||0));
}

function authTab(t){
  document.querySelectorAll('.auth-tab').forEach((el,i)=>el.classList.toggle('active',(i===0&&t==='login')||(i===1&&t==='signup')));
  document.getElementById('af-login').classList.toggle('active',t==='login');
  document.getElementById('af-signup').classList.toggle('active',t==='signup');
}
async function doLogin(){
  const chk=checkLoginAllowed();
  if(!chk.allowed){
    const errEl=document.getElementById('l-err');
    errEl.textContent=chk.msg;errEl.style.display='block';return;
  }
  const e=document.getElementById('l-email').value.trim(),p=document.getElementById('l-pw').value;
  const errEl=document.getElementById('l-err');errEl.style.display='none';
  try{
    await signInWithEmailAndPassword(auth,e,p);
    recordLoginAttempt(true);
    document.getElementById('login-attempts-warning').style.display='none';
  }catch(ex){
    const result=recordLoginAttempt(false);
    errEl.textContent=ex.message.replace(/Firebase: |(\(auth.*\))/g,'').trim();errEl.style.display='block';
    // Show attempt counter warning
    const warn=document.getElementById('login-attempts-warning');
    if(result&&!result.locked){
      warn.textContent=`${result.remaining} attempt${result.remaining!==1?'s':''} remaining before 2-hour lockout`;
      warn.style.display='block';
    } else if(result?.locked){
      warn.style.display='none';
    }
  }
}
async function doSignup(){
  const n=document.getElementById('s-name').value.trim(),e=document.getElementById('s-email').value.trim(),p=document.getElementById('s-pw').value;
  const err=document.getElementById('s-err');err.style.display='none';
  try{
    signingUp=true;
    const c=await createUserWithEmailAndPassword(auth,e,p);
    await updateProfile(c.user,{displayName:n});
    // Flag for onboarding
    sessionStorage.setItem('folio_new_user','1');
    enterApp(); // the dashboard then shows onboarding
  }
  catch(ex){signingUp=false;if(auth.currentUser){enterApp();return}err.textContent=ex.message.replace(/Firebase: |(\(auth.*\))/g,'').trim();err.style.display='block'}
}
Object.assign(window,{authTab,doLogin,doSignup});
