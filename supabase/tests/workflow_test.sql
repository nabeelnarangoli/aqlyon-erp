-- End-to-end permission & workflow test. Run against a DB with stub + schema applied.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000a','admin@aq.test','{"full_name":"Nabeel"}'),
 ('00000000-0000-0000-0000-00000000000b','mkt@aq.test','{"full_name":"Marketer","role":"marketer"}'),
 ('00000000-0000-0000-0000-00000000000c','des@aq.test','{"full_name":"Designer","role":"designer"}'),
 ('00000000-0000-0000-0000-00000000000d','fin@aq.test','{"full_name":"Finance","role":"finance"}');
-- simulate the admin-users function activating staff with their roles
update public.profiles set active = true, role_id = (select r.id from auth.users u join public.roles r on r.key = u.raw_user_meta_data->>'role' where u.id = profiles.id)
  where exists (select 1 from auth.users u where u.id = profiles.id and u.raw_user_meta_data ? 'role');
select p.email, r.name from public.profiles p left join public.roles r on r.id = p.role_id order by email;

-- earlier steps were written when marketers could handle quotes & suppliers: give them money access until the money test
update public.roles set permissions = array_append(permissions, 'money.view') where key = 'marketer';

create or replace function pg_temp.as_user(u text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u, false); execute 'set role authenticated'; end $$;

-- ===== MARKETER: lead → client → package → task → post
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into leads(id,name,company,phone,source,stage,estimated_value)
  values ('10000000-0000-0000-0000-000000000001','Rahul','Koyilandy Bakes','9999','Instagram','proposal',15000);
insert into interactions(lead_id,type,summary,next_action,next_action_date) values
  ('10000000-0000-0000-0000-000000000001','meeting','Met owner, wants 20 posts/month','Send quote',current_date+1);
select convert_lead('10000000-0000-0000-0000-000000000001') as client_id \gset
select code, name, status from clients;
insert into packages(client_id,name,fee,posts_per_month,reels_per_month,start_date)
  values (:'client_id','Growth Plan',15000,20,4,date_trunc('month',current_date));
insert into design_tasks(id,client_id,title,task_type,assignee_id,due_date)
  values ('20000000-0000-0000-0000-000000000001',:'client_id','Diwali offer post','Social Post','00000000-0000-0000-0000-00000000000c',current_date+2);
insert into content_posts(id,client_id,publish_date,title,status,design_task_id)
  values ('30000000-0000-0000-0000-000000000001',:'client_id',current_date+3,'Diwali offer','client_approval','20000000-0000-0000-0000-000000000001');
insert into approval_links(token,client_id) values ('tok123',:'client_id');
select 'marketer sees invoices count' t, count(*) from invoices;
do $$ begin begin insert into expenses(amount) values (100); raise exception 'FAIL marketer inserted expense';
  exception when insufficient_privilege then raise notice 'ok: marketer blocked from expenses'; end; end $$;
reset role;

-- ===== DESIGNER
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select code, status from design_tasks;
update design_tasks set status='in_progress' where id='20000000-0000-0000-0000-000000000001';
do $$ begin begin update design_tasks set status='approved' where id='20000000-0000-0000-0000-000000000001'; raise exception 'FAIL designer approved';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
insert into task_proofs(task_id,file_path,note) values ('20000000-0000-0000-0000-000000000001','x/v1.png','first draft');
select 'after proof' t, status from design_tasks;
insert into time_logs(task_id,minutes,note) values ('20000000-0000-0000-0000-000000000001',90,'design');
insert into queries(subject,body,to_role_id,task_id) values ('Need logo PNG','Client logo is low res',(select id from roles where key='marketer'),'20000000-0000-0000-0000-000000000001');
select 'designer sees clients' t, count(*) from clients;
select 'designer sees leads' t, count(*) from leads;
select 'designer sees invoices' t, count(*) from invoices;
reset role;

-- ===== MARKETER reviews proof
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select subject, status from queries;
insert into query_replies(query_id,body) select id,'Uploaded to Drive' from queries limit 1;
update task_proofs set status='changes_requested', review_note='Bigger headline' where task_id='20000000-0000-0000-0000-000000000001';
select 'after changes' t, status, revision_count from design_tasks;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
insert into task_proofs(task_id,file_path) values ('20000000-0000-0000-0000-000000000001','x/v2.png');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
update task_proofs set status='approved' where version=2;
select 'after internal approve' t, status from design_tasks;
reset role;

-- ===== CLIENT via portal (anon)
set role anon;
select jsonb_array_length(portal_get('tok123')->'posts') posts, jsonb_array_length(portal_get('tok123')->'proofs') proofs;
select portal_decide('tok123','post','30000000-0000-0000-0000-000000000001','approved','Looks great');
select portal_decide('tok123','proof',(select (portal_get('tok123')->'proofs'->0->>'id')::uuid),'approved','');
select portal_get('bad')->>'error' as bad_token;
reset role;
select 'after client' t, (select status from design_tasks), (select status from content_posts);

-- ===== FINANCE
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select generate_retainer_invoices(current_date) as generated;
select generate_retainer_invoices(current_date) as generated_again;
select number, total, status from invoices;
update invoices set status='sent';
insert into payments(invoice_id,amount,method) select id, 5000, 'UPI' from invoices;
select 'partial' t, amount_paid, status from invoices;
insert into payments(invoice_id,amount,method) select id, 10000, 'Cash' from invoices;
select 'paid' t, amount_paid, status from invoices;
insert into expenses(category,amount) values ('Software/Subscriptions',1200);
insert into quotations(client_id,items,discount) values (:'client_id','[{"description":"Logo","qty":1,"rate":5000},{"description":"Posts","qty":10,"rate":500}]',1000);
select number, subtotal, total from quotations;
select * from v_monthly_finance;
select 'finance sees tasks' t, count(*) from design_tasks;
select 'finance sees leads' t, count(*) from leads;
reset role;

-- ===== notifications
select p.full_name, n.title from notifications n join profiles p on p.id=n.user_id order by n.created_at;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'designer own notifs' t, count(*) from notifications;
do $$ begin begin update profiles set role_id=(select id from roles where key='admin') where id=auth.uid();
  if (select role_id from profiles where id=auth.uid())=(select id from roles where key='admin') then raise exception 'FAIL self-promote'; end if;
  exception when insufficient_privilege then null; end;
  raise notice 'ok: designer cannot self-promote'; end $$;
reset role;
-- ===== SUPPLIER COSTS: logo outsourced for 5K, paid 3K + 2K, allocated to client invoice
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into suppliers(id,name,category) values ('40000000-0000-0000-0000-000000000001','Pixel Studio','Freelance Designer');
insert into supplier_bills(id,supplier_id,title,items) values ('50000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','Logo design','[{"description":"Logo concepts","qty":1,"rate":5000}]');
insert into supplier_bill_allocations(bill_id,client_id,invoice_id,amount) select '50000000-0000-0000-0000-000000000001', client_id, id, 5000 from invoices limit 1;
do $$ begin begin insert into supplier_payments(bill_id,amount) values ('50000000-0000-0000-0000-000000000001',3000); raise exception 'FAIL marketer paid supplier';
  exception when insufficient_privilege then raise notice 'ok: marketer cannot pay suppliers'; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into supplier_payments(bill_id,amount,kind) values ('50000000-0000-0000-0000-000000000001',3000,'advance');
select 'supplier partial' t, number, total, amount_paid, status from supplier_bills;
insert into supplier_payments(bill_id,amount,kind) values ('50000000-0000-0000-0000-000000000001',2000,'final');
select 'supplier paid' t, amount_paid, status from supplier_bills;
select direction, kind, amount from v_money_movements order by direction, kind;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'designer sees supplier bills' t, count(*) from supplier_bills;
reset role;

-- ===== PAYEES: typed vendor becomes a payee; second expense links to the same payee
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into expenses(category, vendor, amount) values ('Rent','Muhyiddin Building',18000), ('Rent','muhyiddin building ',18000);
select 'payee rows' t, count(distinct supplier_id), min(vendor) from expenses where category='Rent';
reset role;

-- self-signup with a forged role must NOT get access
insert into auth.users(id,email,raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000ff','hacker@x.test','{"role":"admin"}');
do $$ begin
  if (select active or role_id is not null from public.profiles where id = '00000000-0000-0000-0000-0000000000ff') then raise exception 'FAIL forged role accepted'; end if;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ff');
select 'forged user sees clients' t, count(*) from clients;
reset role;
-- ===== CUSTOM ROLE: "Social Media Executive" can see calendar + tasks but not finance
insert into roles(name, permissions) values ('Social Media Executive', '{calendar.view,calendar.manage,tasks.view,clients.view}');
update profiles set role_id = (select id from roles where name='Social Media Executive') where email='des@aq.test';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'custom role sees posts' t, count(*) from content_posts;
select 'custom role sees invoices (0)' t, count(*) from invoices;
select 'custom role sees leads (0)' t, count(*) from leads;
do $$ begin begin insert into design_tasks(title) values ('x'); raise exception 'FAIL created task without tasks.manage';
  exception when insufficient_privilege then raise notice 'ok'; end; end $$;
reset role;
-- salary is private
insert into staff_pay(user_id, monthly_salary) values ('00000000-0000-0000-0000-00000000000c', 30000);
select 'auto cost/hour (30000 / (6d x 9h x 52/12))' t, cost_per_hour from staff_pay where user_id='00000000-0000-0000-0000-00000000000c';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'marketer sees designer salary (0)' t, count(*) from staff_pay where user_id='00000000-0000-0000-0000-00000000000c';
select 'marketer gets cost rate only' t, * from staff_cost_rates();
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'designer sees own salary (1)' t, count(*) from staff_pay;
reset role;
-- Administrator role cannot be stripped, last admin cannot be disabled
update roles set permissions='{}' where key='admin';
select 'admin perms kept' t, permissions from roles where key='admin';
do $$ begin begin update profiles set active=false where email='admin@aq.test'; raise exception 'FAIL last admin disabled';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
-- ===== FOUNDER PAID: expense from own account, payable until repaid, then cash out
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into expenses(category, vendor, amount, method, paid_by) values
  ('Software / Subscriptions','Adobe',4230,'Card',(select id from profiles where email='admin@aq.test')),
  ('Travel / Fuel','HP Petrol',800,'Cash',(select id from profiles where email='admin@aq.test'));
select 'payable to founder (5030)' t, sum(amount) from expenses where paid_by is not null and reimbursement_id is null;
select 'founder expense not in cash flow (0)' t, count(*) from v_money_movements where kind like 'Expense%' and amount in (4230,800);
select repay_expenses((select id from profiles where email='admin@aq.test'), array(select id from expenses where vendor='Adobe'), current_date, 'Bank Transfer', 'NEFT-1', null) is not null as repaid;
select 'still payable (800)' t, sum(amount) from expenses where paid_by is not null and reimbursement_id is null;
select 'repayment in cash flow' t, kind, amount from v_money_movements where kind like 'Repaid%';
do $$ begin begin perform repay_expenses((select id from profiles where email='admin@aq.test'), array(select id from expenses where vendor='Adobe'));
  raise exception 'FAIL repaid twice'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
do $$ begin begin delete from expenses where vendor='Adobe'; raise exception 'FAIL deleted repaid expense';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
delete from reimbursements;
select 'undo repayment → payable again (5030)' t, sum(amount) from expenses where paid_by is not null and reimbursement_id is null;
reset role;
-- supplier paid from founder's own account: bill counts as paid, founder is owed, repay both kinds at once
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into supplier_bills(supplier_id, title, items) select id, 'Memento', '[{"description":"Memento","qty":1,"rate":12500}]' from suppliers limit 1;
insert into supplier_payments(bill_id, amount, kind, paid_by) select id, 5000.50, 'advance', (select id from profiles where email='admin@aq.test') from supplier_bills where title='Memento';
select 'bill paid by founder' t, amount_paid, status from supplier_bills where title='Memento';
select 'founder supplier pay not in cash (0)' t, count(*) from v_money_movements where amount = 5000.50;
select repay_expenses((select id from profiles where email='admin@aq.test'), array(select id from expenses where vendor='Adobe'), current_date, 'UPI', null, null,
  array(select id from supplier_payments where amount=5000.50)) is not null as repaid_both;
select 'combined repayment (9230.50)' t, amount from reimbursements;
delete from reimbursements;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin begin perform repay_expenses((select id from profiles where email='admin@aq.test'), array(select id from expenses where vendor='Adobe'));
  raise exception 'FAIL designer repaid'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
reset role;
-- ===== WALK-IN SALE by a team member without finance permissions
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select walkin_sale(null, 'Rasheed', '+91 98470 12345', '[{"description":"Visiting card design","qty":1,"rate":800},{"description":"Printing 100 nos","qty":1,"rate":450.50}]', 50, 1000, 'Cash') ->> 'total' as walkin_total;
select 'designer sees own walk-in invoice' t, number is not null, total, amount_paid, status, sale_channel from invoices;
select 'designer sees own collection' t, amount, method, collected_by = auth.uid() from payments;
select 'clients visible by role' t, count(*) from clients where customer_type = 'regular';
select 'repeat visitor found by phone' t, name, visits, balance from walkin_find('98470 12345');
select walkin_sale(null, 'Rasheed K', '9847012345', '[{"description":"Flex banner","qty":2,"rate":300}]', 0, 600, 'UPI') ->> 'paid' as second_visit_paid;
select 'same customer reused (1 walk-in client)' t, count(*) from clients where customer_type='walkin';
select walkin_collect((select id from invoices where status='partial'), 200.50, 'UPI') as balance_after;
do $$ begin begin perform walkin_collect((select id from invoices where status='paid' limit 1), 10);
  raise exception 'FAIL over-collected'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
do $$ begin begin perform walkin_sale(null, 'X', null, '[{"description":"a","qty":1,"rate":100}]', 0, 500);
  raise exception 'FAIL overpaid sale'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: %', sqlerrm; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'marketer (invoices.view) sees walk-in invoices' t, count(*) from invoices where sale_channel='walkin';
reset role;
select 'finance sees collector' t, p.amount, pr.email from payments p join profiles pr on pr.id = p.collected_by join invoices i on i.id = p.invoice_id where i.sale_channel='walkin' order by p.amount;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'walkin_customer reuses by phone' t, walkin_customer('Someone', '98470-12345') = (select id from clients where customer_type='walkin' limit 1);
select 'walkin_customer creates new' t, walkin_customer('Fresh Visitor', '9000000001') is not null;
reset role;
-- ===== SOCIAL KPIs: marketer records a week, designer (no calendar.manage) cannot
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into social_kpis(client_id, platform, month, week_no, reach, new_followers, post_views, interactions, followers_pct)
  select id, 'Instagram', date_trunc('month', current_date)::date, 1, 380, 1, 1200, 196, 70 from clients where customer_type='regular' limit 1;
insert into social_kpis(client_id, platform, month, week_no, reach) select client_id, platform, month, 1, 400 from social_kpis
  on conflict (client_id, platform, period_start) do update set reach = excluded.reach;
insert into social_kpis(client_id, platform, period_start, period_end, reach, extra) select client_id, 'YouTube', date '2026-09-23', date '2026-09-29', 90, '{"Subscribers": 4}' from social_kpis limit 1;
select 'custom period' t, month, period_start, period_end, extra from social_kpis where platform = 'YouTube';
select 'kpi upsert' t, count(*), max(reach) from social_kpis;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
do $$ begin begin insert into social_kpis(client_id, month, week_no) select id, current_date, 2 from clients limit 1; raise exception 'FAIL finance wrote kpi';
  exception when insufficient_privilege then raise notice 'ok'; end; end $$;
reset role;
-- ===== per-platform post results roll up into the totals
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
update content_posts set results = '[{"platform":"Instagram","url":"https://instagram.com/p/x","reach":300,"views":500,"likes":40,"comments":5,"shares":2,"saves":3},{"platform":"Facebook","url":"https://fb.com/x","reach":120,"likes":10}]'
 where id = (select id from content_posts limit 1);
select 'post results totals' t, published_url, reach, likes, comments from content_posts where jsonb_array_length(results) = 2;
reset role;
-- ===== approvals & mentions
delete from notifications;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into content_posts(client_id, publish_date, title, status) select id, current_date, 'Approval test post', 'internal_review' from clients where customer_type='regular' limit 1;
reset role;
select 'post approval notified (admin gets one)' t, count(*) from notifications n join profiles p on p.id=n.user_id where n.kind='approval' and p.email='admin@aq.test';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
insert into task_comments(task_id, author_id, body) select id, auth.uid(), 'Hey @nabeel please check — and @NoSuchPerson' from design_tasks limit 1;
reset role;
select 'mention' t, p.email, n.kind, n.title from notifications n join profiles p on p.id = n.user_id where n.kind = 'mention';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update content_posts set status = 'client_approval' where title = 'Approval test post';
reset role;
select 'approval cleared after decision (0 unread)' t, count(*) from notifications where kind='approval' and not read and ref_id = (select id from content_posts where title='Approval test post');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'walk-in details filled' t, walkin_customer('Fresh Visitor', '9000000001', null, 'fresh@x.in', 'Vadakara', 'Near bus stand') is not null;
reset role;
select 'details' t, phone, whatsapp, email, city, address from clients where phone = '9000000001';
-- ===== money visibility: marketer (no money.view) loses finance access; finance keeps it
update public.roles set permissions = array_remove(permissions, 'money.view') where key = 'marketer';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'marketer has quotations.manage but no money → has_perm false' t, has_perm('quotations.manage') as allowed, has_perm('tasks.manage') as tasks_ok;
select 'marketer sees invoices (only walk-ins they made)' t, count(*) from invoices where sale_channel <> 'walkin';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select 'finance sees invoices' t, has_perm('invoices.view'), count(*) > 0 from invoices;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'walk-in with salesman + details' t, (walkin_sale(null, 'Salim', '9811112222', '[{"description":"Poster","qty":1,"rate":500}]', 0, 500, 'UPI', null, null,
   null, 'salim@x.in', 'Payyoli', 'Main road', null, 'Ravi (agent)')) ->> 'paid' as paid;
reset role;
select 'saved' t, whatsapp, email, city, address, salesman_name from clients where phone='9811112222';
select 'retainer invoice periods' t, period_month, period_start, period_end from invoices where package_id is not null order by period_start limit 2;
do $$ begin begin update invoices set period_start = '2026-10-31', period_end = '2026-10-01' where id = (select id from invoices limit 1);
  raise exception 'FAIL reversed period'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok'; end; end $$;
-- ===== ON-DEMAND JOBS: designer logs jobs with amounts, bills one on the spot; finance bills the rest at month end
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
insert into client_jobs(client_id, job_date, title, qty, rate, notes) select id, current_date - 3, 'Poster - Friday offer', 1, 600, 'A4 + IG' from clients where customer_type='regular' order by name limit 1;
insert into client_jobs(client_id, job_date, title, qty, rate) select id, current_date - 1, 'Story set', 3, 150 from clients where customer_type='regular' order by name limit 1;
insert into client_jobs(client_id, title, rate) select id, 'Logo touch-up', 1000 from clients where customer_type='regular' order by name limit 1;
select 'designer sees jobs + amounts' t, count(*), sum(amount) from client_jobs;
select 'bill one now, paid' t, (r->>'status') as status, (r->>'paid')::numeric as paid, (r->>'total')::numeric as total
  from (select bill_client_jobs(array[(select id from client_jobs where title='Logo touch-up')], 1000, 'UPI') r) x;
do $$ begin begin perform bill_client_jobs(array[(select id from client_jobs where title='Logo touch-up')]); raise exception 'FAIL double bill';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok'; end; end $$;
do $$ begin begin update client_jobs set rate = 1 where title='Logo touch-up'; if found then raise exception 'FAIL edited billed job'; end if; end; end $$;
select 'designer can open own job invoice' t, count(*) from invoices where sale_channel='jobs';
select 'designer draft request becomes sent' t, (bill_client_jobs(array[(select id from client_jobs where title='Story set')], 0, 'Cash', null, true))->>'status';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select 'finance month-end draft' t, r->>'status', (r->>'total')::numeric from (select bill_client_jobs(array(select id from client_jobs where invoice_id is null), 0, 'Cash', null, true) r) x;
select 'job invoice period+items' t, period_start = current_date - 3, jsonb_array_length(items), items->0->>'details' from invoices where sale_channel='jobs' and status='draft';
update invoices set status='cancelled' where sale_channel='jobs' and status='draft';
select 'cancel frees jobs' t, count(*) from client_jobs where invoice_id is null;
reset role;
-- ===== CLIENT LOGINS: encrypted, role-gated, logged
reset role;
update public.roles set permissions = array_append(permissions, 'credentials.view') where key = 'marketer';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select 'admin saves login' t, credential_save(null, (select id from clients order by name limit 1), 'Instagram', 'Main page', 'brand_official', 'S3cret!pass', 'backup: 1111 2222', 'https://instagram.com/brand_official', 'Linked to owner phone') is not null;
reset role;
select 'stored encrypted' t, (select secret is not null and position('S3cret' in encode(secret, 'escape')) = 0 from client_credentials limit 1);
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select 'admin reveals' t, credential_reveal((select id from client_credentials limit 1))->>'password';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'marketer lists (no secret column)' t, count(*), bool_and(has_password) from client_credentials;
do $$ begin begin perform secret from client_credentials; raise exception 'FAIL marketer read secret column';
  exception when insufficient_privilege then raise notice 'ok'; end; end $$;
select 'marketer reveals' t, credential_reveal((select id from client_credentials limit 1))->>'secret_notes';
do $$ begin begin perform credential_save(null, (select id from clients limit 1), 'Facebook', null, 'x', 'y', null, null, null); raise exception 'FAIL marketer saved';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok'; end; end $$;
do $$ begin begin insert into client_credentials(client_id, platform) select id, 'X' from clients limit 1; raise exception 'FAIL direct insert';
  exception when insufficient_privilege then raise notice 'ok'; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select 'designer sees no logins' t, count(*) from client_credentials;
do $$ begin begin perform credential_reveal((select id from public.client_credentials limit 1)); raise exception 'FAIL designer reveal';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok'; end; end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select 'keep password on edit' t, credential_reveal(credential_save((select id from client_credentials limit 1), null, 'Instagram', 'Main', 'brand2', null, '', null, null))->>'password', (select has_secret_notes from client_credentials limit 1);
select 'log' t, string_agg(action, ',' order by at) from credential_access_log;
reset role;
-- ===== TO-DOS: anyone assigns anyone, SLA, notifications
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
insert into todos(title, assignee_id, priority) values ('Send the Diwali brief to the printer', '00000000-0000-0000-0000-00000000000d', 'urgent');
select 'designer creates; SLA 4h' t, code, round(extract(epoch from due_at - created_at) / 3600) as hours, sla_hours from todos;
reset role;
select 'finance notified' t, title, kind from notifications where user_id = '00000000-0000-0000-0000-00000000000d' and kind = 'todo';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select 'marketer cannot see others to-dos' t, count(*) from todos;
insert into todos(title) values ('My own reminder');
select 'personal to-do assigned to self' t, assignee_id = '00000000-0000-0000-0000-00000000000b' from todos where title = 'My own reminder';
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
insert into todo_comments(todo_id, body) select id, 'On it — @Nabeel please check the size' from todos where code = 'TD-0001';
update todos set status = 'done' where code = 'TD-0001';
select 'done stamps' t, completed_at is not null, completed_at <= due_at as on_time from todos where code = 'TD-0001';
reset role;
select 'creator told done + comment' t, string_agg(title, ' | ' order by created_at) from notifications where user_id = '00000000-0000-0000-0000-00000000000c' and ref_id = (select id from todos where code = 'TD-0001');
select 'activity log' t, string_agg(body, ' | ' order by created_at) from todo_comments where todo_id = (select id from todos where code = 'TD-0001');
-- SLA sweep: one nearly due, one missed, one escalated
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into todos(title, assignee_id, due_at) values ('Nearly due', '00000000-0000-0000-0000-00000000000c', now() + interval '20 minutes');
insert into todos(title, assignee_id, due_at) values ('Missed', '00000000-0000-0000-0000-00000000000c', now() - interval '1 hour');
reset role;
insert into todos(title, created_by, assignee_id, due_at) values ('Long overdue', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', now() - interval '30 hours');
update todos set created_at = now() - interval '3 hours' where title = 'Nearly due';
select 'sweep' t, todo_sla_sweep() as alerts, todo_sla_sweep() as second_run;
select 'sla alerts' t, string_agg(split_part(title, ' · ', 1) || '>' || (select full_name from profiles where id = user_id), ', ' order by title) from notifications where kind = 'sla';
update todos set priority = 'low' where title = 'My own reminder';
select 'priority moves SLA' t, round(extract(epoch from due_at - created_at) / 3600) from todos where title = 'My own reminder';
select 'ALL TESTS PASSED' as result;
