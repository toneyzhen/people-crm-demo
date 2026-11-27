// ============================================================
// view.js — the page as HTML, built from the data and the UI state.
// Plain functions with no page access, so test/view.test.mjs can check them.
//
// Conventions app.js relies on:
//   data-action="..."  what a click does (data-enter / data-ctrl-enter /
//                      data-escape: the same for those keys in a field)
//   data-key="..."     keeps an element across redraws when lists change order
//   data-bound         a field that shows saved data, so a redraw updates it
// ============================================================
import {
  initials,
  nameLetter,
  escapeHTML,
  parseDate,
  hasBirthYear,
  splitBirthday,
  formatBirthday,
  daysBetween,
  nextOccurrence,
  yearlyStatus,
  reminderDone,
  formatDate,
  relativeDays,
  trashDaysLeft,
  TRASH_DAYS,
} from './logic.js';

const ISLAND_ROOMY = 6; // people an island holds before it takes a whole row
const WATER_ROOMY = 12; // people shown in the water before it folds into one line

// ui: { activeId, currentView, sortMode, query, photoLinks, openParts,
//       collapsedSections, settingsOpen }

export function avatar(person, photoLinks, size = 'crm-avatar') {
  const link = photoLinks.get(person.id);
  return '<span class="' + size + '">' +
    '<span class="crm-initials">' + initials(person.name || '?') + '</span>' +
    (link && link.version === person.photo
      // If a link has expired, removing the image shows the initials underneath
      ? '<img src="' + escapeHTML(link.url) + '" alt="" onerror="this.remove()" />'
      : '') +
  '</span>';
}

// ----------------------------------------------------------------
// People list
// ----------------------------------------------------------------

// The people matching the search, in the chosen order.
export function visiblePeople(people, sortMode, query, today) {
  const q = query.toLowerCase();
  const sorted = people.filter((p) => {
    if (!q) return true;
    const hay = [
      p.name,
      p.nicknames || '',
      p.whereLive,
      p.howWeMet || '',
      p.contact || '',
      p.facts,
      ...(p.notes || []).map((n) => n.content || ''),
    ];
    return hay.join(' ').toLowerCase().includes(q);
  });

  if (sortMode === 'name') {
    sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
  } else if (sortMode === 'recent') {
    // Most-recently updated first; never-updated fall to the bottom
    sorted.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  } else if (sortMode === 'birthday') {
    // Soonest upcoming birthday first; people with no birthday sink to the bottom
    const daysTo = (p) => {
      const next = p.birthday && nextOccurrence(p.birthday, today);
      return next ? daysBetween(today, next) : Infinity;
    };
    sorted.sort((a, b) => daysTo(a) - daysTo(b));
  } else if (sortMode === 'added') {
    // Newest first; people from before this was recorded sink to the bottom
    sorted.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }
  return sorted;
}

export function peopleListHTML(people, ui, today, duplicateCount = 0) {
  if (people.length === 0) {
    return '<div class="crm-list-empty">' +
      '<div class="crm-list-empty-title">No one here yet</div>' +
      '<div class="crm-list-empty-text">Add your first person by typing their name in the box above.</div>' +
    '</div>';
  }

  const sorted = visiblePeople(people, ui.sortMode, ui.query, today);
  if (sorted.length === 0) {
    return '<div class="crm-list-empty"><div class="crm-list-empty-text">No matches for "' +
      escapeHTML(ui.query) + '".</div></div>';
  }

  const row = (p) => {
    const open = p.id === ui.activeId && ui.currentView === 'person';
    let sub = p.whereLive;
    // When sorting by birthday, show the countdown as the subtitle for context
    if (ui.sortMode === 'birthday' && p.birthday) {
      const next = nextOccurrence(p.birthday, today);
      if (next) sub = '🎂 ' + relativeDays(daysBetween(today, next));
    }
    return '<div class="crm-person-item' + (open ? ' active' : '') + '" role="button" tabindex="0" ' +
        'aria-current="' + open + '" data-action="goto" data-person="' + escapeHTML(p.id) + '" ' +
        'data-key="p:' + escapeHTML(p.id) + '">' +
      avatar(p, ui.photoLinks) +
      '<div class="crm-person-text">' +
        '<div class="crm-person-name">' + escapeHTML(p.name || 'Unnamed') + '</div>' +
        '<div class="crm-person-sub">' + escapeHTML(sub) + '</div>' +
      '</div>' +
    '</div>';
  };

  // Like a phone's contacts: a note at the top when names repeat, to review them
  const banner = duplicateCount && !ui.query
    ? '<button class="crm-dupes-banner" data-action="duplicates" data-key="dupes">' +
        duplicateCount + (duplicateCount === 1 ? ' possible duplicate' : ' possible duplicates') + ' · Review</button>'
    : '';

  if (ui.sortMode !== 'name') return banner + sorted.map(row).join('');

  // A letter heading over each group, like a phone's contacts. Each group is its
  // own block so its heading stays in view while you scroll it, then moves away.
  const groups = new Map();
  sorted.forEach((p) => {
    const letter = nameLetter(p.name);
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(p);
  });
  return banner + [...groups].map(([letter, group]) =>
    '<div class="crm-list-group" data-key="g:' + escapeHTML(letter) + '">' +
      '<div class="crm-list-letter">' + escapeHTML(letter) + '</div>' +
      group.map(row).join('') +
    '</div>'
  ).join('');
}

// ----------------------------------------------------------------
// Suggestions under the top box: people to add a note to, then, when
// `addName` is given, adding a new person by that name instead.
// ----------------------------------------------------------------
export function captureSuggestHTML(matches, ui, { active = -1, heading = '', addName = '' } = {}) {
  const option = (i, inner, data) =>
    '<div class="crm-capture-option' + (i === active ? ' active' : '') + '" role="option" ' +
      'id="capture-option-' + i + '" aria-selected="' + (i === active) + '" data-index="' + i + '" ' + data + '>' +
      inner +
    '</div>';
  return (heading ? '<div class="crm-capture-heading">' + escapeHTML(heading) + '</div>' : '') +
    matches.map((p, i) =>
      option(i,
        avatar(p, ui.photoLinks) +
        '<span class="crm-capture-name">' + escapeHTML(p.name || 'Unnamed') + '</span>' +
        '<span class="crm-capture-hint">add a note</span>',
        'data-key="c:' + escapeHTML(p.id) + '"')
    ).join('') +
    (addName
      ? option(matches.length, '<span class="crm-capture-name">+ Add "' + escapeHTML(addName) + '" as someone new</span>', 'data-key="c:new"')
      : '');
}

// ----------------------------------------------------------------
// Home
// ----------------------------------------------------------------
export function homeHTML(state, ui, today) {
  if (state.people.length === 0) {
    return '<div class="crm-welcome">' +
      '<div class="crm-welcome-icon">👋</div>' +
      '<h2 class="crm-welcome-title">Welcome</h2>' +
      '<p class="crm-welcome-text">' +
        'This is a private place to remember things about the people you know — ' +
        'how you met, their birthday, what they\'re into, and little notes over time. ' +
        'Everything is saved privately to your account.' +
      '</p>' +
      '<p class="crm-welcome-text">' +
        'Add your first person by typing their name in the box at the top. You can fill in the rest later.' +
      '</p>' +
      '<button class="crm-welcome-btn" data-action="welcome-add">Add someone</button>' +
    '</div>';
  }

  const cfg = state.settings;

  const birthdays = [];
  state.people.forEach((p) => {
    const next = p.birthday && nextOccurrence(p.birthday, today);
    if (!next) return;
    const days = daysBetween(today, next);
    if (days <= cfg.birthdayWindow) {
      const bd = parseDate(p.birthday);
      const turning = hasBirthYear(p.birthday) && bd ? next.getFullYear() - bd.getFullYear() : null;
      birthdays.push({ person: p, days, turning });
    }
  });
  birthdays.sort((a, b) => a.days - b.days);

  // Overdue, and due within the window, not done
  const reminders = [];
  state.people.forEach((p) => {
    p.reminders.forEach((r) => {
      if (reminderDone(r, today)) return;
      const date = r.recurring ? yearlyStatus(r, today)?.due : parseDate(r.date);
      const days = date && daysBetween(today, date);
      if (date && days <= cfg.reminderWindow) reminders.push({ person: p, reminder: r, days });
    });
  });
  reminders.sort((a, b) => a.days - b.days);

  const item = (person, name, sub, extraClass = '') =>
    '<div class="crm-home-item' + extraClass + '" role="button" tabindex="0" ' +
        'data-action="goto" data-person="' + escapeHTML(person.id) + '">' +
      avatar(person, ui.photoLinks) +
      '<div class="crm-home-item-main">' +
        '<div class="crm-home-item-name">' + escapeHTML(name) + '</div>' +
        '<div class="crm-home-item-sub">' + sub + '</div>' +
      '</div>' +
    '</div>';

  const setting = (key, label, max) =>
    '<label class="crm-setting-row">' +
      '<span>' + label + '</span>' +
      '<span class="crm-setting-field"><input type="number" min="1" max="' + max + '" data-bound ' +
        'data-setting="' + key + '" value="' + cfg[key] + '" /> days</span>' +
    '</label>';

  const total = state.people.length;
  const islandsClosed = ui.collapsedSections.has('islands');

  return '<div class="crm-home-header">' +
      '<div class="crm-home-header-main">' +
        '<h2 class="crm-home-title">Home</h2>' +
        '<div class="crm-home-sub">' + total + ' ' + (total === 1 ? 'person' : 'people') + ' · ' +
          today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) +
        '</div>' +
      '</div>' +
      '<button class="crm-icon-btn crm-settings-btn" data-action="settings-toggle" title="Adjust time windows" ' +
        'aria-expanded="' + ui.settingsOpen + '">⚙</button>' +
    '</div>' +

    '<div class="crm-section crm-section-card crm-settings-panel"' + (ui.settingsOpen ? '' : ' hidden') + '>' +
      '<div class="crm-section-title">Dashboard settings</div>' +
      '<div class="crm-section-hint">How far ahead (or behind) each section looks.</div>' +
      setting('birthdayWindow', 'Show birthdays within', 365) +
      setting('reminderWindow', 'Show reminders due within', 365) +
    '</div>' +

    '<div class="crm-section crm-section-card">' +
      '<div class="crm-section-title">🎂 Birthdays · next ' + cfg.birthdayWindow + ' days</div>' +
      (birthdays.length === 0
        ? '<div class="crm-empty-mini">Nothing coming up.</div>'
        : birthdays.map((b) =>
            item(b.person, b.person.name, (b.turning ? 'turns ' + b.turning + ' · ' : '') + relativeDays(b.days))
          ).join('')) +
    '</div>' +

    '<div class="crm-section crm-section-card">' +
      '<div class="crm-section-title">🔔 Reminders · due soon</div>' +
      (reminders.length === 0
        ? '<div class="crm-empty-mini">Nothing due in the next ' + cfg.reminderWindow + ' days.</div>'
        : reminders.map(({ person, reminder, days }) => {
            const overdue = days < 0;
            const when = overdue
              ? '<span class="crm-overdue-text">' + relativeDays(days) + '</span>'
              : relativeDays(days);
            return '<div class="crm-home-reminder" data-key="hr:' + escapeHTML(reminder.id) + '">' +
              item(person, reminder.title, escapeHTML(person.name) + ' · ' + when, overdue ? ' overdue' : '') +
              '<button class="crm-icon-btn" data-action="home-reminder-delete" ' +
                'data-person="' + escapeHTML(person.id) + '" data-reminder="' + escapeHTML(reminder.id) + '" ' +
                'aria-label="Delete reminder: ' + escapeHTML(reminder.title) + '">×</button>' +
            '</div>';
          }).join('')) +
    '</div>' +

    // Friend groups, below what's due. Closable, since it can be long.
    '<div class="crm-section crm-section-card">' +
      '<div class="crm-section-title-row">' +
        '<button class="crm-section-title crm-section-toggle" data-action="section-toggle" data-part="islands" ' +
          'aria-expanded="' + !islandsClosed + '">' +
          '<span class="crm-section-caret" aria-hidden="true">' + (islandsClosed ? '▸' : '▾') + '</span>' +
          '🏝 Islands' + (islandsClosed ? ' · ' + cfg.islands.length : '') +
        '</button>' +
      '</div>' +
      '<div' + (islandsClosed ? ' hidden' : '') + '>' +
        '<div class="crm-section-hint">Your friend groups. Drag someone to move them, or change their island on their profile.</div>' +
        islandsHTML(state.people, cfg.islands, ui) +
      '</div>' +
    '</div>';
}

// ----------------------------------------------------------------
// Islands: friend groups, shown on Home. Each person is on one island, or in
// the water. People move by being dragged here, or with the list on their profile.
// ----------------------------------------------------------------
export function islandsHTML(people, islands, ui) {
  const known = new Set(islands.map((i) => i.id));
  const byName = (a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
  const on = (islandId) => people
    .filter((p) => (islandId ? p.island === islandId : !known.has(p.island)))
    .sort(byName);
  // Clicking someone opens their profile; dragging them moves them
  const bubble = (p) => {
    const pid = escapeHTML(p.id);
    return '<div class="crm-bubble" role="button" tabindex="0" draggable="true" ' +
        'data-action="goto" data-person="' + pid + '" data-key="b:' + pid + '" title="' + escapeHTML(p.name) + '">' +
      avatar(p, ui.photoLinks) +
      '<span class="crm-bubble-name">' + escapeHTML(p.name || 'Unnamed') + '</span>' +
    '</div>';
  };

  const water = on('');
  // A big crowd in the water folds into one line, or it would bury the islands
  const waterFolds = water.length > WATER_ROOMY;
  const waterShown = !waterFolds || Boolean(ui.waterOpen);
  const waterCount = '<span class="crm-island-count">' + water.length + '</span>';
  const island = (i) => {
    const members = on(i.id);
    const iid = escapeHTML(i.id);
    const name = escapeHTML(i.name);
    // A busy island takes a whole row, so it grows wider instead of very tall
    return '<section class="crm-island' + (members.length > ISLAND_ROOMY ? ' crm-island-big' : '') + '" ' +
        'data-drop-island="' + iid + '" data-key="i:' + iid + '">' +
      '<div class="crm-island-head">' +
        '<span class="crm-island-palm" aria-hidden="true">🌴</span>' +
        '<input class="crm-island-name" data-bound data-island-name="' + iid + '" value="' + name + '" ' +
          'placeholder="Name this island" aria-label="Island name" />' +
        '<span class="crm-island-count" aria-label="' + (members.length === 1 ? '1 person' : members.length + ' people') + '">' +
          members.length + '</span>' +
        '<button class="crm-icon-btn" data-action="island-remove" data-island="' + iid + '" ' +
          'aria-label="Remove the island ' + (name || 'with no name') + '">×</button>' +
      '</div>' +
      '<div class="crm-island-people">' +
        (members.map(bubble).join('') || '<div class="crm-island-empty">Drop people here</div>') +
      '</div>' +
    '</section>';
  };

  return '<div class="crm-islands-sea">' +
      '<section class="crm-water" data-drop-island="">' +
        (waterFolds
          ? '<button class="crm-water-head crm-water-toggle" data-action="water-toggle" aria-expanded="' + waterShown + '">' +
              '<span class="crm-section-caret" aria-hidden="true">' + (waterShown ? '▾' : '▸') + '</span>' +
              '🌊 In the water ' + waterCount + '</button>'
          : '<div class="crm-water-head">🌊 In the water ' + waterCount + '</div>') +
        (waterShown
          ? '<div class="crm-island-people">' +
              (water.map(bubble).join('') || '<div class="crm-island-empty">Everyone is on an island.</div>') +
            '</div>'
          : '') +
      '</section>' +
      islands.map(island).join('') +
      '<button class="crm-island-add" data-action="island-add">+ New island</button>' +
    '</div>';
}

// ----------------------------------------------------------------
// Possible duplicates: people who share a name, a group at a time, to merge
// into one or mark as different people
// ----------------------------------------------------------------
export function duplicatesHTML(groups, ui) {
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const added = (p) => {
    const when = Date.parse(p.createdAt);
    return Number.isNaN(when)
      ? 'added a while ago'
      : 'added ' + new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const group = (people) => {
    const ids = escapeHTML(people.map((p) => p.id).join(','));
    return '<div class="crm-section crm-section-card" data-key="d:' + ids + '">' +
      people.map((p) =>
        '<div class="crm-home-item" role="button" tabindex="0" data-action="goto" data-person="' + escapeHTML(p.id) + '">' +
          avatar(p, ui.photoLinks) +
          '<div class="crm-home-item-main">' +
            '<div class="crm-home-item-name">' + escapeHTML(p.name) + '</div>' +
            '<div class="crm-home-item-sub">' +
              [added(p), plural(p.notes.length, 'note'), plural(factLines(p.facts), 'fact'), plural(p.reminders.length, 'reminder')].join(' · ') +
            '</div>' +
          '</div>' +
        '</div>'
      ).join('') +
      '<div class="crm-dupes-actions">' +
        '<button class="btn-small crm-btn-primary" data-action="dup-merge" data-people="' + ids + '">Merge into one</button>' +
        '<button class="btn-small" data-action="dup-keep" data-people="' + ids + '">Not the same person</button>' +
      '</div>' +
    '</div>';
  };

  return '<div class="crm-home-header">' +
      '<div class="crm-home-header-main">' +
        '<h2 class="crm-home-title">Possible duplicates</h2>' +
        '<div class="crm-home-sub">These have the same name. Merging keeps everything: the empty details get filled in, ' +
          'and all the notes, facts and reminders end up on one person. The extra copies go to the Trash.</div>' +
      '</div>' +
    '</div>' +
    (groups.map(group).join('') ||
      '<div class="crm-section crm-section-card"><div class="crm-empty-mini">No possible duplicates.</div></div>');
}

// ----------------------------------------------------------------
// Trash: people deleted in the last TRASH_DAYS, most recent first
// ----------------------------------------------------------------
export function trashHTML(trashed, ui, now) {
  const rows = trashed
    .slice()
    .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)))
    .map((p) => {
      const left = trashDaysLeft(p, now);
      const goes = left === 0 ? 'goes for good today' : 'goes for good in ' + left + (left === 1 ? ' day' : ' days');
      return '<div class="crm-trash-row" data-key="t:' + escapeHTML(p.id) + '">' +
        avatar(p, ui.photoLinks) +
        '<div class="crm-home-item-main">' +
          '<div class="crm-home-item-name">' + escapeHTML(p.name || 'Unnamed') + '</div>' +
          '<div class="crm-home-item-sub">' + goes + '</div>' +
        '</div>' +
        '<div class="crm-trash-actions">' +
          '<button class="btn-small" data-action="trash-restore" data-person="' + escapeHTML(p.id) + '" ' +
            'aria-label="Restore ' + escapeHTML(p.name) + '">Restore</button>' +
          '<button class="btn-small btn-danger" data-action="trash-purge" data-person="' + escapeHTML(p.id) + '" ' +
            'aria-label="Delete ' + escapeHTML(p.name) + ' for good">Delete for good</button>' +
        '</div>' +
      '</div>';
    }).join('');

  return '<div class="crm-home-header">' +
      '<div class="crm-home-header-main">' +
        '<h2 class="crm-home-title">Trash</h2>' +
        '<div class="crm-home-sub">People you delete stay here for ' + TRASH_DAYS + ' days, then they\'re gone for good.</div>' +
      '</div>' +
    '</div>' +
    '<div class="crm-section crm-section-card">' +
      (rows || '<div class="crm-empty-mini">The trash is empty.</div>') +
    '</div>';
}

// ----------------------------------------------------------------
// A person's profile
// ----------------------------------------------------------------
// Lines with something on them, which is how facts are counted
const factLines = (text) => String(text || '').split('\n').filter((line) => line.trim()).length;

export function personHTML(person, ui, today, islands = []) {
  const open = (part) => ui.openParts.has(part);
  const closed = (part) => ui.collapsedSections.has(part);

  // Which island they're on, and a way to move them. An island that's been removed counts as the water.
  const onIsland = islands.some((i) => i.id === person.island) ? person.island : '';
  const islandField =
    '<label class="crm-field">' +
      '<span class="crm-field-label">Island</span>' +
      '<select class="crm-island-select" data-bound data-island-select aria-label="Island">' +
        '<option value=""' + (onIsland ? '' : ' selected') + '>🌊 In the water</option>' +
        islands.map((i) =>
          '<option value="' + escapeHTML(i.id) + '"' + (i.id === onIsland ? ' selected' : '') + '>🌴 ' +
            escapeHTML(i.name || 'Island with no name') + '</option>'
        ).join('') +
      '</select>' +
    '</label>';

  // A yearly reminder shows its date this time round, not the one it was first set
  // for. Once that's done, it says so and shows when it comes up next.
  const reminderDate = (r) => {
    const status = r.recurring && yearlyStatus(r, today);
    if (!status) return r.date || '';
    return status.done ? 'done · next ' + formatDate(status.next) : formatDate(status.due);
  };
  const sortDate = (r) => {
    const status = r.recurring && yearlyStatus(r, today);
    return status ? formatDate(status.next) : r.date || '';
  };
  const done = (r) => reminderDone(r, today);

  const field = (key, label, placeholder) =>
    '<label class="crm-field">' +
      '<span class="crm-field-label">' + label + '</span>' +
      '<input data-bound data-field="' + key + '" value="' + escapeHTML(person[key]) + '" placeholder="' + placeholder + '" />' +
    '</label>';

  const birthdayEditor = () => {
    const b = splitBirthday(person.birthday);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const option = (value, label, selected) =>
      '<option value="' + value + '"' + (selected ? ' selected' : '') + '>' + label + '</option>';
    let months = option('', 'Month');
    monthNames.forEach((name, i) => {
      const mm = String(i + 1).padStart(2, '0');
      months += option(mm, name, b.month === mm);
    });
    let days = option('', 'Day');
    for (let d = 1; d <= 31; d++) {
      const dd = String(d).padStart(2, '0');
      days += option(dd, d, b.day === dd);
    }
    return '<div data-form-for="birthday">' +
      '<div class="crm-bday-row">' +
        '<select data-bday="month" data-focus-for="birthday" aria-label="Birth month">' + months + '</select>' +
        '<select data-bday="day" aria-label="Birth day">' + days + '</select>' +
        '<input data-bday="year" data-enter="bday-save" type="number" inputmode="numeric" min="1900" ' +
          'max="' + today.getFullYear() + '" placeholder="Year" aria-label="Birth year (optional)" ' +
          'value="' + escapeHTML(b.year) + '" />' +
      '</div>' +
      '<div class="crm-bday-actions">' +
        '<button type="button" class="btn-small crm-btn-primary" data-action="bday-save">Save</button>' +
        '<button type="button" class="btn-small" data-action="close" data-part="birthday">Cancel</button>' +
      '</div>' +
    '</div>';
  };

  const display = formatBirthday(person.birthday);
  const birthday =
    '<div class="crm-field crm-field-birthday">' +
      '<span class="crm-field-label">Birthday</span>' +
      (open('birthday')
        ? birthdayEditor()
        : display
          ? '<button type="button" class="crm-bday-display" data-action="open" data-part="birthday">🎂 ' + escapeHTML(display) + '</button>'
          : '<button type="button" class="crm-chip crm-chip-start" data-action="open" data-part="birthday">+ birthday</button>') +
    '</div>';

  // A section's title opens and closes it, and there's a way to add more unless
  // its form is already open (or it has no form). When closed, the title says how much is inside.
  const section = (title, part, chip, count, body) =>
    '<div class="crm-section crm-section-card">' +
      '<div class="crm-section-title-row">' +
        '<button class="crm-section-title crm-section-toggle" data-action="section-toggle" data-part="' + part + '" ' +
          'aria-expanded="' + !closed(part) + '">' +
          '<span class="crm-section-caret" aria-hidden="true">' + (closed(part) ? '▸' : '▾') + '</span>' +
          title + (closed(part) && count ? ' · ' + count : '') +
        '</button>' +
        (!chip || open(part) ? '' : '<button class="crm-chip" data-action="open" data-part="' + part + '">+ ' + chip + '</button>') +
      '</div>' +
      // Stays on the page while closed, so a half-typed form isn't lost
      '<div' + (closed(part) ? ' hidden' : '') + '>' + body + '</div>' +
    '</div>';

  const reminders = person.reminders
    .slice()
    .sort((a, b) => {
      // Not done first, then by date
      if (done(a) !== done(b)) return done(a) ? 1 : -1;
      return sortDate(a).localeCompare(sortDate(b));
    })
    .map((r) =>
      '<div class="crm-reminder' + (done(r) ? ' completed' : '') + '" data-key="r:' + escapeHTML(r.id) + '">' +
        '<input type="checkbox" data-bound data-reminder-toggle="' + escapeHTML(r.id) + '" ' +
          'aria-label="Done: ' + escapeHTML(r.title) + '"' + (done(r) ? ' checked' : '') + ' style="width: auto;" />' +
        '<div class="crm-reminder-title">' +
          escapeHTML(r.title) + (r.recurring ? '<span class="crm-reminder-recur">(yearly)</span>' : '') +
        '</div>' +
        '<div class="crm-reminder-date">' + escapeHTML(reminderDate(r)) + '</div>' +
        '<button class="crm-icon-btn" data-action="reminder-delete" data-reminder="' + escapeHTML(r.id) + '" ' +
          'aria-label="Delete reminder: ' + escapeHTML(r.title) + '">×</button>' +
      '</div>'
    ).join('');

  const reminderForm =
    '<div class="crm-add-row" data-form-for="reminders">' +
      '<input id="newReminderTitle" data-focus-for="reminders" data-enter="reminder-add" placeholder="e.g. Send birthday card" ' +
        'aria-label="New reminder" style="flex: 2;" required />' +
      '<input id="newReminderDate" type="date" data-enter="reminder-add" aria-label="Reminder date" style="flex: 1;" required />' +
      '<label class="crm-recur-label"><input type="checkbox" id="newReminderRecur" /> yearly</label>' +
      '<button data-action="reminder-add">Add</button>' +
      '<button data-action="close" data-part="reminders">Cancel</button>' +
    '</div>';

  // Facts are one box of text, like the Notes field in a phone's contacts:
  // click in and type, any time. data-autosize makes it as tall as its text.
  const factsBox =
    '<textarea class="crm-facts" data-bound data-autosize data-field="facts" aria-label="Facts" rows="3" ' +
      'placeholder="Anything worth remembering: what they like, allergies, their kids\' names…">' +
      // HTML drops one newline right after <textarea>, so this one keeps a blank first line
      '\n' + escapeHTML(person.facts) + '</textarea>';

  const noteForm =
    '<div class="crm-add-row crm-add-row-stacked" data-form-for="notes">' +
      // Notes are multi-line, so Cmd/Ctrl+Enter adds one (plain Enter is a new line)
      '<textarea id="newNote" data-focus-for="notes" data-ctrl-enter="note-add" aria-label="New note" ' +
        'placeholder="Something you learned, observed, or want to remember..." rows="2"></textarea>' +
      '<div class="crm-add-row-inline">' +
        '<input id="newNoteDate" type="date" aria-label="Note date" value="' + formatDate(today) + '" />' +
        '<button data-action="note-add">Add note</button>' +
        '<button data-action="close" data-part="notes">Cancel</button>' +
      '</div>' +
    '</div>';

  // Each note is edited where it is: click into its text or its date and change it
  const notes = person.notes
    .slice()
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .map((n) => {
      const nid = escapeHTML(n.id);
      return '<div class="crm-note" data-key="n:' + nid + '">' +
        '<div class="crm-note-date">' +
          '<input type="date" class="crm-note-date-input" data-bound data-note-date="' + nid + '" ' +
            'value="' + escapeHTML(n.date || '') + '" aria-label="Note date" />' +
          '<button class="crm-icon-btn" data-action="note-delete" data-note="' + nid + '" title="Delete" aria-label="Delete note">×</button>' +
        '</div>' +
        '<textarea class="crm-note-text" data-bound data-autosize data-note-text="' + nid + '" rows="1" ' +
          'aria-label="Note">\n' + escapeHTML(n.content) + '</textarea>' +
      '</div>';
    }).join('');

  return '<div class="crm-toolbar">' +
      '<div class="crm-toolbar-actions">' +
        (person.photo ? '<button class="btn-small" data-action="photo-remove">Remove photo</button>' : '') +
        '<button class="btn-small btn-danger" data-action="person-delete">Delete</button>' +
      '</div>' +
    '</div>' +

    '<div class="crm-profile-header">' +
      '<button class="crm-avatar-btn" data-action="photo-pick" aria-label="' +
        (person.photo ? 'Change' : 'Add') + ' photo of ' + escapeHTML(person.name) + '">' +
        avatar(person, ui.photoLinks, 'crm-avatar-lg') +
        '<span class="crm-avatar-badge" aria-hidden="true">📷</span>' +
      '</button>' +
      '<input class="crm-name-input" data-bound data-field="name" value="' + escapeHTML(person.name) + '" ' +
        'placeholder="Name" aria-label="Name" />' +
    '</div>' +

    '<div class="crm-section crm-section-card">' +
      '<div class="crm-field-grid">' +
        // Retired fields: only shown if an imported backup has something in them
        (person.nicknames ? field('nicknames', 'Nicknames', '') : '') +
        (person.howWeMet ? field('howWeMet', 'How we met', '') : '') +
        field('contact', 'Contact', 'Phone, email, @handle…') +
        field('whereLive', 'Where they live', 'City, region') +
        birthday +
        islandField +
      '</div>' +
    '</div>' +

    section('🔔 Reminders', 'reminders', 'reminder', person.reminders.filter((r) => !done(r)).length,
      (person.reminders.length === 0 ? '<div class="crm-empty-mini">No reminders yet.</div>' : '') +
      reminders +
      (open('reminders') ? reminderForm : '')) +

    section('📋 Facts', 'attributes', null, factLines(person.facts), factsBox) +

    // Last, because it keeps growing
    section('📅 Timeline', 'notes', 'note', person.notes.length,
      (open('notes') ? noteForm : '') +
      (person.notes.length === 0 ? '<div class="crm-empty-mini">No notes yet.</div>' : '') +
      notes);
}
