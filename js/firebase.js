/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import{initializeApp}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-app.js";
import{getAuth,createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,onAuthStateChanged,updateProfile,deleteUser,reauthenticateWithCredential,EmailAuthProvider}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-auth.js";
import{getDatabase,ref,set,get,remove,push,update,onValue}from"https://www.gstatic.com/firebasejs/12.12.0/firebase-database.js";
const cfg={apiKey:"AIzaSyCIVXdfzyovmWgPTTzCdF4MvNvZEEempU0",authDomain:"group-chat-9f06f.firebaseapp.com",databaseURL:"https://group-chat-9f06f-default-rtdb.firebaseio.com",projectId:"group-chat-9f06f",storageBucket:"group-chat-9f06f.firebasestorage.app",messagingSenderId:"448025794493",appId:"1:448025794493:web:9a44237d247a63675724d4"};
const app=initializeApp(cfg);const auth=getAuth(app);const db=getDatabase(app);
window._FB={auth,db,ref,set,get,remove,push,update,onValue,createUserWithEmailAndPassword,signInWithEmailAndPassword,signOut,onAuthStateChanged,updateProfile,deleteUser,reauthenticateWithCredential,EmailAuthProvider};
onAuthStateChanged(auth,u=>{
  if(u){
    clearTimeout(window._bootTimer);
    document.getElementById('boot-screen').style.display='none';
    window._CU=u;
    notesLoaded=false; // reset so notes reload for this user
    loadData();updateAcctUI(u);renderHistory();
    const needsOnboard=sessionStorage.getItem('folio_new_user');
    if(needsOnboard){sessionStorage.removeItem('folio_new_user');showOnboard()}
  } else {
    window._CU=null;
    if(notesUnsubscribe){notesUnsubscribe();notesUnsubscribe=null;}
    const here=(location.pathname.split('/').pop()||'index.html')+location.search;
    try{sessionStorage.setItem('folio_next',here)}catch(e){}
    location.replace('login.html');
  }
});
