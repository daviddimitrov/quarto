/* Fokus-Modus: eine Aufgabe groß, mit ablaufender Zeit.
 *
 * Bewusst vollständig in dieser Datei und focus.css, damit er sich leicht wieder entfernen lässt:
 * Schalter im Konto aus (pro Gerät), oder endgültig diese zwei Dateien, ihre zwei Tags in index.html
 * und die eine Zeile `window.Focus?.refresh()` in main.js löschen.
 *
 * Nutzt aus main.js: readCache, isPending, runTaskAction, putTask, updateCachedTask, currentView.
 */
/* global readCache, isPending, runTaskAction, putTask, updateCachedTask, currentView */
(function () {
    const FLAG = 'quarto_focus';
    const ASAP = 1;
    const REOPEN_AFTER_MS = 15 * 60 * 1000;   // nach so langer Pause im Hintergrund wieder mit der Karte starten
    let state = null;   // { task, skipped: Set, startedAt, tick, wakeLock }
    let autoOpened = false;
    let hiddenSince = null;

    const enabled = () => localStorage.getItem(FLAG) === '1';

    function setEnabled(on) {
        try { localStorage.setItem(FLAG, on ? '1' : ''); } catch { /* ohne Speicher bleibt er aus */ }
        refresh();
    }

    // Die leichteste zuerst: kürzeste Dauer, bei Gleichstand ASAP vorn, dann Reihenfolge der Liste
    function candidates() {
        return (readCache('today') || [])
            .filter(t => !isPending(t.id) && !String(t.id).startsWith('tmp-'))
            .sort((a, b) => {
                const asap = (b.priorityLevel?.id === ASAP) - (a.priorityLevel?.id === ASAP);
                return (Number(a.duration) || 0) - (Number(b.duration) || 0) || asap || (a.ordnung || 0) - (b.ordnung || 0);
            });
    }

    function nextTask() {
        const list = candidates();
        if (!list.length) return null;
        const fresh = list.filter(t => !state.skipped.has(String(t.id)));
        if (!fresh.length) state.skipped.clear();   // einmal rum, dann wieder von vorn
        return (fresh.length ? fresh : list)[0];
    }

    // ---------- Oberfläche ----------

    function inject() {
        $('#budget').append(
            $('<button type="button" id="focus-open" class="focus-open" hidden>')
                .append('<i class="bi bi-play-fill"></i> Jetzt'),
        );
        $('<div class="panel" id="focus-settings">').append(
            '<div class="demand-head"><i class="bi bi-bullseye"></i><span>Fokus-Modus</span></div>',
            '<p class="muted small">Die App startet mit einer einzigen Aufgabe statt der Liste, die leichteste zuerst. Start lässt die geschätzte Dauer als Balken ablaufen, das X führt zur Liste, „Jetzt“ in Heute wieder zur Karte. Gilt nur auf diesem Gerät.</p>',
            $('<label class="focus-switch">').append(
                $('<input type="checkbox" id="focus-enabled">').prop('checked', enabled()),
                '<span>Eingeschaltet</span>',
            ),
        ).insertBefore('#siri');
        $('body').append(`
            <div id="focus" class="focus" hidden role="dialog" aria-modal="true" aria-label="Fokus">
                <button type="button" class="icon-btn focus-close" id="focus-close" aria-label="Schließen"><i class="bi bi-x-lg"></i></button>
                <div class="focus-card">
                    <div class="focus-name" id="focus-name"></div>
                    <div class="mono muted focus-duration" id="focus-duration"></div>
                    <div class="focus-bar" id="focus-bar" hidden><span></span></div>
                    <div class="mono focus-time" id="focus-time"></div>
                    <div class="focus-ask" id="focus-ask" hidden>
                        <p id="focus-ask-text"></p>
                        <div class="focus-actions">
                            <button type="button" class="btn primary" id="focus-ask-yes">Ja</button>
                            <button type="button" class="btn" id="focus-ask-no">Nein</button>
                        </div>
                    </div>
                    <div class="focus-actions" id="focus-actions">
                        <button type="button" class="btn primary" id="focus-start">Start</button>
                        <button type="button" class="btn primary" id="focus-done" hidden>Fertig</button>
                        <button type="button" class="btn" id="focus-skip">Andere</button>
                    </div>
                </div>
            </div>`);

        $('#focus-enabled').on('change', function () { setEnabled(this.checked); });
        $('#focus-open').on('click', open);
        $('#focus-close').on('click', close);
        $('#focus-start').on('click', start);
        $('#focus-done').on('click', done);
        $('#focus-skip').on('click', skip);
        $(document).on('keydown', e => { if (e.key === 'Escape' && state) close(); });
        refresh();
    }

    // Ist der Modus an, startet die App direkt mit der Karte statt mit der Liste.
    // Einmal pro Start, und wieder nach längerer Pause im Hintergrund. Schließen führt zur Liste.
    function refresh() {
        const show = enabled() && currentView === 'today' && candidates().length > 0;
        $('#focus-open').prop('hidden', !show);
        if (show && !autoOpened && !state) {
            autoOpened = true;
            open();
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            hiddenSince = Date.now();
        } else if (hiddenSince && Date.now() - hiddenSince > REOPEN_AFTER_MS && !state?.startedAt) {
            autoOpened = false;
            if (state) close();
        }
    });

    function show(task) {
        stopTimer();
        state.task = task;
        state.startedAt = null;
        $('#focus-ask').prop('hidden', true);
        $('#focus-actions').prop('hidden', false);
        if (!task) {
            $('#focus-name').text('Alles erledigt');
            $('#focus-duration, #focus-time').text('');
            $('#focus-bar').prop('hidden', true);
            $('#focus-start, #focus-done, #focus-skip').prop('hidden', true);
            return;
        }
        const minutes = Number(task.duration) || 0;
        $('#focus-name').text(task.name);
        $('#focus-duration').text(minutes ? `${minutes} min` : 'ohne Dauer');
        $('#focus-time').text('');
        $('#focus-bar').prop('hidden', true).find('span').css({ transition: 'none', width: '100%' });
        $('#focus-start').prop('hidden', false);
        $('#focus-done').prop('hidden', true);
        $('#focus-skip').prop('hidden', candidates().length < 2);
    }

    function open() {
        state = { task: null, skipped: new Set(), startedAt: null, tick: null, wakeLock: null };
        $('#focus').prop('hidden', false);
        show(nextTask());
    }

    function close() {
        stopTimer();
        state = null;
        $('#focus').prop('hidden', true);
        refresh();
    }

    function skip() {
        if (!state.task) return;
        state.skipped.add(String(state.task.id));
        show(nextTask());
    }

    // ---------- Zeit ----------

    function fmt(seconds) {
        const s = Math.max(0, Math.round(seconds));
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    function start() {
        state.startedAt = Date.now();
        const minutes = Number(state.task.duration) || 0;
        $('#focus-start, #focus-skip').prop('hidden', true);
        $('#focus-done').prop('hidden', false);
        if (minutes) {
            // Balken schrumpft linear über die geschätzte Dauer
            const $fill = $('#focus-bar').prop('hidden', false).find('span');
            $fill.css({ transition: 'none', width: '100%' });
            void $fill[0].offsetWidth;
            $fill.css({ transition: `width ${minutes * 60}s linear`, width: '0%' });
        }
        state.tick = setInterval(updateTime, 1000);
        updateTime();
        // Bildschirm anlassen, solange die Zeit läuft (wo der Browser es kann)
        navigator.wakeLock?.request('screen').then(lock => { if (state) state.wakeLock = lock; }).catch(() => {});
    }

    // Nach Ablauf zählt sie ruhig weiter, ohne Alarm
    function updateTime() {
        if (!state?.startedAt) return;
        const elapsed = (Date.now() - state.startedAt) / 1000;
        const planned = (Number(state.task.duration) || 0) * 60;
        let text;
        if (!planned) text = fmt(elapsed);
        else if (elapsed <= planned) text = `noch ${fmt(planned - elapsed)}`;
        else text = `+${fmt(elapsed - planned)}`;
        $('#focus-time').text(text);
    }

    function stopTimer() {
        if (!state) return;
        clearInterval(state.tick);
        state.tick = null;
        state.wakeLock?.release().catch(() => {});
        state.wakeLock = null;
    }

    // ---------- Fertig ----------

    function done() {
        const task = state.task;
        const planned = Number(task.duration) || 0;
        const actual = Math.max(1, Math.round((Date.now() - state.startedAt) / 60000));
        stopTimer();
        runTaskAction('done', [String(task.id)]);
        // Nur fragen, wenn es deutlich abweicht: mindestens 2 Minuten und 20 %
        const off = Math.abs(actual - planned);
        if (planned && off >= 2 && off >= planned * 0.2) {
            $('#focus-actions, #focus-bar').prop('hidden', true);
            $('#focus-time').text(`${actual} statt ${planned} min`);
            $('#focus-ask-text').text(`Dauer künftig auf ${actual} min setzen?`);
            $('#focus-ask').prop('hidden', false);
            $('#focus-ask-yes').off('click').on('click', () => {
                putTask(task.id, { duration: actual });
                updateCachedTask(task.id, t => { t.duration = actual; });
                show(nextTask());
            });
            $('#focus-ask-no').off('click').on('click', () => show(nextTask()));
            return;
        }
        show(nextTask());
    }

    window.Focus = { refresh };
    $(inject);
})();
