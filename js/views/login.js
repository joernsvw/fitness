import { $ } from '../ui/dom.js';
import * as db from '../db.js';
import { shake } from '../ui/buttons.js';

export function render(el) {
  el.innerHTML = `
    <section class="login">
      <img class="logo" src="icons/icon-192.png" alt="">
      <h2 class="big" style="font-size:2.2rem;margin:0 0 6px">Fitness</h2>
      <p class="muted">Melde dich mit deinem Supabase-Konto an.</p>
      <form>
        <label class="field"><span>E-Mail</span><input type="email" name="email" autocomplete="username" required></label>
        <label class="field"><span>Passwort</span><input type="password" name="pw" autocomplete="current-password" required></label>
        <button class="btn primary block">Anmelden</button>
        <p class="error small" role="alert"></p>
      </form>
      <button class="btn ghost block" data-demo style="margin-top:10px">Demo ansehen</button>
    </section>`;
  const f = $('form', el);
  f.onsubmit = async e => {
    e.preventDefault();
    $('.error', el).textContent = '';
    try { await db.signIn(f.email.value.trim(), f.pw.value); location.hash = '#/heute'; location.reload(); }
    catch (err) { $('.error', el).textContent = err.message; shake($('button.primary', f)); }
  };
  $('[data-demo]', el).onclick = db.enterDemo;
}
