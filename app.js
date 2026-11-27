import {
  id,
  startOfToday,
  formatDate,
  composeBirthday,
  isRealDate,
  yearlyStatus,
  squareCrop,
  blankPerson,
  backupWithPhotos,
  restoreBackupPhotos,
  normalizeState,
  peopleFromBackup,
  settingsFromBackup,
  purgeTrash,
  matchPeople,
  parseCapture,
  findByName,
  findDuplicates,
  mergePeople,
  pairKey,
} from './logic.js';
import { peopleListHTML, homeHTML, personHTML, trashHTML, captureSuggestHTML, duplicatesHTML } from './view.js';
import { morph } from './morph.js';

(function () {
  'use strict';

  let state = normalizeState({});
  const COLLAPSED_KEY = 'crm_collapsed_sections';
  // Everything about what's on screen that isn't saved data. view.js draws from it.
  const ui = {
    activeId: null, // the person open, or last open
    currentView: 'home', // 'home' | 'person' | 'duplicates' | 'trash'
    waterOpen: false, // whether a crowded water shows everyone in it
    sortMode: 'recent', // 'recent' | 'name' | 'birthday' | 'added'
    query: '', // the people search
    photoLinks: new Map(), // person id -> { version, url } for photos ready to show
    openParts: new Set(), // profile parts opened for adding or editing, for the open person
    collapsedSections: new Set(loadCollapsedSections()), // closed profile sections, for every person
    settingsOpen: false, // the Home dashboard settings
  };
  const openPartsByPerson = new Map(); // what each person had open, kept when switching away
  const parkedViews = new Map(); // profiles you left, kept with anything half-typed in them
  let cloudConnected = false; // true once Supabase data is loaded
  let drawnOn = ''; // the day the page was last drawn

  // Remembered per device: a phone may want less showing than a laptop.
  function loadCollapsedSections() {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSED_KEY)) || [];
    } catch (e) {
      return [];
    }
  }

  function setSectionCollapsed(key, collapsed) {
    if (collapsed) ui.collapsedSections.add(key);
    else ui.collapsedSections.delete(key);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ui.collapsedSections]));
    } catch (e) {
      console.warn('Could not remember closed sections:', e);
    }
  }

  // People in the trash are kept in the data, but left out everywhere except the Trash page
  const livePeople = () => state.people.filter((p) => !p.deletedAt);
  const currentPerson = () => livePeople().find((p) => p.id === ui.activeId);
  const findPerson = (personId) => state.people.find((p) => p.id === personId);

  // ----------------------------------------------------------------
  // Persistence
  // ----------------------------------------------------------------
  function saveState(changedId = ui.currentView === 'person' ? ui.activeId : null) {
    // Stamp the person who changed so "recently updated" sort works.
    const changed = findPerson(changedId);
    if (changed) changed.updatedAt = new Date().toISOString();
    // The sync layer works out what changed (edits, adds and deletes) and keeps
    // unsynced changes on this device until they land. Nothing else is written
    // locally, so no copy of the account's data is left behind after sign-out.
    if (cloudConnected) window.CRMStore.recordChange(state);
  }

  // Hides the whole app behind a message while its data is being replaced.
  // Anything added meanwhile would be overwritten when that finishes.
  function setBusy(message) {
    const busy = document.getElementById('appBusy');
    busy.textContent = message || '';
    busy.hidden = !message;
    document.querySelector('.app').hidden = !!message;
  }

  // ----------------------------------------------------------------
  // Drawing. The page is updated in place (morph.js), so a redraw never loses
  // focus or what's being typed, and it's safe to redraw after any change.
  // ----------------------------------------------------------------
  function render() {
    const today = startOfToday();
    drawnOn = formatDate(today);
    const live = livePeople();
    const trashed = state.people.filter((p) => p.deletedAt);
    const duplicates = findDuplicates(live, state.settings.notDuplicates);
    morph(document.getElementById('peopleList'), peopleListHTML(live, ui, today, duplicates.length));
    document.getElementById('homeBtn').classList.toggle('active', ui.currentView === 'home');
    document.getElementById('trashBtn').textContent = 'Trash' + (trashed.length ? ' (' + trashed.length + ')' : '');

    const person = ui.currentView === 'person' && currentPerson();
    if (person) showView('person:' + person.id, personHTML(person, ui, today, state.settings.islands));
    else if (ui.currentView === 'home') showView('home', homeHTML({ people: live, settings: state.settings }, ui, today));
    else if (ui.currentView === 'duplicates') showView('duplicates', duplicatesHTML(duplicates, ui));
    else if (ui.currentView === 'trash') showView('trash', trashHTML(trashed, ui, new Date()));
    else showView('none', '<div class="crm-empty">Select someone, or add a new person to get started.</div>');
    document.querySelectorAll('#main textarea[data-autosize]').forEach(fitText);
  }

  // A text box as tall as its text, so a fact list or a long note shows in full
  function fitText(box) {
    box.style.height = 'auto';
    box.style.height = box.scrollHeight + 2 + 'px';
  }

  // Each page gets its own element. A profile you leave is set aside rather than
  // thrown away, so a half-typed note is still there when you come back to them.
  function showView(key, html) {
    const main = document.getElementById('main');
    let view = main.firstElementChild;
    if (view?.dataset.view !== key) {
      if (view?.dataset.view?.startsWith('person:')) parkedViews.set(view.dataset.view, view);
      view = parkedViews.get(key) || document.createElement('div');
      parkedViews.delete(key);
      view.dataset.view = key;
      main.replaceChildren(view);
    }
    morph(view, html);
  }

  function openPerson(personId) {
    if (personId !== ui.activeId) {
      openPartsByPerson.set(ui.activeId, ui.openParts);
      ui.openParts = openPartsByPerson.get(personId) || new Set();
    }
    ui.activeId = personId;
    ui.currentView = 'person';
    render();
  }

  // On a phone the profile sits below the list, so bring it into view.
  function showMainOnPhone() {
    if (window.innerWidth <= 720) document.getElementById('main').scrollIntoView();
  }

  // ----------------------------------------------------------------
  // What clicks and keys do. One set of listeners covers the whole page, and
  // each action finds the person by id when it runs: a sync can replace the
  // data at any time, including while a question is open.
  // ----------------------------------------------------------------
  const main = document.getElementById('main');
  const field = (selector) => main.querySelector(selector);

  const closePart = (part) => {
    ui.openParts.delete(part);
    render();
    field('[data-action="open"][data-part="' + part + '"]')?.focus();
  };

  // Asks first, then removes the first item in one of the person's lists that
  // `matches`, looking them up again since the data may have changed meanwhile.
  // Offers Undo, which puts it back where it was.
  async function askThenRemove(personId, question, okLabel, list, matches, what) {
    if (!await ask(question, okLabel)) return;
    const person = findPerson(personId);
    const index = person ? person[list].findIndex(matches) : -1;
    if (index === -1) return;
    const [item] = person[list].splice(index, 1);
    saveState(person.id);
    render();
    showUndo('Deleted ' + what + '.', () => {
      const now = findPerson(personId);
      if (!now) return;
      now[list].splice(Math.min(index, now[list].length), 0, item);
      saveState(personId);
      render();
    });
  }

  // A message at the bottom of the screen with an Undo button, for a few seconds.
  let undoTimer = null;
  function showUndo(message, undo) {
    const toast = document.getElementById('toast');
    const button = document.createElement('button');
    button.className = 'crm-link-btn';
    button.textContent = 'Undo';
    button.addEventListener('click', () => {
      hideUndo();
      undo();
    });
    toast.replaceChildren(message + ' ', button);
    toast.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(hideUndo, 10000);
  }

  function hideUndo() {
    clearTimeout(undoTimer);
    document.getElementById('toast').hidden = true;
  }

  const actions = {
    home() {
      ui.currentView = 'home';
      render();
    },

    goto(el) {
      openPerson(el.dataset.person);
      showMainOnPhone();
    },

    'welcome-add'() {
      document.getElementById('quickAdd').focus();
    },

    'settings-toggle'() {
      ui.settingsOpen = !ui.settingsOpen;
      render();
    },

    'home-reminder-delete'(el) {
      const person = findPerson(el.dataset.person);
      const reminder = person?.reminders.find((r) => r.id === el.dataset.reminder);
      if (!reminder) return;
      askThenRemove(person.id,
        'Delete the reminder "' + reminder.title + '" for ' + person.name + '?' +
          (reminder.recurring ? '\n\nIt repeats yearly, so this removes every future one too.' : ''),
        'Delete', 'reminders', (r) => r.id === reminder.id, 'the reminder');
    },

    'photo-pick'() {
      document.getElementById('photoFile').click();
    },

    async 'photo-remove'() {
      const person = currentPerson();
      if (!person || !await ask('Remove the photo of ' + person.name + '?', 'Remove')) return;
      try {
        await window.CRMStore.removePhoto(person.id);
        const now = findPerson(person.id);
        if (now) now.photo = '';
        ui.photoLinks.delete(person.id);
        saveState(person.id);
        render();
      } catch (e) {
        console.error('Could not remove photo:', e);
        ask('Could not remove the photo. Check your connection and try again.', 'OK', null);
      }
    },

    async 'person-delete'() {
      const person = currentPerson();
      if (!person) return;
      const name = person.name || 'this person';
      if (!await ask('Move ' + name + ' to the trash?\n\nYou can restore them from Settings → Trash for 30 days.', 'Move to trash')) return;
      const now = findPerson(person.id);
      if (!now) return;
      now.deletedAt = new Date().toISOString();
      parkedViews.delete('person:' + person.id);
      saveState(person.id);
      ui.currentView = 'home';
      ui.activeId = livePeople()[0]?.id || null;
      render();
      showUndo('Moved ' + name + ' to the trash.', () => actions['trash-restore']({ dataset: { person: person.id } }));
    },

    'water-toggle'() {
      ui.waterOpen = !ui.waterOpen;
      render();
    },

    'island-add'() {
      const island = { id: id(), name: '' };
      state.settings.islands.push(island);
      saveState();
      render();
      field('[data-island-name="' + island.id + '"]')?.focus();
    },

    async 'island-remove'(el) {
      const island = state.settings.islands.find((i) => i.id === el.dataset.island);
      if (!island) return;
      const count = livePeople().filter((p) => p.island === island.id).length;
      const question = 'Remove the island "' + (island.name || 'with no name') + '"?' +
        (count ? '\n\n' + (count === 1 ? 'The 1 person on it goes' : 'The ' + count + ' people on it go') + ' back in the water.' : '');
      if (!await ask(question, 'Remove')) return;
      const index = state.settings.islands.indexOf(island);
      if (index === -1) return;
      state.settings.islands.splice(index, 1);
      const moved = state.people.filter((p) => p.island === island.id);
      moved.forEach((p) => { delete p.island; });
      saveState();
      render();
      showUndo('Removed the island.', () => {
        state.settings.islands.splice(Math.min(index, state.settings.islands.length), 0, island);
        moved.forEach((p) => {
          const now = findPerson(p.id);
          if (now && !now.island) now.island = island.id;
        });
        saveState();
        render();
      });
    },

    duplicates() {
      ui.currentView = 'duplicates';
      render();
      showMainOnPhone();
    },

    // The merged person replaces the one that keeps their details; the
    // others go to the Trash. Undo puts all of them back as they were.
    'dup-merge'(el) {
      const group = el.dataset.people.split(',').map(findPerson).filter((p) => p && !p.deletedAt);
      if (group.length < 2) return;
      const merged = mergePeople(group);
      const index = state.people.findIndex((p) => p.id === merged.id);
      const before = state.people[index];
      const others = group.filter((p) => p.id !== merged.id);
      state.people[index] = merged;
      const now = new Date().toISOString();
      others.forEach((p) => { p.deletedAt = now; });
      others.forEach((p) => parkedViews.delete('person:' + p.id));
      parkedViews.delete('person:' + merged.id);
      saveState(merged.id);
      render();
      showUndo('Merged into one ' + (merged.name || 'person') + '.', () => {
        const at = state.people.findIndex((p) => p.id === merged.id);
        if (at !== -1) state.people[at] = before;
        others.forEach((p) => { delete findPerson(p.id)?.deletedAt; });
        parkedViews.delete('person:' + merged.id);
        saveState(merged.id);
        render();
      });
    },

    'dup-keep'(el) {
      const ids = el.dataset.people.split(',');
      const marked = new Set(state.settings.notDuplicates);
      ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => marked.add(pairKey(a, b))));
      state.settings.notDuplicates = [...marked];
      saveState();
      render();
    },

    'trash-restore'(el) {
      const person = findPerson(el.dataset.person);
      if (!person) return;
      delete person.deletedAt;
      saveState(person.id);
      render();
    },

    async 'trash-purge'(el) {
      const person = findPerson(el.dataset.person);
      if (!person || !await ask('Delete ' + (person.name || 'this person') + ' for good?\n\nThis can\'t be undone.', 'Delete for good')) return;
      state.people = state.people.filter((p) => p.id !== person.id);
      hideUndo(); // an earlier "Undo" for them has nothing left to bring back
      saveState();
      render();
    },

    'section-toggle'(el) {
      const part = el.dataset.part;
      setSectionCollapsed(part, !ui.collapsedSections.has(part));
      render();
    },

    // Open a part of the profile for adding or editing
    open(el) {
      const part = el.dataset.part;
      ui.openParts.add(part);
      if (ui.collapsedSections.has(part)) setSectionCollapsed(part, false);
      render();
      field('[data-focus-for="' + part + '"]')?.focus();
    },

    close(el) {
      closePart(el.dataset.part);
    },

    // Birthday: nothing changes until Save. Blank month and day clears it.
    'bday-save'() {
      const person = currentPerson();
      const [month, day, year] = ['month', 'day', 'year'].map((part) => field('[data-bday="' + part + '"]'));
      month.required = day.required = !!(month.value || day.value || year.value);
      day.setCustomValidity(month.value && day.value && !isRealDate(year.value, month.value, day.value)
        ? 'That month doesn\'t have this day.'
        : '');
      if (!person || ![month, day, year].every((el) => el.reportValidity())) return;
      person.birthday = composeBirthday(year.value, month.value, day.value);
      saveState();
      closePart('birthday');
    },

    'note-add'() {
      const person = currentPerson();
      const content = field('#newNote').value.trim();
      if (!person || !content) return;
      person.notes.push({ id: id(), date: field('#newNoteDate').value, content });
      saveState();
      closePart('notes');
    },

    'note-delete'(el) {
      const person = currentPerson();
      const note = person?.notes.find((n) => n.id === el.dataset.note);
      if (!note) return;
      const preview = note.content.length > 60 ? note.content.slice(0, 60) + '…' : note.content;
      askThenRemove(person.id, 'Delete this note?' + (preview ? '\n\n"' + preview + '"' : ''), 'Delete',
        'notes', (n) => n.id === note.id, 'the note');
    },

    'reminder-add'() {
      const person = currentPerson();
      const title = field('#newReminderTitle').value.trim();
      const date = field('#newReminderDate').value;
      if (!person) return;
      if (!title || !date) {
        field(title ? '#newReminderDate' : '#newReminderTitle').reportValidity();
        return;
      }
      person.reminders.push({ id: id(), title, date, recurring: field('#newReminderRecur').checked });
      saveState();
      closePart('reminders');
    },

    'reminder-delete'(el) {
      const person = currentPerson();
      const reminder = person?.reminders.find((r) => r.id === el.dataset.reminder);
      if (!reminder) return;
      askThenRemove(person.id, 'Delete the reminder "' + reminder.title + '"?', 'Delete',
        'reminders', (r) => r.id === reminder.id, 'the reminder');
    },
  };

  // Put someone on an island, or back in the water with an empty id
  function moveToIsland(personId, islandId) {
    const person = findPerson(personId);
    if (person) {
      if (islandId) person.island = islandId;
      else delete person.island;
      saveState(person.id);
    }
    render();
  }

  const crm = document.querySelector('.crm');

  crm.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (el) actions[el.dataset.action]?.(el);
  });

  crm.addEventListener('keydown', (e) => {
    const el = e.target;
    // isComposing: Enter is confirming typed characters in Chinese, Japanese and similar
    if (e.key === 'Enter' && !e.isComposing) {
      const action = (e.metaKey || e.ctrlKey) ? el.dataset.ctrlEnter : el.dataset.enter;
      if (action) {
        e.preventDefault();
        actions[action](el);
      }
    } else if (e.key === 'Escape') {
      const form = el.closest('[data-form-for]');
      if (el.dataset.escape || form) {
        e.preventDefault();
        if (el.dataset.escape) actions[el.dataset.escape](el);
        else closePart(form.dataset.formFor);
      }
    }
  });

  crm.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.islandName) {
      const island = state.settings.islands.find((i) => i.id === el.dataset.islandName);
      if (!island) return;
      island.name = el.value;
      saveState();
      render(); // the remove button's label uses the name
      return;
    }
    if (el.matches('textarea[data-autosize]')) fitText(el);
    const person = currentPerson();
    if (!person) return;
    if (el.dataset.field) {
      person[el.dataset.field] = el.value;
      saveState();
      if (el.dataset.field === 'name') render(); // the list and the initials show it
    } else if (el.dataset.noteText) {
      const note = person.notes.find((n) => n.id === el.dataset.noteText);
      if (!note) return;
      note.content = el.value;
      saveState();
    }
  });

  crm.addEventListener('change', (e) => {
    const el = e.target;
    if (el.hasAttribute('data-island-select')) {
      const person = currentPerson();
      if (person) moveToIsland(person.id, el.value);
    } else if (el.dataset.noteDate) {
      // Saved once a date is picked, since the timeline then puts the note in its place
      const note = currentPerson()?.notes.find((n) => n.id === el.dataset.noteDate);
      if (!note) return;
      note.date = el.value;
      saveState();
      render();
    } else if (el.dataset.reminderToggle) {
      const reminder = currentPerson()?.reminders.find((r) => r.id === el.dataset.reminderToggle);
      if (!reminder) return;
      if (reminder.recurring) {
        // Yearly: done for this time round only. Unticking undoes it.
        const status = yearlyStatus(reminder, startOfToday());
        if (el.checked && status) reminder.doneFor = formatDate(status.due);
        else delete reminder.doneFor;
      } else {
        reminder.completed = el.checked;
      }
      saveState();
      render();
    } else if (el.dataset.setting) {
      const key = el.dataset.setting;
      const value = parseInt(el.value, 10);
      if (value >= 1) state.settings[key] = value;
      else el.value = state.settings[key]; // not a usable number: put the old one back
      saveState();
      render();
    }
  });

  // Islands: drag a bubble onto an island, or into the water
  crm.addEventListener('dragstart', (e) => {
    const bubble = e.target.closest?.('.crm-bubble');
    if (!bubble) return;
    e.dataTransfer.setData('text/plain', bubble.dataset.person);
    e.dataTransfer.effectAllowed = 'move';
  });
  crm.addEventListener('dragover', (e) => {
    const zone = e.target.closest?.('[data-drop-island]');
    if (!zone) return;
    e.preventDefault();
    crm.querySelectorAll('.drop-target').forEach((z) => z !== zone && z.classList.remove('drop-target'));
    zone.classList.add('drop-target');
  });
  crm.addEventListener('dragleave', (e) => {
    const zone = e.target.closest?.('[data-drop-island]');
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('drop-target');
  });
  crm.addEventListener('drop', (e) => {
    const zone = e.target.closest?.('[data-drop-island]');
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove('drop-target');
    const personId = e.dataTransfer.getData('text/plain');
    if (findPerson(personId)) moveToIsland(personId, zone.dataset.dropIsland);
  });

  document.getElementById('search').addEventListener('input', (e) => {
    ui.query = e.target.value;
    render();
  });

  document.getElementById('sortMode').addEventListener('change', (e) => {
    ui.sortMode = e.target.value;
    render();
  });

  // Get links for any photos not ready to show. Without them people show initials.
  // True if there are new ones to draw.
  async function loadPhotoLinks() {
    const needed = state.people.filter((p) => p.photo && ui.photoLinks.get(p.id)?.version !== p.photo);
    if (!needed.length) return false;
    try {
      const urls = await window.CRMStore.photoUrls(needed.map((p) => p.id));
      needed.forEach((p) => {
        if (urls[p.id]) ui.photoLinks.set(p.id, { version: p.photo, url: urls[p.id] });
      });
      return needed.some((p) => urls[p.id]);
    } catch (e) {
      console.warn('Could not load photos:', e);
      return false;
    }
  }

  // Shrink any image to a small square JPEG. Also used on backups, so what gets
  // stored is always a freshly encoded image and never the file as it arrived.
  async function shrinkPhoto(blob) {
    const PHOTO_SIZE = 256;
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const { x, y, size } = squareCrop(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = PHOTO_SIZE;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; // JPEG has no transparency
      ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
      ctx.drawImage(img, x, y, size, size, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
      return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const readDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  // These people with their photos, for a backup file.
  // Warns if any couldn't be read, so a backup never looks more complete than it is.
  async function withPhotoData(people) {
    await loadPhotoLinks();
    const { copies, missed } = await backupWithPhotos(people, async (p) => {
      const res = await fetch(ui.photoLinks.get(p.id).url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return readDataUrl(await res.blob());
    });
    if (missed) ask(missed + (missed === 1 ? ' photo' : ' photos') + ' couldn\'t be included in this backup.', 'OK', null);
    return copies;
  }

  async function restorePhotos(people) {
    const missed = await restoreBackupPhotos(people, async (personId, dataUrl) => {
      const original = await (await fetch(dataUrl)).blob();
      await window.CRMStore.uploadPhoto(personId, await shrinkPhoto(original));
    });
    if (missed) ask(missed + (missed === 1 ? ' photo' : ' photos') + ' from that backup couldn\'t be restored.', 'OK', null);
  }

  // In-page replacement for confirm() and alert(). Native pop-ups can be answered
  // by the browser itself (embedded views, hidden tabs), silently cancelling the action.
  // With no cancelLabel it just shows a message. Cancel starts focused, so Enter
  // is the safe answer; `okFirst` makes Enter say yes, for questions that risk nothing.
  let askQueue = Promise.resolve();
  function ask(message, okLabel = 'OK', cancelLabel = 'Cancel', okFirst = false) {
    askQueue = askQueue.then(() => new Promise((resolve) => {
      const dialog = document.getElementById('askDialog');
      const cancel = document.getElementById('askCancel');
      document.getElementById('askText').textContent = message;
      document.getElementById('askOk').textContent = okLabel;
      cancel.textContent = cancelLabel;
      cancel.hidden = !cancelLabel;
      dialog.returnValue = '';
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
      dialog.showModal();
      if (okFirst) document.getElementById('askOk').focus();
    }));
    return askQueue;
  }

  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    // Not straight away: Safari can still be reading it
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ----------------------------------------------------------------
  // Keyboard: Up/Down (or j/k) move through the people list. Inert while
  // typing in a field, so it never fights input.
  // ----------------------------------------------------------------
  document.addEventListener('keydown', (e) => {
    // Don't hijack keys while typing, on a focused button/link (Enter must
    // still press it), with modifier keys held, or behind a full-screen overlay
    if (e.target.closest?.('input, textarea, select, button, a, [contenteditable]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.getElementById('askDialog').open) return;
    if (Array.from(document.querySelectorAll('.crm-auth-overlay'))
      .some((o) => o.style.display !== 'none')) return;

    // Rows are divs, so they need the keys a real button gets for free
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"]')) {
      const row = e.target;
      e.preventDefault();
      row.click();
      // Opening someone from Home replaces that page, so carry focus to them in the list
      if (!row.isConnected && row.dataset.person) {
        document.querySelector('.crm-person-item[data-person="' + CSS.escape(row.dataset.person) + '"]')
          ?.focus({ preventScroll: true });
      }
      return;
    }

    const isDown = e.key === 'ArrowDown' || e.key === 'j';
    const isUp = e.key === 'ArrowUp' || e.key === 'k';
    const items = Array.from(document.querySelectorAll('.crm-person-item'));
    if ((!isDown && !isUp) || items.length === 0) return;

    // Current position = the open person's spot in the visible list
    let idx = items.findIndex((el) => el.dataset.person === ui.activeId && ui.currentView === 'person');
    if (idx === -1) idx = isDown ? 0 : items.length - 1;
    else idx = isDown ? Math.min(idx + 1, items.length - 1) : Math.max(idx - 1, 0);
    openPerson(items[idx].dataset.person);
    document.querySelector('.crm-person-item.active')?.scrollIntoView({ block: 'nearest' });
    e.preventDefault();
  });

  // ----------------------------------------------------------------
  // The top box. A plain name adds someone, and the box stays ready for the
  // next. To add a note instead, pick a suggested person (they show inside
  // the box, and what's typed becomes the note) or type "Name: note".
  // ----------------------------------------------------------------
  const box = document.getElementById('quickAdd');
  const suggest = document.getElementById('captureSuggest');
  const chip = document.getElementById('captureFor');
  const addBtn = document.getElementById('addPersonBtn');
  const capture = {
    personId: null, // who a note will go to, once picked
    options: [], // what the suggestion list offers: { personId } or { newName }
    active: -1, // the suggestion picked with the arrow keys
  };

  function showSuggestions(people, { heading = '', addName = '' } = {}) {
    capture.options = people.map((p) => ({ personId: p.id }));
    if (addName) capture.options.push({ newName: addName });
    if (!people.length) {
      hideSuggestions();
      return;
    }
    capture.active = Math.min(capture.active, capture.options.length - 1);
    morph(suggest, captureSuggestHTML(people, ui, { active: capture.active, heading, addName }));
    suggest.hidden = false;
    box.setAttribute('aria-expanded', 'true');
    if (capture.active >= 0) box.setAttribute('aria-activedescendant', 'capture-option-' + capture.active);
    else box.removeAttribute('aria-activedescendant');
  }

  function hideSuggestions() {
    capture.options = [];
    capture.active = -1;
    suggest.hidden = true;
    box.setAttribute('aria-expanded', 'false');
    box.removeAttribute('aria-activedescendant');
  }

  // Suggest people for what's typed, or for the part before a ":"
  function suggestForBox() {
    if (capture.personId) {
      hideSuggestions();
      return;
    }
    const typed = box.value;
    const hasNote = typed.includes(':');
    const matches = matchPeople(livePeople(), typed.split(':')[0]);
    showSuggestions(matches, { addName: hasNote ? '' : typed.trim() });
  }

  // Set who the next note goes to (null for none). `note` is what the box then holds.
  function setCaptureFor(personId, note = box.value) {
    const person = personId && findPerson(personId);
    capture.personId = person ? person.id : null;
    hideSuggestions();
    box.value = note;
    if (person) {
      const name = document.createElement('span');
      name.textContent = person.name || 'Unnamed';
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.textContent = '×';
      clear.setAttribute('aria-label', 'Not a note for ' + (person.name || 'them'));
      clear.addEventListener('click', () => setCaptureFor(null));
      chip.replaceChildren(name, clear);
    }
    chip.hidden = !person;
    // The box's text starts after the name shown inside it
    box.style.paddingLeft = person ? chip.offsetWidth + 14 + 'px' : '';
    box.placeholder = person ? 'Note about ' + (person.name || 'them') + '…' : 'Add someone, or Name: a note';
    addBtn.textContent = person ? 'Add note' : 'Add';
    box.focus();
  }

  function chooseOption(option) {
    if (option.newName) {
      hideSuggestions();
      addPerson(option.newName);
    } else {
      // Anything typed after a ":" becomes the start of the note
      const typed = box.value;
      setCaptureFor(option.personId, typed.includes(':') ? typed.slice(typed.indexOf(':') + 1).trim() : '');
    }
  }

  function addPerson(name, note) {
    const person = blankPerson(name);
    if (note) person.notes.push({ id: id(), date: formatDate(startOfToday()), content: note });
    state.people.unshift(person);
    box.value = '';
    saveState(person.id);
    render();
    showAdded(person, 'Added ' + person.name + (note ? ', with a note' : '') + '. ');
  }

  function addNoteTo(personId, note) {
    const person = findPerson(personId);
    if (!person) return;
    person.notes.push({ id: id(), date: formatDate(startOfToday()), content: note });
    setCaptureFor(null, '');
    saveState(person.id);
    render();
    showAdded(person, 'Added a note to ' + person.name + '. ');
  }

  async function submitCapture() {
    const text = box.value.trim();
    box.focus();
    if (capture.personId) {
      if (text) addNoteTo(capture.personId, text);
      return;
    }
    if (!text) return;
    const parsed = parseCapture(text);
    if (!parsed) {
      addPerson(text);
      return;
    }
    const found = findByName(livePeople(), parsed.name);
    if (found.length === 1) {
      addNoteTo(found[0].id, parsed.note);
    } else if (found.length > 1) {
      showSuggestions(found, { heading: 'Which ' + parsed.name + '?' });
    } else if (await ask('No one called "' + parsed.name + '" yet. Add them, with this note?', 'Add them', 'Cancel', true)) {
      addPerson(parsed.name, parsed.note);
    }
  }

  function showAdded(person, message) {
    const status = document.getElementById('quickAddStatus');
    status.textContent = message;
    const open = document.createElement('button');
    open.className = 'crm-link-btn';
    open.textContent = 'Open';
    open.addEventListener('click', () => {
      status.textContent = '';
      if (!findPerson(person.id)) return;
      openPerson(person.id);
      showMainOnPhone();
    });
    status.append(open);
  }

  box.addEventListener('input', () => {
    capture.active = -1;
    suggestForBox();
  });

  box.addEventListener('keydown', (e) => {
    const open = !suggest.hidden;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = capture.options.length;
      capture.active = e.key === 'ArrowDown' ? (capture.active + 1) % n : (capture.active - 1 + n) % n;
      const heading = suggest.querySelector('.crm-capture-heading')?.textContent || '';
      const people = capture.options.filter((o) => o.personId).map((o) => findPerson(o.personId));
      showSuggestions(people, { heading, addName: capture.options.find((o) => o.newName)?.newName });
    } else if (open && e.key === 'Tab' && !e.shiftKey && capture.options[0].personId) {
      // Tab takes the highlighted person, or the first
      e.preventDefault();
      chooseOption(capture.options[Math.max(capture.active, 0)]);
    } else if (e.key === 'Escape') {
      if (open) hideSuggestions();
      else if (capture.personId) setCaptureFor(null);
    } else if (e.key === 'Backspace' && capture.personId && box.selectionStart === 0 && box.selectionEnd === 0) {
      // Backspace at the very start takes the person out, keeping the text
      e.preventDefault();
      setCaptureFor(null);
    } else if (e.key === 'Enter' && !e.isComposing) {
      // isComposing: Enter is confirming typed characters in Chinese, Japanese and similar
      e.preventDefault();
      if (open && capture.active >= 0) chooseOption(capture.options[capture.active]);
      else {
        hideSuggestions();
        submitCapture();
      }
    }
  });

  // Keep focus in the box while a suggestion is clicked
  suggest.addEventListener('mousedown', (e) => e.preventDefault());
  suggest.addEventListener('click', (e) => {
    const option = e.target.closest('[data-index]');
    if (option) chooseOption(capture.options[Number(option.dataset.index)]);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.crm-capture')) hideSuggestions();
  });

  addBtn.addEventListener('click', () => {
    hideSuggestions();
    submitCapture();
  });

  // Back up all — download the entire database as one JSON file
  document.getElementById('exportAllBtn').addEventListener('click', async () => {
    downloadJson('personal_crm_backup_' + formatDate(new Date()) + '.json', {
      app: 'personal_crm',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: state.settings, // island names and the Home time windows
      people: await withPhotoData(state.people),
    });
  });

  document.getElementById('photoFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const personId = ui.activeId;
    e.target.value = ''; // so choosing the same file again still works
    if (!file) return;
    setSyncStatus('saving');
    try {
      const blob = await shrinkPhoto(file);
      await window.CRMStore.uploadPhoto(personId, blob);
      const person = findPerson(personId);
      if (person) {
        person.photo = String(Date.now());
        await loadPhotoLinks();
        saveState(personId);
        render();
      }
    } catch (err) {
      console.error('Could not add photo:', err);
      ask('Could not add that photo. It may be a format this browser can\'t read, or you may be offline.', 'OK', null);
    }
    window.CRMStore.recordChange(state); // puts the header status back to what's true
  });

  // Import — trigger the hidden file input
  document.getElementById('importBtn').addEventListener('click', () => {
    document.getElementById('importFile').click();
  });

  // Import — handle the chosen file
  document.getElementById('importFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (ev) => {
      let data;
      try {
        data = JSON.parse(ev.target.result);
      } catch (err) {
        ask('That file isn\'t valid JSON — import cancelled.', 'OK', null);
        e.target.value = '';
        return;
      }

      // Accept either a full backup ({ people: [...] }) or a bare array of people
      const people = peopleFromBackup(data);
      const settings = settingsFromBackup(data);

      if (!people) {
        ask('This doesn\'t look like a CRM backup file (no people found) — import cancelled.', 'OK', null);
        e.target.value = '';
        return;
      }

      const ok = await ask(
        'Import ' + people.length + ' ' + (people.length === 1 ? 'person' : 'people') + '?\n\n' +
        'This will REPLACE everyone currently in the app' + (settings ? ', and your islands' : '') + '. ' +
        'If you want to keep your current data, click Cancel and "Export everything" first.',
        'Replace everyone'
      );
      if (!ok) {
        e.target.value = '';
        return;
      }

      setBusy('Importing…');
      await restorePhotos(people);
      // People no longer in the list are deleted from the cloud on the next sync.
      state.people = people;
      // Older backups have no islands; then the current ones stay
      if (settings) state.settings = settings;
      await loadPhotoLinks();

      saveState(); // before activeId moves, or the first person gets stamped as updated
      ui.activeId = livePeople()[0]?.id || null;
      parkedViews.clear(); // profiles set aside before belong to the old data
      setBusy(null);
      render();
      e.target.value = ''; // reset so the same file can be re-imported later
      ask('Imported ' + state.people.length + ' ' + (state.people.length === 1 ? 'person' : 'people') + '.', 'OK', null);
    };

    reader.onerror = () => {
      ask('Could not read that file — import cancelled.', 'OK', null);
      e.target.value = '';
    };

    reader.readAsText(file);
  });

  // ----------------------------------------------------------------
  // Auth screen
  // ----------------------------------------------------------------
  function showAuthScreen() {
    let overlay = document.getElementById('authOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'authOverlay';
      overlay.className = 'crm-auth-overlay';
      overlay.innerHTML =
        '<div class="crm-auth-card">' +
          '<h1 class="crm-auth-title">People</h1>' +
          '<p class="crm-auth-sub">Sign in to access your people on any device.</p>' +
          '<input id="authEmail" type="email" placeholder="Email" autocomplete="email" />' +
          '<input id="authPassword" type="password" placeholder="Password" autocomplete="current-password" />' +
          '<div id="authCaptcha" class="crm-auth-captcha"></div>' +
          '<div id="authError" class="crm-auth-error" role="alert"></div>' +
          '<button id="authSignInBtn" class="crm-btn-primary crm-auth-btn">Sign in</button>' +
          '<button id="authForgotBtn" class="crm-auth-btn crm-auth-btn-secondary">Forgot password?</button>' +
          '<button id="authSignUpBtn" class="crm-auth-btn crm-auth-btn-secondary">Create account</button>' +
          '<a class="crm-auth-link" href="privacy.html" target="_blank" rel="noopener">Privacy</a>' +
        '</div>';
      document.body.appendChild(overlay);

      const errEl = overlay.querySelector('#authError');
      const showErr = (msg) => { errEl.textContent = msg; };

      // Just after deleting an account the page reloads to here; say it worked.
      if (sessionStorage.getItem('crm_account_deleted')) {
        sessionStorage.removeItem('crm_account_deleted');
        overlay.querySelector('.crm-auth-sub').textContent = 'Your account and everything in it have been deleted.';
      }

      // CAPTCHA (Cloudflare Turnstile), only when storage.js has a site key.
      // Each token works once, so the widget resets after every attempt.
      const captchaKey = window.CRMStore.captchaSiteKey;
      let captchaToken = null;
      let captchaWidget = null;
      const captchaFailed = () => {
        captchaToken = null;
        showErr('The security check couldn\'t load. Check your connection, then reload the page.');
      };
      if (captchaKey) {
        loadTurnstile().then(() => {
          captchaWidget = window.turnstile.render(overlay.querySelector('#authCaptcha'), {
            sitekey: captchaKey,
            theme: 'auto',
            size: 'flexible',
            callback: (token) => { captchaToken = token; showErr(''); },
            'expired-callback': () => { captchaToken = null; },
            'error-callback': captchaFailed,
          });
        }).catch(captchaFailed);
      }

      const buttons = overlay.querySelectorAll('button');
      const attempt = async (action) => {
        if (buttons[0].disabled) return; // a request is already running
        showErr('');
        const email = overlay.querySelector('#authEmail').value.trim();
        const password = overlay.querySelector('#authPassword').value;
        if (action === 'reset' && !email) { showErr('Enter your email first.'); return; }
        if (action !== 'reset' && (!email || !password)) { showErr('Enter an email and password.'); return; }
        if (captchaKey && !captchaToken) { showErr('Wait for the security check above to finish, then try again.'); return; }
        const token = captchaToken || undefined;
        buttons.forEach((b) => { b.disabled = true; });
        try {
          if (action === 'reset') {
            await window.CRMStore.requestPasswordReset(email, token);
            showErr('If that email has an account, a reset link is on its way.');
            return;
          }
          if (action === 'signUp') {
            const { session } = await window.CRMStore.signUp(email, password, token);
            // With "Confirm email" off, Supabase signs the new user straight in.
            if (!session) {
              showErr('Account created. Check your email to confirm, then sign in.');
              return;
            }
          } else {
            await window.CRMStore.signIn(email, password, token);
          }
          await loadFromCloud();
        } catch (e) {
          showErr(e.message || 'Something went wrong.');
        } finally {
          buttons.forEach((b) => { b.disabled = false; });
          if (captchaWidget !== null) {
            captchaToken = null;
            window.turnstile.reset(captchaWidget);
          }
        }
      };

      overlay.querySelector('#authSignInBtn').addEventListener('click', () => attempt('signIn'));
      overlay.querySelector('#authForgotBtn').addEventListener('click', () => attempt('reset'));
      const signUpBtn = overlay.querySelector('#authSignUpBtn');
      signUpBtn.addEventListener('click', () => attempt('signUp'));
      window.CRMStore.signupsAllowed().then((allowed) => { signUpBtn.hidden = !allowed; });
      overlay.querySelector('#authPassword').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') attempt('signIn');
      });
    }
    overlay.style.display = 'flex';
  }

  // Loads Cloudflare's Turnstile script once, the first time the sign-in screen needs it.
  let turnstileLoading = null;
  function loadTurnstile() {
    turnstileLoading = turnstileLoading || new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = resolve;
      script.onerror = () => { turnstileLoading = null; reject(new Error('Turnstile did not load')); };
      document.head.appendChild(script);
    });
    return turnstileLoading;
  }

  // Shown after following a password reset email, which signs you in.
  function showNewPasswordScreen() {
    const overlay = document.createElement('div');
    overlay.className = 'crm-auth-overlay';
    overlay.innerHTML =
      '<div class="crm-auth-card">' +
        '<h1 class="crm-auth-title">Set a new password</h1>' +
        '<input id="newPassword" type="password" placeholder="New password" autocomplete="new-password" />' +
        '<div id="newPasswordError" class="crm-auth-error"></div>' +
        '<button id="newPasswordBtn" class="crm-btn-primary crm-auth-btn">Save password</button>' +
      '</div>';
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#newPassword');
    const button = overlay.querySelector('#newPasswordBtn');
    const save = async () => {
      if (button.disabled || !input.value) return;
      button.disabled = true;
      try {
        await window.CRMStore.updatePassword(input.value);
        overlay.remove();
        await loadFromCloud();
      } catch (e) {
        overlay.querySelector('#newPasswordError').textContent = e.message || 'Something went wrong.';
      } finally {
        button.disabled = false;
      }
    };
    button.addEventListener('click', save);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') save();
    });
  }

  function hideAuthScreen() {
    const overlay = document.getElementById('authOverlay');
    if (overlay) overlay.style.display = 'none';
  }

  // Shown when signed in but the data can't be fetched (offline, server
  // down, expired session). Editing a stale local copy here would only
  // cause conflicts later, so the app waits for a successful load.
  function showLoadError(err) {
    let overlay = document.getElementById('loadErrorOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'loadErrorOverlay';
      overlay.className = 'crm-auth-overlay';
      overlay.innerHTML =
        '<div class="crm-auth-card">' +
          '<h1 class="crm-auth-title">Can\'t load your people</h1>' +
          '<p class="crm-auth-sub">Check your connection and try again. ' +
            'Changes you made before are still saved on this device and will sync once this works.</p>' +
          '<div id="loadErrorMsg" class="crm-auth-error"></div>' +
          '<button id="loadRetryBtn" class="crm-btn-primary crm-auth-btn">Try again</button>' +
          '<button id="loadSignOutBtn" class="crm-auth-btn crm-auth-btn-secondary">Sign out</button>' +
        '</div>';
      document.body.appendChild(overlay);
      overlay.querySelector('#loadRetryBtn').addEventListener('click', () => {
        overlay.style.display = 'none';
        loadFromCloud();
      });
      overlay.querySelector('#loadSignOutBtn').addEventListener('click', handleSignOut);
    }
    overlay.querySelector('#loadErrorMsg').textContent = (err && err.message) || '';
    overlay.style.display = 'flex';
  }

  function setSyncStatus(status) {
    const el = document.getElementById('syncStatus');
    if (!el) return;
    const labels = {
      synced: 'Saved',
      saving: 'Saving…',
      offline: 'Offline · changes kept on this device',
      error: 'Sync failed · retrying',
    };
    el.textContent = labels[status] || '';
    el.dataset.status = status;
    el.hidden = false;
  }

  async function handleSignOut() {
    const allSynced = cloudConnected
      ? await window.CRMStore.flushNow()
      : !window.CRMStore.hasQueuedChanges();
    if (!allSynced && !await ask(
      'Some changes haven\'t reached the server yet (are you offline?).\n\n' +
      'Sign out anyway? Those changes will be lost.',
      'Sign out anyway'
    )) return;
    // Also clears this account's queued changes from the device.
    await window.CRMStore.signOut();
    cloudConnected = false;
    location.reload();
  }

  document.getElementById('signOutBtn').addEventListener('click', handleSignOut);

  document.getElementById('deleteAccountBtn').addEventListener('click', async () => {
    if (!await ask(
      'Delete your account?\n\n' +
      'This permanently deletes your account, everyone you\'ve added, their notes and photos, and your settings. ' +
      'It can\'t be undone.\n\n' +
      'Want a copy first? Cancel, then choose Settings → Export everything.',
      'Delete account'
    )) return;
    if (!await ask('Are you sure? Everything will be gone for good.', 'Yes, delete everything')) return;
    setSyncStatus('saving');
    try {
      sessionStorage.setItem('crm_account_deleted', '1'); // the sign-in screen confirms it after the reload
      await window.CRMStore.deleteAccount();
      cloudConnected = false;
      location.reload();
    } catch (e) {
      sessionStorage.removeItem('crm_account_deleted');
      setSyncStatus('error');
      ask('Your account wasn\'t deleted. ' + (e.message || 'Something went wrong.') + '\n\nNothing was removed except, possibly, some photos.', 'OK', null);
    }
  });

  document.getElementById('trashBtn').addEventListener('click', () => {
    ui.currentView = 'trash';
    render();
    showMainOnPhone();
  });

  // The header's Settings menu closes after a choice, a click elsewhere, or Escape
  const settingsMenu = document.getElementById('settingsMenu');
  settingsMenu.addEventListener('click', (e) => {
    if (e.target.closest('.crm-menu-item')) settingsMenu.open = false;
  });
  document.addEventListener('click', (e) => {
    if (!settingsMenu.contains(e.target)) settingsMenu.open = false;
  });
  settingsMenu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settingsMenu.open) {
      settingsMenu.open = false;
      settingsMenu.querySelector('summary').focus();
    }
  });

  // ----------------------------------------------------------------
  // Startup — gate the app behind Supabase auth
  // ----------------------------------------------------------------
  async function bootstrap() {
    // storage.js or the library it needs failed to load, e.g. on a bad connection
    if (!window.CRMStore) {
      setBusy('Could not start. Check your connection and reload the page.');
      return;
    }

    window.CRMStore.setHandlers({
      onStatus: setSyncStatus,
      // Dismissing this keeps what's on screen, so an edit is never dropped by accident
      onConflict: async (mine) => !await ask(
        '"' + (mine.name || 'Someone') + '" was also changed on another device. Which version do you want?',
        'Use the other device\'s',
        'Keep this one'
      ),
      onRemoteApplied: async () => {
        await loadPhotoLinks();
        render();
      },
      onReturn: refreshFromCloud,
    });

    const user = await window.CRMStore.getUser().catch(() => null);
    if (!user) {
      showAuthScreen();
      return;
    }

    if (window.CRMStore.isPasswordRecovery) {
      showNewPasswordScreen();
      return;
    }

    await loadFromCloud();
  }

  // Back on this tab: pick up what other devices changed meanwhile.
  async function refreshFromCloud() {
    if (!cloudConnected) return;
    const cloud = await window.CRMStore.refresh().catch((e) => {
      console.warn('Could not check for changes:', e);
      return null;
    });
    if (!cloud) {
      // The page shows today's date and "tomorrow", so a new day needs a redraw anyway
      if (drawnOn !== formatDate(new Date())) render();
      return;
    }
    state = normalizeState(cloud);
    window.CRMStore.recordChange(state);
    render();
    if (await loadPhotoLinks()) render();
  }

  async function loadFromCloud() {
    try {
      const cloud = await window.CRMStore.load(); // { people, settings }
      // Fill in defaults and apply migrations.
      state = normalizeState({
        people: cloud.people || [],
        settings: cloud.settings || {},
      });
      // Anyone whose 30 days in the trash are up goes for good; the sync deletes them
      state.people = purgeTrash(state.people, new Date());
      cloudConnected = true;
      window.CRMStore.recordChange(state); // also sends any changes queued on this device

      ui.activeId = livePeople()[0]?.id || null;
      await loadPhotoLinks();
      hideAuthScreen();
      setBusy(null);
      render();
    } catch (e) {
      console.error('Could not load from cloud:', e);
      hideAuthScreen();
      showLoadError(e);
    }
  }

  bootstrap();
})();
