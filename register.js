import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getFirestore, doc, getDoc, collection, addDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDo_74q__VT249nTBhmJ7BYKOW06uViUkQ",
  authDomain: "volleylab-tournament.firebaseapp.com",
  projectId: "volleylab-tournament",
  storageBucket: "volleylab-tournament.firebasestorage.app",
  messagingSenderId: "368984394811",
  appId: "1:368984394811:web:84c7da699ae3cfcbc8201e"
};

const app = initializeApp(firebaseConfig);
const db  = getFirestore(app);

const params = new URLSearchParams(location.search);
const TID    = params.get('t') || 'default';
const T_REF  = doc(db, "open_tournaments", TID);

window.addEventListener('load', async () => {
  try {
    const snap = await getDoc(T_REF);
    const loadingEl = document.getElementById('reg-loading');
    const mainEl    = document.getElementById('reg-main');
    const closedEl  = document.getElementById('reg-closed');

    if (!snap.exists()) {
      loadingEl.style.display = 'none';
      closedEl.style.display  = 'block';
      document.getElementById('reg-closed-msg').textContent = 'Tournament not found.';
      return;
    }

    const data = snap.data();

    if (!data.regOpen) {
      loadingEl.style.display = 'none';
      closedEl.style.display  = 'block';
      document.getElementById('reg-closed-msg').textContent =
        'Registration for this tournament is currently closed.';
      return;
    }

    // Populate title
    document.title = `Register — ${data.title || 'Tournament'}`;
    document.getElementById('reg-title').innerHTML =
      (data.title || 'Tournament').replace(/(\w+)$/, '<em>$1</em>');
    document.getElementById('reg-subtitle').textContent =
      data.date ? `${data.date} · Fill in the form below to register your team` : 'Fill in the form below to register your team';

    // Populate categories
    const cats = (data.categories || []).filter(c => c.regOpen !== false);
    const sel  = document.getElementById('inp-cat');
    cats.forEach(c => {
      const o = document.createElement('option');
      o.value = c.id; o.textContent = c.name;
      sel.appendChild(o);
    });
    if (cats.length === 1) { sel.value = cats[0].id; sel.disabled = true; }
    if (cats.length === 0) {
      loadingEl.style.display = 'none';
      closedEl.style.display  = 'block';
      document.getElementById('reg-closed-msg').textContent = 'No categories are open for registration.';
      return;
    }

    // Store payment link for success screen
    window._paymentLink = data.paymentLink || '';

    loadingEl.style.display = 'none';
    mainEl.style.display    = 'block';

  } catch(e) {
    console.error(e);
    document.getElementById('reg-loading').innerHTML =
      '<p style="color:var(--red)">Failed to load tournament. Please try again.</p>';
  }
});

function validate() {
  let ok = true;
  const fields = [
    { id:'p1', inp:'inp-p1', msg:'Player 1 name is required' },
    { id:'p2', inp:'inp-p2', msg:'Player 2 name is required' },
    { id:'cat', inp:'inp-cat', msg:'Please select a category' },
    { id:'email', inp:'inp-email', msg:'Valid email is required' },
    { id:'phone', inp:'inp-phone', msg:'Phone number is required' },
  ];
  fields.forEach(({id, inp, msg}) => {
    const el  = document.getElementById(inp);
    const err = document.getElementById('err-'+id);
    const fld = document.getElementById('f-'+id);
    const val = el.value.trim();
    let errMsg = '';
    if (!val) errMsg = msg;
    else if (id === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) errMsg = 'Enter a valid email address';
    if (errMsg) { err.textContent = errMsg; fld.classList.add('error'); ok = false; }
    else        { err.textContent = '';     fld.classList.remove('error'); }
  });
  return ok;
}

window.submitReg = async function() {
  if (!validate()) return;

  const btn = document.getElementById('reg-submit-btn');
  const errEl = document.getElementById('reg-submit-err');
  btn.disabled = true;
  btn.textContent = 'Submitting…';
  errEl.style.display = 'none';

  try {
    const cat = document.getElementById('inp-cat');
    const catName = cat.options[cat.selectedIndex]?.text || '';
    await addDoc(collection(db, "open_tournaments", TID, "registrations"), {
      player1:  document.getElementById('inp-p1').value.trim(),
      player2:  document.getElementById('inp-p2').value.trim(),
      email:    document.getElementById('inp-email').value.trim(),
      phone:    document.getElementById('inp-phone').value.trim(),
      notes:    document.getElementById('inp-notes').value.trim(),
      categoryId:   document.getElementById('inp-cat').value,
      categoryName: catName,
      status: 'pending',
      paid:   false,
      createdAt: serverTimestamp()
    });

    // Show success
    document.getElementById('reg-form-card').style.display = 'none';
    const successCard = document.getElementById('reg-success-card');
    successCard.style.display = 'block';

    const payLink = window._paymentLink;
    if (payLink) {
      const payBtn = document.getElementById('reg-pay-link');
      payBtn.href = payLink;
      payBtn.style.display = 'inline-block';
    } else {
      document.getElementById('reg-no-pay-msg').style.display = 'block';
    }

  } catch(e) {
    console.error(e);
    btn.disabled = false;
    btn.textContent = 'Register Now';
    errEl.textContent = 'Submission failed. Please try again.';
    errEl.style.display = 'block';
  }
};
