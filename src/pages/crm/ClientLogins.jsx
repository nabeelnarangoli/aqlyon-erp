import { useEffect, useRef, useState } from 'react'
import { KeyRound, Plus, Pencil, Trash2, Eye, EyeOff, Copy, ExternalLink, ShieldCheck, History, Lock } from 'lucide-react'
import { supabase, q } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useData } from '../../lib/hooks'
import { ago } from '../../lib/format'
import { Card, Button, IconBtn, Empty, Loading, Modal, Field, Input, Textarea, Select, Badge, Member, useAction, useToast, cx } from '../../components/ui'

// Client logins (Instagram, Facebook, Gmail…). Passwords are encrypted in the database and only
// decrypted by credential_reveal(), one entry at a time, for roles with "credentials.view" — every reveal is logged.

export const LOGIN_PLATFORMS = ['Instagram', 'Facebook', 'Meta Business Suite', 'Gmail / Google account', 'YouTube', 'LinkedIn', 'X (Twitter)', 'Threads', 'TikTok',
  'Google Business Profile', 'WhatsApp Business', 'Website admin', 'Hosting / cPanel', 'Domain registrar', 'Canva', 'Email (other)', 'Other']
const HIDE_AFTER = 30   // seconds a revealed password stays on screen

const copyText = async (text, toast, what) => {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`) } catch { toast('Couldn’t copy — select and copy it by hand', 'error') }
}

export function ClientLogins({ clientId }) {
  const { has } = useAuth()
  const canManage = has('credentials.manage')
  const canLog = has('team.manage', 'credentials.manage')
  const [editing, setEditing] = useState(null)
  const [showLog, setShowLog] = useState(false)
  const { data, loading, reload } = useData(() => q(supabase.from('client_credentials')
    .select('id,client_id,platform,label,login,has_password,has_secret_notes,url,notes,updated_by,updated_at').eq('client_id', clientId).order('platform')), [clientId], [])

  return (
    <>
      <div className="alert alert-info" style={{ alignItems: 'flex-start' }}>
        <ShieldCheck size={18} style={{ flex: 'none', marginTop: 1 }} />
        <div className="small">Passwords are stored <b>encrypted</b> and stay hidden until someone with access presses <b>Show</b> — every view is recorded. Only roles with <i>See client logins</i> can open this tab. Turn on two-step verification on the client’s accounts wherever possible.</div>
      </div>
      <Card title={`Logins & passwords (${data.length})`} pad={false}
        actions={<div className="row gap-xs">{canLog && data.length > 0 && <Button size="sm" variant="ghost" icon={History} onClick={() => setShowLog(true)}>Access log</Button>}{canManage && <Button size="sm" icon={Plus} onClick={() => setEditing({ client_id: clientId })}>Add login</Button>}</div>}>
        {loading ? <Loading /> : !data.length ? (
          <Empty icon={KeyRound} title="No logins saved yet">{canManage ? 'Add the client’s Instagram, Facebook, Gmail and other logins so the team can find them in one safe place.' : 'Ask someone who manages client logins to add them.'}</Empty>
        ) : (
          <div className="cred-list">{data.map((c) => <LoginRow key={c.id} c={c} canManage={canManage} onEdit={() => setEditing(c)} onChanged={reload} />)}</div>
        )}
      </Card>
      {editing && <LoginModal cred={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
      {showLog && <AccessLog clientId={clientId} onClose={() => setShowLog(false)} />}
    </>
  )
}

function LoginRow({ c, canManage, onEdit, onChanged }) {
  const { toast, confirm } = useToast()
  const { member } = useAuth()
  const [secret, setSecret] = useState(null)     // { password, secret_notes } while shown
  const [left, setLeft] = useState(0)
  const [busy, run] = useAction()
  const timer = useRef()
  useEffect(() => () => clearInterval(timer.current), [])
  const hide = () => { clearInterval(timer.current); setSecret(null); setLeft(0) }
  const reveal = () => run(async () => {
    const r = await q(supabase.rpc('credential_reveal', { p_id: c.id }))
    setSecret(r || {}); setLeft(HIDE_AFTER)
    clearInterval(timer.current)
    timer.current = setInterval(() => setLeft((s) => { if (s <= 1) { clearInterval(timer.current); setSecret(null); return 0 } return s - 1 }), 1000)
  })
  const copyPassword = () => run(async () => {
    const r = secret || await q(supabase.rpc('credential_reveal', { p_id: c.id }))
    if (!r?.password) throw new Error('No password saved')
    await copyText(r.password, toast, 'Password')
  })
  const del = async () => {
    if (!(await confirm(`Delete the ${c.platform} login${c.login ? ` (${c.login})` : ''}? The saved password is removed for good.`, { danger: true, okText: 'Delete' }))) return
    run(async () => { await q(supabase.rpc('credential_delete', { p_id: c.id })); onChanged() }, 'Login deleted')
  }
  return (
    <div className="cred">
      <div className="cred-head">
        <span className="cred-icon"><KeyRound size={16} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="strong">{c.platform}{c.label && <span className="faint"> · {c.label}</span>}</div>
          <div className="tiny faint">Updated {ago(c.updated_at)}{member(c.updated_by) && ` by ${member(c.updated_by).full_name}`}</div>
        </div>
        {c.url && <a className="btn btn-ghost btn-sm" href={/^https?:/.test(c.url) ? c.url : `https://${c.url}`} target="_blank" rel="noreferrer"><ExternalLink size={13} />Open</a>}
        {canManage && <><IconBtn icon={Pencil} size={14} title="Edit" onClick={onEdit} /><IconBtn icon={Trash2} size={14} title="Delete" onClick={del} /></>}
      </div>
      <div className="cred-grid">
        <div className="cred-field">
          <span className="tiny faint">Username / email</span>
          <div className="row gap-xs"><code className="grow ellipsis">{c.login || '—'}</code>{c.login && <IconBtn icon={Copy} size={13} title="Copy username" onClick={() => copyText(c.login, toast, 'Username')} />}</div>
        </div>
        <div className="cred-field">
          <span className="tiny faint">Password{secret && left > 0 && <> · hides in {left}s</>}</span>
          {c.has_password ? (
            <div className="row gap-xs">
              <code className={cx('grow ellipsis', !secret && 'masked')}>{secret ? secret.password : '••••••••••'}</code>
              <IconBtn icon={secret ? EyeOff : Eye} size={13} title={secret ? 'Hide' : 'Show (recorded)'} disabled={busy} onClick={secret ? hide : reveal} />
              <IconBtn icon={Copy} size={13} title="Copy password (recorded)" disabled={busy} onClick={copyPassword} />
            </div>
          ) : <span className="small faint">Not saved</span>}
        </div>
      </div>
      {c.has_secret_notes && (
        <div className="cred-field mt">
          <span className="tiny faint"><Lock size={11} /> 2-step / recovery codes</span>
          {secret ? <pre className="small cred-pre">{secret.secret_notes}</pre> : <span className="small faint">Hidden — press Show</span>}
        </div>
      )}
      {c.notes && <div className="small muted mt">{c.notes}</div>}
    </div>
  )
}

export function LoginModal({ cred, onClose, onSaved }) {
  const isNew = !cred.id
  const [f, set] = useForm2({ platform: cred.platform || 'Instagram', label: cred.label || '', login: cred.login || '', password: '', secret_notes: '', url: cred.url || '', notes: cred.notes || '' })
  const [show, setShow] = useState(false)
  const [clearPw, setClearPw] = useState(false)
  const [clearNotes, setClearNotes] = useState(false)
  const [busy, run] = useAction()
  const save = (e) => {
    e.preventDefault()
    run(async () => {
      // null = keep the saved value, '' = remove it
      const pw = clearPw ? '' : f.password ? f.password : isNew ? '' : null
      const sn = clearNotes ? '' : f.secret_notes ? f.secret_notes : isNew ? '' : null
      await q(supabase.rpc('credential_save', { p_id: cred.id || null, p_client: cred.client_id, p_platform: f.platform, p_label: f.label, p_login: f.login,
        p_password: pw, p_secret_notes: sn, p_url: f.url, p_notes: f.notes }))
      onSaved()
    }, isNew ? 'Login saved' : 'Login updated')
  }
  return (
    <Modal open size="sm" onClose={onClose} title={isNew ? 'Add login' : `Edit ${cred.platform} login`} subtitle="The password is encrypted before it’s stored."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button form="cred-form" type="submit" loading={busy}>Save login</Button></>}>
      <form id="cred-form" className="form f1" onSubmit={save} autoComplete="off">
        <Field label="Platform" required><Select placeholder={false} options={LOGIN_PLATFORMS} value={f.platform} onChange={set('platform')} /></Field>
        <Field label="Account name (optional)" hint="If the client has more than one, e.g. “Main page”, “Ads account”, “Owner’s Gmail”"><Input value={f.label} onChange={set('label')} /></Field>
        <Field label="Username / email / phone"><Input value={f.login} onChange={set('login')} autoComplete="off" placeholder="@handle, email or phone used to sign in" /></Field>
        <Field label="Password" hint={isNew ? undefined : cred.has_password ? 'Leave empty to keep the saved password' : 'No password saved yet'}>
          <div className="row gap-xs">
            <Input type={show ? 'text' : 'password'} value={f.password} onChange={set('password')} autoComplete="new-password" disabled={clearPw}
              placeholder={!isNew && cred.has_password ? '•••••••• (unchanged)' : ''} />
            <IconBtn icon={show ? EyeOff : Eye} title={show ? 'Hide' : 'Show'} onClick={() => setShow((v) => !v)} />
          </div>
          {!isNew && cred.has_password && <label className="check tiny mt"><input type="checkbox" checked={clearPw} onChange={(e) => setClearPw(e.target.checked)} />Remove the saved password</label>}
        </Field>
        <Field label="2-step / recovery codes (optional)" hint={!isNew && cred.has_secret_notes ? 'Saved and hidden — type here only to replace them' : 'Backup codes, security questions… stored encrypted like the password'}>
          <Textarea rows={2} value={f.secret_notes} onChange={set('secret_notes')} disabled={clearNotes} autoComplete="off" />
          {!isNew && cred.has_secret_notes && <label className="check tiny mt"><input type="checkbox" checked={clearNotes} onChange={(e) => setClearNotes(e.target.checked)} />Remove the saved codes</label>}
        </Field>
        <Field label="Login link (optional)"><Input value={f.url} onChange={set('url')} placeholder="https://business.facebook.com" /></Field>
        <Field label="Notes (not secret)" hint="e.g. 2-step goes to the owner’s phone 98xxxx; client must approve new logins"><Textarea rows={2} value={f.notes} onChange={set('notes')} /></Field>
      </form>
    </Modal>
  )
}

// tiny local form helper (keeps this file independent of the form hook's extra behaviour)
function useForm2(init) {
  const [f, setF] = useState(init)
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }))
  return [f, set]
}

function AccessLog({ clientId, onClose }) {
  const { data, loading } = useData(() => q(supabase.from('credential_access_log').select('*').eq('client_id', clientId).order('at', { ascending: false }).limit(100)), [clientId], [])
  const label = { reveal: ['Viewed password', 'amber'], create: ['Added', 'green'], update: ['Changed', 'blue'], delete: ['Deleted', 'red'] }
  return (
    <Modal open size="sm" onClose={onClose} title="Who viewed or changed these logins" subtitle="Last 100 actions for this client">
      {loading ? <Loading /> : !data.length ? <Empty icon={History} title="Nothing recorded yet" /> : (
        <div className="list">{data.map((r) => (
          <div key={r.id} className="row gap-s" style={{ padding: '10px 0', borderBottom: '1px solid var(--line-2)' }}>
            <Member id={r.user_id} size={22} fallback="—" />
            <div className="grow small"><Badge tone={label[r.action]?.[1] || 'slate'}>{label[r.action]?.[0] || r.action}</Badge> {r.platform}</div>
            <span className="tiny faint nowrap">{ago(r.at)}</span>
          </div>))}</div>
      )}
    </Modal>
  )
}

/** rows of logins typed while creating a new client (saved right after the client is created) */
export function NewClientLogins({ rows, onChange }) {
  const upd = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  return (
    <div className="field span-2">
      <div className="row between"><h3 className="mt" style={{ marginBottom: 4 }}>Logins & passwords <span className="tiny faint" style={{ fontWeight: 400 }}>· optional, stored encrypted</span></h3>
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange([...rows, { platform: 'Facebook', login: '', password: '' }])}>Add another</Button></div>
      {rows.map((r, i) => (
        <div key={i} className="cred-new">
          <Select placeholder={false} options={LOGIN_PLATFORMS} value={r.platform} onChange={(v) => upd(i, 'platform', v)} />
          <Input value={r.login} onChange={(e) => upd(i, 'login', e.target.value)} placeholder="Username / email" autoComplete="off" />
          <Input type="password" value={r.password} onChange={(e) => upd(i, 'password', e.target.value)} placeholder="Password" autoComplete="new-password" />
          <IconBtn icon={Trash2} size={14} title="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <span className="field-hint">You can add 2-step codes, links and more logins later on the client’s <b>Logins & passwords</b> tab.</span>
    </div>
  )
}
