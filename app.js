(() => {
'use strict';
const CFG = window.SPARVEREIN_CONFIG;
const MONATE = ['Jän','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eur = (n) => Number(n || 0).toLocaleString('de-AT', { style: 'currency', currency: 'EUR' });

firebase.initializeApp(CFG.firebase);
const auth = firebase.auth();
const db = firebase.firestore();

let members = [];          // {id, name, note}
let payments = {};         // key `${memberId}_${year}_${month}` -> amount
let penalty = CFG.strafeStandard;
let year = new Date().getFullYear();
let unsub = [];

// ---------- Hilfsfunktionen ----------
const now = new Date();
function monthsCounted(y) {
  if (y < now.getFullYear()) return 12;
  if (y === now.getFullYear()) return now.getMonth() + 1;
  return 0;
}
function amountOf(memberId, y, m) {
  return Number(payments[`${memberId}_${y}_${m}`] || 0);
}
function stats(memberId) {
  const counted = monthsCounted(year);
  let sum = 0, paid = 0;
  for (let m = 1; m <= 12; m++) {
    const a = amountOf(memberId, year, m);
    sum += a;
    if (m <= counted && a > 0) paid++;
  }
  const missing = counted - paid;
  const strafe = missing * penalty;
  return { sum, missing, strafe, auszahlung: sum - strafe, counted };
}
function sortedMembers() {
  return [...members].sort((a, b) => a.name.localeCompare(b.name, 'de-AT'));
}
function topSparer() {
  let best = null;
  for (const m of members) {
    const s = stats(m.id).sum;
    if (s > 0 && (!best || s > best.sum)) best = { name: m.name, sum: s };
  }
  return best;
}

// ---------- Anmeldung ----------
function showLogin(show) {
  $('#loginView').classList.toggle('hidden', !show);
  $('#appView').classList.toggle('hidden', show);
}
$('#loginBtn').addEventListener('click', async () => {
  $('#loginMsg').textContent = '';
  try {
    await auth.signInWithEmailAndPassword($('#loginMail').value.trim(), $('#loginPw').value);
  } catch (e) {
    $('#loginMsg').textContent = 'Anmeldung fehlgeschlagen. E-Mail oder Passwort prüfen.';
  }
});
$('#loginPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#loginBtn').click(); });
$('#logoutBtn').addEventListener('click', () => auth.signOut());

$('#vereinName').textContent = CFG.verein;
document.title = CFG.verein;

auth.onAuthStateChanged((user) => {
  unsub.forEach((f) => f());
  unsub = [];
  if (!user) { showLogin(true); return; }
  showLogin(false);
  unsub.push(db.collection('members').onSnapshot((snap) => {
    members = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, onErr));
  unsub.push(db.collection('payments').onSnapshot((snap) => {
    payments = {};
    snap.docs.forEach((d) => { const x = d.data(); payments[`${x.memberId}_${x.year}_${x.month}`] = x.amount; });
    render();
  }, onErr));
  unsub.push(db.doc('settings/main').onSnapshot((snap) => {
    if (snap.exists && typeof snap.data().penalty === 'number') penalty = snap.data().penalty;
    $('#penaltyInput').value = penalty;
    render();
  }, onErr));
});
function onErr(e) { alert('Datenbankfehler: ' + e.message); }

// ---------- Jahr und Tabs ----------
const ySel = $('#yearSel');
for (let y = now.getFullYear() + 1; y >= 2024; y--) {
  const o = document.createElement('option'); o.value = y; o.textContent = y; ySel.appendChild(o);
}
ySel.value = year;
ySel.addEventListener('change', () => { year = Number(ySel.value); render(); });

let tab = 'mitglieder';
function setTab(name) {
  tab = name;
  document.querySelectorAll('.tabbtn').forEach((x) => x.classList.toggle('on', x.dataset.tab === name));
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('hidden', s.id !== 'tab-' + name));
  render();
  window.scrollTo(0, 0);
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

// ---------- Einzahlung-Dialog (Plus-Knopf) ----------
function openPayDialog() {
  const sel = $('#dlgMember');
  sel.innerHTML = sortedMembers().map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
  $('#dlgMonth').innerHTML = MONATE.map((m, i) => `<option value="${i + 1}">${m} ${year}</option>`).join('');
  $('#dlgMonth').value = monthsCounted(year) || 1;
  $('#dlgAmount').value = '';
  if (!members.length) { alert('Bitte zuerst Mitglieder anlegen.'); return; }
  $('#payDialog').classList.remove('hidden');
  $('#dlgAmount').focus();
}
$('#plusBtn').addEventListener('click', openPayDialog);
$('#dlgCancel').addEventListener('click', () => $('#payDialog').classList.add('hidden'));
$('#dlgSave').addEventListener('click', async () => {
  const memberId = $('#dlgMember').value;
  const mo = Number($('#dlgMonth').value);
  const amount = Number(String($('#dlgAmount').value).replace(',', '.')) || 0;
  const id = `${memberId}_${year}_${mo}`;
  if (amount > 0) await db.collection('payments').doc(id).set({ memberId, year, month: mo, amount });
  else await db.collection('payments').doc(id).delete();
  $('#payDialog').classList.add('hidden');
});

// ---------- Mitglieder ----------
async function addMember(name, note) {
  name = name.trim();
  if (!name) return false;
  if (members.some((m) => m.name.toLowerCase() === name.toLowerCase())) {
    alert(name + ' gibt es schon.'); return false;
  }
  await db.collection('members').add({ name, note: (note || '').trim(), createdAt: firebase.firestore.FieldValue.serverTimestamp() });
  return true;
}
$('#addMemberBtn').addEventListener('click', async () => {
  if (await addMember($('#newName').value, $('#newNote').value)) {
    $('#newName').value = ''; $('#newNote').value = '';
  }
});
$('#newName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#addMemberBtn').click(); });

$('#csvFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (f) $('#csvText').value = await f.text();
});
$('#importBtn').addEventListener('click', async () => {
  const lines = $('#csvText').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let added = 0, skipped = 0;
  for (const line of lines) {
    const parts = line.split(/[;,\t]/).map((p) => p.replace(/^"|"$/g, '').trim());
    const name = parts[0];
    if (!name || /^name$/i.test(name)) continue;
    const note = parts.slice(1).join(' ');
    if (await addMember(name, note)) added++; else skipped++;
  }
  $('#importMsg').textContent = `${added} hinzugefügt, ${skipped} übersprungen (schon vorhanden).`;
  $('#csvText').value = ''; $('#csvFile').value = '';
});

async function removeMember(m) {
  if (!confirm(`„${m.name}“ und alle Einzahlungen dieser Person löschen?`)) return;
  const batch = db.batch();
  batch.delete(db.collection('members').doc(m.id));
  Object.keys(payments).filter((k) => k.startsWith(m.id + '_')).forEach((k) => {
    batch.delete(db.collection('payments').doc(k));
  });
  await batch.commit();
}

function renderMembers() {
  const tb = $('#memberTable tbody');
  if (!members.length) { tb.innerHTML = '<tr><td class="mut">Noch keine Mitglieder.</td></tr>'; return; }
  tb.innerHTML = sortedMembers().map((m) =>
    `<tr><td>${esc(m.name)}</td><td class="mut">${esc(m.note)}</td>` +
    `<td class="num"><button class="d" data-del="${m.id}">Löschen</button></td></tr>`).join('');
  tb.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () =>
    removeMember(members.find((x) => x.id === b.dataset.del))));
}

// ---------- Einzahlungen ----------
function renderPayments() {
  const thead = $('#payTable thead'), tb = $('#payTable tbody');
  thead.innerHTML = '<tr><th>Name</th>' + MONATE.map((m) => `<th class="num">${m}</th>`).join('') + '<th class="num">Summe</th></tr>';
  if (!members.length) { tb.innerHTML = '<tr><td>Noch keine Mitglieder.</td></tr>'; return; }
  tb.innerHTML = sortedMembers().map((m) => {
    const cells = MONATE.map((_, i) => {
      const v = amountOf(m.id, year, i + 1);
      return `<td class="num"><input class="amt" type="number" step="0.5" min="0" inputmode="decimal" ` +
        `data-m="${m.id}" data-mo="${i + 1}" value="${v ? v : ''}"></td>`;
    }).join('');
    return `<tr><td>${esc(m.name)}</td>${cells}<td class="num"><b>${eur(stats(m.id).sum)}</b></td></tr>`;
  }).join('');
  tb.querySelectorAll('input.amt').forEach((inp) => inp.addEventListener('change', async () => {
    const memberId = inp.dataset.m, mo = Number(inp.dataset.mo);
    const amount = Number(String(inp.value).replace(',', '.')) || 0;
    const id = `${memberId}_${year}_${mo}`;
    if (amount > 0) {
      await db.collection('payments').doc(id).set({ memberId, year, month: mo, amount });
    } else {
      await db.collection('payments').doc(id).delete();
    }
  }));
}

// ---------- Übersicht ----------
function renderOverview() {
  const counted = monthsCounted(year);
  $('#overviewNote').textContent = counted === 0
    ? `Für ${year} gibt es noch keine abgeschlossenen Monate.`
    : `Strafgeld: ${eur(penalty)} pro fehlendem Monat, berechnet bis ${MONATE[counted - 1]} ${year}. Auszahlung = Einzahlungen − Strafgeld.`;
  $('#yearLabel2').textContent = year;
  const top = topSparer();
  const b = $('#topBanner');
  if (top) { b.classList.remove('hidden'); b.innerHTML = `🏆 <b>Top-Sparer ${year}:</b> ${esc(top.name)} mit ${eur(top.sum)}`; }
  else b.classList.add('hidden');

  const thead = $('#overviewTable thead'), tb = $('#overviewTable tbody'), tf = $('#overviewTable tfoot');
  thead.innerHTML = '<tr><th>Name</th><th class="num">Eingezahlt</th><th class="num">Fehlende Monate</th><th class="num">Strafgeld</th><th class="num">Auszahlung</th></tr>';
  let tSum = 0, tStrafe = 0, tAus = 0;
  tb.innerHTML = sortedMembers().map((m) => {
    const s = stats(m.id);
    tSum += s.sum; tStrafe += s.strafe; tAus += s.auszahlung;
    const cls = s.missing > 0 ? 'warn' : 'ok';
    const star = top && top.name === m.name ? ' 🏆' : '';
    return `<tr><td>${esc(m.name)}${star}</td><td class="num">${eur(s.sum)}</td>` +
      `<td class="num ${cls}">${s.missing}</td><td class="num">${eur(s.strafe)}</td>` +
      `<td class="num"><b>${eur(s.auszahlung)}</b></td></tr>`;
  }).join('') || '<tr><td>Noch keine Mitglieder.</td></tr>';
  tf.innerHTML = members.length
    ? `<tr><th>Gesamt</th><th class="num">${eur(tSum)}</th><th></th><th class="num">${eur(tStrafe)}</th><th class="num">${eur(tAus)}</th></tr>`
    : '';
}

// ---------- Druck ----------
function renderPrint() {
  $('#printTitle').textContent = `Sparliste ${year} – ${CFG.verein}`;
  $('#printTable thead').innerHTML = '<tr><th>Name</th><th class="num">Gespart</th></tr>';
  let total = 0;
  $('#printTable tbody').innerHTML = sortedMembers().map((m) => {
    const s = stats(m.id).sum; total += s;
    return `<tr><td>${esc(m.name)}</td><td class="num">${eur(s)}</td></tr>`;
  }).join('');
  $('#printTable tfoot').innerHTML = `<tr><th>Gesamt</th><th class="num">${eur(total)}</th></tr>`;
}
$('#printBtn').addEventListener('click', () => window.print());

// ---------- Einstellungen ----------
$('#savePenaltyBtn').addEventListener('click', async () => {
  const v = Number(String($('#penaltyInput').value).replace(',', '.'));
  if (isNaN(v) || v < 0) { alert('Bitte einen gültigen Betrag eingeben.'); return; }
  await db.doc('settings/main').set({ penalty: v }, { merge: true });
  alert('Gespeichert.');
});

// ---------- Export ----------
$('#exportBtn').addEventListener('click', () => {
  const rows = [['Name', 'Notiz', ...MONATE.map((m) => m + ' ' + year), 'Summe', 'Fehlende Monate', 'Strafgeld', 'Auszahlung']];
  sortedMembers().forEach((m) => {
    const s = stats(m.id);
    rows.push([m.name, m.note, ...MONATE.map((_, i) => String(amountOf(m.id, year, i + 1)).replace('.', ',')),
      String(s.sum).replace('.', ','), s.missing, String(s.strafe).replace('.', ','), String(s.auszahlung).replace('.', ',')]);
  });
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `sparverein-${year}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
});

// ---------- Rendern ----------
function render() {
  $('#yearLabel1').textContent = year;
  if (tab === 'mitglieder') renderMembers();
  if (tab === 'einzahlungen') renderPayments();
  if (tab === 'uebersicht') renderOverview();
  if (tab === 'druck') renderPrint();
  if (tab === 'einstellungen') $('#penaltyInput').value = penalty;
  if (tab !== 'uebersicht') {
    const top = topSparer(), b = $('#topBanner');
    if (top) { b.classList.remove('hidden'); b.innerHTML = `🏆 <b>Top-Sparer ${year}:</b> ${esc(top.name)} mit ${eur(top.sum)}`; }
    else b.classList.add('hidden');
  }
}
})();
