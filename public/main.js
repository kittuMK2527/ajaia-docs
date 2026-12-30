const $ = (id) => document.getElementById(id);
let me = null;
let current = null; // { id, role, updated_at }
let saveTimer = null;
let dirty = false;

const quill = new Quill('#editor', {
  theme: 'snow',
  placeholder: 'Start writing…',
  // Must match ALLOWED_FORMATS in app.js; anything else (embeds, code blocks) is dropped on paste and import.
  formats: ['bold', 'italic', 'underline', 'link', 'header', 'list'],
  modules: {
    toolbar: [[{ header: [1, 2, 3, false] }], ['bold', 'italic', 'underline'], [{ list: 'ordered' }, { list: 'bullet' }], ['link', 'clean']],
  },
});

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...opts.headers } });
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3500);
}

const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// ---------- auth ----------
async function showLogin() {
  $('app').hidden = true;
  $('login').hidden = false;
  const users = await api('/api/users');
  $('user-buttons').replaceChildren(...users.map((u) => {
    const b = document.createElement('button');
    b.innerHTML = `<strong></strong><small></small>`;
    b.querySelector('strong').textContent = u.name;
    b.querySelector('small').textContent = u.email;
    b.onclick = async () => { me = await api('/api/login', { method: 'POST', body: JSON.stringify({ email: u.email }) }); start(); };
    return b;
  }));
}

$('logout').onclick = async () => {
  await flushSave();
  await api('/api/logout', { method: 'POST' });
  me = null; current = null; location.hash = '';
  showLogin();
};

// ---------- document lists ----------
async function refreshLists() {
  const { owned, shared } = await api('/api/docs');
  const render = (ul, docs, sharedList) => {
    ul.replaceChildren(...(docs.length ? docs.map((d) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `#/doc/${d.id}`;
      a.className = current?.id === d.id ? 'active' : '';
      a.textContent = d.title;
      const s = document.createElement('small');
      s.textContent = sharedList ? `${d.owner_name} · ${d.role === 'editor' ? 'can edit' : 'view only'}` : `Edited ${when(d.updated_at)}`;
      a.append(s);
      li.append(a);
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'none', textContent: sharedList ? 'Nothing shared with you yet' : 'No documents yet' })]));
  };
  render($('owned'), owned, false);
  render($('shared'), shared, true);
}

// ---------- open / edit / save ----------
async function openDoc(id) {
  await flushSave();
  let doc;
  try { doc = await api(`/api/docs/${id}`); } catch (e) { toast(e.message); location.hash = ''; return; }
  current = { id: doc.id, role: doc.role, updated_at: doc.updated_at, shares: doc.shares };
  $('empty').hidden = true;
  $('editor-wrap').hidden = false;
  $('title').value = doc.title;
  quill.setContents(doc.content, 'silent');
  const canEdit = doc.role !== 'viewer';
  quill.enable(canEdit);
  $('title').disabled = !canEdit;
  document.querySelector('.ql-toolbar').hidden = !canEdit;
  $('share-btn').hidden = $('delete-doc').hidden = doc.role !== 'owner';
  $('banner').hidden = canEdit;
  $('banner').textContent = canEdit ? '' : `View only: ${doc.owner.name} shared this with you as a viewer.`;
  $('meta').textContent = doc.role === 'owner' ? `Owned by you · ${shareSummary(doc.shares)}` : `Owned by ${doc.owner.name} · you ${doc.role === 'editor' ? 'can edit' : 'can view'}`;
  setStatus(`Saved ${when(doc.updated_at)}`);
  dirty = false;
  refreshLists();
}

const shareSummary = (shares) => (shares?.length ? `shared with ${shares.length} ${shares.length === 1 ? 'person' : 'people'}` : 'private');
const setStatus = (s) => ($('status').textContent = s);

function scheduleSave() {
  if (!current || current.role === 'viewer') return;
  dirty = true;
  setStatus('Unsaved changes…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 800);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty || !current) return;
  dirty = false;
  const title = $('title').value.trim() || 'Untitled document';
  setStatus('Saving…');
  try {
    const doc = await api(`/api/docs/${current.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title, content: quill.getContents(), base_updated_at: current.updated_at }),
    });
    current.updated_at = doc.updated_at;
    setStatus(`Saved ${when(doc.updated_at)}`);
    refreshLists();
  } catch (e) {
    dirty = true;
    setStatus('Not saved');
    toast(e.status === 409 ? e.message : `Save failed: ${e.message}`);
  }
}

quill.on('text-change', (_d, _o, source) => source === 'user' && scheduleSave());
$('title').addEventListener('input', scheduleSave);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); dirty = true; flushSave(); }
});
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

$('new-doc').onclick = async () => {
  const doc = await api('/api/docs', { method: 'POST', body: JSON.stringify({ title: 'Untitled document' }) });
  location.hash = `#/doc/${doc.id}`;
  setTimeout(() => $('title').select(), 50);
};

$('delete-doc').onclick = async () => {
  if (!confirm(`Delete "${$('title').value}"? This cannot be undone.`)) return;
  await api(`/api/docs/${current.id}`, { method: 'DELETE' });
  current = null; dirty = false; location.hash = '';
  $('editor-wrap').hidden = true; $('empty').hidden = false;
  refreshLists();
};

// ---------- import ----------
$('import-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) return toast('File is larger than 2 MB');
  try {
    const { title, html } = await api('/api/import', {
      method: 'POST',
      headers: { 'content-type': file.type || 'application/octet-stream', 'x-filename': encodeURIComponent(file.name) },
      body: file,
    });
    // Quill turns HTML into its own delta, keeping only formats it supports (headings, bold, lists…) and dropping the rest.
    const content = quill.clipboard.convert({ html });
    const doc = await api('/api/docs', { method: 'POST', body: JSON.stringify({ title, content }) });
    toast(`Imported "${file.name}"`);
    location.hash = `#/doc/${doc.id}`;
  } catch (err) { toast(err.message); }
};

// ---------- sharing ----------
async function renderShareDialog() {
  const users = await api('/api/users');
  const taken = new Set([me.id, ...(current.shares || []).map((s) => s.user_id)]);
  $('share-email').replaceChildren(...users.filter((u) => !taken.has(u.id)).map((u) => new Option(`${u.name} (${u.email})`, u.email)));
  $('share-add').disabled = !$('share-email').options.length;
  $('share-list').replaceChildren(
    Object.assign(document.createElement('li'), { textContent: `${me.name} (you) · Owner` }),
    ...(current.shares || []).map((s) => {
      const li = document.createElement('li');
      li.textContent = `${s.name} · ${s.role === 'editor' ? 'Can edit' : 'Can view'}`;
      const rm = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Remove', className: 'link' });
      rm.onclick = async () => { current.shares = await api(`/api/docs/${current.id}/shares/${s.user_id}`, { method: 'DELETE' }); afterShareChange(); };
      li.append(rm);
      return li;
    }),
  );
}

function afterShareChange() {
  $('meta').textContent = `Owned by you · ${shareSummary(current.shares)}`;
  renderShareDialog();
}

$('share-btn').onclick = async () => { $('share-error').textContent = ''; await renderShareDialog(); $('share-dialog').showModal(); };
$('share-add').onclick = async () => {
  try {
    current.shares = await api(`/api/docs/${current.id}/shares`, { method: 'POST', body: JSON.stringify({ email: $('share-email').value, role: $('share-role').value }) });
    $('share-error').textContent = '';
    afterShareChange();
  } catch (e) { $('share-error').textContent = e.message; }
};

// ---------- export ----------
function deltaToMarkdown(delta) {
  const lines = [];
  let line = '';
  let n = 0;
  for (const op of delta.ops) {
    if (typeof op.insert !== 'string') continue;
    const a = op.attributes || {};
    const parts = op.insert.split('\n');
    parts.forEach((text, i) => {
      if (text) {
        let t = text;
        if (a.bold) t = `**${t}**`;
        if (a.italic) t = `*${t}*`;
        if (a.underline) t = `<u>${t}</u>`;
        if (a.link) t = `[${t}](${a.link})`;
        line += t;
      }
      if (i < parts.length - 1) { // a newline ends the line; its attributes are the line's block format
        n = a.list === 'ordered' ? n + 1 : 0;
        const prefix = a.header ? '#'.repeat(a.header) + ' ' : a.list === 'bullet' ? '- ' : a.list === 'ordered' ? `${n}. ` : '';
        lines.push(prefix + line);
        line = '';
      }
    });
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

$('export-md').onclick = () => {
  const blob = new Blob([deltaToMarkdown(quill.getContents())], { type: 'text/markdown' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${$('title').value || 'document'}.md` });
  a.click();
  URL.revokeObjectURL(a.href);
};

// ---------- routing ----------
function route() {
  const m = location.hash.match(/^#\/doc\/([\w-]+)$/);
  if (m) openDoc(m[1]);
  else { $('editor-wrap').hidden = true; $('empty').hidden = false; current = null; refreshLists(); }
}

async function start() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('me-name').textContent = me.name;
  window.onhashchange = route;
  route();
}

(async () => {
  try { me = await api('/api/me'); start(); } catch { showLogin(); }
})();
