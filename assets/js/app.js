/* GC Files — small progressive enhancements. No dependencies, no inline code. */
(function () {
    'use strict';

    var $ = function (sel, root) { return (root || document).querySelector(sel); };
    var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

    /* ---------- curtain ---------- */

    function initCurtain() {
        var curtain = $('#gcCurtain');
        var trigger = $('#gcTrigger');
        if (!curtain || !trigger) return;

        var closeTimer = null;

        function setOpen(open) {
            curtain.classList.toggle('is-open', open);
            trigger.classList.toggle('is-open', open);
            trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
            curtain.inert = !open;
        }

        curtain.inert = !curtain.classList.contains('is-open');

        function open() {
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
            setOpen(true);
        }

        function scheduleClose() {
            if (closeTimer) clearTimeout(closeTimer);
            closeTimer = setTimeout(function () { setOpen(false); }, 320);
        }

        trigger.addEventListener('mouseenter', open);
        trigger.addEventListener('focus', open);
        trigger.addEventListener('click', function (event) {
            event.preventDefault();
            setOpen(!curtain.classList.contains('is-open'));
        });

        curtain.addEventListener('mouseenter', open);
        curtain.addEventListener('mouseleave', scheduleClose);
        trigger.addEventListener('mouseleave', scheduleClose);

        curtain.addEventListener('focusin', open);
        curtain.addEventListener('focusout', function (event) {
            if (!curtain.contains(event.relatedTarget)) scheduleClose();
        });

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && curtain.classList.contains('is-open')) {
                setOpen(false);
                trigger.focus({ preventScroll: true });
            }
        });

        document.addEventListener('pointerdown', function (event) {
            if (!curtain.classList.contains('is-open')) return;
            if (curtain.contains(event.target) || trigger.contains(event.target)) return;
            setOpen(false);
        });
    }

    /* ---------- copy to clipboard ---------- */

    function copyText(text) {
        if (navigator.clipboard && window.isSecureContext) {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            var area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.top = '-1000px';
            document.body.appendChild(area);
            area.select();
            try {
                var ok = document.execCommand('copy');
                document.body.removeChild(area);
                ok ? resolve() : reject(new Error('copy failed'));
            } catch (error) {
                document.body.removeChild(area);
                reject(error);
            }
        });
    }

    function initCopy() {
        $$('[data-copy]').forEach(function (button) {
            button.addEventListener('click', function () {
                var value = button.getAttribute('data-copy-value') || '';
                if (!value && button.dataset.copyTarget) {
                    var source = $(button.dataset.copyTarget);
                    if (source) value = source.value || source.textContent || '';
                }
                if (!value) return;

                var label = button.querySelector('[data-copy-label]');
                var previous = label ? label.textContent : '';
                copyText(value).then(function () {
                    button.classList.add('is-copied');
                    if (label) label.textContent = 'Скопировано';
                    setTimeout(function () {
                        button.classList.remove('is-copied');
                        if (label) label.textContent = previous;
                    }, 1600);
                }).catch(function () {
                    if (label) label.textContent = 'Не вышло';
                    setTimeout(function () { if (label) label.textContent = previous; }, 1600);
                });
            });
        });
    }

    /* ---------- password visibility ---------- */

    function initPasswordToggle() {
        $$('[data-password-toggle]').forEach(function (button) {
            button.addEventListener('click', function () {
                var input = $(button.dataset.passwordToggle);
                if (!input) return;
                var show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                button.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
                var icon = button.querySelector('.gc_ico');
                if (icon) {
                    icon.classList.toggle('gc_ico--eye', !show);
                    icon.classList.toggle('gc_ico--eye-off', show);
                }
            });
        });
    }

    /* ---------- drop zone ---------- */

    function formatSize(bytes) {
        if (!bytes && bytes !== 0) return '';
        if (bytes < 1024) return bytes + ' Б';
        var units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
        var value = bytes / 1024;
        var index = 0;
        while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
        return (value >= 10 ? Math.round(value) : value.toFixed(1).replace('.', ',')) + ' ' + units[index];
    }

    /* ---------- transfer upload queue (separate from storage) ---------- */

    function initTransferUploader() {
        var widget = $('[data-upload-widget][data-upload-kind="transfer"]');
        var input = $('[data-transfer-input]');
        if (!widget || !input || !window.XMLHttpRequest || !window.FormData) return;
        var form = input.closest('form');
        if (!form) return;

        var toggle = widget.querySelector('[data-upload-toggle]');
        var close = widget.querySelector('[data-upload-close]');
        var badge = widget.querySelector('[data-upload-badge]');
        var titleEl = widget.querySelector('[data-upload-title]');
        var currentEl = widget.querySelector('[data-upload-current]');
        var filePercentEl = widget.querySelector('[data-upload-file-percent]');
        var bar = widget.querySelector('[data-upload-widget-bar]');
        var fill = widget.querySelector('[data-upload-widget-fill]');
        var percentEl = widget.querySelector('[data-upload-widget-percent]');
        var sizeEl = widget.querySelector('[data-upload-widget-size]');
        var noteEl = widget.querySelector('[data-upload-widget-note]');
        var list = widget.querySelector('[data-upload-widget-list]');
        var retry = widget.querySelector('[data-upload-retry]');
        var clear = widget.querySelector('[data-upload-clear]');
        var csrfInput = form.querySelector('input[name="csrf"]');
        var ttlInput = form.querySelector('input[name="ttl"]:checked');
        var noteInput = form.querySelector('textarea[name="note"]');
        var chunk = 32 * 1024 * 1024;
        var maxFile = 20 * 1024 * 1024 * 1024;
        var queue = [];
        var active = null;
        var processing = false;
        var currentXhr = null;
        var failed = false;

        function csrf() { return csrfInput ? csrfInput.value : ''; }
        function parse(text) { try { return JSON.parse(text); } catch (error) { return null; } }
        function human(bytes) {
            var units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
            var value = Number(bytes) || 0;
            var index = 0;
            while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
            return (value >= 10 ? Math.round(value) : value.toFixed(1).replace('.', ',')) + ' ' + units[index];
        }
        function b64(text) {
            var bytes = new TextEncoder().encode(text);
            var binary = '';
            for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            return btoa(binary);
        }
        function totalBytes() { return queue.reduce(function (sum, item) { return sum + item.size; }, 0); }
        function doneBytes() {
            return queue.reduce(function (sum, item) {
                if (item.state === 'done') return sum + item.size;
                return sum + Math.min(item.size, item.loaded || 0);
            }, 0);
        }
        function panel(open) {
            widget.classList.toggle('is-open', open);
            if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
        function setState(state) {
            widget.classList.remove('is-progress', 'is-error', 'is-done', 'is-idle');
            widget.classList.add('is-' + state);
        }
        function syncOffset() {
            var storage = $('[data-upload-widget][data-upload-kind="storage"]');
            var visible = storage && !storage.hidden && !storage.hasAttribute('hidden');
            widget.classList.toggle('has-storage', !!visible);
        }
        var storageWidget = $('[data-upload-widget][data-upload-kind="storage"]');
        if (storageWidget && window.MutationObserver) {
            new MutationObserver(syncOffset).observe(storageWidget, { attributes: true, attributeFilter: ['hidden'] });
        }
        function render() {
            if (badge) {
                var pending = queue.filter(function (item) { return item.state !== 'done'; }).length;
                badge.textContent = String(pending);
                badge.hidden = pending === 0;
            }
            if (list) {
                list.innerHTML = '';
                queue.forEach(function (item) {
                    var li = document.createElement('li');
                    li.className = 'is-' + item.state;
                    var name = document.createElement('span');
                    name.className = 'gc_upload_item_name';
                    name.textContent = item.name;
                    var state = document.createElement('span');
                    state.className = 'gc_upload_item_state';
                    state.textContent = item.state === 'done' ? 'готово' : (item.state === 'error' ? 'ошибка' : (item.state === 'active' ? 'загрузка' : 'в очереди'));
                    li.appendChild(name);
                    li.appendChild(state);
                    list.appendChild(li);
                });
            }
            var total = totalBytes();
            var loaded = doneBytes();
            var percent = total ? Math.min(100, Math.round(loaded / total * 100)) : 0;
            if (fill) fill.style.width = percent + '%';
            if (bar) bar.setAttribute('aria-valuenow', String(percent));
            if (percentEl) percentEl.textContent = percent + '%';
            if (sizeEl) sizeEl.textContent = human(loaded) + ' из ' + human(total);
            if (active) {
                if (currentEl) currentEl.textContent = active.name;
                if (filePercentEl) filePercentEl.textContent = Math.min(100, Math.round((active.loaded || 0) / active.size * 100)) + '%';
            }
            if (clear) clear.hidden = queue.length === 0;
            if (retry) retry.hidden = !failed;
        }

        function status(item) {
            return fetch('upload_chunk.php?id=' + encodeURIComponent(item.id), {
                method: 'GET', credentials: 'same-origin', headers: { 'X-GC-CSRF': csrf() }
            }).then(function (response) {
                if (response.status === 404) return null;
                return response.json().catch(function () { return null; }).then(function (payload) {
                    if (!response.ok) throw new Error(payload && payload.error ? payload.error : 'Сервер не отдал состояние загрузки.');
                    return payload;
                });
            });
        }

        function send(item, blob) {
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                currentXhr = xhr;
                xhr.open('POST', 'upload_chunk.php?id=' + encodeURIComponent(item.id), true);
                xhr.setRequestHeader('Content-Type', 'application/octet-stream');
                xhr.setRequestHeader('X-GC-CSRF', csrf());
                xhr.setRequestHeader('X-GC-OFFSET', String(item.offset));
                xhr.setRequestHeader('X-GC-TOTAL', String(item.size));
                xhr.setRequestHeader('X-GC-META', b64(JSON.stringify({
                    name: item.name,
                    path: item.path,
                    size: item.size
                })));
                xhr.timeout = 600000;
                xhr.upload.addEventListener('progress', function (event) {
                    if (!event.lengthComputable) return;
                    item.loaded = item.offset + event.loaded;
                    if (active === item) render();
                });
                xhr.addEventListener('load', function () {
                    currentXhr = null;
                    var payload = parse(xhr.responseText);
                    if (xhr.status === 409 && payload && typeof payload.offset === 'number') {
                        resolve({ conflict: true, offset: payload.offset });
                        return;
                    }
                    if (xhr.status >= 200 && xhr.status < 300 && payload && payload.ok) {
                        resolve(payload);
                        return;
                    }
                    var error = new Error(payload && payload.error ? payload.error : 'Сервер отклонил часть файла.');
                    error.status = xhr.status;
                    reject(error);
                });
                xhr.addEventListener('error', function () { currentXhr = null; reject(new Error('Сеть недоступна.')); });
                xhr.addEventListener('abort', function () { currentXhr = null; reject(new Error('Загрузка отменена.')); });
                xhr.addEventListener('timeout', function () { currentXhr = null; reject(new Error('Сервер не ответил.')); });
                xhr.send(blob);
            });
        }

        function upload(item) {
            item.state = 'active';
            active = item;
            item.offset = 0;
            item.loaded = 0;
            setState('progress');
            render();

            return status(item).then(function (payload) {
                if (payload && payload.done) {
                    item.offset = item.size;
                    item.loaded = item.size;
                    return payload;
                }
                if (payload && typeof payload.offset === 'number') {
                    item.offset = payload.offset;
                    item.loaded = payload.offset;
                }
                function next() {
                    if (item.offset >= item.size) return Promise.resolve({ done: true });
                    var blob = item.file.slice(item.offset, Math.min(item.size, item.offset + chunk));
                    return send(item, blob).then(function (result) {
                        if (result.conflict) {
                            item.offset = result.offset;
                            item.loaded = result.offset;
                            return next();
                        }
                        item.offset = typeof result.offset === 'number' ? result.offset : item.offset + blob.size;
                        item.loaded = item.offset;
                        if (result.done) return result;
                        return next();
                    });
                }
                return next();
            }).then(function () {
                item.state = 'staged';
                item.loaded = item.size;
                item.stagedId = item.id;
                active = null;
                render();
            }).catch(function (error) {
                item.state = 'error';
                item.error = error.message || 'Ошибка загрузки';
                active = null;
                failed = true;
                setState('error');
                if (noteEl) noteEl.textContent = item.error;
                render();
                throw error;
            });
        }

        function commit() {
            var data = new FormData();
            var ids = queue.filter(function (item) { return item.stagedId; });
            if (ids.length === 0) return Promise.reject(new Error('Нет загруженных файлов.'));
            data.append('action', 'upload_staged');
            data.append('csrf', csrf());
            data.append('ttl', ttlInput ? ttlInput.value : '24');
            data.append('note', noteInput ? noteInput.value : '');
            ids.forEach(function (item) { data.append('staged_upload[]', item.stagedId); });
            setState('progress');
            if (noteEl) noteEl.textContent = 'Создаю ссылки…';
            return fetch('transfer.php', {
                method: 'POST', body: data, credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest' }
            }).then(function (response) {
                return response.json().catch(function () { return null; }).then(function (payload) {
                    if (!response.ok || !payload || !payload.ok) {
                        throw new Error(payload && payload.error ? payload.error : 'Не удалось создать передачу.');
                    }
                    if (payload.redirect) {
                        setState('done');
                        queue.forEach(function (item) { item.state = 'done'; });
                        render();
                        window.location.href = payload.redirect;
                    }
                    return payload;
                });
            }).catch(function (error) {
                failed = true;
                setState('error');
                if (noteEl) noteEl.textContent = error.message;
                render();
                throw error;
            });
        }

        function process() {
            if (processing) return;
            processing = true;
            failed = false;
            setWidgetVisible();
            if (noteEl) noteEl.textContent = 'Загрузка идёт в фоне. Можно свернуть виджет.';
            (function step() {
                var item = queue.find(function (row) { return row.state === 'queued' || row.state === 'staged' && !row.stagedId; });
                if (!item) {
                    return commit().then(function () {
                        processing = false;
                    }).catch(function () {
                        processing = false;
                    });
                }
                upload(item).then(step).catch(function () {
                    processing = false;
                });
            })();
        }

        function enqueue(files) {
            if (!files || !files.length) return;
            Array.prototype.forEach.call(files, function (file) {
                if (file.size <= 0) return;
                if (file.size > maxFile) {
                    if (noteEl) noteEl.textContent = file.name + ' больше 20 ГБ.';
                    return;
                }
                queue.push({
                    id: (window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/-/g, ''),
                    file: file,
                    name: file.name,
                    path: file.webkitRelativePath || file.name,
                    size: file.size,
                    offset: 0,
                    loaded: 0,
                    state: 'queued'
                });
            });
            if (queue.length === 0) return;
            if (titleEl) titleEl.textContent = 'Очередь передачи';
            if (currentEl && !active) currentEl.textContent = 'Подготовка…';
            setState('progress');
            panel(true);
            render();
            process();
        }

        function setWidgetVisible() {
            widget.hidden = false;
            syncOffset();
        }

        input.addEventListener('change', function () {
            enqueue(Array.prototype.slice.call(input.files || []));
            input.value = '';
        });
        form.addEventListener('submit', function (event) {
            if (queue.length > 0 || (input.files && input.files.length > 0)) {
                event.preventDefault();
                enqueue(Array.prototype.slice.call(input.files || []));
                input.value = '';
            }
        });
        if (toggle) toggle.addEventListener('click', function () { panel(!widget.classList.contains('is-open')); });
        if (close) close.addEventListener('click', function () { panel(false); });
        if (clear) clear.addEventListener('click', function () {
            if (currentXhr) currentXhr.abort();
            queue = [];
            active = null;
            processing = false;
            failed = false;
            panel(false);
            widget.hidden = true;
            render();
        });
        if (retry) retry.addEventListener('click', function () {
            if (processing) return;
            queue.forEach(function (item) {
                if (item.state === 'error') { item.state = 'queued'; item.offset = 0; item.loaded = 0; }
            });
            failed = false;
            render();
            process();
        });
        window.addEventListener('resize', syncOffset);
        syncOffset();
    }

    function initDrops() {
        $$('.gc_drop').forEach(function (drop) {
            var form = drop.closest('form');
            var input = drop.querySelector('input[type="file"]');
            var dirInput = form ? form.querySelector('[data-folder-input]') : null;
            var nameEl = drop.querySelector('[data-drop-name]');
            var dirNameEl = form ? form.querySelector('[data-dir-name]') : null;
            var hint = drop.querySelector('[data-drop-hint]');
            if (!input) return;

            function plural(count, forms) {
                var n = Math.abs(count) % 100;
                var n1 = n % 10;
                if (n > 10 && n < 20) return forms[2];
                if (n1 > 1 && n1 < 5) return forms[1];
                if (n1 === 1) return forms[0];
                return forms[2];
            }

            function filesOf(target) {
                return target && target.files ? Array.prototype.slice.call(target.files) : [];
            }

            function pathsOf(target) {
                var files = filesOf(target);
                if (target && target._gcPaths && target._gcPaths.length === files.length) {
                    return target._gcPaths;
                }
                return files.map(function (file) { return file.webkitRelativePath || file.name; });
            }

            function setFiles(target, items) {
                if (!target) return;
                try {
                    var transfer = new DataTransfer();
                    items.forEach(function (item) { transfer.items.add(item.file); });
                    target.files = transfer.files;
                } catch (error) {
                    try {
                        target.files = items.map(function (item) { return item.file; });
                    } catch (ignored) {
                        return;
                    }
                }
                target._gcPaths = items.map(function (item) { return item.path; });
            }

            function readEntries(reader) {
                return new Promise(function (resolve, reject) {
                    var all = [];
                    function next() {
                        reader.readEntries(function (entries) {
                            if (!entries.length) {
                                resolve(all);
                                return;
                            }
                            all = all.concat(Array.prototype.slice.call(entries));
                            next();
                        }, reject);
                    }
                    next();
                });
            }

            function walkEntry(entry, prefix) {
                if (!entry) return Promise.resolve([]);
                if (entry.isFile) {
                    return new Promise(function (resolve, reject) {
                        entry.file(function (file) {
                            resolve([{ file: file, path: prefix + file.name }]);
                        }, reject);
                    });
                }
                if (entry.isDirectory) {
                    return readEntries(entry.createReader()).then(function (entries) {
                        return Promise.all(entries.map(function (child) {
                            return walkEntry(child, prefix + entry.name + '/');
                        }));
                    }).then(function (groups) {
                        return groups.reduce(function (all, group) { return all.concat(group); }, []);
                    });
                }
                return Promise.resolve([]);
            }

            function render() {
                var files = filesOf(input);
                var dirFiles = filesOf(dirInput);
                var all = files.concat(dirFiles);
                var total = 0;
                all.forEach(function (file) { total += file.size; });
                drop.classList.toggle('has-file', all.length > 0);
                if (nameEl) {
                    if (all.length === 0) {
                        nameEl.textContent = '';
                    } else if (all.length === 1) {
                        nameEl.textContent = all[0].name + ' · ' + formatSize(all[0].size);
                    } else {
                        nameEl.textContent = all.length + ' ' + plural(all.length, ['файл', 'файла', 'файлов']) + ' · ' + formatSize(total);
                    }
                }
                if (dirNameEl) {
                    dirNameEl.textContent = dirFiles.length
                        ? 'В папке: ' + dirFiles.length + ' ' + plural(dirFiles.length, ['файл', 'файла', 'файлов'])
                        : '';
                }
                if (hint) hint.textContent = all.length ? 'Нажмите, чтобы выбрать другие файлы' : 'Можно несколько · до 20 ГБ каждый';
            }

            input.addEventListener('change', function () {
                input._gcPaths = filesOf(input).map(function (file) {
                    return file.webkitRelativePath || file.name;
                });
                render();
            });
            if (dirInput) {
                dirInput.addEventListener('change', function () {
                    dirInput._gcPaths = filesOf(dirInput).map(function (file) {
                        return file.webkitRelativePath || file.name;
                    });
                    render();
                });
            }

            ['dragenter', 'dragover'].forEach(function (type) {
                drop.addEventListener(type, function (event) {
                    event.preventDefault();
                    drop.classList.add('is-drag');
                });
            });
            ['dragleave', 'dragend'].forEach(function (type) {
                drop.addEventListener(type, function () { drop.classList.remove('is-drag'); });
            });
            drop.addEventListener('drop', function (event) {
                event.preventDefault();
                drop.classList.remove('is-drag');
                var transfer = event.dataTransfer;
                if (!transfer) return;
                var entries = [];
                if (transfer.items && transfer.items.length) {
                    Array.prototype.forEach.call(transfer.items, function (item) {
                        var entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
                        if (entry) entries.push(entry);
                    });
                }
                if (!entries.length) {
                    var dropped = Array.prototype.slice.call(transfer.files || []);
                    if (dropped.length) {
                        setFiles(input, dropped.map(function (file) {
                            return { file: file, path: file.name };
                        }));
                        render();
                        input.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                    return;
                }
                Promise.all(entries.map(function (entry) { return walkEntry(entry, ''); })).then(function (groups) {
                    var items = groups.reduce(function (all, group) { return all.concat(group); }, []);
                    if (!items.length) return;
                    var hasFolder = items.some(function (item) { return item.path.indexOf('/') !== -1; });
                    var target = hasFolder && dirInput ? dirInput : input;
                    setFiles(target, items);
                    render();
                    target.dispatchEvent(new Event('change', { bubbles: true }));
                });
            });
        });
    }

    /* ---------- file tree ---------- */

    function initTree() {
        $$('.gc_tree_toggle').forEach(function (button) {
            var target = document.getElementById(button.getAttribute('aria-controls'));
            if (!target) return;
            button.addEventListener('click', function () {
                var open = button.getAttribute('aria-expanded') === 'true';
                button.setAttribute('aria-expanded', open ? 'false' : 'true');
                target.hidden = open;
            });
        });
    }

    /* ---------- changelog filter ---------- */

    function initFilters() {
        var chips = $$('[data-filter]');
        var entries = $$('[data-cat]');
        if (!chips.length || !entries.length) return;
        var empty = $('[data-filter-empty]');

        chips.forEach(function (chip) {
            chip.addEventListener('click', function () {
                var filter = chip.getAttribute('data-filter');
                chips.forEach(function (other) {
                    other.classList.toggle('is-active', other === chip);
                    other.setAttribute('aria-pressed', other === chip ? 'true' : 'false');
                });
                var shown = 0;
                entries.forEach(function (entry) {
                    var match = filter === 'all' || entry.getAttribute('data-cat') === filter;
                    entry.hidden = !match;
                    if (match) shown++;
                });
                if (empty) empty.hidden = shown !== 0;
            });
        });
    }

    /* ---------- storage search (client-side) ---------- */

    function initFileSearch() {
        var input = $('[data-file-search]');
        if (!input) return;
        var rows = $$('[data-file-name]');
        var empty = $('[data-file-empty]');
        var serverEmpty = empty && empty.hasAttribute('data-server-empty');

        function apply() {
            var term = input.value.trim().toLowerCase();
            var shown = 0;
            rows.forEach(function (row) {
                var haystack = (row.getAttribute('data-file-name') || '').toLowerCase();
                var match = !term || haystack.indexOf(term) !== -1;
                row.hidden = !match;
                if (match) shown++;
            });
            if (empty) {
                if (serverEmpty) return;
                empty.hidden = shown !== 0;
                var title = empty.querySelector('[data-empty-title]');
                if (title) {
                    title.textContent = term
                        ? 'Ничего не найдено'
                        : (title.getAttribute('data-empty-default') || 'Здесь пока пусто');
                }
            }
        }

        input.addEventListener('input', apply);
    }

    /* ---------- password / dangerous action confirm ---------- */

    function initConfirm() {
        $$('[data-confirm]').forEach(function (form) {
            form.addEventListener('submit', function (event) {
                if (!window.confirm(form.getAttribute('data-confirm'))) {
                    event.preventDefault();
                }
            });
        });
        $$('a[data-confirm]').forEach(function (link) {
            link.addEventListener('click', function (event) {
                if (!window.confirm(link.getAttribute('data-confirm'))) {
                    event.preventDefault();
                }
            });
        });
    }

    /* ---------- expiry countdown ---------- */

    function initCountdowns() {
        var nodes = $$('[data-expires]');
        if (!nodes.length) return;

        function plural(n, one, few, many) {
            var mod10 = n % 10;
            var mod100 = n % 100;
            if (mod10 === 1 && mod100 !== 11) return one;
            if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
            return many;
        }

        function tick() {
            var now = Date.now();
            nodes.forEach(function (node) {
                var target = Date.parse(node.getAttribute('data-expires'));
                if (!target) return;
                var text = node.querySelector('[data-countdown]') || node;
                var diff = target - now;
                if (diff <= 0) {
                    text.textContent = 'истёк';
                    node.classList.add('is-dead');
                    return;
                }
                var minutes = Math.floor(diff / 60000);
                var hours = Math.floor(diff / 3600000);
                var days = Math.floor(diff / 86400000);
                var label;
                if (minutes < 60) {
                    label = minutes + ' ' + plural(minutes, 'минута', 'минуты', 'минут');
                } else if (hours < 24) {
                    label = hours + ' ' + plural(hours, 'час', 'часа', 'часов');
                } else {
                    label = days + ' ' + plural(days, 'день', 'дня', 'дней');
                }
                text.textContent = label;
                node.classList.toggle('is-soon', diff < 3600000);
            });
        }

        tick();
        setInterval(tick, 30000);
    }

    /* ---------- open details panels from toolbar buttons ---------- */

    function initDetailsOpeners() {
        $$('[data-open-details]').forEach(function (button) {
            button.addEventListener('click', function (event) {
                var id = button.getAttribute('data-open-details');
                var panel = id ? document.getElementById(id) : null;
                if (!panel) return;
                event.preventDefault();
                panel.open = true;
                panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
                var field = panel.querySelector('input, select, textarea');
                if (field) {
                    window.setTimeout(function () { field.focus(); }, 180);
                }
            });
        });
    }

    /* ---------- drive grid / list toggle ---------- */

    function initViewToggle() {
        var main = $('.gc_storage_main[data-drive-view]');
        if (!main) return;
        var buttons = $$('[data-view-btn]');
        if (!buttons.length) return;

        function apply(view) {
            if (view !== 'grid' && view !== 'list') return;
            main.setAttribute('data-drive-view', view);
            buttons.forEach(function (button) {
                var active = button.getAttribute('data-view-btn') === view;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            try {
                window.localStorage.setItem('gcDriveView', view);
            } catch (error) {
                /* storage may be unavailable in private contexts */
            }
        }

        buttons.forEach(function (button) {
            button.addEventListener('click', function () {
                apply(button.getAttribute('data-view-btn'));
            });
        });

        var saved = null;
        try {
            saved = window.localStorage.getItem('gcDriveView');
        } catch (error) {
            saved = null;
        }
        if (saved === 'grid' || saved === 'list') apply(saved);
    }

    /* ---------- drag a file onto a folder ---------- */

    function initFileDrag() {
        var form = document.getElementById('gcMoveForm');
        if (!form) return;
        var folders = $$('[data-drop-folder]');
        var files = $$('[data-file-card][draggable="true"]');
        var folderCards = $$('[data-folder-card][draggable="true"]');
        var cards = files.concat(folderCards);
        if (!folders.length || !cards.length) return;

        var dragged = null;
        var idField = form.querySelector('[name="id"]');
        var targetField = form.querySelector('[name="target_folder"]');
        var actionField = form.querySelector('[name="action"]');

        function clear() {
            dragged = null;
            cards.forEach(function (card) { card.classList.remove('is-dragging'); });
            folders.forEach(function (folder) {
                folder.classList.remove('is-drop-ready');
                folder.classList.remove('is-drop-target');
            });
        }

        function start(card, kind, event) {
            if (event.target.closest('button, .gc_iconbtn')) {
                event.preventDefault();
                return;
            }
            var id = card.getAttribute(kind === 'folder' ? 'data-folder-id' : 'data-file-id');
            if (!id) return;
            dragged = { kind: kind, id: id };
            card.classList.add('is-dragging');
            folders.forEach(function (folder) { folder.classList.add('is-drop-ready'); });
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = 'move';
                try {
                    event.dataTransfer.setData('text/plain', kind + ':' + id);
                } catch (error) {
                    /* some browsers restrict the payload */
                }
            }
        }

        files.forEach(function (card) {
            card.addEventListener('dragstart', function (event) { start(card, 'file', event); });
            card.addEventListener('dragend', clear);
        });

        folderCards.forEach(function (card) {
            card.addEventListener('dragstart', function (event) { start(card, 'folder', event); });
            card.addEventListener('dragend', clear);
        });

        folders.forEach(function (folder) {
            folder.addEventListener('dragover', function (event) {
                if (dragged === null) return;
                if (dragged.kind === 'folder' && folder.getAttribute('data-drop-folder') === dragged.id) return;
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
                folder.classList.add('is-drop-target');
            });
            folder.addEventListener('dragleave', function (event) {
                if (event.relatedTarget && folder.contains(event.relatedTarget)) return;
                folder.classList.remove('is-drop-target');
            });
            folder.addEventListener('drop', function (event) {
                if (dragged === null) return;
                var target = folder.getAttribute('data-drop-folder');
                if (dragged.kind === 'folder' && target === dragged.id) return;
                event.preventDefault();
                if (!target || !idField || !targetField || !actionField) return;
                actionField.value = dragged.kind === 'folder' ? 'folder_move' : 'file_move';
                idField.value = dragged.id;
                targetField.value = target;
                clear();
                form.submit();
            });
        });
    }

    /* ---------- tag dialogs for folders and files ---------- */

    function initTagDialogs() {
        var folderDialog = document.getElementById('gcFolderTagsDialog');
        var fileDialog = document.getElementById('gcFileTagsDialog');
        var editDialog = document.getElementById('gcFolderEditDialog');
        var folderRemove = document.getElementById('gcFolderTagRemoveForm');
        var fileRemove = document.getElementById('gcFileTagRemoveForm');

        function tagList(button, attribute) {
            try {
                var parsed = JSON.parse(button.getAttribute(attribute) || '[]');
                return Array.isArray(parsed) ? parsed : [];
            } catch (error) {
                return [];
            }
        }

        function renderTags(container, tags, onRemove) {
            if (!container) return;
            container.innerHTML = '';
            if (!tags.length) {
                var empty = document.createElement('span');
                empty.className = 'gc_muted';
                empty.textContent = 'Тегов пока нет.';
                container.appendChild(empty);
                return;
            }
            tags.forEach(function (tag) {
                var chip = document.createElement('span');
                chip.className = 'gc_tag gc_tag--xs gc_modal_tag';
                var label = document.createElement('span');
                label.textContent = tag.name;
                chip.appendChild(label);
                var remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'gc_modal_tag_x';
                remove.textContent = '×';
                remove.setAttribute('aria-label', 'Убрать тег ' + tag.name);
                remove.addEventListener('click', function () { onRemove(tag.id); });
                chip.appendChild(remove);
                container.appendChild(chip);
            });
        }

        function closeOnBackdrop(dialog) {
            dialog.addEventListener('click', function (event) {
                if (event.target === dialog) dialog.close();
            });
            dialog.querySelectorAll('[data-close-dialog]').forEach(function (button) {
                button.addEventListener('click', function () { dialog.close(); });
            });
        }

        if (folderDialog && folderRemove) {
            closeOnBackdrop(folderDialog);
            $$('[data-folder-tags]').forEach(function (button) {
                button.addEventListener('click', function () {
                    var id = button.getAttribute('data-folder-tags');
                    var name = button.getAttribute('data-folder-name') || 'Папка';
                    var title = folderDialog.querySelector('[data-folder-title]');
                    if (title) title.textContent = 'Теги · ' + name;
                    folderDialog.querySelectorAll('[data-folder-id]').forEach(function (field) {
                        field.value = id;
                    });
                    renderTags(folderDialog.querySelector('[data-folder-current]'), tagList(button, 'data-folder-tag-list'), function (tagId) {
                        folderRemove.querySelector('[name="id"]').value = id;
                        folderRemove.querySelector('[name="tag_id"]').value = tagId;
                        folderRemove.submit();
                    });
                    folderDialog.showModal();
                });
            });
        }

        if (fileDialog && fileRemove) {
            closeOnBackdrop(fileDialog);
            $$('[data-file-tags]').forEach(function (button) {
                button.addEventListener('click', function () {
                    var id = button.getAttribute('data-file-tags');
                    var name = button.getAttribute('data-file-name') || 'Файл';
                    var title = fileDialog.querySelector('[data-file-title]');
                    if (title) title.textContent = 'Теги · ' + name;
                    fileDialog.querySelectorAll('[data-file-id]').forEach(function (field) {
                        field.value = id;
                    });
                    renderTags(fileDialog.querySelector('[data-file-current]'), tagList(button, 'data-file-tag-list'), function (tagId) {
                        fileRemove.querySelector('[name="id"]').value = id;
                        fileRemove.querySelector('[name="tag_id"]').value = tagId;
                        fileRemove.submit();
                    });
                    fileDialog.showModal();
                });
            });
        }

        if (editDialog) {
            closeOnBackdrop(editDialog);
            $$('[data-folder-edit]').forEach(function (button) {
                button.addEventListener('click', function () {
                    var id = button.getAttribute('data-folder-edit');
                    var name = button.getAttribute('data-folder-name') || '';
                    editDialog.querySelectorAll('[data-folder-id]').forEach(function (field) {
                        field.value = id;
                    });
                    var input = editDialog.querySelector('[data-folder-name-input]');
                    if (input) {
                        input.value = name;
                        window.setTimeout(function () { input.focus(); input.select(); }, 30);
                    }
                    editDialog.showModal();
                });
            });
        }
    }

    /* ---------- folder delete choice ---------- */

    function initFolderDeleteDialog() {
        var dialog = document.getElementById('gcFolderDeleteDialog');
        if (!dialog) return;
        var idInput = dialog.querySelector('[data-folder-delete-id]');
        var nameNode = dialog.querySelector('[data-folder-delete-name]');

        function closeDialog() {
            if (dialog.open) dialog.close();
        }

        dialog.addEventListener('click', function (event) {
            if (event.target === dialog) closeDialog();
        });
        dialog.querySelectorAll('[data-close-dialog]').forEach(function (button) {
            button.addEventListener('click', closeDialog);
        });
        $$('[data-folder-delete]').forEach(function (button) {
            button.addEventListener('click', function () {
                if (!idInput) return;
                idInput.value = button.getAttribute('data-folder-delete') || '';
                if (nameNode) nameNode.textContent = button.getAttribute('data-folder-delete-name') || 'Папка';
                dialog.showModal();
            });
        });
    }

    /* ---------- file to temporary transfer ---------- */

    function initFileTransferDialog() {
        var dialog = document.getElementById('gcFileTransferDialog');
        if (!dialog) return;
        var idInput = dialog.querySelector('[data-file-transfer-id]');
        var nameNode = dialog.querySelector('[data-file-transfer-name]');

        function closeDialog() {
            if (dialog.open) dialog.close();
        }

        dialog.addEventListener('click', function (event) {
            if (event.target === dialog) closeDialog();
        });
        dialog.querySelectorAll('[data-close-dialog]').forEach(function (button) {
            button.addEventListener('click', closeDialog);
        });
        $$('[data-file-transfer]').forEach(function (button) {
            button.addEventListener('click', function () {
                if (!idInput) return;
                idInput.value = button.getAttribute('data-file-transfer') || '';
                if (nameNode) nameNode.textContent = button.getAttribute('data-file-name') || 'файл';
                dialog.showModal();
            });
        });
    }

    /* ---------- persistent upload queue ---------- */

    function initUploadManager() {
        var form = $('[data-upload-form]');
        var widget = $('[data-upload-widget]');
        if (!form || !widget || !window.FormData || !window.XMLHttpRequest) return;

        var input = form.querySelector('input[name="files[]"]');
        var dirInput = form.querySelector('[data-folder-input]');
        var csrfInput = form.querySelector('input[name="csrf"]');
        if (!input) return;

        var toggle = widget.querySelector('[data-upload-toggle]');
        var close = widget.querySelector('[data-upload-close]');
        var badge = widget.querySelector('[data-upload-badge]');
        var titleEl = widget.querySelector('[data-upload-title]');
        var currentEl = widget.querySelector('[data-upload-current]');
        var filePercentEl = widget.querySelector('[data-upload-file-percent]');
        var bar = widget.querySelector('[data-upload-widget-bar]');
        var fill = widget.querySelector('[data-upload-widget-fill]');
        var percentEl = widget.querySelector('[data-upload-widget-percent]');
        var sizeEl = widget.querySelector('[data-upload-widget-size]');
        var noteEl = widget.querySelector('[data-upload-widget-note]');
        var list = widget.querySelector('[data-upload-widget-list]');
        var retry = widget.querySelector('[data-upload-retry]');
        var clear = widget.querySelector('[data-upload-clear]');
        var refresh = widget.querySelector('[data-upload-refresh]');
        var logLink = widget.querySelector('[data-upload-log]');

        var DB_NAME = 'gc_upload_queue';
        var DB_VERSION = 2;
        var STORE = 'items';
        var CHUNK = 32 * 1024 * 1024;
        var MAX_FILE = 20 * 1024 * 1024 * 1024;
        var MAX_ATTEMPTS = 3;
        var queue = [];
        var active = null;
        var processing = false;
        var committing = false;
        var db = null;
        var dbFailed = false;
        var currentXhr = null;
        var clearing = false;
        var notice = '';
        var noticeUntil = 0;
        var hideTimer = 0;
        var commitAttempts = 0;
        var uidScope = widget.getAttribute('data-upload-uid') || 'guest';
        var assetVersion = widget.getAttribute('data-upload-version') || '';
        var requestId = window.crypto && window.crypto.randomUUID
            ? window.crypto.randomUUID().replace(/-/g, '')
            : String(Date.now()) + Math.random().toString(16).slice(2);
        var CLEAR_KEY = 'gc_upload_cleared_at_' + uidScope;
        var LOG_KEY = 'gc_upload_log_' + uidScope;
        var logEvents = [];
        var logTimer = 0;
        var legacyPurged = false;

        try {
            var storedLog = window.sessionStorage.getItem(LOG_KEY);
            if (storedLog) {
                var parsedLog = JSON.parse(storedLog);
                if (Array.isArray(parsedLog)) logEvents = parsedLog.slice(-1200);
            }
        } catch (error) { logEvents = []; }

        function flushLog() {
            logTimer = 0;
            try {
                window.sessionStorage.setItem(LOG_KEY, JSON.stringify(logEvents.slice(-1200)));
            } catch (error) { /* sessionStorage is best-effort */ }
        }

        function logUpload(event, data) {
            var entry = { t: new Date().toISOString(), event: event, request_id: requestId };
            if (data && typeof data === 'object') {
                Object.keys(data).forEach(function (key) {
                    var value = data[key];
                    if (value !== undefined && value !== null && value !== '') entry[key] = value;
                });
            }
            logEvents.push(entry);
            if (logEvents.length > 1200) logEvents.splice(0, logEvents.length - 1200);
            if (logTimer) window.clearTimeout(logTimer);
            logTimer = window.setTimeout(flushLog, 250);
            try { console.info('[GC upload]', event, data || ''); } catch (error) { /* console is optional */ }
        }

        function clearMarker() {
            try { return Number(window.localStorage.getItem(CLEAR_KEY)) || 0; } catch (error) { return 0; }
        }

        function setClearMarker(value) {
            try { window.localStorage.setItem(CLEAR_KEY, String(value)); } catch (error) { /* best-effort */ }
        }

        function authStatus(status) {
            return status === 401 || status === 403 || status === 419;
        }

        function downloadLog() {
            flushLog();
            var payload = {
                generated_at: new Date().toISOString(),
                version: assetVersion,
                user_id: uidScope,
                page: window.location.href,
                user_agent: window.navigator.userAgent,
                queue: queue.map(function (item) {
                    return {
                        id: item.id,
                        name: item.name,
                        size: item.size,
                        offset: item.offset || 0,
                        attempts: item.attempts || 0,
                        state: item.state,
                        error: item.error || ''
                    };
                }),
                events: logEvents
            };
            var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            var url = URL.createObjectURL(blob);
            var link = document.createElement('a');
            link.href = url;
            link.download = 'gc-upload-log-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        }

        window.addEventListener('pagehide', flushLog);
        if (logLink) {
            logLink.hidden = false;
            logLink.addEventListener('click', function (event) {
                event.preventDefault();
                downloadLog();
            });
        }
        logUpload('init', { version: assetVersion, user_id: uidScope });

        function uid() {
            if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID().replace(/-/g, '');
            var out = '';
            for (var i = 0; i < 32; i++) out += Math.floor(Math.random() * 16).toString(16);
            return out;
        }

        function csrf() {
            return csrfInput ? csrfInput.value : '';
        }

        function syncCraft(payload) {
            if (!payload || typeof payload !== 'object') return null;
            return payload;
        }

        function parseJson(text) {
            try { return JSON.parse(text); } catch (error) { return null; }
        }

        function blobToBase64(text) {
            var bytes = new TextEncoder().encode(text);
            var binary = '';
            for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            return btoa(binary);
        }

        function openDb() {
            return new Promise(function (resolve, reject) {
                if (!window.indexedDB) { reject(new Error('IndexedDB недоступен')); return; }
                var request = window.indexedDB.open(DB_NAME, DB_VERSION);
                request.onupgradeneeded = function () {
                    // v1 stored the File blobs themselves. A 19 GB queue filled
                    // IndexedDB and blocked the first request, so v2 keeps only
                    // metadata. Deleting the old store also frees that space.
                    if (request.result.objectStoreNames.contains(STORE)) {
                        request.result.deleteObjectStore(STORE);
                        legacyPurged = true;
                    }
                    request.result.createObjectStore(STORE, { keyPath: 'id' });
                };
                request.onsuccess = function () {
                    var database = request.result;
                    database.onversionchange = function () { database.close(); };
                    resolve(database);
                };
                request.onblocked = function () {
                    logUpload('db_blocked', { message: 'IndexedDB upgrade blocked by another tab' });
                    reject(new Error('IndexedDB занят другой вкладкой. Закройте старые вкладки сайта.'));
                };
                request.onerror = function () { reject(request.error || new Error('IndexedDB недоступен')); };
            });
        }

        function dbAll() {
            if (!db) return Promise.resolve([]);
            return new Promise(function (resolve) {
                var tx = db.transaction(STORE, 'readonly');
                var request = tx.objectStore(STORE).getAll();
                request.onsuccess = function () { resolve(request.result || []); };
                request.onerror = function () { resolve([]); };
            });
        }

        function queueRecord(item) {
            var copy = {};
            Object.keys(item).forEach(function (key) {
                if (key !== 'file') copy[key] = item[key];
            });
            return copy;
        }

        function dbPut(item) {
            if (!db) return Promise.resolve();
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(STORE, 'readwrite');
                    tx.objectStore(STORE).put(queueRecord(item));
                    tx.oncomplete = function () { resolve(); };
                    tx.onerror = function () { resolve(); };
                } catch (error) {
                    resolve();
                }
            });
        }

        function dbDelete(id) {
            if (!db) return Promise.resolve();
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(STORE, 'readwrite');
                    tx.objectStore(STORE).delete(id);
                    tx.oncomplete = function () { resolve(); };
                    tx.onerror = function () { resolve(); };
                } catch (error) {
                    resolve();
                }
            });
        }

        function dbEmpty() {
            if (!db) return Promise.resolve();
            return new Promise(function (resolve) {
                try {
                    var tx = db.transaction(STORE, 'readwrite');
                    tx.objectStore(STORE).clear();
                    tx.oncomplete = function () { resolve(); };
                    tx.onerror = function () { resolve(); };
                } catch (error) {
                    resolve();
                }
            });
        }

        function setPanel(open) {
            widget.classList.toggle('is-open', open);
            if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        }

        function setState(state) {
            widget.classList.remove('is-idle', 'is-error', 'is-done');
            if (state) widget.classList.add('is-' + state);
        }

        function itemsPending() {
            return queue.filter(function (item) {
                return item.state !== 'done' && item.state !== 'staged';
            });
        }

        function totalBytes() {
            return queue.reduce(function (sum, item) { return sum + (item.size || 0); }, 0);
        }

        function uploadedBytes() {
            return queue.reduce(function (sum, item) {
                if (item.state === 'done') return sum + item.size;
                return sum + Math.min(item.offset || 0, item.size || 0);
            }, 0);
        }

        function render() {
            var pending = itemsPending();
            var total = totalBytes();
            var loaded = uploadedBytes();
            var percent = total ? Math.min(100, Math.round(loaded / total * 100)) : 0;

            if (badge) {
                badge.textContent = String(pending.length);
                badge.hidden = pending.length === 0;
            }
            if (!queue.length) {
                if (!notice || noticeUntil <= Date.now()) {
                    widget.hidden = true;
                    return;
                }
                widget.hidden = false;
                var finished = widget.classList.contains('is-done');
                if (titleEl) titleEl.textContent = finished ? 'Готово' : 'Очередь очищена';
                if (currentEl) currentEl.textContent = finished ? 'Все файлы загружены' : '';
                if (filePercentEl) filePercentEl.textContent = finished ? '100%' : '0%';
                if (fill) fill.style.width = finished ? '100%' : '0%';
                if (bar) bar.setAttribute('aria-valuenow', finished ? '100' : '0');
                if (percentEl) percentEl.textContent = finished ? '100%' : '0%';
                if (sizeEl) sizeEl.textContent = '';
                if (noteEl) noteEl.textContent = notice;
                if (retry) retry.hidden = true;
                if (clear) clear.hidden = true;
                if (refresh) refresh.hidden = !finished;
                if (list) list.innerHTML = '';
                return;
            }
            widget.hidden = false;

            if (titleEl) {
                titleEl.textContent = pending.length
                    ? 'Осталось ' + pending.length
                    : 'Готово';
            }
            var needsFiles = queue.some(function (item) { return item.state === 'needs_file'; });
            if (currentEl) {
                currentEl.textContent = active
                    ? active.name
                    : (needsFiles ? 'Нужно выбрать файлы заново' : (pending.length ? 'Подготовка…' : 'Все файлы загружены'));
            }
            if (filePercentEl) {
                var filePercent = active && active.size
                    ? Math.min(100, Math.round((active.offset || 0) / active.size * 100))
                    : (pending.length ? 0 : 100);
                filePercentEl.textContent = filePercent + '%';
            }
            if (fill) fill.style.width = percent + '%';
            if (bar) bar.setAttribute('aria-valuenow', String(percent));
            if (percentEl) percentEl.textContent = percent + '%';
            if (sizeEl) sizeEl.textContent = formatSize(loaded) + ' из ' + formatSize(total);

            if (noteEl) {
                if (notice) {
                    noteEl.textContent = notice;
                } else if (widget.classList.contains('is-error')) {
                    noteEl.textContent = 'Загрузка остановилась. Можно повторить с места остановки.';
                } else if (!pending.length) {
                    noteEl.textContent = 'Файлы сохранены в хранилище.';
                } else if (needsFiles) {
                    noteEl.textContent = 'Браузер не хранит сами файлы. Выберите их заново, чтобы продолжить с сохранённого места.';
                } else {
                    noteEl.textContent = 'Можно свернуть: загрузка продолжится в фоне.';
                }
            }

            if (retry) retry.hidden = !widget.classList.contains('is-error');
            if (clear) clear.hidden = queue.length === 0;
            if (refresh) refresh.hidden = !widget.classList.contains('is-done');
            if (list) {
                list.innerHTML = '';
                queue.slice(-6).forEach(function (item) {
                    var li = document.createElement('li');
                    if (item.state === 'done' || item.state === 'staged') li.className = 'is-ok';
                    if (item.state === 'error') li.className = 'is-error';
                    var name = document.createElement('span');
                    name.className = 'gc_upload_item_name';
                    name.textContent = item.name;
                    var state = document.createElement('span');
                    state.className = 'gc_upload_item_state';
                    state.textContent = item.state === 'done' || item.state === 'staged'
                        ? 'готово'
                        : (item.state === 'error'
                            ? 'ошибка'
                            : (item.state === 'needs_file'
                                ? 'выбрать заново'
                                : (item.state === 'uploading' ? 'идёт' : 'в очереди')));
                    li.appendChild(name);
                    li.appendChild(state);
                    list.appendChild(li);
                });
            }
        }

        function save(item) {
            if (!item) return Promise.resolve();
            return dbPut(item);
        }

        function deleteRemote(item) {
            if (!item || !item.id) return Promise.resolve();
            return fetch('upload_chunk.php?id=' + encodeURIComponent(item.id), {
                method: 'DELETE',
                credentials: 'same-origin',
                keepalive: true,
                headers: { 'X-GC-CSRF': csrf() }
            }).then(function (response) {
                return response.json().catch(function () { return null; });
            }).catch(function () { return null; });
        }

        function scheduleNoticeHide() {
            if (hideTimer) window.clearTimeout(hideTimer);
            hideTimer = window.setTimeout(function () {
                if (queue.length) {
                    notice = '';
                    noticeUntil = 0;
                    render();
                    return;
                }
                notice = '';
                noticeUntil = 0;
                widget.hidden = true;
            }, 4500);
        }

        function clearTransfer(message) {
            if (clearing) return;
            if (!queue.length) {
                widget.hidden = true;
                return;
            }
            clearing = true;
            var clearedAt = Date.now();
            setClearMarker(clearedAt);
            logUpload('clear_start', { files: queue.length, message: message || '' });
            if (hideTimer) {
                window.clearTimeout(hideTimer);
                hideTimer = 0;
            }
            notice = message || '';
            noticeUntil = notice ? Date.now() + 4500 : 0;
            var items = queue.slice();
            queue = [];
            active = null;
            processing = false;
            committing = false;
            commitAttempts = 0;
            if (currentXhr) {
                try { currentXhr.abort(); } catch (error) { /* already finished */ }
                currentXhr = null;
            }
            // The marker above is synchronous, so even an immediate reload
            // cannot restore these rows while IndexedDB is still clearing.
            var cleanup = dbEmpty();
            items.forEach(function (item) {
                dbDelete(item.id);
                deleteRemote(item);
                window.setTimeout(function () { deleteRemote(item); }, 700);
            });
            setPanel(false);
            if (notice) {
                setState('done');
                render();
                scheduleNoticeHide();
            } else {
                setState('idle');
                widget.hidden = true;
                render();
            }
            cleanup.then(function () {
                clearing = false;
                logUpload('clear_done', { files: items.length, marker: clearedAt });
                flushLog();
            });
        }

        function scheduleAutoRetry(item) {
            logUpload('retry_scheduled', { id: item.id, name: item.name, attempt: item.attempts || 0 });
            window.setTimeout(function () {
                if (clearing || item.state !== 'error' || queue.indexOf(item) < 0) return;
                if ((item.attempts || 0) >= MAX_ATTEMPTS) return;
                item.state = 'queued';
                item.error = '';
                save(item);
                notice = '';
                noticeUntil = 0;
                setState('uploading');
                render();
                runQueue();
            }, 3000);
        }

        function failItem(item, message, status) {
            if (clearing || !queue.length) return;
            item.state = 'error';
            item.error = message || 'Не удалось загрузить файл.';
            logUpload('item_fail', {
                id: item.id,
                name: item.name,
                status: status || 0,
                attempt: item.attempts || 0,
                offset: item.offset || 0,
                message: item.error
            });
            if (authStatus(status)) {
                item.error += ' Сессия истекла: обновите страницу, очередь сохранится.';
                save(item);
                active = null;
                setState('error');
                render();
                if (noteEl) noteEl.textContent = item.error;
                return;
            }
            if ((item.attempts || 0) >= MAX_ATTEMPTS) {
                item.error += ' Файл остался в очереди — нажмите «Повторить», чтобы продолжить с этого места.';
                save(item);
                active = null;
                setState('error');
                render();
                if (noteEl) noteEl.textContent = item.error;
                return;
            }
            item.error += ' Попытка ' + item.attempts + ' из ' + MAX_ATTEMPTS + '. Повторю автоматически.';
            save(item);
            active = null;
            setState('error');
            render();
            if (noteEl) noteEl.textContent = item.error;
            scheduleAutoRetry(item);
        }

        function getStatus(item) {
            return fetch('upload_chunk.php?id=' + encodeURIComponent(item.id), {
                method: 'GET',
                credentials: 'same-origin',
                headers: { 'X-GC-CSRF': csrf(), 'X-GC-Request-ID': requestId }
            }).then(function (response) {
                return response.json().catch(function () { return null; }).then(function (payload) {
                    logUpload('status_response', {
                        id: item.id,
                        name: item.name,
                        status: response.status,
                        offset: payload && typeof payload.offset === 'number' ? payload.offset : null,
                        done: !!(payload && payload.done)
                    });
                    if (response.status === 404) return null;
                    if (!response.ok) {
                        var error = new Error(payload && payload.error ? payload.error : 'Сервер не отдал состояние загрузки (HTTP ' + response.status + ').');
                        error.status = response.status;
                        throw error;
                    }
                    return payload;
                });
            });
        }

        function sendChunk(item, blob) {
            return new Promise(function (resolve, reject) {
                var xhr = new XMLHttpRequest();
                var startedAt = Date.now();
                currentXhr = xhr;
                var finish = function () {
                    if (currentXhr === xhr) currentXhr = null;
                };
                xhr.open('POST', 'upload_chunk.php?id=' + encodeURIComponent(item.id), true);
                xhr.setRequestHeader('Content-Type', 'application/octet-stream');
                xhr.setRequestHeader('X-GC-CSRF', csrf());
                xhr.setRequestHeader('X-GC-Request-ID', requestId);
                xhr.setRequestHeader('X-GC-OFFSET', String(item.offset));
                xhr.setRequestHeader('X-GC-TOTAL', String(item.size));
                xhr.timeout = 600000;
                xhr.setRequestHeader('X-GC-META', blobToBase64(JSON.stringify({
                    name: item.name,
                    path: item.path,
                    size: item.size
                })));
                logUpload('chunk_send', {
                    id: item.id,
                    name: item.name,
                    attempt: item.attempts || 0,
                    offset: item.offset || 0,
                    bytes: blob.size,
                    total: item.size
                });

                xhr.upload.addEventListener('progress', function (event) {
                    if (!event.lengthComputable) return;
                    item.loaded = (item.offset || 0) + event.loaded;
                    if (active === item) {
                        if (filePercentEl) {
                            filePercentEl.textContent = Math.min(100, Math.round(item.loaded / item.size * 100)) + '%';
                        }
                        var total = totalBytes();
                        var loaded = uploadedBytes() - (item.offset || 0) + item.loaded;
                        var percent = total ? Math.min(100, Math.round(loaded / total * 100)) : 0;
                        if (fill) fill.style.width = percent + '%';
                        if (bar) bar.setAttribute('aria-valuenow', String(percent));
                        if (percentEl) percentEl.textContent = percent + '%';
                        if (sizeEl) sizeEl.textContent = formatSize(loaded) + ' из ' + formatSize(total);
                    }
                });

                xhr.addEventListener('load', function () {
                    finish();
                    var payload = parseJson(xhr.responseText);
                    logUpload('chunk_response', {
                        id: item.id,
                        name: item.name,
                        status: xhr.status,
                        duration_ms: Date.now() - startedAt,
                        offset: payload && typeof payload.offset === 'number' ? payload.offset : null,
                        done: !!(payload && payload.done),
                        error: payload && payload.error ? payload.error : ''
                    });
                    if (xhr.status === 409 && payload && typeof payload.offset === 'number') {
                        resolve({ conflict: true, offset: payload.offset });
                        return;
                    }
                    if (xhr.status >= 200 && xhr.status < 300 && payload && payload.ok) {
                        resolve(payload);
                        return;
                    }
                    var error = new Error(payload && payload.error ? payload.error : 'Сервер отклонил часть файла (HTTP ' + xhr.status + ').');
                    error.status = xhr.status;
                    reject(error);
                });
                xhr.addEventListener('error', function () {
                    finish();
                    logUpload('chunk_network_error', { id: item.id, name: item.name, duration_ms: Date.now() - startedAt });
                    reject(new Error('Сеть недоступна. Загрузка продолжится после повтора.'));
                });
                xhr.addEventListener('abort', function () {
                    finish();
                    logUpload('chunk_abort', { id: item.id, name: item.name, duration_ms: Date.now() - startedAt });
                    reject(new Error('Загрузка отменена.'));
                });
                xhr.addEventListener('timeout', function () {
                    finish();
                    logUpload('chunk_timeout', { id: item.id, name: item.name, duration_ms: Date.now() - startedAt });
                    reject(new Error('Сервер не ответил за 10 минут. Повторю автоматически.'));
                });
                xhr.send(blob);
            });
        }

        function uploadItem(item) {
            if (clearing) return Promise.resolve();
            if (!item.file) {
                item.state = 'needs_file';
                item.error = 'Выберите файл заново.';
                save(item);
                render();
                return Promise.resolve();
            }
            item.attempts = (item.attempts || 0) + 1;
            item.state = 'uploading';
            item.error = '';
            notice = '';
            noticeUntil = 0;
            active = item;
            logUpload('item_start', {
                id: item.id,
                name: item.name,
                size: item.size,
                attempt: item.attempts,
                offset: item.offset || 0
            });
            setState('uploading');
            render();
            return save(item).then(function () {
                return getStatus(item);
            }).then(function (status) {
                if (clearing || queue.indexOf(item) < 0) {
                    throw new Error('Загрузка отменена.');
                }
                if (status && status.ok && status.done) {
                    item.state = 'staged';
                    item.stagedId = status.staged;
                    item.offset = item.size;
                    return save(item);
                }
                if (status && status.ok && typeof status.offset === 'number') {
                    item.offset = Math.max(item.offset || 0, status.offset);
                }
                return pump(item);
            }).catch(function (error) {
                var message = error && error.message ? error.message : 'Не удалось загрузить файл.';
                logUpload('item_error', {
                    id: item.id,
                    name: item.name,
                    status: error && error.status ? error.status : 0,
                    attempt: item.attempts || 0,
                    message: message
                });
                failItem(item, message, error && error.status ? error.status : 0);
            });
        }

        function pump(item) {
            if (clearing || queue.indexOf(item) < 0) {
                return Promise.reject(new Error('Загрузка отменена.'));
            }
            if (item.offset >= item.size) {
                return getStatus(item).then(function (status) {
                    if (clearing || queue.indexOf(item) < 0) {
                        throw new Error('Загрузка отменена.');
                    }
                    if (status && status.ok && status.done) {
                        item.state = 'staged';
                        item.stagedId = status.staged;
                        item.offset = item.size;
                        save(item);
                        return;
                    }
                    throw new Error('Файл передан, но сервер не подтвердил его. Повторите загрузку.');
                });
            }
            var end = Math.min(item.size, item.offset + CHUNK);
            var blob = item.file.slice(item.offset, end);
            return sendChunk(item, blob).then(function (payload) {
                if (clearing || queue.indexOf(item) < 0) {
                    throw new Error('Загрузка отменена.');
                }
                if (payload.conflict) {
                    item.offset = payload.offset;
                    save(item);
                    return pump(item);
                }
                if (payload.done) {
                    item.state = 'staged';
                    item.stagedId = payload.staged;
                    item.offset = item.size;
                    save(item);
                    return;
                }
                item.offset = typeof payload.offset === 'number' ? payload.offset : end;
                item.loaded = item.offset;
                save(item);
                return pump(item);
            });
        }

        function commitQueue() {
            if (committing) return;
            var staged = queue.filter(function (item) { return item.state === 'staged' && item.stagedId; });
            if (!staged.length) return;
            committing = true;
            var data = new FormData(form);
            staged.forEach(function (item) { data.append('staged_upload[]', item.stagedId); });
            data.append('ajax', '1');
            logUpload('commit_start', { files: staged.length, bytes: staged.reduce(function (sum, item) { return sum + (item.size || 0); }, 0) });

            fetch(form.getAttribute('action') || window.location.href, {
                method: 'POST',
                body: data,
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'XMLHttpRequest', 'X-GC-Request-ID': requestId }
            }).then(function (response) {
                return response.json().catch(function () { return null; }).then(function (payload) {
                    if (!response.ok || !payload || !payload.ok) {
                        var error = new Error(payload && payload.errors && payload.errors.length
                            ? payload.errors[0]
                            : 'Не удалось сохранить файлы в хранилище (HTTP ' + response.status + ').');
                        error.status = response.status;
                        throw error;
                    }
                    return payload;
                });
            }).then(function (payload) {
                return Promise.all(staged.map(function (item) { return dbDelete(item.id); })).then(function () {
                    logUpload('commit_ok', { files: staged.length, uploaded: payload.uploaded || 0 });
                    queue = queue.filter(function (item) { return staged.indexOf(item) < 0; });
                    committing = false;
                    commitAttempts = 0;
                    if (queue.length) {
                        // Never reload the page while part of the batch is still
                        // waiting: after a reload the browser cannot re-read the
                        // selected files, and the user would be asked to pick
                        // hundreds of files again.
                        setState('uploading');
                        render();
                        runQueue();
                        return;
                    }
                    setState('done');
                    notice = 'Все файлы сохранены в хранилище.';
                    noticeUntil = Date.now() + 8000;
                    render();
                    scheduleNoticeHide();
                });
            }).catch(function (error) {
                committing = false;
                logUpload('commit_error', {
                    status: error && error.status ? error.status : 0,
                    message: error && error.message ? error.message : '',
                    attempt: commitAttempts + 1
                });
                if (authStatus(error && error.status)) {
                    setState('error');
                    if (retry) retry.hidden = false;
                    render();
                    if (noteEl) noteEl.textContent = 'Сессия истекла: файлы остались в очереди. Обновите страницу и повторите.';
                    return;
                }
                commitAttempts++;
                staged.forEach(function (item) {
                    item.state = 'staged';
                });
                setState('error');
                if (retry) retry.hidden = false;
                if (clear) clear.hidden = false;
                render();
                if (noteEl) {
                    noteEl.textContent = (error.message || 'Файлы переданы, но не сохранены. Повторите.')
                        + (commitAttempts >= MAX_ATTEMPTS
                            ? ' Файлы остались в очереди — нажмите «Повторить».'
                            : ' Попытка ' + commitAttempts + ' из ' + MAX_ATTEMPTS + '.');
                }
            });
        }

        function runQueue() {
            if (processing || committing) return;
            processing = true;
            var next = function () {
                var item = null;
                for (var i = 0; i < queue.length; i++) {
                    if (queue[i].state === 'queued' && queue[i].file) { item = queue[i]; break; }
                }
                if (!item) {
                    processing = false;
                    active = null;
                    var staged = queue.filter(function (entry) { return entry.state === 'staged'; });
                    if (staged.length && staged.length === queue.length) {
                        commitQueue();
                    } else {
                        render();
                    }
                    return;
                }
                uploadItem(item).then(function () {
                    // A single bad file must not stop the other 379: keep
                    // draining the queue and leave the failed item for retry.
                    next();
                });
            };
            next();
        }

        function enqueue(files) {
            var now = Date.now();
            var added = 0;
            var reattached = 0;
            notice = '';
            noticeUntil = 0;
            if (hideTimer) {
                window.clearTimeout(hideTimer);
                hideTimer = 0;
            }
            files.forEach(function (entry) {
                var file = entry.file;
                if (!file) return;
                if (file.size > MAX_FILE) {
                    window.alert('Файл «' + file.name + '» больше 20 ГБ.');
                    return;
                }
                var path = entry.path || file.webkitRelativePath || file.name;
                var existing = null;
                for (var i = 0; i < queue.length; i++) {
                    var candidate = queue[i];
                    if (candidate.state === 'needs_file'
                        && candidate.name === file.name
                        && candidate.size === file.size
                        && (candidate.path || candidate.name) === path) {
                        existing = candidate;
                        break;
                    }
                }
                if (existing) {
                    existing.file = file;
                    existing.state = 'queued';
                    existing.error = '';
                    existing.attempts = 0;
                    existing.loaded = existing.offset || 0;
                    save(existing);
                    reattached++;
                    return;
                }
                queue.push({
                    id: uid(),
                    name: file.name,
                    path: path,
                    size: file.size,
                    offset: 0,
                    loaded: 0,
                    attempts: 0,
                    state: 'queued',
                    error: '',
                    stagedId: '',
                    createdAt: now + added,
                    file: file
                });
                added++;
            });
            if (!added && !reattached) return;
            queue.filter(function (item) { return item.state === 'queued'; }).forEach(function (item) { save(item); });
            logUpload('queue_add', {
                added: added,
                reattached: reattached,
                queued: queue.length,
                bytes: queue.reduce(function (sum, item) { return sum + (item.size || 0); }, 0)
            });
            widget.hidden = false;
            setState('uploading');
            render();
            runQueue();
        }

        function collectFiles() {
            var entries = [];
            var sources = [
                { input: input, field: 'paths' },
                { input: dirInput, field: 'dir_paths' }
            ];
            sources.forEach(function (source) {
                if (!source.input || !source.input.files) return;
                var files = Array.prototype.slice.call(source.input.files);
                var paths = source.input._gcPaths && source.input._gcPaths.length === files.length
                    ? source.input._gcPaths
                    : files.map(function (file) { return file.webkitRelativePath || file.name; });
                files.forEach(function (file, index) {
                    entries.push({ file: file, path: paths[index] || file.name });
                });
            });
            return entries;
        }

        form.addEventListener('submit', function (event) {
            var entries = collectFiles();
            if (!entries.length) return;
            event.preventDefault();
            if (!csrf()) {
                window.alert('Сессия устарела. Обновите страницу.');
                return;
            }
            input.value = '';
            if (dirInput) dirInput.value = '';
            input._gcPaths = [];
            if (dirInput) dirInput._gcPaths = [];
            enqueue(entries);
        });

        if (toggle) {
            toggle.addEventListener('click', function () {
                setPanel(!widget.classList.contains('is-open'));
            });
        }
        if (close) close.addEventListener('click', function () { setPanel(false); });
        if (clear) {
            clear.addEventListener('click', function () {
                if (!queue.length) return;
                if (!window.confirm('Очистить очередь? Незавершённые файлы будут удалены, временные части — с сервера.')) return;
                clearTransfer('');
            });
        }
        if (retry) {
            retry.addEventListener('click', function () {
                queue.forEach(function (item) {
                    if (item.state === 'error') {
                        item.state = 'queued';
                        item.error = '';
                        save(item);
                    }
                });
                if (noteEl) noteEl.textContent = 'Продолжаем с места остановки…';
                setState('uploading');
                render();
                runQueue();
            });
        }
        if (refresh) {
            refresh.addEventListener('click', function (event) {
                event.preventDefault();
                if (queue.length) {
                    if (noteEl) noteEl.textContent = 'Загрузка ещё идёт. Дождитесь окончания.';
                    return;
                }
                window.location.reload();
            });
        }

        window.addEventListener('beforeunload', function (event) {
            var unfinished = queue.some(function (item) {
                return item.state === 'queued' || item.state === 'uploading' || item.state === 'staged';
            });
            if (!unfinished) return;
            event.preventDefault();
            event.returnValue = '';
        });

        window.addEventListener('pagehide', function () {
            if (!queue.length) return;
            logUpload('pagehide', {
                queue: queue.length,
                pending: itemsPending().length,
                staged: queue.filter(function (item) { return item.state === 'staged'; }).length
            });
            flushLog();
        });

        openDb().then(function (database) {
            db = database;
            return dbAll();
        }).catch(function () {
            dbFailed = true;
            return [];
        }).then(function (items) {
            var clearedAt = clearMarker();
            var dropped = [];
            queue = (items || []).filter(function (item) {
                if (!item || !item.id) return false;
                if (clearedAt > 0 && (Number(item.createdAt) || 0) < clearedAt) {
                    dropped.push(item);
                    return false;
                }
                return true;
            }).map(function (item) {
                // v2 stores metadata only. The File cannot survive a reload,
                // so keep the server offset and wait for the same file again.
                item.file = null;
                if (item.state !== 'staged') {
                    item.state = 'needs_file';
                    item.error = 'Выберите файл заново.';
                }
                item.attempts = Math.max(0, Math.min(MAX_ATTEMPTS - 1, Number(item.attempts) || 0));
                return item;
            });
            dropped.forEach(function (item) { dbDelete(item.id); });
            if (legacyPurged) {
                notice = 'Очередь сброшена после обновления: браузер больше не хранит копии файлов. Выберите их заново.';
                noticeUntil = Date.now() + 4500;
            }
            logUpload('restore', {
                found: (items || []).length,
                kept: queue.length,
                dropped: dropped.length,
                clear_marker: clearedAt,
                legacy_purged: legacyPurged,
                needs_file: queue.filter(function (item) { return item.state === 'needs_file'; }).length
            });
            if (!queue.length) {
                if (notice) {
                    widget.hidden = false;
                    setState('done');
                    render();
                    scheduleNoticeHide();
                }
                return;
            }
            widget.hidden = false;
            setState(queue.every(function (item) { return item.state === 'staged'; }) ? 'idle' : 'uploading');
            render();
            if (queue.every(function (item) { return item.state === 'staged'; })) {
                commitQueue();
            }
        }).catch(function (error) {
            logUpload('restore_error', { message: error && error.message ? error.message : String(error) });
        });
    }

    /* ---------- read-only file preview ---------- */

    function initPreviewDialog() {
        var dialog = document.getElementById('gcPreviewDialog');
        if (!dialog) return;
        var body = dialog.querySelector('[data-preview-body]');
        var title = dialog.querySelector('[data-preview-title]');
        var note = dialog.querySelector('[data-preview-note]');
        var download = dialog.querySelector('[data-preview-download]');
        var close = dialog.querySelector('[data-preview-close]');
        var controller = null;

        function cleanup() {
            if (controller) {
                controller.abort();
                controller = null;
            }
            if (body) {
                $$('video', body).forEach(function (video) {
                    video.pause();
                    video.removeAttribute('src');
                    video.load();
                });
                body.innerHTML = '';
            }
        }

        function finish() {
            cleanup();
        }

        function closeDialog() {
            if (dialog.open) dialog.close();
        }

        function showMessage(text) {
            if (!body) return;
            body.innerHTML = '';
            var message = document.createElement('p');
            message.className = 'gc_muted';
            message.textContent = text;
            body.appendChild(message);
        }

        function openPreview(button) {
            var id = button.getAttribute('data-file-preview');
            var kind = button.getAttribute('data-preview-kind') || '';
            var name = button.getAttribute('data-file-name') || 'Файл';
            if (!id || !body) return;

            cleanup();
            if (title) title.textContent = name;
            if (note) note.textContent = '';
            if (download) download.setAttribute('href', button.getAttribute('data-preview-download') || ('download.php?id=' + id));
            var url = 'preview.php?id=' + encodeURIComponent(id);

            if (kind === 'image') {
                var image = document.createElement('img');
                image.className = 'gc_preview_image';
                image.alt = name;
                image.src = url;
                body.appendChild(image);
                if (note) note.textContent = 'Только просмотр';
            } else if (kind === 'video') {
                var video = document.createElement('video');
                video.className = 'gc_preview_video';
                video.controls = true;
                video.playsInline = true;
                video.preload = 'metadata';
                video.src = url;
                body.appendChild(video);
                if (note) note.textContent = 'Только просмотр';
            } else if (kind === 'text') {
                showMessage('Загрузка…');
                controller = new AbortController();
                fetch(url, { credentials: 'same-origin', signal: controller.signal })
                    .then(function (response) {
                        if (!response.ok) throw new Error('Не удалось открыть файл');
                        var truncated = response.headers.get('X-GC-Preview-Truncated') === '1';
                        return response.text().then(function (text) {
                            return { text: text, truncated: truncated };
                        });
                    })
                    .then(function (result) {
                        if (!body) return;
                        body.innerHTML = '';
                        var pre = document.createElement('pre');
                        pre.className = 'gc_preview_text';
                        pre.textContent = result.text;
                        body.appendChild(pre);
                        if (note) note.textContent = result.truncated ? 'Показаны первые 2 МБ' : 'Только просмотр';
                    })
                    .catch(function (error) {
                        if (error && error.name === 'AbortError') return;
                        showMessage('Не удалось открыть файл для просмотра.');
                    });
            } else {
                showMessage('Этот формат нельзя открыть для просмотра.');
            }

            dialog.showModal();
        }

        dialog.addEventListener('click', function (event) {
            if (event.target === dialog) closeDialog();
        });
        dialog.addEventListener('close', finish);
        if (close) close.addEventListener('click', closeDialog);
        $$('[data-file-preview]').forEach(function (button) {
            button.addEventListener('click', function () { openPreview(button); });
        });
    }

    /* ---------- boot ---------- */

    function initTreeScroll() {
        var scroller = document.querySelector('.gc_tree_scroll');
        var nav = document.querySelector('.gc_tree_nav');
        if (!scroller || !nav) return;
        var buttons = nav.querySelectorAll('[data-tree-nav]');

        function sync() {
            var overflow = scroller.scrollWidth > scroller.clientWidth + 1;
            nav.hidden = !overflow;
            if (!overflow) return;
            var max = scroller.scrollWidth - scroller.clientWidth;
            buttons[0].disabled = scroller.scrollLeft <= 1;
            buttons[1].disabled = scroller.scrollLeft >= max - 1;
        }

        buttons.forEach(function (button) {
            button.addEventListener('click', function () {
                var direction = Number(button.getAttribute('data-tree-nav')) || 1;
                scroller.scrollBy({ left: direction * 160, behavior: 'smooth' });
            });
        });
        scroller.addEventListener('scroll', sync, { passive: true });
        scroller.addEventListener('click', function () { setTimeout(sync, 0); });
        window.addEventListener('resize', sync);
        sync();
    }

    function boot() {
        initCurtain();
        initCopy();
        initPasswordToggle();
        initDrops();
        initTree();
        initTreeScroll();
        initFilters();
        initFileSearch();
        initConfirm();
        initCountdowns();
        initDetailsOpeners();
        initViewToggle();
        initFileDrag();
        initTagDialogs();
        initFolderDeleteDialog();
        initFileTransferDialog();
        initPreviewDialog();
        initUploadManager();
        initTransferUploader();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
