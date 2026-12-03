/* exported checkAuth, login, initUi */
const apiPrefix = "https://vs7ubni3p3.execute-api.eu-central-1.amazonaws.com/";

// Aktuelle Ansicht: 'today', 'all', 'media' oder 'account'
let currentView = 'today';

const TASK_ACTIONS = {
    'done':      { method: 'PATCH',  path: id => `user/${$.cookie('user_id')}/task/${id}/done` },
    'not-today': { method: 'PATCH',  path: id => `user/${$.cookie('user_id')}/task/${id}/today` },
    'to-today':  { method: 'PATCH',  path: id => `user/${$.cookie('user_id')}/task/${id}/today` },
    'tomorrow':  { method: 'PATCH',  path: id => `user/${$.cookie('user_id')}/task/${id}/tomorrow` },
    'next-week': { method: 'PATCH',  path: id => `user/${$.cookie('user_id')}/task/${id}/next-week` },
    'delete':    { method: 'DELETE', path: id => `user/${$.cookie('user_id')}/task/${id}` },
};

// ---------- Login über Cognito ----------

const COGNITO_URL = 'https://cognito-idp.eu-central-1.amazonaws.com/';
const COGNITO_CLIENT_ID = 'p38f8tnjpppdfpmppstuu2jqt';
const LOGIN_PAGE = './login.html';
const HOME_PAGE = './';
const TOKEN_KEYS = ['quarto_id_token', 'quarto_token_exp', 'quarto_refresh_token'];

function cognitoCall(target, body) {
    return $.ajax({
        url: COGNITO_URL,
        method: 'POST',
        headers: { 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + target },
        contentType: 'application/x-amz-json-1.1',
        data: JSON.stringify(body),
        dataType: 'json',
    });
}

function saveTokens(result) {
    localStorage.setItem('quarto_id_token', result.IdToken);
    localStorage.setItem('quarto_token_exp', String(Date.now() + result.ExpiresIn * 1000));
    if (result.RefreshToken) {
        localStorage.setItem('quarto_refresh_token', result.RefreshToken);
    }
}

function tokenExpiresSoon() {
    return Number(localStorage.getItem('quarto_token_exp') || 0) - Date.now() < 5 * 60 * 1000;
}

let refreshing = null;
function refreshTokens() {
    if (refreshing) return refreshing;
    const refreshToken = localStorage.getItem('quarto_refresh_token');
    if (!refreshToken) {
        logout();
        return Promise.reject(new Error('Nicht angemeldet'));
    }
    refreshing = Promise.resolve(cognitoCall('InitiateAuth', {
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: COGNITO_CLIENT_ID,
        AuthParameters: { REFRESH_TOKEN: refreshToken },
    }))
        .then(resp => saveTokens(resp.AuthenticationResult))
        .catch(err => {
            // 400 = Refresh-Token ungültig oder abgelaufen, sonst eher Netzproblem
            if (err && err.status === 400) logout();
            throw err;
        })
        .finally(() => { refreshing = null; });
    return refreshing;
}

// Token an jeden Aufruf der eigenen API hängen, nicht an Cognito selbst
$.ajaxSetup({
    beforeSend: function (xhr, settings) {
        const token = localStorage.getItem('quarto_id_token');
        if (token && settings.url.startsWith(apiPrefix)) {
            xhr.setRequestHeader('Authorization', 'Bearer ' + token);
            // Damit dieses Gerät keine Mitteilung über die eigene Änderung bekommt
            const device = localStorage.getItem('quarto_device');
            if (device) xhr.setRequestHeader('X-Quarto-Device', device);
        }
    }
});

// Bei 401 einmal Token erneuern und neu laden, höchstens einmal pro Minute
let lastAuthRetry = 0;
$(document).ajaxError(function (event, xhr, settings) {
    if (xhr.status === 401 && settings.url.startsWith(apiPrefix) && Date.now() - lastAuthRetry > 60000) {
        lastAuthRetry = Date.now();
        refreshTokens().then(() => reloadCurrentView()).catch(() => {});
    }
});

function isAppPage() {
    return !!document.getElementById('task-list');
}

// App kommt aus dem Hintergrund zurück
document.addEventListener('visibilitychange', function () {
    if (isAppPage() && !document.hidden && localStorage.getItem('quarto_refresh_token') && tokenExpiresSoon()) {
        refreshTokens().then(() => reloadCurrentView()).catch(() => {});
    }
});

function checkAuth() {
    if (!localStorage.getItem('quarto_refresh_token') || typeof $.cookie('user_id') == 'undefined') {
        window.location.href = LOGIN_PAGE;
        return;
    }
    if (tokenExpiresSoon()) {
        refreshTokens().then(() => reloadCurrentView()).catch(() => {});
    }
}

function login() {
    const name = $('#loginName').val().trim();
    const password = $('#loginPassword').val();
    $('#loginError').text('');
    cognitoCall('InitiateAuth', {
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: COGNITO_CLIENT_ID,
        AuthParameters: { USERNAME: name, PASSWORD: password },
    })
        .then(function (resp) {
            saveTokens(resp.AuthenticationResult);
            return $.ajax({
                url: apiPrefix + 'user?user_name=' + encodeURIComponent(name),
                method: 'GET',
                dataType: 'json',
            });
        })
        .then(function (user) {
            $.cookie('user_id', user.id, { expires: 365 });
            window.location.href = HOME_PAGE;
        })
        .catch(function () {
            $('#loginError').text('Login fehlgeschlagen. Name oder Passwort falsch?');
        });
}

function logout() {
    $.removeCookie('user_id');
    TOKEN_KEYS.forEach(k => localStorage.removeItem(k));
    window.location.href = LOGIN_PAGE;
}

// ---------- Kontext Privat/Arbeit ----------

let allKontext = localStorage.getItem('quarto_all_kontext') === 'arbeit' ? 'arbeit' : 'privat';

function isDayView(view) {
    return view === 'today';
}

// Heute und Einmalig zeigen Privat und Arbeit gemeinsam (Arbeit nur werktags, filtert der Server),
// Alle zeigt je nach Umschalter das eine oder das andere
function kontextFor(view) {
    if (view === 'all') return allKontext;
    return 'alle';
}

// „a:“, „Arbeit:“ oder „Arbeit “ vorn macht eine Arbeitsaufgabe daraus
function splitKontext(text) {
    const lower = text.toLowerCase();
    if (lower.startsWith('a:')) return { kontext: 'arbeit', text: text.slice(2).trim() };
    if (lower.startsWith('arbeit') && (text.length === 6 || !/[\p{L}\p{N}]/u.test(text[6]))) {
        return { kontext: 'arbeit', text: text.slice(6).replace(/^[\s:,.-]+/, '').trim() };
    }
    return { kontext: 'privat', text: text };
}

// In Heute und Einmalig zeigt die Textfarbe den Kontext: Privat pink, Arbeit blau
function kontextClass(item, view) {
    if (view === 'all') return '';
    return (item.kontext || 'privat') === 'arbeit' ? ' kx-arbeit' : ' kx-privat';
}

function setAllKontext(kontext) {
    commitPending();
    allKontext = kontext;
    try { localStorage.setItem('quarto_all_kontext', kontext); } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
    reloadCurrentView();
}

// ---------- Ansichten ----------

const VIEWS = {
    today:   { title: 'Heute',  hash: '#heute' },
    all:     { title: 'Alle',   hash: '#alle' },
    account: { title: 'Konto',  hash: '#konto' },
    media:   { title: 'Kino & TV', hash: '#kino' },
    aufbruch: { title: 'Aufbruch', hash: '#aufbruch' },
};

function setView(view) {
    commitPending();
    currentView = view;
    $('[data-view]').removeClass('active');
    $(`[data-view="${view}"]`).addClass('active');
    $('#view-title').text(VIEWS[view].title);
    $('#view-date').text(startOfToday().toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }));
    $('body').attr('data-current', view);
    closeMenu();
    // Ansicht in der URL merken, damit ein Reload auf derselben Seite bleibt
    history.replaceState(null, '', VIEWS[view].hash);
    reloadCurrentView();
}

function reloadCurrentView() {
    if (!isAppPage()) return;
    loadView(currentView);
}

// ---------- Cache (Optimistic UI) ----------

function cacheKey(view) {
    return `quarto_${view}_${kontextFor(view)}_${$.cookie('user_id')}`;
}

function readCache(view) {
    try { return JSON.parse(localStorage.getItem(cacheKey(view))); } catch (e) { return null; }
}

function writeCache(view, items) {
    storeJson(cacheKey(view), items);
    updateCounts();
}

// Schreibt nur reine JSON-Daten (Listen oder Objekte) in den Speicher, alles andere wird verworfen.
// Die Daten kommen von der eigenen API, der Umweg über parse/stringify entfernt Funktionen,
// Prototypen und Sonderwerte, damit nichts anderes als Daten im Cache landet.
function storeJson(key, value) {
    if (value === null || typeof value !== 'object') return;
    try {
        const clean = JSON.parse(JSON.stringify(value));
        localStorage.setItem(key, JSON.stringify(clean));
    } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
}

function readRaw(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}

// Zeigt sofort den Cache und lädt im Hintergrund den aktuellen Stand
function loadView(view) {
    const isAccount = view === 'account';
    const isMedia = view === 'media';
    const isAufbruch = view === 'aufbruch';
    renderVacation();
    $('#account-section').prop('hidden', !isAccount);
    $('#media-section').prop('hidden', !isMedia);
    $('#aufbruch-section').prop('hidden', !isAufbruch);
    $('#lists').prop('hidden', isAccount || isMedia || isAufbruch);
    renderAufbruchStrip();
    $('#view-count').prop('hidden', view !== 'today');
    $('#kontext-toggle').prop('hidden', view !== 'all');
    // Liegt außerhalb von #lists, muss also auch im Konto ausgeblendet werden
    $('#evergreen-bar').prop('hidden', view !== 'today');
    $('#done-list').prop('hidden', view !== 'today');
    if (isAccount) {
        loadAccount();
        return;
    }
    if (isMedia) {
        loadMedia();
        loadSuggestions(false);
        return;
    }
    if (isAufbruch) {
        loadAufbruch();
        return;
    }
    if (view === 'today') loadAufbruch();

    $('#addTaskButton').prop('hidden', view !== 'all');
    $('#evergreen-section').prop('hidden', view !== 'all');
    $('#long-section').prop('hidden', !isDayView(view));
    $('#kontext-toggle button').each(function () {
        $(this).toggleClass('active', this.getAttribute('data-kontext') === allKontext);
    });

    const cached = readCache(view);
    if (cached) {
        renderTable(cached, view);
    }

    const path = view === 'all' ? '/tasks' : '/tasks/today';
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + path + '?kontext=' + kontextFor(view),
        method: 'GET',
        dataType: 'json',
        success: function (response) {
            const changed = JSON.stringify(response) !== JSON.stringify(cached);
            writeCache(view, response);
            if (currentView === view && changed) {
                renderTable(response, view);
            }
        },
        error: function (xhr, status, error) {
            console.error('Error fetching data:', status, error);
        }
    });
    if (isDayView(view)) {
        loadLong();
    }
    if (view === 'today') {
        loadBudget();
        loadEvergreens();
        loadDone();
    }
}

// Standardreihenfolge auf Heute wie im Backend (ordering.py):
// Evergreens und Spontanes oben, Serien in der Mitte, Einmaliges unten
function orderGroup(t) {
    if (t.spontan) return 0;
    return t.longTerm ? 2 : 1;
}

// Ordnung für eine neue Aufgabe: ans Ende ihrer Gruppe, vor die nächste
function slotOrdnung(list, group) {
    const lo = list.filter(t => orderGroup(t) <= group && t.ordnung != null).map(t => t.ordnung);
    const hi = list.filter(t => orderGroup(t) > group && t.ordnung != null).map(t => t.ordnung);
    if (!lo.length && !hi.length) return 1000;
    if (!lo.length) return Math.min(...hi) - 1000;
    if (!hi.length) return Math.max(...lo) + 1000;
    const low = Math.max(...lo), high = Math.min(...hi);
    return low < high ? (low + high) / 2 : low + 1;
}

function renderTable(items, view) {
    const $list = $('#task-list');
    $list.empty();
    $list.toggleClass('all-view', view === 'all');

    if (isDayView(view)) {
        items = items.filter(t => !hiddenWhilePending(t, 'today'))
            .sort((a, b) => (a.ordnung ?? Infinity) - (b.ordnung ?? Infinity));
    }
    if (view === 'all') {
        renderEvergreens(items.filter(t => t.evergreen));
        items = items.filter(t => !t.evergreen);
    }
    if (items.length === 0) {
        $list.append(`<div class="empty">${view === 'all' ? 'Keine Aufgaben' : 'Alles erledigt'}</div>`);
    } else {
        items.forEach(item => $list.append(buildRow(item, view)));
    }
    initSortable(view);
    if (view === 'all' && pending && pending.action === 'done') {
        pending.ids.forEach(id => $(`.row[data-id="${id}"]`).addClass('pending-done'));
    }
    if (view === 'today') {
        renderBudget();
        renderChips();
    }
}

// ---------- Zeilen ----------

function buildRow(item, view, long = false) {
    const subs = item.subtasks || [];
    const done = subs.filter(s => s.done).length;
    const hasDetail = subs.length > 0 || !!item.notiz;
    const open = hasDetail && openTasks.has(String(item.id));
    const isWork = (item.kontext || kontextFor(view)) === 'arbeit';

    const badges = (subs.length ? `<span class="mono muted sub-count">${done}/${subs.length}</span>` : '')
        + (item.notiz ? '<i class="bi bi-journal-text muted"></i>' : '');

    // Rechte Spalte: Deadline, Fälligkeit, Dauer
    let meta = '';
    if (item.deadline) {
        const days = daysUntil(item.deadline);
        meta += `<span class="chip${days <= 2 ? ' hot' : ''}">${shortDays(days)}</span>`;
    } else if (view === 'all' && item.dueDate) {
        const days = daysUntil(item.dueDate);
        meta += `<span class="mono${days < 0 ? ' overdue' : ' muted'}">${shortDays(days)}</span>`;
    } else if (long && item.spontan && item.dueDate) {
        // Verschobene Evergreen-Kopie: wann sie wieder auf Heute kommt
        meta += `<span class="chip">${shortDays(daysUntil(item.dueDate))}</span>`;
    } else if (!long && item.dueDate && daysUntil(item.dueDate) < 0) {
        meta += `<span class="mono overdue">${daysUntil(item.dueDate)}d</span>`;
    }
    if (view === 'all' && item.rhythm) {
        meta += `<span class="mono muted rhythm">${escapeHtml(item.rhythm)}</span>`;
    }
    if (!long && !isWork && item.duration) {
        meta += `<span class="mono muted">${item.duration}m</span>`;
    }
    if (view === 'all' && !isWork && item.priorityLevel && item.priorityLevel.name) {
        meta += `<span class="prio prio-${item.priorityLevel.name.toLowerCase()}" title="${item.priorityLevel.name}"></span>`;
    }

    let detail = '';
    if (open) {
        const pct = subs.length ? Math.round(100 * done / subs.length) : 0;
        detail = '<div class="detail">'
            + (subs.length ? `<div class="sub-progress"><span style="width:${pct}%"></span></div>` : '')
            + subs.map(s =>
                `<button type="button" class="subtask${s.done ? ' done' : ''}" data-task="${item.id}" data-sub="${s.id}">`
                + `<span class="box">${s.done ? '<i class="bi bi-check"></i>' : ''}</span>`
                + `<span class="sub-name">${escapeHtml(s.name)}</span></button>`).join('')
            + (item.notiz ? `<div class="note">${linkify(escapeHtml(item.notiz))}</div>` : '')
            + '</div>';
    }

    const classes = ['row'];
    if (long) classes.push('long-row');
    if (open) classes.push('open');
    if (hasDetail) classes.push('has-detail');

    return `
        <div class="${classes.join(' ')}" data-id="${item.id}" data-name="${escapeHtml(item.name)}" data-long="${item.longTerm ? 'true' : 'false'}">
            <span class="grip"><i class="bi bi-grip-vertical"></i></span>
            <button type="button" class="check${item.spontan ? ' spontan' : ''}" aria-label="Erledigt"><i class="bi bi-check"></i></button>
            <div class="row-main">
                <div class="row-line">
                    <span class="name${kontextClass(item, view)}">${escapeHtml(item.name)}</span>
                    ${badges}
                </div>
                ${detail}
            </div>
            <div class="meta">${meta}</div>
            <button type="button" class="more" aria-label="Mehr"><i class="bi bi-three-dots"></i></button>
        </div>
    `;
}

// Menüeinträge je nach Liste
function menuItems(id, isLong, isEvergreen) {
    if (isEvergreen) {
        return [
            ['ev-today', 'Heute', 'bi-sun'],
            ['ev-edit', 'Bearbeiten', 'bi-pencil'],
            ['delete', 'Löschen', 'bi-trash'],
        ];
    }
    if (isLong) {
        return [
            ['to-today', 'Heute', 'bi-sun'],
            ['deadline', 'Deadline', 'bi-calendar-event'],
            ['details', 'Details', 'bi-journal-text'],
            ['delete', 'Löschen', 'bi-trash'],
        ];
    }
    if (isDayView(currentView)) {
        return [
            ['not-today', 'Nicht heute', 'bi-x-lg'],
            ['tomorrow', 'Morgen', 'bi-arrow-right'],
            ['next-week', 'Nächste Woche', 'bi-calendar-week'],
            ['details', 'Details', 'bi-journal-text'],
        ];
    }
    const task = findTask(id);
    return [
        task && task.today === 1 ? ['not-today', 'Nicht heute', 'bi-x-lg'] : ['to-today', 'Auf heute', 'bi-sun'],
        ['edit', 'Bearbeiten', 'bi-pencil'],
        ['tomorrow', 'Morgen', 'bi-arrow-right'],
        ['next-week', 'Nächste Woche', 'bi-calendar-week'],
        ['delete', 'Löschen', 'bi-trash'],
    ];
}

// ---------- Menü ----------

function openMenu(button) {
    const $row = $(button).closest('.row');
    const id = $row.attr('data-id');
    const isLong = $row.hasClass('long-row');
    const $menu = $('#row-menu');
    if (!$menu.prop('hidden') && $menu.attr('data-for') === id) {
        closeMenu();
        return;
    }
    $menu.attr('data-for', id).html(menuItems(id, isLong, $row.hasClass('ev-row')).map(([action, label, icon]) =>
        `<button type="button" data-action="${action}" class="${action === 'delete' ? 'danger' : ''}"><i class="bi ${icon}"></i>${label}</button>`
    ).join('')).prop('hidden', false);

    // Auf dem Handy sind die Punkte ausgeblendet, das Menü kommt per Wischen und hängt dann an der Zeile
    const r = (button.offsetParent ? button : $row[0]).getBoundingClientRect();
    const mw = $menu.outerWidth(), mh = $menu.outerHeight();
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = r.top - mh - 4;
    const left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8));
    $menu.css({ top: top + 'px', left: left + 'px' });
}

function closeMenu() {
    $('#row-menu').prop('hidden', true).removeAttr('data-for');
}

function runMenuAction(action, id) {
    closeMenu();
    if (action === 'details') openNote(id);
    else if (action === 'edit') taskEdit(id);
    else if (action === 'deadline') openDeadline(id);
    else if (action === 'delete') startTaskDelete([id]);
    else if (action === 'ev-today') evergreenToToday(id);
    else if (action === 'ev-edit') taskEdit(id);
    else runTaskAction(action, [id]);
}

// ---------- Info-Popover ----------

function togglePop(button) {
    const $pop = $('#pop');
    if (!$pop.prop('hidden') && $pop.data('for') === button) {
        hidePop();
        return;
    }
    $pop.html(button.getAttribute('data-info')).prop('hidden', false).data('for', button);
    // Im Dialog muss das Popover im Dialog liegen, sonst liegt es unter dem Backdrop
    const dialog = button.closest('dialog');
    $pop.appendTo(dialog || document.body);
    const r = button.getBoundingClientRect();
    const pw = $pop.outerWidth(), ph = $pop.outerHeight();
    let top = r.top - ph - 8;
    if (top < 8) top = r.bottom + 8;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - pw / 2, window.innerWidth - pw - 8));
    $pop.css({ top: top + 'px', left: left + 'px' });
}

function hidePop() {
    $('#pop').prop('hidden', true).data('for', null);
}

// ---------- Aktionen ----------

// ---------- Rückgängig ----------

// Aktionen außer Löschen gehen erst nach ein paar Sekunden an den Server, bis dahin lässt sich alles zurücknehmen
const UNDO_MS = 5000;
const UNDO_LABELS = {
    'done': 'Erledigt',
    'not-today': 'Nicht heute',
    'to-today': 'Auf heute',
    'tomorrow': 'Auf morgen',
    'next-week': 'Nächste Woche',
};
let pending = null;

function isPending(id) {
    return !!pending && pending.ids.includes(String(id));
}

// Soll eine Aufgabe, deren Aktion noch auf Rückgängig wartet, in dieser Liste fehlen?
// Wer auf heute gesetzt wird, steht schon in Heute und fehlt nur in Einmalig, und umgekehrt.
function hiddenWhilePending(task, list) {
    if (!isPending(task.id)) return false;
    if (pending.action === 'to-today') return list === 'long';
    if (pending.action === 'not-today' && task.longTerm) return list === 'today';
    return true;
}

function snapshotCaches() {
    const keys = [currentView, 'long', 'evergreen', 'done'].map(cacheKey).concat([profileKey()]);
    return keys.map(k => [k, localStorage.getItem(k)]);
}

function restoreCaches(snapshot) {
    snapshot.forEach(([k, v]) => {
        try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
    });
}

function showUndo(text) {
    hideUndo();
    const $t = $('#undo');
    $('#undo-text').text(text);
    $t.prop('hidden', false).removeClass('run');
    void $t[0].offsetWidth; // Animation des Balkens neu starten
    $t.addClass('run');
}

function hideUndo() {
    $('#undo').prop('hidden', true).removeClass('run').css('--toast-ms', '');
    $('#undo-alts').prop('hidden', true).empty();
    $('#undo-btn').prop('hidden', false);
    $('#alts-done').prop('hidden', true);
    if (alts) clearTimeout(alts.timer);
    alts = null;
}

// Fällt heute etwas weg, schlägt der Toast fällige Aufgaben vor (bis heute, nichts von morgen).
// Beliebig viele lassen sich dazunehmen, der Hinweis zählt nur mit.
const ALTS_MS = 20000;
const REPLACE_ACTIONS = ['not-today', 'tomorrow', 'next-week'];
let alts = null;   // { count, minutes }

function altsText() {
    if (!alts.count) return 'Keine dazugenommen';
    return `${alts.count} dazu` + (alts.minutes ? ` · ${alts.minutes} min` : '');
}

function restartToastBar(ms) {
    const $t = $('#undo');
    $t.css('--toast-ms', ms / 1000 + 's').removeClass('run');
    void $t[0].offsetWidth;
    $t.addClass('run');
}

function offerReplacements(task) {
    const forPending = pending;
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/tasks/replacements`,
        data: { exclude: task.id },
        dataType: 'json',
    }).then(list => {
        if (pending !== forPending || !list || !list.length) return;
        alts = { count: 0, minutes: 0 };
        const $alts = $('#undo-alts').empty().append('<span class="alts-label">Stattdessen:</span>');
        list.forEach(a => $alts.append(
            $('<button type="button">').attr({ 'data-id': a.id, 'data-duration': a.duration || 0 })
                .text(a.name).append(a.duration ? `<span class="mono">${a.duration}'</span>` : '')
        ));
        $alts.prop('hidden', false);
        // Mehr Zeit zum Lesen und Auswählen
        clearTimeout(pending.timer);
        pending.timer = setTimeout(commitPending, ALTS_MS);
        restartToastBar(ALTS_MS);
    }).catch(() => {});
}

function takeReplacement(button) {
    if (!alts) return;
    const $b = $(button);
    const d = Number($b.attr('data-duration')) || 0;
    if ($b.hasClass('taken')) {
        // Abwählen: wieder von heute nehmen, die Minuten sind wieder frei
        sendTaskAction('not-today', [String($b.attr('data-id'))]);
        $b.removeClass('taken').find('.bi-check2').remove();
        if (d) $b.append(`<span class="mono">${d}'</span>`);
        alts.count -= 1;
        alts.minutes -= d;
        $('#undo-text').text(altsText());
        return;
    }
    // Die Verschiebung jetzt abschicken, der Hinweis bleibt für weitere Ersatz-Aufgaben stehen
    if (pending) {
        const p = pending;
        pending = null;
        clearTimeout(p.timer);
        addDoneLocally(p.doneMinutes);
        sendTaskAction(p.action, p.ids);
        // Ab jetzt bleibt der Hinweis stehen, bis "Fertig" kommt
        $('#undo-btn').prop('hidden', true);
        $('#alts-done').prop('hidden', false);
        $('#undo').removeClass('run');
    }
    sendTaskAction('to-today', [String($b.attr('data-id'))]);
    $b.addClass('taken').find('.mono').remove();
    $b.prepend('<i class="bi bi-check2"></i> ');
    alts.count += 1;
    alts.minutes += d;
    $('#undo-text').text(altsText());
}

function commitPending() {
    if (!pending) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    hideUndo();
    addDoneLocally(p.doneMinutes);
    sendTaskAction(p.action, p.ids);
}

function undoPending() {
    if (!pending) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    hideUndo();
    restoreCaches(p.snapshot);
    rerenderLists();
    updateCounts();
    if (currentView === 'today') renderBudget();
}

// Beim Verlassen der App sofort senden, keepalive überlebt das Schließen
function flushPendingOnHide() {
    if (!pending) return;
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    hideUndo();
    addDoneLocally(p.doneMinutes);
    const config = TASK_ACTIONS[p.action];
    p.ids.forEach(id => {
        try {
            fetch(apiPrefix + config.path(id), {
                method: config.method,
                keepalive: true,
                headers: {
                    'Authorization': 'Bearer ' + localStorage.getItem('quarto_id_token'),
                    ...(localStorage.getItem('quarto_device') ? { 'X-Quarto-Device': localStorage.getItem('quarto_device') } : {}),
                },
            }).catch(() => sendTaskAction(p.action, [id]));
        } catch (e) {
            sendTaskAction(p.action, [id]);
        }
    });
}

// Ändert Cache und Oberfläche sofort
// Zeigt das Ergebnis einer Aktion sofort so, wie es nach dem Abschicken aussehen wird.
// Was umzieht, zieht sichtbar um, statt zu verschwinden. Rückgängig stellt den Cache wieder her.
function applyTaskAction(action, taskIds) {
    const has = t => taskIds.includes(String(t.id));
    const fadeOut = () => taskIds.forEach(id => $(`.row[data-id="${id}"]`).addClass('leaving').delay(180).queue(function () { $(this).remove(); }));

    if (isDayView(currentView) && action === 'to-today') {
        // Aus Einmalig nach Heute: ans Ende der eigenen Gruppe, Einmaliges also ganz unten
        const long = readCache('long') || [];
        const today = (readCache('today') || []).slice();
        long.filter(has).forEach(t => today.push({ ...t, today: 1, ordnung: slotOrdnung(today, orderGroup(t)) }));
        writeCache('long', long.filter(t => !has(t)));
        writeCache('today', today);
        rerenderLists();
    } else if (isDayView(currentView) && action === 'not-today') {
        // Einmalige gehen zurück nach Einmalig, alles andere verschwindet aus Heute
        const today = readCache('today') || [];
        const back = today.filter(t => has(t) && t.longTerm).map(t => ({ ...t, today: 0 }));
        fadeOut();
        writeCache('today', today.filter(t => !has(t)));
        if (back.length) {
            writeCache('long', (readCache('long') || []).concat(back));
            renderLong(readCache('long'));
        }
    } else if (isDayView(currentView) && action === 'done') {
        // Erledigtes wandert durchgestrichen nach unten statt zu verschwinden
        const all = (readCache('today') || []).concat(readCache('long') || []);
        const finished = taskIds.map(id => all.find(t => String(t.id) === id)).filter(Boolean)
            .map(t => ({ id: String(t.id), name: t.name, kontext: t.kontext || 'privat' }));
        ['today', 'long', 'evergreen'].forEach(view => {
            writeCache(view, (readCache(view) || []).filter(t => !has(t)));
        });
        writeCache('done', (readCache('done') || []).concat(finished));
        rerenderLists();
        renderDone();
    } else if (isDayView(currentView) || action === 'delete') {
        fadeOut();
        [currentView, 'long', 'evergreen'].forEach(view => {
            writeCache(view, (readCache(view) || []).filter(t => !has(t)));
        });
    } else if (action === 'to-today' || action === 'not-today') {
        // In Alle bleibt die Zeile stehen, nur das Menü muss danach "Nicht heute" anbieten
        taskIds.forEach(id => updateCachedTask(id, t => { t.today = action === 'to-today' ? 1 : 0; }));
    } else if (action === 'tomorrow' || action === 'next-week') {
        // In Alle sofort die neue Fälligkeit zeigen
        const due = isoDate(addDays(startOfToday(), action === 'tomorrow' ? 1 : 7));
        taskIds.forEach(id => updateCachedTask(id, t => { t.dueDate = due; t.today = 0; }));
        renderTable(readCache('all') || [], 'all');
    } else if (action === 'done') {
        // In Alle bleibt die Zeile bis zum Abschicken stehen, aber sichtbar als erledigt
        taskIds.forEach(id => $(`.row[data-id="${id}"]`).addClass('pending-done'));
    }
    if (currentView === 'today') setTimeout(renderBudget, 0);
}

function sendTaskAction(action, taskIds) {
    const config = TASK_ACTIONS[action];
    const requests = taskIds.map(id => $.ajax({
        url: apiPrefix + config.path(id),
        method: config.method,
        contentType: 'application/json',
    }));

    Promise.allSettled(requests).then(results => {
        const failed = results.filter(r => r.status === 'rejected').length;
        if (failed > 0) {
            console.error(`${failed} von ${taskIds.length} Aktionen (${action}) fehlgeschlagen`);
            alert(`${failed} von ${taskIds.length} Aufgaben konnten nicht aktualisiert werden.`);
        }
        reloadCurrentView();
    }).catch(err => console.error(err));
}

// Führt eine Aktion aus: Löschen sofort (hat schon eine Rückfrage), alles andere mit Rückgängig
function runTaskAction(action, taskIds) {
    const config = TASK_ACTIONS[action];
    if (!config || taskIds.length === 0) return;
    taskIds = taskIds.map(String);

    if (action === 'delete') {
        applyTaskAction(action, taskIds);
        sendTaskAction(action, taskIds);
        return;
    }

    commitPending();
    const task = findTask(taskIds[0]);
    const snapshot = snapshotCaches();
    const doneMinutes = action === 'done' ? privateMinutes(taskIds) : 0;
    applyTaskAction(action, taskIds);
    pending = { action, ids: taskIds, snapshot, doneMinutes, timer: setTimeout(commitPending, UNDO_MS) };
    showUndo(`${UNDO_LABELS[action]}: ${task ? task.name : ''}`);
    if (task && currentView === 'today' && taskIds.length === 1 && REPLACE_ACTIONS.includes(action)) {
        offerReplacements(task);
    }
}

function completeTask(row) {
    const id = row.getAttribute('data-id');
    if (String(id).startsWith('tmp-')) return;
    // Offene Unteraufgaben gingen beim Abhaken verloren, darum vorher nachfragen
    const open = ((findTask(id) || {}).subtasks || []).filter(s => !s.done);
    if (open.length) {
        const what = open.length === 1 ? `Noch 1 Schritt offen (${open[0].name})` : `Noch ${open.length} Schritte offen`;
        if (!confirm(`${what}. Trotzdem erledigt?`)) return;
    }
    $(row).addClass('checked');
    setTimeout(() => runTaskAction('done', [id]), 220);
}

function startTaskDelete(taskIds) {
    const label = taskIds.length === 1
        ? `"${$(`.row[data-id="${taskIds[0]}"]`).attr('data-name') || ''}"`
        : `${taskIds.length} Aufgaben`;

    $('#toBeDeletedTaskName').text(label);
    $('#toBeDeletedTaskButton').off('click').on('click', function () {
        closeDialog('#deleteTaskModal');
        runTaskAction('delete', taskIds);
    });
    openDialog('#deleteTaskModal');
}

// ---------- Dialoge ----------

// Deadline einer Einmalig-Aufgabe per Kalender setzen oder entfernen
let deadlineTaskId = null;

function openDeadline(id) {
    const task = (readCache('long') || []).find(t => String(t.id) === String(id));
    if (!task) return;
    deadlineTaskId = task.id;
    $('#deadlineTaskName').text(task.name);
    $('#deadlineInput').val(task.deadline || '');
    $('#deadlineRemove').prop('hidden', !task.deadline);
    openDialog('#deadlineModal');
}

function saveDeadline(value) {
    const id = deadlineTaskId;
    closeDialog('#deadlineModal');
    const long = (readCache('long') || []).map(t => String(t.id) === String(id) ? { ...t, deadline: value || null } : t);
    writeCache('long', long);
    renderLong(long);
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/task/' + id,
        method: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify({ deadline: value || '' }),
        error: function () { alert('Deadline konnte nicht gespeichert werden.'); },
        complete: function () { reloadCurrentView(); },
    });
}

function openDialog(sel) {
    const d = $(sel)[0];
    if (d && !d.open) d.showModal();
}

function closeDialog(sel) {
    const d = $(sel)[0];
    if (d && d.open) d.close();
    hidePop();
}

// Ein Dialog für Neu und Bearbeiten
let editingSubtasks = [];

function prepareTaskForm() {
    // Arbeit braucht weder Priorität noch Dauer, Evergreens auch keinen Termin
    const evergreen = $('#editEvergreen').val() === '1';
    const workForm = evergreen || kontextFor('all') === 'arbeit';
    $('#taskModal .private-only').prop('hidden', workForm);
    $('#taskModal .schedule-fields').prop('hidden', evergreen);
    $('#selectPriority, #inputDuration').prop('required', !workForm);
    $('#pickDueDate, #inputFrequency').prop('required', !evergreen);
}

function openNewTask() {
    emptyForm();
    $('#taskModalTitle').text(kontextFor('all') === 'arbeit' ? 'Neue Arbeitsaufgabe' : 'Neue Aufgabe');
    prepareTaskForm();
    openDialog('#taskModal');
    setTimeout(() => $('#inputTask').trigger('focus'), 50);
}

function taskEdit(taskId) {
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/task/${taskId}`,
        method: 'GET',
        dataType: 'json',
        success: function (item) {
            emptyForm();
            $('#taskModalTitle').text('Aufgabe bearbeiten');
            $('#editTaskId').val(item.id);
            $('#editEvergreen').val(item.evergreen ? '1' : '');
            if (item.evergreen) $('#taskModalTitle').text('Evergreen bearbeiten');
            $('#inputTask').val(item.name);
            $('#inputNote').val(item.notiz || '');
            editingSubtasks = item.subtasks || [];
            $('#inputSubtasks').val(editingSubtasks.map(s => s.name).join('\n'));
            if (item.priorityLevel && item.priorityLevel.id) $('#selectPriority').val(item.priorityLevel.id);
            $('#pickDueDate').val(item.dueDate);
            $('#inputFrequency').val(item.rhythm);
            $('#inputDuration').val(item.duration);
            prepareTaskForm();
            openDialog('#taskModal');
        },
        error: function (xhr, status, error) {
            console.error('Error fetching task:', status, error);
        }
    });
}

function submitTaskForm() {
    if ($('#editTaskId').val()) saveTaskEdit(); else addTask();
}

function saveTaskEdit() {
    const taskId = $('#editTaskId').val();
    const isWork = kontextFor('all') === 'arbeit';
    const task = $('#editEvergreen').val() === '1' ? {
        name: $('#inputTask').val(),
        notiz: $('#inputNote').val().trim(),
        subtasks: linesToSubtasks($('#inputSubtasks').val(), editingSubtasks),
    } : {
        priorityLevel: { id: isWork ? null : Number.parseInt($('#selectPriority').val(), 10) },
        name: $('#inputTask').val(),
        notiz: $('#inputNote').val().trim(),
        subtasks: linesToSubtasks($('#inputSubtasks').val(), editingSubtasks),
        duration: isWork ? null : Number.parseInt($('#inputDuration').val(), 10),
        dueDate: $('#pickDueDate').val(),
        rhythm: $('#inputFrequency').val().trim(),
        today: 0
    };

    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/task/${taskId}`,
        method: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify(task),
        success: function () {
            closeDialog('#taskModal');
            reloadCurrentView();
        },
        error: function (xhr, status, error) {
            console.error('Error updating task:', status, error);
            alert('Speichern fehlgeschlagen.');
        }
    });
}

function addTask() {
    const isWork = kontextFor('all') === 'arbeit';
    const task = {
        priority_level_id: isWork ? null : $('#selectPriority').val(),
        user_id: $.cookie('user_id'),
        name: $('#inputTask').val(),
        notiz: $('#inputNote').val().trim(),
        subtasks: linesToSubtasks($('#inputSubtasks').val(), []),
        duration: isWork ? null : $('#inputDuration').val(),
        dueDate: $('#pickDueDate').val(),
        rhythm: $('#inputFrequency').val().trim(),
        today: 0,
        kontext: kontextFor('all')
    };

    $.ajax({
        url: apiPrefix + 'task',
        method: 'POST',
        contentType: 'application/json',
        data: JSON.stringify(task),
        success: function () {
            closeDialog('#taskModal');
            emptyForm();
            reloadCurrentView();
        },
        error: function (xhr, status, error) {
            console.error('Error adding task:', status, error);
            alert('Anlegen fehlgeschlagen.');
        }
    });
}

function emptyForm() {
    $('#editTaskId, #editEvergreen').val('');
    $('#inputTask, #inputNote, #inputSubtasks, #pickDueDate, #inputFrequency, #inputDuration').val('');
    $('#selectPriority').val('4');
    editingSubtasks = [];
}

// ---------- Reihenfolge per Drag & Drop ----------

let sortables = null;

function initSortable(view) {
    if (typeof Sortable === 'undefined') return;
    if (!sortables) {
        const common = {
            draggable: '.row',
            animation: 150,
            delay: 220,
            delayOnTouchOnly: true,
            filter: '.check, .more, .subtask, a',
            preventOnFilter: false,
            ghostClass: 'ghost',
            // Beim Ziehen klappt die Erledigt-Liste weg, damit Einmalig direkt unter Heute liegt
            onStart: () => document.body.classList.add('dragging'),
            onEnd: evt => {
                document.body.classList.remove('dragging');
                onDrop(evt);
            },
        };
        sortables = [
            Sortable.create(document.getElementById('task-list'), {
                ...common,
                group: { name: 'tasks', pull: true, put: true },
            }),
            // In die langfristige Liste dürfen nur langfristige To-dos zurück
            Sortable.create(document.getElementById('long-list'), {
                ...common,
                group: { name: 'tasks', pull: true, put: (to, from, dragEl) => dragEl.dataset.long === 'true' },
            }),
        ];
    }
    sortables.forEach(s => s.option('disabled', !isDayView(view)));
}

function onDrop(evt) {
    const fromKey = evt.from.id === 'long-list' ? 'long' : currentView;
    const toKey = evt.to.id === 'long-list' ? 'long' : currentView;
    if (fromKey === toKey && evt.oldIndex === evt.newIndex) return;

    const id = evt.item.getAttribute('data-id');
    const fromCache = readCache(fromKey) || [];
    const task = fromCache.find(t => String(t.id) === id);
    if (!task) return;

    const toCache = fromKey === toKey ? fromCache : (readCache(toKey) || []);
    const byId = Object.fromEntries(toCache.map(t => [String(t.id), t]));
    byId[id] = task;
    const ids = [...evt.to.querySelectorAll('.row[data-id]')].map(r => r.getAttribute('data-id'));
    const idx = ids.indexOf(id);

    const prev = byId[ids[idx - 1]]?.ordnung;
    const next = byId[ids[idx + 1]]?.ordnung;
    let ordnung;
    if (prev == null && next == null) ordnung = 1000;
    else if (prev == null) ordnung = next - 1000;
    else if (next == null) ordnung = prev + 1000;
    else ordnung = (prev + next) / 2;

    task.ordnung = ordnung;
    task.today = toKey === currentView ? 1 : 0;
    writeCache(toKey, ids.map(i => byId[i]).filter(Boolean));
    if (fromKey !== toKey) {
        writeCache(fromKey, fromCache.filter(t => String(t.id) !== id));
    }
    renderTable(readCache(currentView) || [], currentView);
    renderLong(readCache('long') || []);

    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/task/${id}`,
        method: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify({ ordnung: ordnung, today: task.today }),
        error: function () {
            alert('Verschieben konnte nicht gespeichert werden.');
            reloadCurrentView();
        }
    });
}

// ---------- Heute erledigt ----------

function loadDone() {
    renderDone();
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/tasks/done',
        method: 'GET',
        dataType: 'json',
        success: function (response) {
            // Was gerade auf Rückgängig wartet, kennt der Server noch nicht
            const local = (readCache('done') || []).filter(d => isPending(d.id));
            const merged = response.concat(local.filter(d => !response.some(r => String(r.id) === String(d.id))));
            writeCache('done', merged);
            renderDone();
            renderBudget();
        },
        error: function (xhr, status, error) {
            console.error('Error fetching done tasks:', status, error);
        }
    });
}

function renderDone() {
    const items = readCache('done') || [];
    $('#done-list').html(items.map(d => `
        <div class="row done-row" data-done="${escapeHtml(String(d.id))}">
            <span class="grip" aria-hidden="true"></span>
            <span class="tick" aria-label="erledigt"><i class="bi bi-check-lg"></i></span>
            <div class="row-main"><div class="row-line">
                <span class="name${kontextClass(d, 'today')}">${escapeHtml(d.name)}</span>
            </div></div>
        </div>`).join(''));
}

// ---------- Langfristige Liste ----------

function loadLong() {
    const cached = readCache('long');
    if (cached) {
        renderLong(cached);
    }
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/tasks/long?kontext=' + kontextFor('long'),
        method: 'GET',
        dataType: 'json',
        success: function (response) {
            const changed = JSON.stringify(response) !== JSON.stringify(cached);
            writeCache('long', response);
            if (changed && isDayView(currentView)) {
                renderLong(response);
            }
        },
        error: function (xhr, status, error) {
            console.error('Error fetching long-term tasks:', status, error);
        }
    });
}

function renderLong(items) {
    items = items.filter(t => !hiddenWhilePending(t, 'long'));
    const $list = $('#long-list');
    $list.empty();
    $('#long-count').text(items.length || '');
    if (items.length === 0) {
        $list.append('<div class="empty">Nichts geplant</div>');
    } else {
        items.forEach(item => $list.append(buildRow(item, currentView, true)));
    }
    initSortable(currentView);
}

let longToggledByHand = false;

function setLongCollapsed(collapsed) {
    $('#long-section').toggleClass('collapsed', collapsed);
}

// ---------- Budget ----------

function profileKey() {
    return `quarto_profile_${$.cookie('user_id')}`;
}

function loadBudget() {
    renderBudget();
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/profile`,
        method: 'GET',
        dataType: 'json',
        success: function (p) {
            // Kurz nach einem eigenen Haken kann die Antwort älter sein als der lokale Stand.
            // Der Zähler steigt im Lauf des Tages nur, also gilt dann der größere Wert.
            const local = readRaw(profileKey()) || {};
            if (Date.now() - lastLocalDone < 30000) {
                p.doneToday = Math.max(Number(p.doneToday) || 0, Number(local.doneToday) || 0);
            }
            storeJson(profileKey(), p);
            renderBudget();
        }
    });
}

// Hinweis in Heute und Arbeit, solange ein Urlaub ansteht oder läuft
function renderVacation() {
    const p = readRaw(profileKey());
    const show = isDayView(currentView) && p && p.vacationFrom && p.vacationTo && daysUntil(p.vacationTo) >= 0;
    $('#vacation-banner').prop('hidden', !show);
    if (!show) return;
    const fmt = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }); };
    const days = daysUntil(p.vacationTo) - daysUntil(p.vacationFrom) + 1;
    $('#vacation-text').text(daysUntil(p.vacationFrom) <= 0
        ? `Urlaub bis ${fmt(p.vacationTo)}, danach rücken die Fälligkeiten um ${days} Tage`
        : `Urlaub ab ${fmt(p.vacationFrom)} bis ${fmt(p.vacationTo)}`);
}

// Aufgaben statt Minuten: erledigt von allem, was heute ansteht, Privat und Arbeit.
// Kommt eine Aufgabe dazu oder fällt weg, ändert sich die Gesamtzahl mit.
function renderBudget() {
    renderVacation();
    const open = (readCache('today') || []).filter(t => !hiddenWhilePending(t, 'today')).length;
    const done = (readCache('done') || []).length;
    const total = done + open;
    // Nur eine kleine Zählung neben dem Datum, die Zeilen selbst zeigen den Fortschritt
    $('#view-count').text(total ? `· ${done} von ${total}` : '');
    // Einmalig bleibt zu, solange Heute noch Offenes hat, außer man klappt es selbst auf
    if (!longToggledByHand) $('#long-section').toggleClass('collapsed', open > 0);
}

let lastLocalDone = 0;

// Minuten privater Aufgaben, die mit diesem Haken erledigt werden
function privateMinutes(taskIds) {
    return taskIds.map(findTask)
        .filter(t => t && !t.longTerm && (t.kontext || 'privat') === 'privat')
        .reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
}

// Beim Abschicken lokal zählen, der Server bestätigt beim nächsten Laden
function addDoneLocally(minutes) {
    if (!minutes) return;
    const p = readRaw(profileKey());
    if (!p) return;
    p.doneToday = (Number(p.doneToday) || 0) + minutes;
    lastLocalDone = Date.now();
    storeJson(profileKey(), p);
}

// ---------- Zähler in der Seitenleiste ----------

function updateCounts() {
    const uid = $.cookie('user_id');
    const today = readRaw(`quarto_today_alle_${uid}`);
    $('#count-today').text(today && today.length ? today.length : '');
    updateBadge(today ? today.length : null);
}

// Zahl am App-Icon: offene Aufgaben von Heute. iOS erlaubt das nur mit Mitteilungs-Erlaubnis
function updateBadge(count) {
    if (count == null || !('setAppBadge' in navigator)) return;
    if ('Notification' in window && Notification.permission !== 'granted') return;
    (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}

// ---------- Sync zwischen Geräten ----------

// Nicht neu zeichnen, während ein Menü oder Dialog offen ist, gezogen oder getippt wird
function safeRefresh() {
    if (!isAppPage() || currentView === 'account' || pending) return;
    if (!$('#row-menu').prop('hidden') || $('.sortable-chosen').length || $('dialog[open]').length) return;
    if ($(document.activeElement).is('#longInput, #evergreenInput') && document.activeElement.value) return;
    reloadCurrentView();
}

document.addEventListener('visibilitychange', function () {
    if (document.hidden) flushPendingOnHide();
    else safeRefresh();
});
window.addEventListener('pagehide', flushPendingOnHide);
window.addEventListener('focus', safeRefresh);

// ---------- Neue Version ----------
// Läuft die App lange (Dock-App am Mac, PWA im Hintergrund am iPhone), bekäme sie Deploys sonst
// erst nach einem Neustart mit. Sie fragt deshalb beim Zurückkommen und alle 5 Minuten die
// index.html ab und lädt neu, sobald dort eine andere Version steht und gerade nichts offen ist.
const APP_VERSION = (document.querySelector('script[src*="main.js"]')?.src.match(/[?&]v=([^&]+)/) || [])[1];
let newVersionWaiting = false;

function idleForReload() {
    return !pending && $('#row-menu').prop('hidden') && !$('dialog[open]').length && !$('.sortable-chosen').length
        && !$(document.activeElement).is('input, textarea, select') && $('#undo').prop('hidden');
}

function reloadIfIdle() {
    if (newVersionWaiting && idleForReload()) location.reload();
}

function checkForNewVersion() {
    if (!APP_VERSION || !isAppPage()) return;
    fetch(`./index.html?check=${Date.now()}`, { cache: 'no-store' })
        .then(r => r.ok ? r.text() : '')
        .then(html => {
            const live = (html.match(/main\.js\?v=([0-9a-zA-Z]+)/) || [])[1];
            if (live && live !== APP_VERSION) {
                newVersionWaiting = true;
                reloadIfIdle();
            }
        })
        .catch(() => {});
}

document.addEventListener('visibilitychange', function () {
    if (!document.hidden) checkForNewVersion();
});
window.addEventListener('focus', checkForNewVersion);
// Wartet eine neue Version, bei der nächsten ruhigen Gelegenheit neu laden
document.addEventListener('click', () => setTimeout(reloadIfIdle, 6000));
setInterval(checkForNewVersion, 5 * 60 * 1000);

setInterval(function () {
    if (!document.hidden) safeRefresh();
}, 60000);

// ---------- Notizen und Unteraufgaben ----------

function linkify(text) {
    return text.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

// Aufgeklappte Tasks bleiben auch nach dem Neuzeichnen offen
const openTasks = new Set();

function rerenderLists() {
    renderTable(readCache(currentView) || [], currentView);
    if (isDayView(currentView)) {
        renderLong(readCache('long') || []);
        renderDone();
    }
}

function updateCachedTask(id, change) {
    let updated = null;
    // Jede Liste nur einmal, sonst kippt ein Umschalter in Alle zweimal zurück
    [...new Set([currentView, 'long', 'all'])].forEach(key => {
        const items = readCache(key);
        if (!items) return;
        items.forEach(t => {
            if (String(t.id) === String(id)) {
                change(t);
                updated = t;
            }
        });
        writeCache(key, items);
    });
    return updated;
}

function putTask(id, body) {
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/task/${id}`,
        method: 'PUT',
        contentType: 'application/json',
        data: JSON.stringify(body),
        error: function () {
            alert('Änderung konnte nicht gespeichert werden.');
            reloadCurrentView();
        }
    });
}

function toggleSubtask(button) {
    const taskId = button.getAttribute('data-task');
    const subId = button.getAttribute('data-sub');
    const current = ((findTask(taskId) || {}).subtasks || []).find(s => String(s.id) === subId);
    const done = !(current && current.done);
    const task = updateCachedTask(taskId, t => {
        t.subtasks = (t.subtasks || []).map(s => String(s.id) === subId ? { ...s, done: done } : s);
    });
    rerenderLists();
    if (task) putTask(taskId, { subtasks: task.subtasks });
}

// Eine Zeile pro Unteraufgabe, unveränderte Zeilen behalten ihr Häkchen
function linesToSubtasks(text, old) {
    const byName = new Map((old || []).map(s => [s.name, s]));
    return text.split('\n').map(l => l.trim()).filter(Boolean).map(name =>
        byName.get(name) || { id: Math.random().toString(16).slice(2, 10), name: name, done: false });
}

function findTask(id) {
    for (const key of [currentView, 'long', 'all']) {
        const task = (readCache(key) || []).find(t => String(t.id) === String(id));
        if (task) return task;
    }
    return null;
}

function openNote(id) {
    const task = findTask(id);
    $('#noteTaskId').val(id);
    $('#noteModalTitle').text(task ? task.name : 'Details');
    $('#noteSubtasks').val(task ? (task.subtasks || []).map(s => s.name).join('\n') : '');
    $('#noteText').val(task && task.notiz ? task.notiz : '');
    openDialog('#noteModal');
}

function saveNote() {
    const id = $('#noteTaskId').val();
    const notiz = $('#noteText').val().trim();
    const old = (findTask(id) || {}).subtasks;
    const subtasks = linesToSubtasks($('#noteSubtasks').val(), old);
    updateCachedTask(id, t => {
        t.notiz = notiz || null;
        t.subtasks = subtasks;
    });
    if (subtasks.length || notiz) openTasks.add(String(id));
    closeDialog('#noteModal');
    rerenderLists();
    putTask(id, { notiz: notiz, subtasks: subtasks });
}

// ---------- Konto ----------

function showAccountMessage(text, ok) {
    $('#accountMessage').toggleClass('ok', ok).toggleClass('error', !ok).text(text);
}

function loadAccount() {
    $('#accountMessage').text('');
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/profile`,
        method: 'GET',
        dataType: 'json',
        success: function (p) {
            storeJson(profileKey(), p);
            $('#dailyLimit').val(p.dailyLimit);
            $('#maxLimit').val(p.maxLimit);
            $('#budgetToday').text(p.budgetToday);
            $('#vacationFrom').val(p.vacationFrom || '');
            $('#vacationTo').val(p.vacationTo || '');
            loadDemand();
            void renderPush();
            renderNotifications(p.notifications);
            $('#notifMessage').text('');
            renderPlanta(!!p.plantaConnected);
        },
        error: function () {
            showAccountMessage('Konto konnte nicht geladen werden.', false);
        }
    });
}

// ---------- Bedarf ----------

// Rhythmus in Tagen: 7 -> 7, do -> 7, 15. und eom -> ein Monat, 0 oder leer -> einmalig
function intervalDays(rhythm) {
    const r = String(rhythm == null ? '' : rhythm).trim().toLowerCase();
    if (/^\d+$/.test(r)) return Number(r) > 0 ? Number(r) : null;
    if (/^\d{1,2}\.$/.test(r) || r === 'eom') return 30.44;
    if (/^[a-zäöü]+$/.test(r) && WEEKDAY_SHORT[r.slice(0, 2)] !== undefined) return 7;
    return null;
}

function formatMinutes(value) {
    return value.toLocaleString('de-DE', { maximumFractionDigits: 1 });
}

function loadDemand() {
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/tasks?kontext=privat',
        method: 'GET',
        dataType: 'json',
        success: renderDemand,
    });
}

function renderBacklog(tasks) {
    const overdue = (tasks || []).filter(t => !t.spontan && !t.longTerm && !t.evergreen && t.today !== 1
        && t.dueDate && daysUntil(t.dueDate) < 0);
    const minutes = overdue.reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
    $('#backlog').prop('hidden', overdue.length === 0);
    $('#backlog-text').text(`${overdue.length} überfällig · ${minutes} min. Neu verteilen legt sie gleichmäßig auf die nächsten Tage, so viel wie neben dem Bedarf ins Limit passt.`);
}

function redistribute() {
    if (!window.confirm('Überfällige Aufgaben auf die nächsten Tage verteilen?')) return;
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/redistribute`,
        method: 'POST',
        dataType: 'json',
        success: r => {
            const until = r.until ? new Date(r.until).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' }) : '';
            showAccountMessage(r.moved ? `${r.moved} Aufgaben bis ${until} verteilt.` : 'Nichts überfällig.', true);
            try { localStorage.removeItem(`quarto_all_privat_${$.cookie('user_id')}`); } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
            loadDemand();
        },
        error: () => showAccountMessage('Verteilen hat nicht geklappt.', false),
    });
}

function renderDemand(tasks) {
    renderBacklog(tasks);
    const items = (tasks || [])
        .filter(t => !t.spontan && !t.longTerm && Number(t.duration) > 0)
        .map(t => ({ task: t, days: intervalDays(t.rhythm) }))
        .filter(x => x.days)
        .map(x => ({ ...x, perDay: Number(x.task.duration) / x.days }))
        .sort((a, b) => b.perDay - a.perDay);
    const total = items.reduce((sum, x) => sum + x.perDay, 0);
    const daily = Number.parseInt($('#dailyLimit').val(), 10) || 0;
    const needed = Math.ceil(total);

    $('#demand').prop('hidden', items.length === 0);
    $('#demand-value').text(`${formatMinutes(total)} min/Tag · Limit ${daily}`).toggleClass('overdue', total > daily);
    if (total > daily) {
        $('#demand-hint').html(`Rückstand wächst. Limit auf ${needed} erhöhen oder Rhythmen strecken. `
            + `<button type="button" class="link-btn" id="demand-apply">Limit auf ${needed} setzen</button>`);
    } else {
        $('#demand-hint').text(`Passt. ${formatMinutes(daily - total)} min/Tag Luft für spontane Aufgaben und Rückstand.`);
    }
    $('#demand-list').html(items.slice(0, 8).map(x =>
        `<div class="demand-row"><span class="name">${escapeHtml(x.task.name)}</span>`
        + `<span class="mono muted">${x.task.duration}m / ${escapeHtml(x.task.rhythm)}</span>`
        + `<span class="mono">${formatMinutes(x.perDay)}</span></div>`).join(''));
}

// ---------- Planta ----------

function renderPlanta(connected) {
    $('#plantaConnect').prop('hidden', connected);
    $('#plantaConnected').prop('hidden', !connected);
}

function plantaResult(r) {
    if (!r || r.faellig == null) return 'Verbunden.';
    return r.faellig ? `${r.faellig} Pflanzenaufgaben auf heute (${r.neu} neu, ${r.entfernt} entfernt).`
        : 'Heute ist nichts zu gießen oder zu düngen.';
}

function plantaCall(path, method, data, done) {
    $('#plantaMessage').text('…');
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/planta${path}`,
        method: method,
        contentType: 'application/json',
        data: data ? JSON.stringify(data) : undefined,
        dataType: 'json',
        success: r => { done(r); },
        error: xhr => $('#plantaMessage').text((xhr.responseJSON && xhr.responseJSON.message) || 'Das hat nicht geklappt.'),
    });
}

function connectPlanta() {
    const code = $('#plantaCode').val().trim();
    if (!code) return;
    plantaCall('', 'POST', { code }, r => {
        $('#plantaCode').val('');
        renderPlanta(true);
        $('#plantaMessage').text(plantaResult(r));
    });
}

function syncPlanta() {
    plantaCall('/sync', 'POST', null, r => $('#plantaMessage').text(plantaResult(r)));
}

function disconnectPlanta() {
    if (!window.confirm('Planta trennen? Bestehende Pflanzenaufgaben bleiben, es kommen nur keine neuen mehr.')) return;
    plantaCall('', 'DELETE', null, () => { renderPlanta(false); $('#plantaMessage').text('Getrennt.'); });
}

function createQuickKey() {
    if (!window.confirm('Neuen Schlüssel erzeugen? Ein bestehender Kurzbefehl funktioniert dann erst wieder mit dem neuen Schlüssel.')) return;
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/quick-key`,
        method: 'POST',
        dataType: 'json',
        success: function (r) {
            $('#quickKey').text(r.key);
            $('#quickUrl').text(apiPrefix + 'quick');
            $('#quickKeyResult').prop('hidden', false);
        },
        error: function () { alert('Schlüssel konnte nicht erzeugt werden.'); },
    });
}

// ---------- Push ----------

function pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlB64ToUint8Array(text) {
    const raw = atob((text + '='.repeat((4 - text.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function currentSubscription() {
    const reg = await navigator.serviceWorker.getRegistration('./');
    return reg ? reg.pushManager.getSubscription() : null;
}

// Gerätekennung wie im Backend: erste 32 Zeichen des SHA-256 vom Push-Endpoint
async function rememberDevice(sub) {
    try {
        if (!sub) { localStorage.removeItem('quarto_device'); return; }
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint));
        const hex = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
        localStorage.setItem('quarto_device', hex.slice(0, 32));
    } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
}

async function syncDevice() {
    if (!pushSupported()) return;
    try { await rememberDevice(await currentSubscription()); } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
}

async function renderPush(message) {
    const $s = $('#pushStatus');
    $('#pushEnable, #pushTest, #pushDisable').prop('hidden', true);
    if (!pushSupported()) {
        $s.text('Auf dem iPhone nur in der App vom Homescreen, nicht in Safari.');
        return;
    }
    if (Notification.permission === 'denied') {
        $s.text('Mitteilungen sind für Quarto blockiert. In den Einstellungen unter Mitteilungen wieder erlauben.');
        return;
    }
    const sub = await currentSubscription();
    $('#pushEnable').prop('hidden', !!sub);
    $('#pushTest, #pushDisable').prop('hidden', !sub);
    $s.text(message || (sub ? 'Aktiv auf diesem Gerät.' : 'Auf diesem Gerät aus.'));
}

async function enablePush() {
    try {
        // Muss als Erstes im Klick passieren, sonst blockiert iOS die Abfrage
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
            void renderPush('Ohne Erlaubnis keine Benachrichtigung.');
            return;
        }
        const reg = await navigator.serviceWorker.register('./sw.js');
        await navigator.serviceWorker.ready;
        const { publicKey } = await $.ajax({ url: apiPrefix + 'push/key', method: 'GET', dataType: 'json' });
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
        await rememberDevice(sub);
        await $.ajax({
            url: apiPrefix + `user/${$.cookie('user_id')}/push`,
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({ subscription: sub.toJSON() }),
        });
        void renderPush('Aktiv. Mit „Test senden“ kannst du es gleich ausprobieren.');
    } catch (e) {
        console.error(e);
        void renderPush('Aktivieren hat nicht geklappt.');
    }
}

async function disablePush() {
    const sub = await currentSubscription();
    if (sub) {
        $.ajax({
            url: apiPrefix + `user/${$.cookie('user_id')}/push`,
            method: 'DELETE',
            contentType: 'application/json',
            data: JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
    }
    await rememberDevice(null);
    void renderPush('Auf diesem Gerät aus.');
}

function testPush() {
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/push/test`,
        method: 'POST',
        dataType: 'json',
        success: r => renderPush(r.sent ? `Gesendet an ${r.sent} Gerät${r.sent === 1 ? '' : 'e'}.` : 'Kein Gerät erreicht.'),
        error: () => renderPush('Test fehlgeschlagen.'),
    });
}

// ---------- Benachrichtigungen ----------

const NOTIF_DAYS = { taeglich: 'Täglich', werktags: 'Mo–Fr', wochenende: 'Sa–So' };
const NOTIF_KINDS = { morgen: 'ASAP und Deadlines', offen: 'Was noch offen ist', aufwand: 'Aufwand heute' };

// Zeile als DOM-Elemente statt HTML-String: Werte vom Server landen nur über .val(), nie im Markup
function notifRow(n) {
    const select = (cls, label, map, value) => {
        const $s = $('<select>').addClass(cls).attr('aria-label', label);
        Object.entries(map).forEach(([k, text]) => $s.append($('<option>').val(k).text(text)));
        return $s.val(Object.hasOwn(map, value) ? value : Object.keys(map)[0]);
    };
    const time = /^\d{2}:\d{2}$/.test(n.time) ? n.time : '07:30';
    return $('<div class="notif-row">').append(
        $('<input type="time" step="900" class="notif-time" aria-label="Uhrzeit">').val(time),
        select('notif-days', 'Tage', NOTIF_DAYS, n.days),
        select('notif-kind', 'Inhalt', NOTIF_KINDS, n.kind),
        $('<button type="button" class="icon-btn small notif-remove" aria-label="Entfernen"><i class="bi bi-x-lg"></i></button>'),
    );
}

function renderNotifications(list) {
    const rows = (list || []).map(notifRow);
    $('#notif-list').empty().append(rows.length ? rows : $('<p class="muted small">').text('Keine Benachrichtigungen.'));
}

function saveNotifications() {
    const notifications = $('#notif-list .notif-row').map(function () {
        const [h, m] = ($(this).find('.notif-time').val() || '07:30').split(':').map(Number);
        const time = `${String(h).padStart(2, '0')}:${String(m - m % 15).padStart(2, '0')}`;
        return { time, days: $(this).find('.notif-days').val(), kind: $(this).find('.notif-kind').val() };
    }).get();
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/notifications`,
        method: 'PUT',
        contentType: 'application/json',
        dataType: 'json',
        data: JSON.stringify({ notifications }),
        success: r => {
            renderNotifications(r.notifications);
            $('#notifMessage').removeClass('error').addClass('ok').text('Gespeichert.');
        },
        error: xhr => $('#notifMessage').removeClass('ok').addClass('error')
            .text((xhr.responseJSON && xhr.responseJSON.message) || 'Speichern fehlgeschlagen.'),
    });
}

function saveAccount() {
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/profile`,
        method: 'PUT',
        contentType: 'application/json',
        dataType: 'json',
        data: JSON.stringify({
            dailyLimit: Number.parseInt($('#dailyLimit').val(), 10),
            maxLimit: Number.parseInt($('#maxLimit').val(), 10),
            vacationFrom: $('#vacationFrom').val() || null,
            vacationTo: $('#vacationTo').val() || null,
        }),
        success: function (p) {
            storeJson(profileKey(), p);
            $('#budgetToday').text(p.budgetToday);
            showAccountMessage('Gespeichert.', true);
            loadDemand();
        },
        error: function (xhr) {
            showAccountMessage((xhr.responseJSON && xhr.responseJSON.message) || 'Speichern fehlgeschlagen.', false);
        }
    });
}

// ---------- Deadlines ----------

const WEEKDAY_SHORT = { so: 0, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6 };

// Der Tag endet erst um 2 Uhr, wie im Backend (DAY_START_HOUR)
const DAY_START_HOUR = 2;

function startOfToday() {
    const d = new Date(Date.now() - DAY_START_HOUR * 3600000);
    d.setHours(0, 0, 0, 0);
    return d;
}

function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
}

function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// "Diagramm bis fr" -> { name: "Diagramm", deadline: "2026-11-27" }
function parseDeadline(text) {
    // Letztes " bis " trennt Name und Termin
    const cut = text.toLowerCase().lastIndexOf(' bis ');
    const name = cut > 0 ? text.slice(0, cut).trim() : '';
    const when = cut > 0 ? text.slice(cut + 5).trim().toLowerCase() : '';
    if (!name || !when) return { name: text, deadline: null };
    const today = startOfToday();
    let d = null;
    if (when === 'heute') d = today;
    else if (when === 'morgen') d = addDays(today, 1);
    else if (when === 'übermorgen') d = addDays(today, 2);
    else if (/^[a-zäöü]+$/.test(when) && WEEKDAY_SHORT[when.slice(0, 2)] !== undefined) {
        d = addDays(today, (WEEKDAY_SHORT[when.slice(0, 2)] - today.getDay() + 7) % 7);
    } else {
        const dm = when.match(/^(\d{1,2})\.(\d{1,2})\.?(\d{2}|\d{4})?$/);
        if (dm) {
            const year = dm[3] ? Number(dm[3].length === 2 ? '20' + dm[3] : dm[3]) : today.getFullYear();
            d = new Date(year, Number(dm[2]) - 1, Number(dm[1]));
            if (!dm[3] && d < today) d.setFullYear(year + 1);
        }
    }
    if (!d || Number.isNaN(d.getTime())) return { name: text, deadline: null };
    return { name: name, deadline: isoDate(d) };
}

function daysUntil(iso) {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return Math.round((new Date(y, m - 1, d) - startOfToday()) / 86400000);
}

// Kurz für schmale Zeilen: heute, morgen, gestern, in 5d, -3d
function shortDays(days) {
    if (days === 0) return 'heute';
    if (days === 1) return 'morgen';
    if (days === -1) return 'gestern';
    return days > 1 ? `in ${days}d` : `${days}d`;
}

// ---------- Schnelle Eingabe ----------

// Legt To-dos an, mehrere durch Komma getrennt. kind: 'today' (spontan) oder 'long' (langfristig)
function addQuick(kind, $input) {
    const names = $input.val().split(',').map(s => s.trim()).filter(Boolean);
    if (names.length === 0) return;
    $input.val('');
    createQuick(kind, names);
}

function createQuick(kind, names) {
    const key = kind === 'long' ? 'long' : currentView;
    const cached = readCache(key) || [];
    const maxOrder = cached.reduce((m, t) => Math.max(m, t.ordnung || 0), 0);
    const placed = cached.slice();
    const created = names
        .map(raw => {
            const { kontext, text } = kind === 'long' ? splitKontext(raw) : { kontext: 'privat', text: raw };
            return { kontext, ...(kind === 'long' ? parseDeadline(text) : { name: text, deadline: null }) };
        })
        .filter(({ name }) => name)
        .map(({ kontext, name, deadline }, i) => ({
            kontext: kontext,
            deadline: deadline,
            id: `tmp-${Date.now()}-${i}`,
            name: name,
            dueDate: null,
            priorityLevel: { id: null, name: null },
            today: kind === 'today' ? 1 : 0,
            spontan: kind === 'today',
            longTerm: kind === 'long',
            ordnung: kind === 'today' ? null : maxOrder + 1000 * (i + 1),
        }));
    // Spontanes landet oben bei den Evergreens, das Backend rechnet genauso
    created.forEach(t => {
        if (kind === 'today') t.ordnung = slotOrdnung(placed, 0);
        placed.push(t);
    });
    const updated = cached.concat(created);
    writeCache(key, updated);
    if (kind === 'long') {
        renderLong(updated);
    } else if (isDayView(currentView)) {
        renderTable(updated, currentView);
    }

    const requests = created.map(t => $.ajax({
        url: apiPrefix + 'task',
        method: 'POST',
        contentType: 'application/json',
        data: JSON.stringify({
            user_id: $.cookie('user_id'),
            name: t.name,
            spontan: t.spontan,
            longTerm: t.longTerm,
            deadline: t.deadline,
            kontext: t.kontext,
            ...(kind === 'today' ? {} : { ordnung: t.ordnung }),
        }),
    }));

    Promise.allSettled(requests).then(results => {
        const failed = results.filter(r => r.status === 'rejected').length;
        if (failed > 0) {
            alert(`${failed} von ${names.length} To-dos konnten nicht angelegt werden.`);
        }
        reloadCurrentView();
    }).catch(err => console.error(err));
}

// ---------- Evergreens ----------

function loadEvergreens() {
    renderChips();
    // „alle“ liefert Arbeitsvorlagen nur werktags, die Chips folgen damit automatisch
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/tasks?kontext=alle',
        method: 'GET',
        dataType: 'json',
        success: function (response) {
            writeCache('evergreen', response.filter(t => t.evergreen));
            if (currentView === 'today') renderChips();
        }
    });
}

function evergreens() {
    return (readCache('evergreen') || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

function findEvergreen(id) {
    for (const key of ['evergreen', 'all']) {
        const ev = (readCache(key) || []).find(t => t.evergreen && String(t.id) === String(id));
        if (ev) return ev;
    }
    return null;
}

function todayNames() {
    return new Set((readRaw(`quarto_today_alle_${$.cookie('user_id')}`) || []).map(t => t.name.trim().toLowerCase()));
}

// Chips unter dem Spontan-Feld, grau solange der Evergreen schon auf heute steht
function renderChips() {
    const items = evergreens();
    const onToday = todayNames();
    $('#evergreen-chips').html(items.map(t => {
        const used = onToday.has(t.name.trim().toLowerCase());
        return `<button type="button" class="chip-btn${used ? ' used' : ''}" data-id="${escapeHtml(String(t.id))}"${used ? ' disabled' : ''}>`
            + `${used ? '<i class="bi bi-check"></i>' : '<i class="bi bi-plus"></i>'}${escapeHtml(t.name)}</button>`;
    }).join(''));
    $('#evergreen-bar').toggleClass('empty-chips', items.length === 0);
}

function renderEvergreens(items) {
    items = items.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
    const onToday = todayNames();
    $('#evergreen-count').text(items.length || '');
    $('#evergreen-list').html(items.length === 0
        ? '<div class="empty">Noch keine Evergreens</div>'
        : items.map(t => {
            const subs = (t.subtasks || []).length;
            return `
            <div class="row ev-row" data-id="${t.id}" data-name="${escapeHtml(t.name)}">
                <span class="ev-icon"><i class="bi bi-arrow-repeat"></i></span>
                <div class="row-main"><div class="row-line"><span class="name">${escapeHtml(t.name)}</span></div></div>
                <div class="meta">${subs ? `<span class="mono muted">${subs} Schritte</span>` : ''}${onToday.has(t.name.trim().toLowerCase()) ? '<span class="chip">heute</span>' : ''}</div>
                <button type="button" class="more" aria-label="Mehr"><i class="bi bi-three-dots"></i></button>
            </div>`;
        }).join(''));
}

// Legt aus einem Evergreen eine Kopie für heute an, mit Kontext und offenen Unteraufgaben
function evergreenToToday(id) {
    const ev = findEvergreen(id);
    if (!ev) return;
    const copy = {
        name: ev.name,
        kontext: ev.kontext || 'privat',
        subtasks: (ev.subtasks || []).map(s => ({ id: s.id, name: s.name, done: false })),
    };
    const key = `quarto_today_alle_${$.cookie('user_id')}`;
    const today = readRaw(key) || [];
    today.push({
        ...copy, id: `tmp-${Date.now()}`, spontan: true, today: 1, ordnung: slotOrdnung(today, 0),
        dueDate: null, priorityLevel: { id: null, name: null },
    });
    storeJson(key, today);
    if (currentView === 'today') {
        renderTable(today, 'today');
        renderChips();
    } else {
        updateCounts();
        renderEvergreens((readCache('all') || []).filter(t => t.evergreen));
    }
    $.ajax({
        url: apiPrefix + 'task',
        method: 'POST',
        contentType: 'application/json',
        data: JSON.stringify({ user_id: $.cookie('user_id'), ...copy, spontan: true }),
        error: function () { alert('Konnte nicht auf heute gesetzt werden.'); },
        complete: function () { if (currentView === 'today') reloadCurrentView(); },
    });
}

// „a:“ vorn macht eine Arbeitsvorlage; steht Alle auf Arbeit, ist das der Standard
function addEvergreens() {
    const fallback = allKontext === 'arbeit' ? 'arbeit' : 'privat';
    const entries = $('#evergreenInput').val().split(',').map(s => s.trim()).filter(Boolean).map(raw => {
        const { kontext, text } = splitKontext(raw);
        return { name: text, kontext: kontext === 'arbeit' ? 'arbeit' : fallback };
    }).filter(e => e.name);
    if (entries.length === 0) return;
    $('#evergreenInput').val('');
    const created = entries.map((e, i) => ({ id: `tmp-${Date.now()}-${i}`, ...e, evergreen: true }));
    const visible = created.filter(e => e.kontext === allKontext);
    const items = (readCache('all') || []).concat(visible);
    writeCache('all', items);
    renderEvergreens(items.filter(t => t.evergreen));

    const requests = entries.map(e => $.ajax({
        url: apiPrefix + 'task',
        method: 'POST',
        contentType: 'application/json',
        data: JSON.stringify({ user_id: $.cookie('user_id'), name: e.name, evergreen: true, kontext: e.kontext }),
    }));
    Promise.allSettled(requests).then(results => {
        if (results.some(r => r.status === 'rejected')) alert('Nicht alle Evergreens konnten angelegt werden.');
        reloadCurrentView();
    }).catch(err => console.error(err));
}

// ---------- Aufbruch ----------
// Plan für einen frühen Termin: Ankunft eingeben, dann rückwärts Schritte davor setzen.
// Ein Schritt hat entweder eine Dauer (Start = nächster Start minus Dauer)
// oder eine feste Startzeit wie die Bahn (Dauer dann optional).

let aufbruch = { plan: null, steps: [], before: {} };
let abEdit = null; // { index: Zahl oder null für neu, name, mode, minutes, fixed }
const AB_DURATIONS = [5, 10, 15, 20, 30, 45, 60];

function abKey() {
    return `quarto_aufbruch_${$.cookie('user_id')}`;
}

function toMin(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
}

function fromMin(min) {
    const m = ((min % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Startzeiten neu berechnen, von hinten nach vorn
function abRecompute(plan) {
    let next = toMin(plan.arrival);
    for (let i = plan.steps.length - 1; i >= 0; i--) {
        const s = plan.steps[i];
        if (!s.fixed) s.start = fromMin(next - (s.minutes || 0));
        next = toMin(s.start);
    }
    return plan;
}

function loadAufbruch() {
    try { aufbruch = JSON.parse(localStorage.getItem(abKey())) || aufbruch; } catch (e) { /* leerer Cache */ }
    renderAufbruch();
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/aufbruch',
        method: 'GET',
        dataType: 'json',
        success: function (response) {
            aufbruch = response;
            storeJson(abKey(), aufbruch);
            renderAufbruch();
        },
    });
}

function saveAufbruch() {
    storeJson(abKey(), aufbruch);
    renderAufbruch();
    const plan = aufbruch.plan;
    $.ajax({
        url: apiPrefix + 'user/' + $.cookie('user_id') + '/aufbruch',
        method: plan ? 'PUT' : 'DELETE',
        contentType: 'application/json',
        data: plan ? JSON.stringify(plan) : undefined,
        error: function () { alert('Plan konnte nicht gespeichert werden.'); },
    });
}

function renderAufbruch() {
    renderAufbruchStrip();
    if (currentView !== 'aufbruch') return;
    const plan = aufbruch.plan;
    $('#ab-start').prop('hidden', !!plan);
    $('#ab-plan').prop('hidden', !plan);
    if (!plan) {
        const tomorrow = new Date(startOfToday().getTime() + 86400000);
        if (!$('#abDate').val()) $('#abDate').val(isoDate(tomorrow));
        return;
    }
    const first = plan.steps[0];
    $('#ab-hero-label').text(first ? first.name : 'Ankunft');
    $('#ab-hero-time').text(first ? first.start : plan.arrival);
    renderAbChips();
    renderAbTimeline();
}

// Chips: übliche Vorgänger des frühesten Schritts zuerst, schon geplante fallen weg
function renderAbChips() {
    const plan = aufbruch.plan;
    if (!plan) return;
    const earliest = plan.steps[0] ? plan.steps[0].name : 'Ankunft';
    const used = new Set(plan.steps.map(s => s.name.toLowerCase()));
    const usual = aufbruch.before[earliest] || [];
    const names = aufbruch.steps.map(s => s.name).filter(n => !used.has(n.toLowerCase()));
    names.sort((a, b) => {
        const ia = usual.indexOf(a), ib = usual.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const done = earliest === 'Aufstehen';
    $('#ab-ask').prop('hidden', done || !$('#ab-picker').prop('hidden'));
    $('#ab-chips').html(names.map(n => `<button type="button" class="chip-btn" data-name="${escapeHtml(n)}"><i class="bi bi-plus"></i>${escapeHtml(n)}</button>`).join('')
        + '<button type="button" class="chip-btn" data-new="1"><i class="bi bi-pencil"></i>Neu</button>');
}

function renderAbTimeline() {
    const plan = aufbruch.plan;
    if (!plan) return;
    const chain = plan.steps.map((s, i) => ({ ...s, index: i })).concat([{ name: 'Ankunft', start: plan.arrival, arrival: true }]);
    const isToday = plan.date === isoDate(startOfToday());
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const nextIdx = isToday ? chain.findIndex(s => toMin(s.start) >= nowMin) : -1;
    let html = '';
    chain.forEach((s, i) => {
        const cls = ['ab-row'];
        if (s.arrival) cls.push('ab-arrival');
        if (i === nextIdx) cls.push('ab-next');
        if (isToday && nextIdx >= 0 && i < nextIdx) cls.push('ab-past');
        if (isToday && nextIdx < 0) cls.push('ab-past');
        const dur = s.arrival ? '' : (s.fixed ? (s.minutes ? `fest · ${s.minutes} min` : 'fest') : (s.minutes ? `${s.minutes} min` : ''));
        html += `<div class="${cls.join(' ')}" data-index="${s.arrival ? 'arrival' : s.index}">
            <span class="ab-time">${s.start}</span><span class="ab-name">${escapeHtml(s.name)}</span><span class="ab-dur">${dur}</span></div>`;
        // Lücke oder Überschneidung zum nächsten Schritt
        if (!s.arrival) {
            const end = toMin(s.start) + (s.fixed && !s.minutes ? toMin(chain[i + 1].start) - toMin(s.start) : (s.minutes || 0));
            const gap = toMin(chain[i + 1].start) - end;
            if (gap > 0) html += `<div class="ab-gap">${gap} min frei</div>`;
            if (gap < 0) html += `<div class="ab-gap tight">${-gap} min zu knapp</div>`;
        }
    });
    const dateLabel = new Date(plan.date + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'short' });
    $('#ab-timeline').html(`<div class="muted small">${dateLabel}</div>` + html);
}

function openAbPicker(edit) {
    abEdit = edit;
    $('#abStepName').val(edit.name);
    $('#abFixedTime').val(edit.fixedTime || '');
    $('#abSaveStep').text(edit.index == null ? 'Hinzufügen' : 'Speichern');
    $('#abDeleteStep').prop('hidden', edit.index == null);
    $('#ab-picker').prop('hidden', false);
    $('#ab-ask').prop('hidden', true);
    renderAbPicker();
    if (!edit.name) $('#abStepName').trigger('focus');
}

function renderAbPicker() {
    $('.ab-mode button').each(function () { $(this).toggleClass('active', this.getAttribute('data-mode') === abEdit.mode); });
    $('#ab-fixed-row').prop('hidden', abEdit.mode !== 'fixed');
    const options = AB_DURATIONS.includes(abEdit.minutes) || !abEdit.minutes ? AB_DURATIONS : AB_DURATIONS.concat([abEdit.minutes]).sort((a, b) => a - b);
    $('#ab-durations').html(options.map(m => `<button type="button" class="chip-btn${m === abEdit.minutes ? ' picked' : ''}" data-min="${m}">${m} min</button>`).join('')
        + '<button type="button" class="chip-btn" data-min="custom">andere</button>');
}

function closeAbPicker() {
    abEdit = null;
    $('#ab-picker').prop('hidden', true);
    renderAufbruch();
}

function saveAbStep() {
    const plan = aufbruch.plan;
    if (!plan || !abEdit) return;
    const name = $('#abStepName').val().trim();
    if (!name) return;
    const fixed = abEdit.mode === 'fixed';
    const start = $('#abFixedTime').val();
    if (fixed && !start) {
        $('#abFixedTime').trigger('focus');
        return;
    }
    const step = { name: name, fixed: fixed, minutes: abEdit.minutes || 0, start: fixed ? start : '00:00' };
    if (fixed && !abEdit.minutes) delete step.minutes;
    if (abEdit.index == null) plan.steps.unshift(step);
    else plan.steps[abEdit.index] = step;
    // Neue Namen landen auch lokal gleich in der Vorlage
    if (!aufbruch.steps.some(s => s.name.toLowerCase() === name.toLowerCase())) {
        aufbruch.steps.push({ name: name, minutes: step.minutes || 0, fixed: fixed });
    }
    abRecompute(plan);
    abEdit = null;
    $('#ab-picker').prop('hidden', true);
    saveAufbruch();
}

// Leiste oben auf Heute am Tag des Plans: nächster Schritt und der danach
function renderAufbruchStrip() {
    const plan = aufbruch.plan;
    const show = currentView === 'today' && plan && plan.date === isoDate(startOfToday());
    if (!show) {
        $('#ab-strip').prop('hidden', true);
        return;
    }
    const chain = plan.steps.concat([{ name: 'Ankunft', start: plan.arrival }]);
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const idx = chain.findIndex(s => toMin(s.start) >= nowMin);
    if (idx < 0) {
        $('#ab-strip').prop('hidden', true);
        return;
    }
    const next = chain[idx], after = chain[idx + 1];
    $('#ab-strip').prop('hidden', false).html(`<i class="bi bi-alarm"></i><span><span class="mono">${next.start}</span> ${escapeHtml(next.name)}</span>`
        + (after ? `<span class="muted">danach ${escapeHtml(after.name)} ${after.start}</span>` : ''));
}

function bindAufbruch() {
    $('#ab-start').on('submit', function (event) {
        event.preventDefault();
        aufbruch.plan = { date: $('#abDate').val(), arrival: $('#abArrival').val(), steps: [] };
        saveAufbruch();
    });
    $('#ab-chips').on('click', '.chip-btn', function () {
        const tpl = aufbruch.steps.find(s => s.name === this.getAttribute('data-name'));
        openAbPicker({
            index: null,
            name: tpl ? tpl.name : '',
            mode: tpl && tpl.fixed ? 'fixed' : 'dur',
            minutes: tpl && !tpl.fixed ? tpl.minutes : (tpl ? tpl.minutes || null : 10),
        });
    });
    $('#ab-timeline').on('click', '.ab-row', function () {
        const plan = aufbruch.plan;
        const index = this.getAttribute('data-index');
        if (index === 'arrival') {
            const time = prompt('Ankunft (HH:MM)', plan.arrival);
            if (time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
                plan.arrival = time;
                abRecompute(plan);
                saveAufbruch();
            }
            return;
        }
        const s = plan.steps[Number(index)];
        openAbPicker({ index: Number(index), name: s.name, mode: s.fixed ? 'fixed' : 'dur', minutes: s.minutes || null, fixedTime: s.fixed ? s.start : '' });
    });
    $('.ab-mode').on('click', 'button', function () {
        abEdit.mode = this.getAttribute('data-mode');
        renderAbPicker();
    });
    $('#ab-durations').on('click', '.chip-btn', function () {
        let min = this.getAttribute('data-min');
        if (min === 'custom') {
            min = prompt('Dauer in Minuten', abEdit.minutes || '');
            if (min == null || !/^\d+$/.test(min.trim())) return;
        }
        min = Number(min);
        // Bei fester Startzeit ist die Dauer optional: nochmal tippen hebt sie auf
        abEdit.minutes = abEdit.mode === 'fixed' && abEdit.minutes === min ? null : min;
        renderAbPicker();
    });
    $('#abSaveStep').on('click', saveAbStep);
    $('#abCancelStep').on('click', closeAbPicker);
    $('#abDeleteStep').on('click', function () {
        aufbruch.plan.steps.splice(abEdit.index, 1);
        abRecompute(aufbruch.plan);
        abEdit = null;
        $('#ab-picker').prop('hidden', true);
        saveAufbruch();
    });
    $('#abNew').on('click', function () {
        if (!confirm('Plan verwerfen und neu anfangen?')) return;
        aufbruch.plan = null;
        $('#abDate, #abArrival').val('');
        saveAufbruch();
    });
    $('#ab-strip').on('click', () => setView('aufbruch'));
    // Leiste und „nächster Schritt“ laufen mit der Uhr mit
    setInterval(() => {
        renderAufbruchStrip();
        if (currentView === 'aufbruch' && aufbruch.plan && !abEdit) renderAbTimeline();
    }, 60000);
}

// ---------- Kino & TV ----------

function mediaKey() {
    return `quarto_media_${$.cookie('user_id')}`;
}

function loadMedia() {
    const cached = readRaw(mediaKey());
    if (cached) renderMedia(cached);
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media`,
        method: 'GET',
        dataType: 'json',
        success: items => {
            storeJson(mediaKey(), items);
            if (currentView === 'media') renderMedia(items);
        },
    });
}

function fmtDate(iso, withYear) {
    const [y, m, d] = iso.split('-').map(Number);
    const opts = { day: 'numeric', month: 'short' };
    if (withYear || y !== new Date().getFullYear()) opts.year = 'numeric';
    return new Date(y, m - 1, d).toLocaleDateString('de-DE', opts);
}

// "Apple TV+ · ab 15. Jan. 2027 (voraussichtlich)" oder "Kino ab 17. Dez."
function mediaWhere(m) {
    const providers = (m.providers || []).slice(0, 3).join(', ');
    const date = m.releaseDate ? fmtDate(m.releaseDate) : null;
    const future = m.releaseDate && daysUntil(m.releaseDate) > 0;
    let text;
    if (m.where === 'kino' && !providers) {
        text = !date ? 'Kino, Termin offen' : (future ? `Kino ab ${date}` : `im Kino seit ${date}`);
    } else if (future) {
        text = `${providers ? providers + ' · ' : ''}ab ${date}`;
    } else {
        text = providers || (date ? `erschienen ${date}` : 'Termin offen');
    }
    return text + (m.estimated && future ? ' · voraussichtlich' : '');
}

function mediaRow(m) {
    const label = m.type === 'tv' && m.season ? `Staffel ${m.season}` : (m.type === 'movie' ? 'Film' : 'Serie');
    return `<div class="media-row${m.watched ? ' watched' : ''}" data-id="${escapeHtml(m.id)}">
        <button type="button" class="check media-check" aria-label="Geschaut"><i class="bi bi-check"></i></button>
        ${m.poster ? `<img class="media-poster" src="${escapeHtml(m.poster)}" alt="" loading="lazy">` : '<div class="media-poster empty"><i class="bi bi-film"></i></div>'}
        <div class="media-main">
            <div class="media-title">${escapeHtml(m.title)} <span class="muted">${label}</span></div>
            <div class="media-where mono">${escapeHtml(mediaWhere(m))}</div>
        </div>
        ${m.available ? '<span class="chip ok">verfügbar</span>' : ''}
        <button type="button" class="more media-delete" aria-label="Entfernen"><i class="bi bi-x-lg"></i></button>
    </div>`;
}

function renderMedia(items) {
    const byDate = (a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999');
    const groups = [
        ['Jetzt verfügbar', items.filter(m => m.available).sort(byDate).reverse()],
        ['Demnächst', items.filter(m => !m.watched && m.releaseDate && daysUntil(m.releaseDate) > 0).sort(byDate)],
        ['Termin offen', items.filter(m => !m.watched && !m.releaseDate)],
        ['Geschaut', items.filter(m => m.watched).sort(byDate).reverse()],
    ];
    const open = items.filter(m => m.available).length;
    $('#count-media').text(open || '');
    if (!items.length) {
        $('#media-groups').html('<div class="empty">Noch nichts eingetragen. Oben nach einem Film oder einer Serie suchen.</div>');
        return;
    }
    const watchedOpen = localStorage.getItem('quarto_media_watched_open') === '1';
    $('#media-groups').html(groups.filter(([, list]) => list.length).map(([name, list]) => {
        const collapsible = name === 'Geschaut';
        return `<section class="media-group${collapsible && !watchedOpen ? ' collapsed' : ''}">
            <button type="button" class="section-head${collapsible ? ' media-toggle' : ' static'}">
                <span>${name}</span><span class="mono muted">${list.length}</span><span class="rule"></span>
                ${collapsible ? '<i class="bi bi-chevron-down chevron"></i>' : ''}
            </button>
            <div class="media-list">${list.map(mediaRow).join('')}</div>
        </section>`;
    }).join(''));
}

let mediaSearchTimer = null;
let mediaSearchSeq = 0;

function searchMedia(q) {
    const seq = ++mediaSearchSeq;
    if (q.trim().length < 2) {
        $('#media-results').prop('hidden', true).empty();
        return;
    }
    $.ajax({
        url: apiPrefix + 'media/search?q=' + encodeURIComponent(q.trim()),
        method: 'GET',
        dataType: 'json',
        success: results => {
            if (seq !== mediaSearchSeq) return;  // ältere Antwort, inzwischen weitergetippt
            $('#media-results').prop('hidden', false).html(results.length ? results.map(r =>
                `<button type="button" class="media-result" data-type="${r.type}" data-id="${r.tmdbId}">
                    ${r.poster ? `<img src="${escapeHtml(r.poster)}" alt="" loading="lazy">` : '<span class="media-poster empty"><i class="bi bi-film"></i></span>'}
                    <span class="media-result-title">${escapeHtml(r.title)}</span>
                    <span class="mono muted">${r.year || ''} · ${r.type === 'tv' ? 'Serie' : 'Film'}</span>
                </button>`).join('') : '<div class="empty">Nichts gefunden</div>');
        },
        error: () => $('#media-results').prop('hidden', false).html('<div class="empty">Suche nicht erreichbar</div>'),
    });
}

function suggestKey() {
    return `quarto_suggest_${$.cookie('user_id')}`;
}

function loadSuggestions(force) {
    const cached = readRaw(suggestKey());
    if (cached && !force) renderSuggestions(cached);
    else $('#media-suggestions').html('<div class="empty">Vorschläge werden berechnet …</div>');
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media/suggestions` + (force ? '?neu=1' : ''),
        method: 'GET',
        dataType: 'json',
        timeout: 30000,
        success: list => {
            storeJson(suggestKey(), list);
            if (currentView === 'media') renderSuggestions(list);
        },
        error: () => { if (!cached || force) $('#media-suggestions').html('<div class="empty">Vorschläge nicht erreichbar</div>'); },
    });
}

function renderSuggestions(list) {
    if (!list.length) {
        $('#media-suggestions').html('<div class="empty">Noch keine Vorschläge. Je mehr auf deiner Liste steht, desto besser werden sie.</div>');
        return;
    }
    $('#media-suggestions').html(list.map(s => `
        <div class="suggest-card" data-type="${s.type}" data-id="${s.tmdbId}" data-genres="${(s.genreIds || []).join(',')}">
            ${s.poster ? `<img src="${escapeHtml(s.poster)}" alt="" loading="lazy">` : '<div class="media-poster empty"><i class="bi bi-film"></i></div>'}
            <div class="suggest-body">
                <div class="media-title">${escapeHtml(s.title)} <span class="muted">${s.year || ''} · ${s.type === 'tv' ? 'Serie' : 'Film'}</span></div>
                <div class="media-where mono">${escapeHtml(mediaWhere(s))}</div>
                <div class="suggest-reason">${escapeHtml(s.reason)}</div>
                <div class="suggest-actions">
                    <button type="button" class="btn suggest-add"><i class="bi bi-plus-lg"></i> Hinzufügen</button>
                    <button type="button" class="btn suggest-no">Nicht interessiert</button>
                </div>
            </div>
        </div>`).join(''));
}

function dropSuggestion(card) {
    const type = card.getAttribute('data-type');
    const id = Number(card.getAttribute('data-id'));
    const rest = (readRaw(suggestKey()) || []).filter(s => !(s.type === type && s.tmdbId === id));
    storeJson(suggestKey(), rest);
    $(card).remove();
    if (!rest.length) renderSuggestions(rest);
}

function addMedia(type, tmdbId, season) {
    $('#media-results, #media-seasons').prop('hidden', true).empty();
    $('#mediaSearch').val('');
    $('#mediaMessage').text('Wird hinzugefügt …');
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media`,
        method: 'POST',
        contentType: 'application/json',
        dataType: 'json',
        data: JSON.stringify({ type, tmdbId, season }),
        success: m => {
            const items = (readRaw(mediaKey()) || []).filter(x => x.id !== m.id).concat([m]);
            storeJson(mediaKey(), items);
            renderMedia(items);
            $('#mediaMessage').text(`${m.title} hinzugefügt.`);
        },
        error: xhr => $('#mediaMessage').text((xhr.responseJSON && xhr.responseJSON.message) || 'Hinzufügen hat nicht geklappt.'),
    });
}

// Bei Serien erst die Staffel wählen, die nächste kommende ist vorausgewählt
function chooseSeason(tmdbId, title) {
    $('#media-results').prop('hidden', true);
    $('#media-seasons').prop('hidden', false).html('<div class="empty">Staffeln werden geladen …</div>');
    $.ajax({
        url: apiPrefix + `media/tv/${tmdbId}/seasons`,
        method: 'GET',
        dataType: 'json',
        success: seasons => {
            const next = seasons.find(s => !s.airDate || daysUntil(s.airDate) > 0) || seasons[seasons.length - 1];
            $('#media-seasons').html(`<div class="small muted">${escapeHtml(title)}: welche Staffel?</div><div class="chips">`
                + seasons.map(s => `<button type="button" class="chip-btn${next && s.season === next.season ? ' suggested' : ''}" data-id="${tmdbId}" data-season="${s.season}">
                    Staffel ${s.season}<span class="mono muted">${s.airDate ? fmtDate(s.airDate, true) : (s.announced ? 'angekündigt' : 'offen')}</span></button>`).join('')
                + '</div>');
        },
        error: () => $('#media-seasons').html('<div class="empty">Staffeln nicht erreichbar</div>'),
    });
}

function toggleWatched(id) {
    const items = readRaw(mediaKey()) || [];
    const m = items.find(x => x.id === id);
    if (m) {
        m.watched = !m.watched;
        m.available = !m.watched && !!m.releaseDate && daysUntil(m.releaseDate) <= 0;
        storeJson(mediaKey(), items);
        renderMedia(items);
    }
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media/${encodeURIComponent(id)}/watched`,
        method: 'PATCH',
        error: () => { alert('Konnte nicht gespeichert werden.'); loadMedia(); },
    });
}

function deleteMedia(id) {
    const items = readRaw(mediaKey()) || [];
    const m = items.find(x => x.id === id);
    if (!window.confirm(`${m ? m.title : 'Eintrag'} entfernen?`)) return;
    const rest = items.filter(x => x.id !== id);
    storeJson(mediaKey(), rest);
    renderMedia(rest);
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media/${encodeURIComponent(id)}`,
        method: 'DELETE',
        error: () => { alert('Konnte nicht entfernt werden.'); loadMedia(); },
    });
}

function refreshMedia() {
    $('#mediaMessage').text('Daten werden bei TMDB abgefragt …');
    $.ajax({
        url: apiPrefix + `user/${$.cookie('user_id')}/media/refresh`,
        method: 'POST',
        dataType: 'json',
        success: r => {
            storeJson(mediaKey(), r.items);
            renderMedia(r.items);
            $('#mediaMessage').text(r.changes.length
                ? 'Geändert: ' + r.changes.map(c => c.title + (c.season ? ` S${c.season}` : '')).join(', ')
                : 'Alles aktuell.');
        },
        error: () => $('#mediaMessage').text('Aktualisieren hat nicht geklappt.'),
    });
}

// ---------- Helfer ----------

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ---------- Bedienung ----------

function initUi() {
    void syncDevice();
    updateCounts();

    $(document).on('click', '[data-view]', function (event) {
        event.preventDefault();
        setView(this.getAttribute('data-view'));
    });

    $('#kontext-toggle').on('click', 'button', function () {
        setAllKontext(this.getAttribute('data-kontext'));
    });

    $('#long-add').on('submit', function (event) {
        event.preventDefault();
        addQuick('long', $('#longInput'));
    });

    bindAufbruch();

    $('#deadlineForm').on('submit', function (event) {
        event.preventDefault();
        saveDeadline($('#deadlineInput').val());
    });
    $('#deadlineRemove').on('click', () => saveDeadline(''));

    $('#evergreen-add').on('submit', function (event) {
        event.preventDefault();
        addEvergreens();
    });
    $('#evergreen-chips').on('click', '.chip-btn:not(.used)', function () {
        $(this).addClass('used').prop('disabled', true);
        evergreenToToday(this.getAttribute('data-id'));
    });

    $('#long-toggle').on('click', function () {
        longToggledByHand = true;
        setLongCollapsed(!$('#long-section').hasClass('collapsed'));
    });

    $('#addTaskButton').on('click', openNewTask);

    // Kino & TV
    $('#mediaSearch').on('input', function () {
        clearTimeout(mediaSearchTimer);
        $('#media-seasons').prop('hidden', true).empty();
        const q = this.value;
        mediaSearchTimer = setTimeout(() => searchMedia(q), 300);
    });
    $('#media-results').on('click', '.media-result', function () {
        const type = this.getAttribute('data-type');
        const id = Number(this.getAttribute('data-id'));
        if (type === 'tv') chooseSeason(id, $(this).find('.media-result-title').text());
        else addMedia('movie', id);
    });
    $('#media-seasons').on('click', '.chip-btn', function () {
        addMedia('tv', Number(this.getAttribute('data-id')), Number(this.getAttribute('data-season')));
    });
    $('#media-groups').on('click', '.media-check', function () {
        toggleWatched($(this).closest('.media-row').attr('data-id'));
    });
    $('#media-groups').on('click', '.media-delete', function () {
        deleteMedia($(this).closest('.media-row').attr('data-id'));
    });
    $('#media-groups').on('click', '.media-toggle', function () {
        const $g = $(this).closest('.media-group').toggleClass('collapsed');
        try { localStorage.setItem('quarto_media_watched_open', $g.hasClass('collapsed') ? '' : '1'); } catch { /* Speicher kann voll oder gesperrt sein, die App läuft dann ohne */ }
    });
    $('#mediaRefresh').on('click', refreshMedia);
    $('#suggestRefresh').on('click', () => loadSuggestions(true));
    $('#media-suggestions').on('click', '.suggest-add', function () {
        const card = $(this).closest('.suggest-card')[0];
        const type = card.getAttribute('data-type');
        const id = Number(card.getAttribute('data-id'));
        dropSuggestion(card);
        if (type === 'tv') {
            chooseSeason(id, $(card).find('.media-title').contents().first().text().trim());
            $('html, body').animate({ scrollTop: 0 }, 200);
        } else {
            addMedia('movie', id);
        }
    });
    $('#media-suggestions').on('click', '.suggest-no', function () {
        const card = $(this).closest('.suggest-card')[0];
        $.ajax({
            url: apiPrefix + `user/${$.cookie('user_id')}/media/dismiss`,
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({
                type: card.getAttribute('data-type'),
                tmdbId: Number(card.getAttribute('data-id')),
                genreIds: (card.getAttribute('data-genres') || '').split(',').filter(Boolean).map(Number),
            }),
        });
        dropSuggestion(card);
    });
    $('#undo-btn').on('click', undoPending);
    $('#undo-alts').on('click', 'button', function () { takeReplacement(this); });
    $('#alts-done').on('click', hideUndo);
    $('#plantaConnectButton').on('click', connectPlanta);
    $('#plantaSync').on('click', syncPlanta);
    $('#plantaDisconnect').on('click', disconnectPlanta);
    $('#task-form').on('submit', function (event) {
        event.preventDefault();
        submitTaskForm();
    });
    $('#note-form').on('submit', function (event) {
        event.preventDefault();
        saveNote();
    });
    $('#account-form').on('submit', function (event) {
        event.preventDefault();
        saveAccount();
    });
    $('#logoutButton').on('click', logout);
    $('#quickKeyButton').on('click', createQuickKey);
    $('#pushEnable').on('click', enablePush);
    $('#pushDisable').on('click', disablePush);
    $('#pushTest').on('click', testPush);
    // Nach dem Umzug: Mitteilungen der alten Adresse abschalten, sonst kommen sie doppelt
    $('#movedPushOff').on('click', async function () {
        await disablePush();
        $(this).prop('hidden', true);
    });
    if ('serviceWorker' in navigator && 'PushManager' in window) {
        currentSubscription().then(sub => $('#movedPushOff').prop('hidden', !sub), () => undefined);
    }
    $('#redistributeButton').on('click', redistribute);
    $('#notifAdd').on('click', function () {
        $('#notif-list > p').remove();
        $('#notif-list').append(notifRow({ time: '19:00', days: 'taeglich', kind: 'offen' }));
    });
    $(document).on('click', '.notif-remove', function () { $(this).closest('.notif-row').remove(); });
    $('#notifSave').on('click', saveNotifications);
    $('#quickKeyCopy').on('click', function () {
        const btn = this;
        navigator.clipboard.writeText($('#quickKey').text())
            .then(() => { btn.textContent = 'Kopiert'; })
            .catch(() => { btn.textContent = 'Bitte von Hand kopieren'; });
    });
    $(document).on('click', '#demand-apply', function () {
        const value = Math.min(240, Number(this.textContent.replace(/\D/g, '')));
        $('#dailyLimit').val(value);
        if ((Number.parseInt($('#maxLimit').val(), 10) || 0) < value) $('#maxLimit').val(value);
        saveAccount();
    });

    // Zeilen: Häkchen, Menü, Unteraufgaben, Aufklappen
    $(document).on('click', '.row:not(.done-row) .check', function (event) {
        event.stopPropagation();
        completeTask($(this).closest('.row')[0]);
    });
    // Handy: nach links wischen öffnet das Menü einer Zeile (statt der Punkte),
    // nach rechts wischen holt eine einmalige Aufgabe auf heute. Langes Drücken bleibt fürs Verschieben.
    let swipe = null;
    $(document).on('touchstart', '.row', function (e) {
        if (!$(this).find('.more').length) return;
        const t = e.originalEvent.touches[0];
        const toToday = this.closest('#long-list') !== null;
        swipe = { row: this, x: t.clientX, y: t.clientY, dx: 0, horizontal: null, toToday: toToday };
    });
    $(document).on('touchmove', '.row', function (e) {
        if (!swipe || swipe.row !== this) return;
        const t = e.originalEvent.touches[0];
        const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
        if (swipe.horizontal === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) swipe.horizontal = Math.abs(dx) > Math.abs(dy);
        if (!swipe.horizontal) return;
        swipe.dx = swipe.toToday ? dx : Math.min(0, dx);
        this.style.transform = `translateX(${Math.max(-48, Math.min(64, swipe.dx))}px)`;
        this.classList.toggle('swipe-today', swipe.dx > 50);
    });
    $(document).on('touchend touchcancel', '.row', function () {
        if (!swipe || swipe.row !== this) return;
        this.style.transform = '';
        this.classList.remove('swipe-today');
        if (swipe.horizontal && swipe.dx < -50) openMenu($(this).find('.more')[0]);
        else if (swipe.horizontal && swipe.toToday && swipe.dx > 50) runMenuAction('to-today', this.getAttribute('data-id'));
        swipe = null;
    });
    $(document).on('click', '.row .more', function (event) {
        event.stopPropagation();
        openMenu(this);
    });
    $(document).on('click', '.subtask', function (event) {
        event.stopPropagation();
        toggleSubtask(this);
    });
    $(document).on('click', '.row.has-detail .row-main', function (event) {
        if ($(event.target).closest('a, .subtask').length) return;
        const id = $(this).closest('.row').attr('data-id');
        if (openTasks.has(id)) openTasks.delete(id); else openTasks.add(id);
        rerenderLists();
    });
    // Ohne Details öffnet ein Tipp auf den Namen das Bearbeiten
    $(document).on('click', '.row:not(.has-detail):not(.done-row) .row-main', function () {
        const $row = $(this).closest('.row');
        const id = $row.attr('data-id');
        if (String(id).startsWith('tmp-')) return;
        if (currentView === 'all') taskEdit(id); else openNote(id);
    });

    $('#row-menu').on('click', 'button', function (event) {
        event.stopPropagation();
        runMenuAction(this.getAttribute('data-action'), $('#row-menu').attr('data-for'));
    });

    $(document).on('click', '.info-btn', function (event) {
        event.preventDefault();
        event.stopPropagation();
        togglePop(this);
    });

    // Klick daneben schließt Menü und Popover
    $(document).on('click', function (event) {
        if (!$(event.target).closest('#row-menu, .more').length) closeMenu();
        if (!$(event.target).closest('#pop, .info-btn').length) hidePop();
    });
    $(window).on('resize scroll', function () { closeMenu(); hidePop(); });

    // Dialoge: Abbrechen-Knopf und Klick auf den Hintergrund
    $(document).on('click', '[data-close]', function () {
        closeDialog($(this).closest('dialog'));
    });
    $('dialog').on('click', function (event) {
        if (event.target === this) closeDialog(this);
    });
    $('dialog').on('close', hidePop);

    // Tastenkürzel auf dem Mac: N neues einmaliges To-do, Esc raus
    $(document).on('keydown', function (event) {
        const typing = $(event.target).is('input, textarea, select');
        if (event.key === 'Escape') {
            closeMenu();
            hidePop();
            if (typing) event.target.blur();
            return;
        }
        if (!typing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && pending) {
            event.preventDefault();
            undoPending();
            return;
        }
        if (typing || event.metaKey || event.ctrlKey || event.altKey || $('dialog[open]').length) return;
        if (!isDayView(currentView)) {
            if (currentView === 'all' && event.key.toLowerCase() === 'n') {
                event.preventDefault();
                openNewTask();
            }
            return;
        }
        if (event.key.toLowerCase() === 'n' || event.key.toLowerCase() === 'l') {
            event.preventDefault();
            setLongCollapsed(false);
            $('#longInput').trigger('focus');
        }
    });
}
