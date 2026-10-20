import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import * as S from '../store.js';
import * as L from '../logic.js';
import { Icon, toast, cx } from './kit.js';

const MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Años, meses y días de calendario entre dos fechas (a ≤ b). */
function calendarDiff(a, b) {
  let y = b.getFullYear() - a.getFullYear();
  let m = b.getMonth() - a.getMonth();
  let d = b.getDate() - a.getDate();
  if (d < 0) { m -= 1; d += new Date(b.getFullYear(), b.getMonth(), 0).getDate(); }
  if (m < 0) { y -= 1; m += 12; }
  return { y, m, d };
}

/** Todo lo del contador a partir de la fecha de inicio (medianoche de ese día, hora del teléfono) y el momento actual. */
export function sinceInfo(since, now = Date.now()) {
  const start = L.parseYmd(since);
  const diff = now - start.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const cal = future ? { y: 0, m: 0, d: 0 } : calendarDiff(start, new Date(now));
  const today = new Date(now);
  const isToday = !future && cal.y >= 1 && today.getMonth() === start.getMonth() && today.getDate() === start.getDate();
  const nextYears = cal.y + 1; // el siguiente aniversario: 1.º, 2.º…
  const next = new Date(start.getFullYear() + nextYears, start.getMonth(), start.getDate());
  return {
    future, cal, isToday, next, nextYears,
    days: Math.floor(abs / MS.d), hours: Math.floor((abs % MS.d) / MS.h), minutes: Math.floor((abs % MS.h) / MS.m), seconds: Math.floor((abs % MS.m) / MS.s),
    daysToNext: Math.max(0, Math.ceil((next.getTime() - now) / MS.d)),
  };
}

/** Juntos → cuántos días, horas y minutos llevan juntos, y cuánto falta para el siguiente aniversario. */
export function SinceCard() {
  const since = S.state.since;
  const partner = S.state.partner;
  const [now, setNow] = useState(Date.now());
  const [edit, setEdit] = useState(false);
  const [date, setDate] = useState(since || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  useEffect(() => { if (since) setDate(since); }, [since]);

  const save = async () => {
    if (!date) return;
    setBusy(true);
    const r = await S.setSince(date);
    setBusy(false);
    if (r.ok) { setEdit(false); toast('Fecha guardada 💞', { icon: '💞' }); } else toast(r.data.error, { icon: '⚠️' });
  };
  const form = html`<div class="since-form">
    <label class="since-lbl">¿Desde qué día son novios?<input type="date" max=${L.ymd()} value=${date} onInput=${(e) => setDate(e.target.value)} /></label>
    <div class="since-btns"><button class="btn primary sm" disabled=${busy || !date} onClick=${save}>Guardar</button>${since && html`<button class="btn ghost sm" onClick=${() => setEdit(false)}>Cancelar</button>`}</div>
    <small class="muted">La ven y la pueden cambiar los dos.</small>
  </div>`;

  if (!since) {
    return html`<section class="card since-card rise"><div class="since-head"><span>💞</span><b>Su tiempo juntos</b></div><p class="muted small">Pon la fecha desde la que son pareja y aquí verán, en vivo, los días, horas y minutos que llevan juntos${partner ? ` ${partner.name} y tú` : ''}.</p>${form}</section>`;
  }
  const i = sinceInfo(since, now);
  const parts = [i.cal.y && plural(i.cal.y, 'año', 'años'), i.cal.m && plural(i.cal.m, 'mes', 'meses'), plural(i.cal.d, 'día', 'días')].filter(Boolean).join(', ');
  const nextTxt = `${i.next.getDate()} de ${MONTHS[i.next.getMonth()]} de ${i.next.getFullYear()}`;
  return html`<section class="card since-card rise">
    <div class="since-head"><span>💞</span><b>${i.future ? 'Falta para empezar' : 'Llevan juntos'}</b>
      <button class="link since-edit" onClick=${() => setEdit(!edit)}>${edit ? 'Cerrar' : 'Cambiar fecha'}</button></div>
    ${edit ? form : html`
      <div class="since-days"><b>${i.days.toLocaleString('es-MX')}</b><span>${i.days === 1 ? 'día' : 'días'}</span></div>
      <div class="since-clock">
        <div><b>${String(i.hours).padStart(2, '0')}</b><small>horas</small></div>
        <i>:</i><div><b>${String(i.minutes).padStart(2, '0')}</b><small>minutos</small></div>
        <i>:</i><div><b>${String(i.seconds).padStart(2, '0')}</b><small>segundos</small></div>
      </div>
      ${!i.future && html`<p class="since-cal muted">${parts}${' · desde el '}${L.parseYmd(since).getDate()} de ${MONTHS[L.parseYmd(since).getMonth()]} de ${L.parseYmd(since).getFullYear()}</p>`}
      <p class=${cx('since-next', i.isToday && 'today')}>${i.isToday ? `🎉 ¡Hoy cumplen ${plural(i.cal.y, 'año', 'años')} juntos!` : `🎂 ${i.nextYears === 1 ? 'Primer aniversario' : `Aniversario ${i.nextYears}`}: ${nextTxt} · faltan ${plural(i.daysToNext, 'día', 'días')}`}</p>`}
  </section>`;
}
