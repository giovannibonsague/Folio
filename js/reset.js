/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,sendPasswordResetEmail}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const auth=getAuth(initializeApp(cfg));
document.getElementById('reset-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const msg=document.getElementById('reset-msg'),btn=document.getElementById('reset-btn');
  const done=()=>{msg.style.color='var(--success)';msg.textContent='If that email has an account, a reset link is on its way.'};
  btn.disabled=true;msg.textContent='';
  try{await sendPasswordResetEmail(auth,document.getElementById('reset-email').value.trim());done()}
  catch(ex){
    if(ex.code==='auth/user-not-found')done();
    else{msg.style.color='var(--danger)';msg.textContent='Could not send the link. Check the email address and try again.'}
  }
  btn.disabled=false;
});
