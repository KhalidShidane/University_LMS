// Shared, responsive Dersi email layout: a clean, centred design (logo, illustrated hero card,
// large heading, short text, one pill button, light footer).
// Table-based with inline styles so it renders consistently in Gmail, Outlook, and mobile apps.
// Icons are real Lucide icons (the same set the app uses), embedded as inline PNG attachments
// (see ../inlineIcons.js), so they always display and need no external image host.
import { iconSrc } from '../inlineIcons.js'

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

// Names of the PNG files in services/email/assets/icons.
export const ICONS = {
  brand: 'brand',
  verify: 'hero-verify',
  quiz: 'hero-quiz',
  assignment: 'hero-assignment',
  lesson: 'hero-lesson',
  material: 'hero-material',
  course: 'hero-course',
  announcement: 'hero-announcement',
  reminder: 'hero-reminder',
  timer: 'timer',
  lock: 'lock',
  help: 'help',
  reset: 'hero-reset',
  shield: 'hero-shield',
  lockKeyhole: 'hero-lock',
  alert: 'alert',
}

export const BRAND_NAME = 'Dersi'

const brand = {
  name: BRAND_NAME,
  tagline: 'Learning Management System',
  primary: '#2563eb',
  primaryDark: '#1d4ed8',
  sun: '#fcd34d',
  heroFrom: '#dbeafe',
  heroTo: '#ede9fe',
  ink: '#1e293b',
  body: '#475569',
  muted: '#94a3b8',
  line: '#e2e8f0',
  page: '#f5f6f8',
}
const font = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
// `name` is an ICONS.* value; it becomes an inline cid: image.
const img = (name, size, alt = '') => `<img src="${escapeHtml(iconSrc(name))}" width="${size}" height="${size}" alt="${escapeHtml(alt)}" style="display:block;width:${size}px;height:${size}px;border:0;outline:none;text-decoration:none">`

function appLink(path) {
  const base = String(process.env.APP_URL || '').trim().replace(/\/+$/, '')
  return /^https?:\/\//i.test(base) ? `${base}${path}` : ''
}

/**
 * @param {{
 *   preheader?: string,
 *   heading: string,
 *   subheading?: string,
 *   bodyHtml: string,
 *   heroIcon?: string,                                   // ICONS.* name shown in the illustrated hero card
 *   highlight?: { icon?: string, text: string },          // small notice under the button (e.g. expiry)
 *   notes?: { icon?: string, html: string }[],            // short help lines below the button
 *   action?: { label: string, url: string },
 *   footnoteHtml?: string,                                // small text above the footer (used when no notes)
 * }} parts
 */
export function renderEmailLayout({ preheader = '', heading, subheading = '', bodyHtml, heroIcon = '', highlight = null, notes = [], action, footnoteHtml = '' }) {
  const logo = `
    <tr><td align="center" style="padding:6px 0 26px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td valign="middle" width="40" style="width:40px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" width="40" height="40" bgcolor="${brand.primary}" style="width:40px;height:40px;border-radius:20px;background:${brand.primary}">${img(ICONS.brand, 22, brand.name)}</td></tr></table>
        </td>
        <td valign="middle" style="padding-left:10px;font-family:${font};font-size:26px;font-weight:700;letter-spacing:-.5px;color:${brand.ink}">${brand.name}</td>
      </tr></table>
    </td></tr>`

  // Illustrated hero: a soft two-tone card with a "sun" icon disc and a few sparkles.
  const hero = heroIcon ? `
    <tr><td style="padding:0 0 30px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" height="190" bgcolor="${brand.heroFrom}" class="hero" style="height:190px;border-radius:16px;background:${brand.heroFrom};background-image:linear-gradient(160deg,${brand.heroFrom} 0%,${brand.heroTo} 100%)">
        <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>
          <td valign="top" style="padding:0 14px 0 0;font-size:22px;line-height:22px;color:#ffffff">&#10022;<br><span style="font-size:12px;line-height:30px;color:${brand.sun}">&#10022;</span></td>
          <td align="center" valign="middle" width="104" height="104" bgcolor="${brand.primary}" style="width:104px;height:104px;border-radius:52px;background:${brand.primary};box-shadow:0 12px 24px rgba(37,99,235,.28)">
            <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td>${img(heroIcon, 48, '')}</td></tr></table>
          </td>
          <td valign="bottom" style="padding:0 0 0 14px;font-size:14px;line-height:14px;color:${brand.sun}">&#10022;<br><span style="font-size:20px;line-height:34px;color:#ffffff">&#10022;</span></td>
        </tr></table>
      </td></tr></table>
    </td></tr>` : ''

  const button = action ? `
    <tr><td align="center" style="padding:8px 0 ${highlight ? '16px' : '30px'}">
      <table role="presentation" cellpadding="0" cellspacing="0" class="btn-table"><tr><td align="center" bgcolor="${brand.primary}" style="border-radius:999px;background:${brand.primary}">
        <a href="${escapeHtml(action.url)}" target="_blank" class="btn" style="display:inline-block;padding:14px 38px;font-family:${font};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(action.label)}</a>
      </td></tr></table>
    </td></tr>` : ''

  const notice = highlight ? `
    <tr><td align="center" style="padding:0 0 30px">
      <table role="presentation" cellpadding="0" cellspacing="0" style="background:#fff7ed;border-radius:999px"><tr>
        <td style="padding:6px 4px 6px 12px">${img(highlight.icon || ICONS.timer, 16)}</td>
        <td style="padding:6px 14px 6px 4px;font-family:${font};font-size:12.5px;font-weight:600;color:#9a3412;white-space:nowrap" class="pill-text">${escapeHtml(highlight.text)}</td>
      </tr></table>
    </td></tr>` : ''

  const help = notes.length
    ? notes.map((note) => `<p style="margin:0 0 12px">${note.html}</p>`).join('')
    : footnoteHtml ? `<p style="margin:0">${footnoteHtml}</p>` : ''
  const helpBlock = help ? `
    <tr><td align="center" class="narrow" style="padding:4px 36px 26px;font-family:${font};font-size:13px;line-height:1.65;color:${brand.body};text-align:center">${help}</td></tr>` : ''

  const links = [['Open ' + brand.name, appLink('/app/dashboard')], ['Notifications', appLink('/app/notifications')], ['Email settings', appLink('/app/profile')]]
    .filter(([, url]) => url)
    .map(([label, url]) => `<a href="${escapeHtml(url)}" target="_blank" style="color:${brand.body};text-decoration:none">${label}</a>`)
    .join(`<span style="color:${brand.line}">&nbsp;&nbsp;|&nbsp;&nbsp;</span>`)

  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>${escapeHtml(heading)}</title>
<style>
  @media only screen and (max-width:600px) {
    .wrap { padding:0 !important; }
    .card { border-radius:0 !important; padding:28px 20px 24px !important; }
    .title { font-size:27px !important; }
    .hero { height:160px !important; }
    .narrow { padding-left:4px !important; padding-right:4px !important; }
    .pill-text { white-space:normal !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${brand.page};font-family:${font};color:${brand.ink};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${brand.page}"><tr><td align="center" class="wrap" style="padding:32px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
    <tr><td class="card" bgcolor="#ffffff" style="background:#ffffff;border-radius:20px;padding:36px 40px 30px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${logo}
        ${hero}
        <tr><td align="center" class="title" style="padding:0 0 ${subheading ? '10px' : '18px'};font-family:${font};font-size:32px;line-height:1.2;font-weight:800;letter-spacing:-.5px;color:${brand.ink};text-align:center">${escapeHtml(heading)}</td></tr>
        ${subheading ? `<tr><td align="center" style="padding:0 0 20px;font-family:${font};font-size:16px;line-height:1.5;font-weight:600;color:${brand.ink};text-align:center">${escapeHtml(subheading)}</td></tr>` : ''}
        <tr><td align="center" class="narrow" style="padding:0 24px 26px;font-family:${font};font-size:15.5px;line-height:1.7;color:${brand.body};text-align:center">${bodyHtml}</td></tr>
        ${button}${notice}${helpBlock}
        <tr><td style="padding:0 0 22px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid ${brand.line};font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr>
        ${links ? `<tr><td align="center" style="padding:0 0 14px;font-family:${font};font-size:13px;font-weight:600;text-align:center">${links}</td></tr>` : ''}
        <tr><td align="center" style="font-family:${font};font-size:11.5px;line-height:1.7;color:${brand.muted};text-align:center">
          ${footnoteHtml ? '' : `You received this email because you have an account on ${brand.name}, the ${brand.tagline.toLowerCase()}.<br>`}
          This is an automated message. Please do not reply to this email.<br>
          &copy; ${new Date().getFullYear()} ${brand.name}. All rights reserved.
        </td></tr>
      </table>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`
}
