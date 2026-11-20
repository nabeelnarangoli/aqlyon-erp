import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Download, Wallet, ArrowDownLeft, ArrowUpRight, Scale, Pencil, Trash2, Undo2 } from 'lucide-react'
import { supabase, q } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import { useData, useLocal } from '../../lib/hooks'
import { PAYMENT_METHODS } from '../../lib/constants'
import { money, money2, date, monthStart, monthEnd, downloadCSV, todayISO } from '../../lib/format'
import { PageHeader, Button, Stat, Select, ClientSelect, MemberSelect, Input, Loading, Empty, Badge, Tabs, IconBtn, useToast, useAction } from '../../components/ui'
import { PaymentModal } from './Invoices'
import { WorkOrderView, SupplierPaymentModal } from './Suppliers'
import { ExpenseModal } from './Expenses'
import DateRange from '../../components/DateRange'

export default function Payments() {
  const [tab, setTab] = useLocal('payments.tab', 'ledger')
  const [from, setFrom] = useState(monthStart())
  const [to, setTo] = useState(monthEnd())
  const [method, setMethod] = useState('')
  const [client, setClient] = useState('')
  const [by, setBy] = useState('')
  const [adding, setAdding] = useState(false)
  const [bill, setBill] = useState(null)
  const { member, team, has } = useAuth()
  const nav = useNavigate()
  const { confirm, toast } = useToast()
  const [, run] = useAction()
  const [fix, setFix] = useState(null)   // { kind: 'in' | 'sup' | 'exp', row, invoice?, bill? } — correcting an entry
  const { data, loading, reload } = useData(async () => {
    const [inc, out, exp, reimb] = await Promise.all([
      q(supabase.from('payments').select('*, invoices(number), clients(name)').gte('paid_on', from).lte('paid_on', to).order('paid_on', { ascending: false })),
      q(supabase.from('supplier_payments').select('*, suppliers(name), supplier_bills(id,number,title, supplier_bill_allocations(client_id, amount, clients(name)))').gte('paid_on', from).lte('paid_on', to).order('paid_on', { ascending: false })),
      // costs paid from a founder's / staff member's own account are listed, but leave company cash only when repaid
      q(supabase.from('expenses').select('*, clients(name)').gte('spent_on', from).lte('spent_on', to).order('spent_on', { ascending: false })),
      q(supabase.from('reimbursements').select('*').gte('paid_on', from).lte('paid_on', to).order('paid_on', { ascending: false }))
    ])
    return { inc, out, exp, reimb }
  }, [from, to], { inc: [], out: [], exp: [], reimb: [] })

  // the running position from the very first entry: opening balance before the period, and where things stand today
  const pos = useData(async () => {
    const [pi, po, pe, pr] = await Promise.all([
      q(supabase.from('payments').select('amount,paid_on')),
      q(supabase.from('supplier_payments').select('amount,paid_on,paid_by')),
      q(supabase.from('expenses').select('amount,spent_on,paid_by')),
      q(supabase.from('reimbursements').select('amount,paid_on'))
    ])
    const net = (upto, strict) => {
      const ok = (d) => (strict ? d < upto : d <= upto)
      const sum = (xs, k) => xs.filter((x) => ok(x[k])).reduce((a, x) => a + Number(x.amount), 0)
      return { all: sum(pi, 'paid_on') - sum(po, 'paid_on') - sum(pe, 'spent_on'),
        company: sum(pi, 'paid_on') - sum(po.filter((x) => !x.paid_by), 'paid_on') - sum(pe.filter((x) => !x.paid_by), 'spent_on') - sum(pr, 'paid_on') }
    }
    return { opening: net(from, true), today: net(todayISO(), false) }
  }, [from, data], null)
  const filtered = !!(method || client || by)
  const opening = filtered ? 0 : pos.data?.opening.all || 0
  const custOf = (p) => (p.supplier_bills?.supplier_bill_allocations || []).map((a) => a.clients?.name).filter(Boolean).join(', ')
  const inc = useMemo(() => data.inc.filter((p) => (!method || p.method === method) && (!client || p.client_id === client) && (!by || (by === '__company' ? !p.collected_by : p.collected_by === by))), [data.inc, method, client, by])
  const out = useMemo(() => data.out.filter((p) => (!method || p.method === method) && (!client || (p.supplier_bills?.supplier_bill_allocations || []).some((a) => a.client_id === client))), [data.out, method, client])
  const exp = useMemo(() => data.exp.filter((e) => (!method || e.method === method) && (!client || e.client_id === client)), [data.exp, method, client])
  const tIn = inc.reduce((a, p) => a + Number(p.amount), 0)
  const outCo = out.filter((p) => !p.paid_by), outOwn = out.filter((p) => p.paid_by)
  // business view: money spent on the company counts when it is spent, whoever's account paid it
  const sum = (xs) => xs.reduce((a, x) => a + Number(x.amount), 0)
  const tSup = sum(out)
  const reimb = useMemo(() => data.reimb.filter((r) => (!method || r.method === method) && !client), [data.reimb, method, client])
  const expCo = exp.filter((e) => !e.paid_by), expOwn = exp.filter((e) => e.paid_by)
  const tExp = sum(exp)
  const tReimb = sum(reimb)
  const own = [...outOwn, ...expOwn]
  const tOwn = own.reduce((a, x) => a + Number(x.amount), 0)
  const tOwnDue = own.filter((x) => !x.reimbursement_id).reduce((a, x) => a + Number(x.amount), 0)
  const ownTag = (x) => `Paid by ${(member(x.paid_by)?.full_name || 'team member').split(' ')[0]} · ${x.reimbursement_id ? 'repaid' : 'to repay'}`

  const ledger = useMemo(() => {
    const rows = [
      ...inc.map((p) => ({ src: 'in', rec: p, id: p.id, d: p.paid_on, dir: 'in', kind: 'Customer payment', who: p.clients?.name, whoLink: p.client_id && `/clients/${p.client_id}`, ref: p.invoices?.number, refLink: p.invoice_id && `/finance/invoices/${p.invoice_id}`, method: p.method + (member(p.collected_by) ? ` · ${member(p.collected_by).full_name.split(' ')[0]}` : ''), note: p.reference, amt: Number(p.amount) })),
      ...out.map((p) => ({ src: 'sup', rec: p, id: p.id, d: p.paid_on, dir: p.paid_by ? 'own' : 'out', own: p.paid_by && ownTag(p), kind: `Supplier · ${p.kind}`, who: p.suppliers?.name, whoLink: `/finance/suppliers/${p.supplier_id}`, forWho: custOf(p), ref: p.supplier_bills?.number, bill: p.supplier_bills?.id, method: p.method, note: p.reference, amt: Number(p.amount) })),
      ...exp.map((e) => ({ src: 'exp', rec: e, id: e.id, d: e.spent_on, dir: e.paid_by ? 'own' : 'out', own: e.paid_by && ownTag(e), kind: `Expense · ${e.category}`, who: e.vendor, whoLink: e.supplier_id && `/finance/suppliers/${e.supplier_id}`, forWho: e.clients?.name, method: e.method, note: e.description, amt: Number(e.amount) })),
      ...reimb.map((r) => ({ src: 'settle', rec: r, id: r.id, d: r.paid_on, dir: 'settle', kind: 'Repaid to founder / staff', who: member(r.person_id)?.full_name || 'Team member', whoLink: '/finance/expenses', method: r.method, note: r.reference || r.note, amt: Number(r.amount) }))
    ].sort((a, b) => a.d.localeCompare(b.d) || (a.dir === 'in' ? -1 : 1))
    let bal = opening
    return rows.map((r) => ({ ...r, bal: (bal += r.dir === 'in' ? r.amt : r.dir === 'settle' ? 0 : -r.amt) })).reverse()
  }, [inc, out, exp, reimb, member, opening])

  // correcting a mistake: open the same form the entry was made with, already filled in
  const can = (src) => (src === 'in' ? has('payments.manage') : src === 'sup' ? has('suppliers.pay') : src === 'exp' ? has('expenses.manage') : has('expenses.manage', 'suppliers.pay'))
  const editRow = (src, rec) => run(async () => {
    if (src === 'in') {
      const invoice = rec.invoice_id ? await q(supabase.from('v_invoice_status').select('*').eq('id', rec.invoice_id).single()) : null
      setFix({ kind: 'in', row: rec, invoice })
    } else if (src === 'sup') {
      const bill = await q(supabase.from('supplier_bills').select('*, suppliers(name)').eq('id', rec.bill_id).single())
      setFix({ kind: 'sup', row: rec, bill })
    } else if (src === 'exp') setFix({ kind: 'exp', row: rec })
  })
  const delRow = async (src, rec) => {
    if (src === 'settle') { nav('/finance/expenses'); return }
    if (rec.reimbursement_id) { toast('This was paid personally and has already been repaid. Undo that repayment first (Expenses → Repay founder / staff → Undo repayment), then delete it.', 'error'); return }
    const what = src === 'in' ? `the payment of ${money2(rec.amount)} from ${rec.clients?.name || 'the customer'}` : src === 'sup' ? `the payment of ${money2(rec.amount)} to ${rec.suppliers?.name || 'the supplier'}` : `the expense of ${money2(rec.amount)}${rec.vendor ? ` (${rec.vendor})` : ''}`
    if (!(await confirm(`Delete ${what}? This can't be undone — you can record it again if needed.`, { danger: true, okText: 'Delete' }))) return
    run(async () => {
      if (src === 'exp' && rec.receipt_path) await supabase.storage.from('receipts').remove([rec.receipt_path])
      await q(supabase.from(src === 'in' ? 'payments' : src === 'sup' ? 'supplier_payments' : 'expenses').delete().eq('id', rec.id))
      reload()
    }, 'Deleted')
  }
  const Actions = ({ src, rec }) => (can(src) ? (
    <td className="nowrap right" onClick={(e) => e.stopPropagation()}>
      {src === 'settle'
        ? <IconBtn icon={Undo2} size={14} title="Change or undo this repayment on the Expenses page" onClick={() => nav('/finance/expenses')} />
        : <><IconBtn icon={Pencil} size={14} title="Edit" onClick={() => editRow(src, rec)} /><IconBtn icon={Trash2} size={14} title="Delete" onClick={() => delRow(src, rec)} /></>}
    </td>) : <td />)

  const csv = () => downloadCSV(`cash-flow-${from}-to-${to}.csv`, [...ledger].reverse().map((r) => ({ date: r.d, type: r.kind, party: r.who, for_customer: r.forWho || '', reference: r.ref || '', method: r.method, money_in: r.dir === 'in' ? r.amt : '', money_out: r.dir === 'out' || r.dir === 'own' ? r.amt : '', paid_personally: r.dir === 'own' ? 'yes' : '', repayment_to_founder: r.dir === 'settle' ? r.amt : '', note: r.own || '', running_balance: r.bal })))

  return (
    <>
      <PageHeader title="Payments & cash flow" subtitle="Money received from customers and paid to suppliers, side by side."
        actions={<>
          <Button variant="outline" icon={Download} onClick={csv}>Export</Button>
          <Link className="btn btn-outline" to="/finance/work-orders"><ArrowUpRight size={16} />Pay a supplier</Link>
          <Button icon={Plus} onClick={() => setAdding(true)}>Record customer payment</Button>
        </>} />
      <div className="filters">
        <DateRange from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <ClientSelect value={client} onChange={(v) => setClient(v || '')} placeholder="All customers" includeInactive />
        <Select options={PAYMENT_METHODS} value={method} onChange={(v) => setMethod(v || '')} placeholder="All methods" />
        {tab === 'in' && <Select options={[{ id: '__company', label: 'Company account' }, ...team.filter((m) => m.active).map((m) => ({ id: m.id, label: m.full_name }))]} value={by} onChange={(v) => setBy(v || '')} placeholder="Received by anyone" />}
      </div>
      <div className="stats">
        <Stat label="Money in" value={money(tIn)} sub={`${inc.length} customer payments`} icon={ArrowDownLeft} onClick={() => setTab('in')} />
        <Stat label="Paid to suppliers" value={money(tSup)} sub={outOwn.length ? `${money(sum(outCo))} company · ${money(sum(outOwn))} paid personally` : `${outCo.length} payments`} icon={ArrowUpRight} tone="orange" onClick={() => setTab('out')} />
        <Stat label="Other expenses" value={money(tExp)} sub={expOwn.length ? `${money(sum(expCo))} company · ${money(sum(expOwn))} paid personally` : `${exp.length} entries`} icon={Wallet} tone="red" />
        {own.length > 0 && <Stat label="Paid personally (founder / staff)" value={money(tOwn)} sub={tOwnDue ? `${money(tOwnDue)} still owed to them${tReimb ? ` · ${money(tReimb)} repaid` : ''}` : 'All repaid'} icon={Wallet} tone="amber" onClick={() => nav('/finance/expenses')} />}
        <Stat label="Cash position today" value={pos.data ? money(pos.data.today.all) : '…'}
          sub={pos.data ? `This period ${money(tIn - tSup - tExp)} · company account alone ${money(pos.data.today.company)} today` : ''}
          icon={Scale} tone={(pos.data?.today.all ?? 0) >= 0 ? 'teal' : 'red'} onClick={() => setTab('ledger')} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'ledger', label: 'All movements', count: ledger.length }, { id: 'in', label: 'Received from customers', count: inc.length }, { id: 'out', label: 'Paid to suppliers', count: out.length }]} />
      {loading ? <Loading /> : tab === 'ledger' ? (
        ledger.length === 0 ? <Empty icon={Wallet} title="No money movements in this period" /> : (
          <div className="card table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Movement</th><th>Party</th><th>For customer</th><th>Ref</th><th className="num">In</th><th className="num">Out</th><th className="num">Balance</th><th /></tr></thead>
            <tbody>{ledger.map((r) => (
              <tr key={r.dir + r.id} className={r.bill ? 'click' : ''} onClick={() => r.bill && setBill(r.bill)}>
                <td className="nowrap">{date(r.d)}</td>
                <td><Badge tone={r.dir === 'in' ? 'green' : r.dir === 'own' ? 'amber' : r.kind.startsWith('Supplier') ? 'orange' : 'slate'}>{r.dir === 'in' ? '↓ In' : r.dir === 'own' ? '↑ Out · personal' : r.dir === 'settle' ? '⇄ Settlement' : '↑ Out'}</Badge> <span className="small">{r.kind}</span>{r.own && <div className="tiny" style={{ color: 'var(--amber, #b45309)' }}>{r.own}</div>}{r.dir === 'settle' && <div className="tiny faint">Repays spending already counted above — doesn't change the total</div>}</td>
                <td className="cell-title">{r.whoLink ? <Link to={r.whoLink} onClick={(e) => e.stopPropagation()} title="Open account statement">{r.who}</Link> : r.who || '—'}</td>
                <td className="small">{r.dir === 'in' ? r.who : r.forWho || <span className="faint">—</span>}</td>
                <td className="small">{r.refLink ? <Link to={r.refLink} onClick={(e) => e.stopPropagation()}>{r.ref}</Link> : r.ref || r.note || '—'}</td>
                <td className="num" style={{ color: 'var(--green-d)' }}>{r.dir === 'in' ? money2(r.amt) : ''}</td>
                <td className="num" style={{ color: r.dir === 'settle' ? 'var(--text-3)' : 'var(--red)' }}>{r.dir === 'out' || r.dir === 'own' ? money2(r.amt) : r.dir === 'settle' ? <span title="Repayment to a founder / staff member — the spending was counted when it happened">({money2(r.amt)})</span> : ''}</td>
                <td className="num strong">{money2(r.bal)}</td>
                <Actions src={r.src} rec={r.rec} />
              </tr>))}
              {!filtered && pos.data && <tr style={{ background: 'var(--surface-2)' }}><td className="nowrap">{date(from)}</td><td colSpan={6} className="strong">Opening balance (everything before this period)</td><td className="num strong">{money2(opening)}</td><td /></tr>}</tbody>
            <tfoot><tr><td colSpan={5}>Total</td><td className="num">{money2(tIn)}</td><td className="num">{money2(tSup + tExp)}</td><td className="num">{money2(opening + tIn - tSup - tExp)}</td><td /></tr></tfoot>
          </table></div>
        )
      ) : tab === 'in' ? (
        inc.length === 0 ? <Empty icon={Wallet} title="No customer payments in this period" /> : (
          <div className="card table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Customer</th><th>Invoice</th><th>Method</th><th>Received by</th><th>Reference</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>{inc.map((p) => (
              <tr key={p.id}>
                <td className="nowrap">{date(p.paid_on)}</td><td className="cell-title">{p.client_id ? <Link to={`/clients/${p.client_id}`}>{p.clients?.name}</Link> : '—'}</td>
                <td>{p.invoice_id ? <Link to={`/finance/invoices/${p.invoice_id}`}>{p.invoices?.number}</Link> : <Badge tone="amber">On account</Badge>}</td>
                <td>{p.method}</td><td className="small">{member(p.collected_by)?.full_name || <span className="faint">Company account</span>}</td><td className="small muted">{p.reference || p.note || '—'}</td><td className="num strong">{money2(p.amount)}</td>
                <Actions src="in" rec={p} />
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={6}>Total</td><td className="num">{money2(tIn)}</td><td /></tr></tfoot>
          </table></div>
        )
      ) : (
        out.length === 0 ? <Empty icon={Wallet} title="No supplier payments in this period">Open a supplier work order and press “Pay supplier”.</Empty> : (
          <div className="card table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Supplier</th><th>Work order</th><th>For customer</th><th>Type</th><th>Method</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>{out.map((p) => (
              <tr key={p.id} className="click" onClick={() => p.supplier_bills?.id && setBill(p.supplier_bills.id)}>
                <td className="nowrap">{date(p.paid_on)}</td><td className="cell-title"><Link to={`/finance/suppliers/${p.supplier_id}`} onClick={(e) => e.stopPropagation()}>{p.suppliers?.name}</Link></td>
                <td><div>{p.supplier_bills?.title}</div><div className="cell-sub">{p.supplier_bills?.number}</div>{p.paid_by && <Badge tone="amber">{ownTag(p)}</Badge>}</td>
                <td className="small">{custOf(p) || <span className="faint">Internal</span>}</td>
                <td><Badge tone={p.kind === 'final' ? 'green' : 'blue'}>{p.kind}</Badge></td><td>{p.method}{p.reference && <div className="cell-sub">{p.reference}</div>}</td>
                <td className="num strong">{money2(p.amount)}</td>
                <Actions src="sup" rec={p} />
              </tr>))}</tbody>
            <tfoot><tr><td colSpan={6}>Total</td><td className="num">{money2(tSup)}</td><td /></tr></tfoot>
          </table></div>
        )
      )}
      {adding && <PaymentModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload() }} />}
      {bill && <WorkOrderView id={bill} onClose={() => { setBill(null); reload() }} />}
      {fix?.kind === 'in' && <PaymentModal invoice={fix.invoice} payment={fix.row} onClose={() => setFix(null)} onSaved={() => { setFix(null); reload() }} />}
      {fix?.kind === 'sup' && <SupplierPaymentModal bill={fix.bill} preset={fix.row} onClose={() => setFix(null)} onSaved={() => { setFix(null); reload() }} />}
      {fix?.kind === 'exp' && <ExpenseModal exp={fix.row} onClose={() => setFix(null)} onSaved={() => { setFix(null); reload() }} />}
    </>
  )
}
