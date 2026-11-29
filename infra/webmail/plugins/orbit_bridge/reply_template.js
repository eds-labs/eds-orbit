// Only loaded on an authorized compose page. The preview captures exactly one
// addressee from this composer. Never resolve names through another mailbox.
rcmail.addEventListener('init', function () {
    var template = rcmail.env.orbit_reply_template;
    var body = document.querySelector('#composebody');
    var to = document.querySelector('[name="_to"]');
    var subject = document.querySelector('[name="_subject"]');
    if (!template || !body || !to || !subject) return;
    var de = (document.documentElement.lang || '').startsWith('de');
    var panel = document.createElement('details');
    var heading = document.createElement('summary');
    heading.textContent = de ? 'Antwortvorlage' : 'Reply template';
    var language = document.createElement('select');
    language.setAttribute('aria-label', de ? 'Sprache' : 'Language');
    language.add(new Option('Deutsch', 'de'));
    language.add(new Option('English', 'en'));
    language.value = de ? 'de' : 'en';
    var preview = document.createElement('pre');
    var insert = document.createElement('button');
    insert.type = 'button';
    insert.textContent = de ? 'In Entwurf einfügen' : 'Insert into draft';
    function render() {
        // Roundcube terminates even a single committed recipient with a comma.
        var value = to.value.trim().replace(/,$/, '').trim();
        var match = /^\s*"?([^"<>,;]+?)"?\s*<([^\s<>@,;]+@[^\s<>@,;]+)>\s*$/.exec(value);
        var name = match ? match[1].trim() : '';
        var email = match ? match[2] : (/^[^\s<>@,;]+@[^\s<>@,;]+$/.test(value) ? value : '');
        var variant = template.variants[language.value];
        var fields = { name: name, email: email };
        var text = variant.body.replace(/{{(name|email)}}/g, function (token, key) { return fields[key] || token; });
        preview.textContent = variant.subject + '\n\n' + text;
        insert.disabled = !name || !email;
        return { text: text, subject: variant.subject };
    }
    var reviewed = '';
    function refresh() { render(); reviewed = to.value; }
    panel.addEventListener('toggle', refresh);
    language.addEventListener('change', refresh);
    $(to).on('change', refresh);
    to.addEventListener('input', refresh);
    insert.addEventListener('click', function () {
        var draft = render();
        if (reviewed !== to.value) { refresh(); return; }
        if (insert.disabled) return;
        var editor = window.tinymce && window.tinymce.get(body.id);
        if (editor && !editor.isHidden()) {
            // DOM serialization escapes recipient data before the editor receives HTML.
            var block = document.createElement('div');
            draft.text.split('\n').forEach(function (line) {
                var p = document.createElement('p');
                p.textContent = line;
                block.appendChild(p);
            });
            editor.insertContent(block.innerHTML);
        } else {
            body.setRangeText(draft.text, body.selectionStart, body.selectionEnd, 'end');
            body.dispatchEvent(new Event('input', { bubbles: true }));
        }
        subject.value = draft.subject;
        subject.dispatchEvent(new Event('change', { bubbles: true }));
        panel.open = false;
    });
    panel.append(heading, language, preview, insert);
    // The body container positions the editor toolbar over its first child.
    // Keep draft controls with the always-visible subject and address fields.
    subject.closest('.form-group').insertAdjacentElement('afterend', panel);
    refresh();
});
