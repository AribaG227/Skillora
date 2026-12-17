/* Phase 3 reliability helpers: (1) visible warnings when browser storage fails, (2) form drafts that
   survive page changes. Nothing here deletes or overwrites saved user data.
   Every caller guards with `typeof Reliability !== 'undefined'`, so the app still works without this file. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Reliability = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- Storage notices ---------- */
  // kind: 'local' (localStorage), 'idb' (IndexedDB / My Journey), 'sync' (roadmap progress not yet in My Journey)
  const TITLES = { local: 'Changes not saved in this browser', idb: 'Not saved to My Journey', sync: 'Roadmap progress not synced yet' };

  function classify(error) {
    const name = error && error.name, code = error && error.code, text = String((error && error.message) || '');
    if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014 || /quota|storage is full|disk is full/i.test(text)) return 'full';
    if (name === 'SecurityError' || /unavailable|not allowed|denied|blocked|private/i.test(text)) return 'blocked';
    return 'failed';
  }

  const MESSAGES = {
    local: {
      full: 'This browser’s storage is full, so your latest changes are only kept until you close or reload this tab. Delete a saved resume or your profile photo to free space; Skillora saves again automatically.',
      blocked: 'Your browser is blocking storage (private mode or a privacy setting). Skillora still works, but nothing you enter will be kept after you close or reload this tab.',
      failed: 'Skillora could not save your latest changes in this browser. They are kept until you close or reload this tab.',
      corrupt: 'The data saved in this browser could not be read, so Skillora started with an empty workspace. A backup copy of the unreadable data was kept in this browser’s storage.'
    },
    idb: {
      full: 'This browser has no room left for My Journey. Your result is still on screen, but it was not saved.',
      blocked: 'My Journey storage is unavailable (private mode, a privacy setting or another open tab). Your result is still on screen, but it was not saved.',
      failed: 'Your result is still on screen, but it could not be saved to My Journey.',
      migration: 'Older saved results could not be moved into My Journey. Your old data was left untouched.'
    },
    sync: {
      full: 'Your roadmap progress is saved on this device only. It could not be written to My Journey because storage is full.',
      blocked: 'Your roadmap progress is saved on this device only. My Journey is unavailable right now.',
      failed: 'Your roadmap progress is saved on this device only. Skillora will try to sync it to My Journey again later.'
    }
  };

  function createNotices(render) {
    const active = new Map();
    const emit = () => { try { render && render([...active.entries()].map(([kind, n]) => ({ kind, title: TITLES[kind], message: n.message }))); } catch (_) { /* never let a warning break the app */ } };
    return {
      // `override` picks a special message (e.g. 'corrupt', 'migration'); otherwise it is chosen from the error.
      fail(kind, error, override) {
        const group = MESSAGES[kind]; if (!group) return;
        const cls = override && group[override] ? override : classify(error);
        active.set(kind, { message: group[cls] || group.failed, cls });
        emit();
      },
      ok(kind) { if (active.delete(kind)) emit(); },
      dismiss(kind) { if (active.delete(kind)) emit(); },
      list: () => [...active.entries()].map(([kind, n]) => ({ kind, title: TITLES[kind], message: n.message, cls: n.cls })),
      classify
    };
  }

  function renderBanner(items) {
    const doc = root.document; if (!doc || typeof doc.getElementById !== 'function') return;
    let box = doc.getElementById('skwarn');
    if (!box) {
      if (!items.length || !doc.createElement || !doc.body) return;
      box = doc.createElement('div'); box.id = 'skwarn';
      const app = doc.querySelector && doc.querySelector('#app');
      if (app && app.parentNode && app.parentNode.insertBefore) app.parentNode.insertBefore(box, app); else doc.body.appendChild(box);
    }
    box.setAttribute && box.setAttribute('role', 'alert');
    box.innerHTML = items.map((i) => `<div class="skwarn-item"><b>${escapeHtml(i.title)}.</b> ${escapeHtml(i.message)} <button type="button" class="lk" onclick="Reliability.notices.dismiss('${i.kind}')">Dismiss</button></div>`).join('');
  }

  const notices = createNotices(renderBanner);

  /* ---------- Form drafts ---------- */
  // A container opts in with data-draft="name". Add data-draft-persist to keep it in browser storage;
  // without it the draft lives in memory only (used for resume text, which Skillora never saves).
  const MAX_VALUE = 4000;
  const skip = (f) => ['file', 'password', 'submit', 'button'].includes(f.type);
  const fieldKey = (f) => (f.type === 'checkbox' || f.type === 'radio' ? '#' + (f.name || f.id) + '=' + f.value : f.id || f.name);
  const fieldsOf = (c) => [...c.querySelectorAll('input,textarea,select')].filter((f) => !skip(f));

  function createDrafts({ read, write }) {
    const memory = {};
    const persistent = (c) => c.hasAttribute && c.hasAttribute('data-draft-persist');
    return {
      capture(container) {
        const out = {};
        fieldsOf(container).forEach((f) => {
          const k = fieldKey(f); if (!k) return;
          out[k] = f.type === 'checkbox' || f.type === 'radio' ? Boolean(f.checked) : String(f.value == null ? '' : f.value).slice(0, MAX_VALUE);
        });
        return out;
      },
      save(container) {
        const name = container.getAttribute('data-draft'); if (!name) return false;
        const data = this.capture(container);
        if (persistent(container)) { const all = read() || {}; all[name] = data; write(all); } else memory[name] = data;
        return true;
      },
      // Puts saved values back into freshly rendered fields. Only fields that have a saved value are touched.
      restore(container) {
        const name = container.getAttribute('data-draft'); if (!name) return false;
        const data = persistent(container) ? (read() || {})[name] : memory[name];
        if (!data) return false;
        fieldsOf(container).forEach((f) => {
          const k = fieldKey(f); if (!k || !(k in data)) return;
          if (f.type === 'checkbox' || f.type === 'radio') f.checked = Boolean(data[k]); else f.value = data[k];
        });
        return true;
      },
      forget(name) { delete memory[name]; const all = read() || {}; if (name in all) { delete all[name]; write(all); } },
      handle(target) { const c = target && target.closest && target.closest('[data-draft]'); return c ? this.save(c) : false; }
    };
  }

  return { createNotices, createDrafts, notices, classify, escapeHtml, drafts: null, MESSAGES };
});
