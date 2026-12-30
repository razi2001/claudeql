// Deleting the whole workspace: the owner types its name, everything goes, everybody is signed out.
import { esc } from './compare.mjs';
import { api } from './api.mjs';
import { signOut } from './signin.mjs';

/** Asks for the name of the workspace, deletes it, says so and signs out. */
export function askToForget({ name, people }) {
  const d = document.createElement('dialog');
  d.className = 'ask pp-ask';
  d.setAttribute('aria-labelledby', 'fg-t');
  d.innerHTML = `<form method="dialog"><h3 id="fg-t">Delete ${esc(name)}?</h3>
    <p class="pp-ask-s">All usage, answers, campaigns and views${people > 1 ? ` of ${people} people` : ''} go for good.</p>
    <label class="fg-l" for="fg-n">Type <b>${esc(name)}</b> to confirm</label><input class="pp-ask-in" id="fg-n" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="fg-e">
    <p class="fg-e" id="fg-e" role="alert" hidden></p>
    <div class="ask-actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn bad" disabled>Delete for good</button></div></form>`;
  document.body.append(d);
  const same = (v) => v.trim().toLowerCase() === name.trim().toLowerCase();
  const [input, ok, says] = ['input', '.bad', '.fg-e'].map((s) => d.querySelector(s));
  let gone = false;
  d.addEventListener('close', () => {
    d.remove();
    if (gone) signOut({ ask: false });
  });
  d.querySelector('[data-x]').onclick = () => d.close();
  input.oninput = () => {
    ok.disabled = !same(input.value);
    says.hidden = true;
  };
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    ok.disabled = true;
    try {
      await api('/api/app/workspace/delete', { name: input.value });
    } catch (err) {
      says.textContent = err.message;
      says.hidden = false;
      ok.disabled = false;
      return;
    }
    gone = true;
    d.innerHTML = `<h3 id="fg-t">${esc(name)} is deleted</h3><p class="pp-ask-s">Machines that still send are refused.</p><div class="ask-actions"><button type="button" class="btn">Close</button></div>`;
    d.querySelector('button').onclick = () => d.close();
    d.querySelector('button').focus();
  };
  d.showModal();
}
