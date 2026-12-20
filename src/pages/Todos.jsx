import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Plus, CheckCircle2, Circle, Clock, AlarmClock, Trash2, Send, ListTodo, Play, Pause, RotateCcw, Ban, Users, CheckSquare, Square, X } from 'lucide-react'
import { supabase, q } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useData, useRealtime } from '../lib/hooks'
import { dateTime, ago } from '../lib/format'
import {
  PageHeader, Button, Card, Field, Input, Textarea, Select, MemberSelect, ClientSelect, Badge, IconBtn, Empty, Loading, Modal, Tabs, Avatar, Member, Stat,
  MentionTextarea, useAction, useToast, cx
} from '../components/ui'

// General to-dos: anyone can give anyone a task. Each has a due time (picked, or from the SLA for its priority);
// the database sends the notifications and the SLA alerts (see todo_after / todo_sla_sweep in schema.sql).

export const TODO_PRIORITY = [
  { id: 'urgent', label: 'Urgent', tone: 'red' }, { id: 'high', label: 'High', tone: 'orange' },
  { id: 'normal', label: 'Normal', tone: 'blue' }, { id: 'low', label: 'Low', tone: 'slate' }
]
export const TODO_STATUS = [
  { id: 'open', label: 'To do', tone: 'slate' }, { id: 'in_progress', label: 'In progress', tone: 'blue' },
  { id: 'waiting', label: 'Waiting', tone: 'amber' }, { id: 'done', label: 'Done', tone: 'green' }, { id: 'cancelled', label: 'Cancelled', tone: 'slate' }
]
const OPEN = ['open', 'in_progress', 'waiting']
const isOpen = (t) => OPEN.includes(t.status)

/** "due in 3h", "2h overdue", "done on time"… with a colour */
export function slaState(t, now = Date.now()) {
  const due = t.due_at ? new Date(t.due_at).getTime() : null
  if (!due) return { label: 'No due time', tone: 'slate' }
  if (t.status === 'done') {
    const late = new Date(t.completed_at).getTime() > due
    return { label: late ? 'Done late' : 'Done on time', tone: late ? 'orange' : 'green' }
  }
  if (t.status === 'cancelled') return { label: 'Cancelled', tone: 'slate' }
  const diff = due - now, h = Math.abs(diff) / 36e5
  const span = h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`
  if (diff < 0) return { label: `${span} overdue`, tone: 'red', late: true }
  const total = t.created_at ? due - new Date(t.created_at).getTime() : 0
  const soon = diff <= Math.min(2 * 36e5, total / 4 || 2 * 36e5)
  return { label: `due in ${span}`, tone: soon ? 'amber' : 'slate', soon }
}
export const SlaBadge = ({ t }) => { const s = slaState(t); return <Badge tone={s.tone}>{s.late ? <AlarmClock size={11} /> : <Clock size={11} />}{s.label}</Badge> }

export default function Todos() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user, has } = useAuth()
  const all = has('todos.all')
  const [tab, setTab] = useState('mine')
  const [showDone, setShowDone] = useState(false)
  const [person, setPerson] = useState('')
  const [creating, setCreating] = useState(false)
  const [, setTick] = useState(0)
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 60000); return () => clearInterval(i) }, [])   // keep "due in" fresh

  const list = useData(() => q(supabase.from('todos').select('*, clients(name)').order('due_at', { ascending: true }).limit(1000)), [], [])
  useRealtime('todos', null, () => list.reload())
  const rows = list.data
  const mine = rows.filter((t) => t.assignee_id === user.id)
  const byMe = rows.filter((t) => t.created_by === user.id && t.assignee_id !== user.id)
  const watching = rows.filter((t) => (t.watchers || []).includes(user.id) && t.assignee_id !== user.id && t.created_by !== user.id)
  const pick = { mine, byme: byMe, watching, all: rows }[tab] || mine
  const shown = pick.filter((t) => (showDone ? true : isOpen(t))).filter((t) => !person || t.assignee_id === person)
  const openMine = mine.filter(isOpen)
  const lateMine = openMine.filter((t) => slaState(t).late)
  const lateAll = rows.filter((t) => isOpen(t) && slaState(t).late)
  const doneRows = rows.filter((t) => t.status === 'done' && t.due_at)
  const onTime = doneRows.length ? Math.round((doneRows.filter((t) => new Date(t.completed_at) <= new Date(t.due_at)).length / doneRows.length) * 100) : null

  // group by when it's due
  const groups = useMemo(() => {
    const now = new Date(), end = new Date(now); end.setHours(23, 59, 59, 999)
    const week = new Date(end); week.setDate(week.getDate() + 7)
    const g = [['Overdue', []], ['Due today', []], ['Next 7 days', []], ['Later', []], ['Done / cancelled', []]]
    shown.forEach((t) => {
      if (!isOpen(t)) return g[4][1].push(t)
      const d = new Date(t.due_at)
      g[d < now ? 0 : d <= end ? 1 : d <= week ? 2 : 3][1].push(t)
    })
    g[4][1].sort((a, b) => String(b.completed_at || b.updated_at).localeCompare(String(a.completed_at || a.updated_at)))
    return g.filter(([, l]) => l.length)
  }, [shown])

  const tabs = [
    { id: 'mine', label: 'Assigned to me', count: openMine.length },
    { id: 'byme', label: 'I gave others', count: byMe.filter(isOpen).length },
    { id: 'watching', label: 'Following', count: watching.filter(isOpen).length },
    all && { id: 'all', label: 'Everyone', count: rows.filter(isOpen).length }
  ].filter(Boolean)

  return (
    <>
      <PageHeader title="To-dos" subtitle="Give anyone a task with a due time. They’re notified straight away, reminded before it’s due, and you’re told when it’s done — or when the SLA is missed."
        actions={<Button icon={Plus} onClick={() => setCreating(true)}>New to-do</Button>} />
      <div className="stats hide-sm">
        <Stat label="My open to-dos" value={openMine.length} sub={`${openMine.filter((t) => slaState(t).soon).length} due soon`} icon={ListTodo} tone="green" onClick={() => setTab('mine')} />
        <Stat label="My overdue" value={lateMine.length} sub="past the SLA" icon={AlarmClock} tone={lateMine.length ? 'red' : 'green'} onClick={() => setTab('mine')} />
        <Stat label="Waiting on others" value={byMe.filter(isOpen).length} sub={`${byMe.filter((t) => isOpen(t) && slaState(t).late).length} overdue`} icon={Users} tone="blue" onClick={() => setTab('byme')} />
        <Stat label={all ? 'Team overdue' : 'Done on time'} value={all ? lateAll.length : onTime === null ? '—' : `${onTime}%`} sub={all ? `on-time rate ${onTime === null ? '—' : onTime + '%'}` : `${doneRows.length} finished`} icon={CheckCircle2} tone={all && lateAll.length ? 'red' : 'teal'} onClick={all ? () => setTab('all') : undefined} />
      </div>
      <QuickAdd onAdded={list.reload} />
      <div className="row between wrap gap-s">
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        <div className="row gap-s wrap">
          {(tab === 'all' || tab === 'byme') && <div style={{ minWidth: 200 }}><MemberSelect value={person} onChange={(v) => setPerson(v || '')} placeholder="Anyone" /></div>}
          <label className="check small"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />Show done</label>
        </div>
      </div>
      {list.loading ? <Loading /> : !groups.length ? (
        <Card><Empty icon={CheckCircle2} title={tab === 'mine' ? 'Nothing on your list' : 'Nothing here'}>{tab === 'mine' ? 'To-dos people give you appear here. Add your own with the box above.' : 'Use New to-do to give someone a task.'}</Empty></Card>
      ) : groups.map(([label, items]) => (
        <section key={label} className="mb">
          <div className={cx('todo-group', label === 'Overdue' && 'late')}>{label} <span>{items.length}</span></div>
          <Card pad={false}><div className="list">{items.map((t) => <TodoRow key={t.id} t={t} onOpen={() => nav(`/todos/${t.id}`)} onChanged={list.reload} />)}</div></Card>
        </section>
      ))}
      {creating && <TodoModal onClose={() => setCreating(false)} onSaved={(row) => { setCreating(false); list.reload(); if (row?.id) nav(`/todos/${row.id}`) }} />}
      {id && <TodoDrawer id={id} onClose={() => nav('/todos')} onChanged={list.reload} />}
    </>
  )
}

function TodoRow({ t, onOpen, onChanged }) {
  const { user, member } = useAuth()
  const [busy, run] = useAction()
  const canTick = t.assignee_id === user.id || t.created_by === user.id
  const done = t.status === 'done'
  const toggle = (e) => { e.stopPropagation(); run(async () => { await q(supabase.from('todos').update({ status: done ? 'open' : 'done' }).eq('id', t.id)); onChanged() }, done ? 'Reopened' : 'Done ✓') }
  const items = t.checklist || []
  const from = t.created_by !== t.assignee_id ? member(t.created_by)?.full_name : null
  return (
    <div className={cx('todo-row', !isOpen(t) && 'is-done')} onClick={onOpen}>
      <button type="button" className="todo-check" disabled={!canTick || busy || t.status === 'cancelled'} onClick={toggle} title={done ? 'Reopen' : 'Mark done'}>
        {done ? <CheckCircle2 size={20} /> : <Circle size={20} />}
      </button>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row gap-xs wrap"><span className="strong todo-title">{t.title}</span>{t.priority !== 'normal' && <Badge tone={TODO_PRIORITY.find((p) => p.id === t.priority)?.tone}>{t.priority}</Badge>}{t.status === 'in_progress' && <Badge tone="blue">In progress</Badge>}{t.status === 'waiting' && <Badge tone="amber">Waiting</Badge>}</div>
        <div className="tiny faint">{[t.code, t.clients?.name, from && `from ${from}`, items.length && `${items.filter((x) => x.done).length}/${items.length} checklist`].filter(Boolean).join(' · ')}</div>
      </div>
      <SlaBadge t={t} />
      <Avatar name={member(t.assignee_id)?.full_name || '?'} size={26} title={member(t.assignee_id)?.full_name} />
    </div>
  )
}

/* ---------------- quick add: "Call the printer" → me, SLA from priority ---------------- */
function QuickAdd({ onAdded }) {
  const { user } = useAuth()
  const [title, setTitle] = useState('')
  const [who, setWho] = useState(user.id)
  const [prio, setPrio] = useState('normal')
  const [busy, run] = useAction()
  const add = (e) => {
    e.preventDefault()
    if (!title.trim()) return
    run(async () => {
      await q(supabase.from('todos').insert({ title: title.trim(), assignee_id: who || user.id, priority: prio, created_by: user.id }))
      setTitle(''); onAdded()
    }, who && who !== user.id ? 'To-do sent' : 'Added to your list')
  }
  return (
    <form className="card todo-quick" onSubmit={add}>
      <Plus size={18} className="faint hide-sm" />
      <input className="grow todo-quick-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a to-do… (press Enter)" />
      <div className="todo-quick-who"><MemberSelect value={who} onChange={(v) => setWho(v || user.id)} placeholder="Me" /></div>
      <div className="todo-quick-prio"><Select placeholder={false} value={prio} onChange={setPrio} options={TODO_PRIORITY.map((p) => ({ id: p.id, label: p.label }))} /></div>
      <Button type="submit" loading={busy} disabled={!title.trim()}>Add</Button>
    </form>
  )
}

/* ---------------- create / edit ---------------- */
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16) }
export function TodoModal({ todo = {}, preset = {}, onClose, onSaved }) {
  const { user, settings } = useAuth()
  const isNew = !todo.id
  const [f, setF] = useState({ title: '', description: '', assignee_id: user.id, priority: 'normal', client_id: '', watchers: [], ...preset, ...todo, due: toLocalInput(todo.due_at) })
  const [custom, setCustom] = useState(!isNew && todo.sla_hours == null)
  const [busy, run] = useAction()
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }))
  const sla = settings?.todo_sla_hours || { urgent: 4, high: 24, normal: 48, low: 120 }
  const slaH = Number(sla[f.priority] ?? 48)
  const slaText = slaH < 48 ? `${slaH} hours` : `${Math.round(slaH / 24)} days`
  const save = (e) => {
    e.preventDefault()
    run(async () => {
      if (!f.title.trim()) throw new Error('Write what needs to be done')
      if (custom && !f.due) throw new Error('Pick the due date and time, or use the SLA')
      const p = { title: f.title.trim(), description: f.description || null, assignee_id: f.assignee_id || user.id, priority: f.priority, client_id: f.client_id || null, watchers: (f.watchers || []).filter(Boolean) }
      if (custom) p.due_at = new Date(f.due).toISOString()
      else if (!isNew && todo.sla_hours == null) p.due_at = new Date(new Date(todo.created_at).getTime() + slaH * 36e5).toISOString()
      const row = isNew ? await q(supabase.from('todos').insert({ ...p, created_by: user.id, checklist: f.checklist || [] }).select().single())
        : await q(supabase.from('todos').update(p).eq('id', todo.id).select().single())
      onSaved(row)
    }, isNew ? (f.assignee_id && f.assignee_id !== user.id ? 'To-do sent — they’ve been notified' : 'To-do added') : 'To-do updated')
  }
  return (
    <Modal open onClose={onClose} title={isNew ? 'New to-do' : `Edit ${todo.code}`} subtitle="Anyone can be given a to-do. They’re notified and reminded before it’s due."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button form="todo-form" type="submit" loading={busy}>{isNew ? 'Create to-do' : 'Save'}</Button></>}>
      <form id="todo-form" className="form" onSubmit={save}>
        <Field label="What needs to be done" required span={2}><Input autoFocus value={f.title} onChange={set('title')} placeholder="e.g. Collect the logo files from Star Health" /></Field>
        <Field label="Details" span={2}><Textarea rows={3} value={f.description || ''} onChange={set('description')} placeholder="Anything they need to know — links, phone numbers, what “done” means" /></Field>
        <Field label="Assign to"><MemberSelect value={f.assignee_id} onChange={(v) => set('assignee_id')(v || user.id)} placeholder="Me" /></Field>
        <Field label="Priority"><Select placeholder={false} value={f.priority} onChange={set('priority')} options={TODO_PRIORITY.map((p) => ({ id: p.id, label: `${p.label} · SLA ${Number(sla[p.id]) < 48 ? sla[p.id] + 'h' : Math.round(sla[p.id] / 24) + ' days'}` }))} /></Field>
        <Field label="Due" span={2}>
          <div className="seg mb-xs">
            <button type="button" className={cx(!custom && 'on')} onClick={() => setCustom(false)}>SLA · {slaText} from {isNew ? 'now' : 'creation'}</button>
            <button type="button" className={cx(custom && 'on')} onClick={() => setCustom(true)}>Pick date & time</button>
          </div>
          {custom ? <Input type="datetime-local" value={f.due} onChange={set('due')} />
            : <span className="field-hint">Due {dateTime(new Date((isNew ? Date.now() : new Date(todo.created_at).getTime()) + slaH * 36e5).toISOString())}. Change the SLA hours in Settings.</span>}
        </Field>
        <Field label="Client (optional)"><ClientSelect value={f.client_id || ''} onChange={(v) => set('client_id')(v || '')} placeholder="Not for a client" includeInactive /></Field>
        <Field label="Keep informed (optional)" hint="They’re told about comments and when it’s done">
          <WatcherPicker value={f.watchers || []} onChange={set('watchers')} exclude={[f.assignee_id]} />
        </Field>
      </form>
    </Modal>
  )
}

function WatcherPicker({ value, onChange, exclude = [] }) {
  const { member } = useAuth()
  return (
    <div>
      <MemberSelect value="" onChange={(v) => v && !value.includes(v) && onChange([...value, v])} placeholder="Add a person…" />
      {value.length > 0 && <div className="row gap-xs wrap mt-xs">{value.filter((v) => !exclude.includes(v)).map((v) => (
        <span key={v} className="chip">{member(v)?.full_name || '—'}<button type="button" onClick={() => onChange(value.filter((x) => x !== v))} aria-label="Remove"><X size={12} /></button></span>
      ))}</div>}
    </div>
  )
}

/* ---------------- detail drawer ---------------- */
function TodoDrawer({ id, onClose, onChanged }) {
  const { user, member, has } = useAuth()
  const { confirm } = useToast()
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState('')
  const [newItem, setNewItem] = useState('')
  const [busy, run] = useAction()
  const t = useData(() => q(supabase.from('todos').select('*, clients(name)').eq('id', id).maybeSingle()), [id], null)
  const c = useData(() => q(supabase.from('todo_comments').select('*').eq('todo_id', id).order('created_at')), [id], [])
  useRealtime('todo_comments', `todo_id=eq.${id}`, () => c.reload())
  const d = t.data
  if (t.loading) return <Modal open drawer onClose={onClose} title="To-do"><Loading /></Modal>
  if (!d) return <Modal open drawer onClose={onClose} title="To-do"><Empty title="Not found">It was deleted, or it isn’t shared with you.</Empty></Modal>
  const mine = d.assignee_id === user.id, creator = d.created_by === user.id, boss = has('todos.all')
  const canEdit = mine || creator || boss
  const reload = () => { t.reload(); c.reload(); onChanged() }
  const setStatus = (status, msg) => run(async () => { await q(supabase.from('todos').update({ status }).eq('id', d.id)); reload() }, msg)
  const saveChecklist = (list) => run(async () => { await q(supabase.from('todos').update({ checklist: list }).eq('id', d.id)); t.reload(); onChanged() })
  const items = d.checklist || []
  const comment = () => run(async () => {
    if (!body.trim()) return
    await q(supabase.from('todo_comments').insert({ todo_id: d.id, body: body.trim(), author_id: user.id })); setBody(''); c.reload()
  })
  const del = async () => {
    if (!(await confirm(`Delete ${d.code} “${d.title}”?`, { danger: true, okText: 'Delete' }))) return
    run(async () => { await q(supabase.from('todos').delete().eq('id', d.id)); onChanged(); onClose() }, 'To-do deleted')
  }
  const sla = slaState(d)
  const st = TODO_STATUS.find((s) => s.id === d.status)
  return (
    <Modal open drawer size="lg" onClose={onClose} title={d.title} subtitle={`${d.code}${d.clients?.name ? ' · ' + d.clients.name : ''}`}
      footer={canEdit && <div className="row gap-xs wrap grow">
        {isOpen(d) ? <>
          {d.status !== 'in_progress' && mine && <Button size="sm" variant="outline" icon={Play} onClick={() => setStatus('in_progress', 'Started')}>Start</Button>}
          {d.status !== 'waiting' && <Button size="sm" variant="outline" icon={Pause} onClick={() => setStatus('waiting', 'Marked waiting')}>Waiting</Button>}
          <div className="grow" />
          {(creator || boss) && <Button size="sm" variant="ghost" icon={Ban} onClick={() => setStatus('cancelled', 'Cancelled')}>Cancel</Button>}
          <Button icon={CheckCircle2} loading={busy} onClick={() => setStatus('done', 'Done ✓ — they’ve been told')}>Mark done</Button>
        </> : <><div className="grow" /><Button variant="outline" icon={RotateCcw} onClick={() => setStatus('open', 'Reopened')}>Reopen</Button></>}
      </div>}>
      <div className="row gap-xs wrap mb">
        <Badge tone={st?.tone} dot>{st?.label}</Badge>
        <Badge tone={TODO_PRIORITY.find((p) => p.id === d.priority)?.tone}>{d.priority}</Badge>
        <SlaBadge t={d} />
        {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
        {(creator || boss) && <IconBtn icon={Trash2} size={14} title="Delete" onClick={del} />}
      </div>
      <dl className="kv todo-kv">
        <dt>Assigned to</dt><dd><Member id={d.assignee_id} size={20} /></dd>
        <dt>Given by</dt><dd><Member id={d.created_by} size={20} fallback="—" /> <span className="tiny faint">{ago(d.created_at)}</span></dd>
        <dt>Due</dt><dd>{dateTime(d.due_at)} <span className="tiny faint">{d.sla_hours != null ? `· SLA ${Number(d.sla_hours) < 48 ? d.sla_hours + 'h' : Math.round(d.sla_hours / 24) + ' days'} (${d.priority})` : '· custom time'}</span></dd>
        {d.started_at && <><dt>Started</dt><dd>{dateTime(d.started_at)}</dd></>}
        {d.completed_at && <><dt>Finished</dt><dd>{dateTime(d.completed_at)} <Badge tone={sla.tone}>{sla.label}</Badge></dd></>}
        {(d.watchers || []).length > 0 && <><dt>Kept informed</dt><dd>{d.watchers.map((w) => member(w)?.full_name).filter(Boolean).join(', ')}</dd></>}
      </dl>
      {d.description && <p className="pre todo-desc">{d.description}</p>}

      <h4 className="mt">Checklist {items.length > 0 && <span className="faint tiny">{items.filter((x) => x.done).length}/{items.length}</span>}</h4>
      <div className="todo-checklist">
        {items.map((it, i) => (
          <div key={i} className={cx('todo-item', it.done && 'done')}>
            <button type="button" disabled={!canEdit} onClick={() => saveChecklist(items.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}>{it.done ? <CheckSquare size={17} /> : <Square size={17} />}</button>
            <span className="grow">{it.text}</span>
            {canEdit && <IconBtn icon={X} size={13} title="Remove" onClick={() => saveChecklist(items.filter((_, j) => j !== i))} />}
          </div>
        ))}
        {canEdit && <form className="row gap-xs" onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { saveChecklist([...items, { text: newItem.trim(), done: false }]); setNewItem('') } }}>
          <Input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Add a step…" /><Button size="sm" variant="soft" type="submit" icon={Plus}>Add</Button>
        </form>}
      </div>

      <h4 className="mt">Discussion & history</h4>
      <div className="todo-thread">
        {c.data.map((m) => m.kind === 'activity'
          ? <div key={m.id} className="tiny faint todo-activity">{member(m.author_id)?.full_name || 'System'} · {m.body} · {ago(m.created_at)}</div>
          : (
            <div key={m.id} className="todo-msg">
              <Avatar name={member(m.author_id)?.full_name || '?'} size={26} />
              <div className="grow"><div className="tiny"><b>{member(m.author_id)?.full_name || '—'}</b> <span className="faint">{ago(m.created_at)}</span></div><div className="small pre">{m.body}</div></div>
            </div>))}
        {!c.data.length && <p className="small faint">No comments yet.</p>}
      </div>
      <div className="row gap-xs mt" style={{ alignItems: 'flex-end' }}>
        <div className="grow"><MentionTextarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write an update… use @ to mention someone"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) comment() }} /></div>
        <Button icon={Send} loading={busy} disabled={!body.trim()} onClick={comment}>Send</Button>
      </div>
      {editing && <TodoModal todo={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />}
    </Modal>
  )
}

/** dashboard card: what's on my list */
export function MyTodosCard() {
  const { user } = useAuth()
  const nav = useNavigate()
  const { data } = useData(() => q(supabase.from('todos').select('id,code,title,status,priority,due_at,created_at,completed_at,assignee_id').eq('assignee_id', user.id).in('status', OPEN).order('due_at').limit(50)), [], [])
  if (!data.length) return null
  const late = data.filter((t) => slaState(t).late).length
  return (
    <Card title={<span className="row gap-s">My to-dos <Badge tone={late ? 'red' : 'slate'}>{late ? `${late} overdue` : `${data.length} open`}</Badge></span>} pad={false}
      actions={<Button size="sm" variant="ghost" onClick={() => nav('/todos')}>Open list</Button>} className="mb">
      <div className="list">{data.slice(0, 5).map((t) => (
        <div key={t.id} className="todo-row" onClick={() => nav(`/todos/${t.id}`)}>
          <Circle size={18} className="faint" /><div className="grow ellipsis strong">{t.title}</div><SlaBadge t={t} />
        </div>))}</div>
    </Card>
  )
}
