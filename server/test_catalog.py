import io
import json
import os
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
import admin_recovery
import link_tracking
import catalog
import import_catalog

TEMP=tempfile.TemporaryDirectory()
os.environ['MAGELLE_DB']=str(Path(TEMP.name)/'template.db')
os.environ['MAGELLE_SESSION_SECRET']='catalog-test-only-secret'
os.environ['MAGELLE_ADMIN_PASSWORD']='catalog-test-only-password'
import app

class ClosingConnection(sqlite3.Connection):
    def __exit__(self,*args):
        try: return super().__exit__(*args)
        finally: self.close()

class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.directory=tempfile.TemporaryDirectory(); self.path=Path(self.directory.name)/'admin.db'
        source=sqlite3.connect(os.environ['MAGELLE_DB'])
        target=sqlite3.connect(self.path)
        source.backup(target);target.close()
        source.close()
        with self.db() as con:
            con.execute("UPDATE products SET price_uah=4200,status='stock',lifecycle='active'")
            con.execute("INSERT INTO orders(customer_name,phone,total_uah) VALUES('Existing order','TEST',4200)")
            con.execute("INSERT INTO order_items(order_id,sku,qty,price_uah,base_sku) VALUES(1,'MG-OF-VYR-GRA',1,4200,'MG-OF-VYR-GRA')")
        ts=str(int(time.time())); self.cookie=ts+'.'+catalog.secret_sign(app.SECRET,ts)
        self.csrf=catalog.secret_sign(app.SECRET,'csrf:'+self.cookie)
        # Existing order-history tests use immutable catalog prices, even during
        # a real Black Friday window. Promotion has dedicated tests below.
        self._baseline_promotion=patch.object(catalog,'black_friday_active',return_value=False)
        self._baseline_promotion.start()
        self.addCleanup(self._baseline_promotion.stop)
    def tearDown(self): self.directory.cleanup()
    def db(self):
        con=sqlite3.connect(self.path,factory=ClosingConnection); con.row_factory=sqlite3.Row; con.execute('PRAGMA foreign_keys=ON');return con
    def request(self,path,method='GET',data=None,csrf=True,cookie=True):
        if path=='/api/orders' and method=='POST' and data is not None:
            data={'delivery_method':'pickup',**data}
        raw=json.dumps(data or {}).encode()
        environ={'PATH_INFO':path,'REQUEST_METHOD':method,'CONTENT_LENGTH':str(len(raw)),'wsgi.input':io.BytesIO(raw),
                 'HTTP_HOST':'api.magelle.com.ua','HTTP_ORIGIN':'https://api.magelle.com.ua','REMOTE_ADDR':'TEST'}
        if cookie: environ['HTTP_COOKIE']='magelle_admin='+self.cookie
        if csrf: environ['HTTP_X_CSRF_TOKEN']=self.csrf
        try:return catalog.route(environ,self.db,app.SECRET,app.ADMIN_PASSWORD,app.body_json,lambda _:None)
        except catalog.ApiError as e:return e.status,{'error':e.code},[]
    def import_data(self):
        with self.db() as con:
            report=import_catalog.import_rows(con,Path(__file__).parent.parent)
            con.execute('UPDATE catalog_meta SET enabled=1 WHERE id=1')
            return report
    def first_product(self,variant=False):
        with self.db() as con:return catalog.decoded(con.execute('SELECT * FROM products WHERE design_id IS '+('NOT NULL' if variant else 'NULL')+' ORDER BY sku LIMIT 1').fetchone())
    def test_legacy_design_routes_repair_is_guarded_and_idempotent(self):
        from sys import path
        path.insert(0, str(Path(__file__).parent.parent / 'scripts'))
        from site_contract import CANONICAL_DESIGNS
        self.import_data()
        with self.db() as con:
            for did, (old, new) in catalog.LEGACY_DESIGN_ROUTES.items():
                self.assertEqual(new, CANONICAL_DESIGNS[did]['path'])
                con.execute('UPDATE designs SET pdp_url=? WHERE id=?', (old, did))
            # An independently edited route is outside the migration's scope.
            skip = 'design-AS-CNT-DEL'
            con.execute('UPDATE designs SET pdp_url=? WHERE id=?', ('/custom.html', skip))
            before = {r['id']: dict(r) for r in con.execute('SELECT * FROM designs')}
            products = [tuple(r) for r in con.execute('SELECT * FROM products ORDER BY sku')]
            orders = [tuple(r) for r in con.execute('SELECT * FROM orders ORDER BY id')]
            self.assertEqual(catalog.repair_legacy_design_routes(con), 5)
            for row in con.execute('SELECT * FROM designs'):
                old = before[row['id']]
                expected = catalog.LEGACY_DESIGN_ROUTES.get(row['id'])
                changed = expected and row['id'] != skip
                self.assertEqual(row['pdp_url'], expected[1] if changed else old['pdp_url'])
                for key in old:
                    if key not in ('pdp_url','version','updated_at'):
                        self.assertEqual(row[key], old[key], (row['id'], key))
            self.assertEqual(catalog.repair_legacy_design_routes(con), 0)
            self.assertEqual(products, [tuple(r) for r in con.execute('SELECT * FROM products ORDER BY sku')])
            self.assertEqual(orders, [tuple(r) for r in con.execute('SELECT * FROM orders ORDER BY id')])
            self.assertEqual(con.execute("SELECT COUNT(*) FROM catalog_audit WHERE action='repair_canonical_route'").fetchone()[0],5)

    def test_carrier_shipping_excluded_from_order_total(self):
        p=self.first_product()
        payload={'customer_name':'QA','phone':'0501234567','items':[{'sku':p['sku'],'qty':2}]}
        self.assertEqual(self.request('/api/order-policy',cookie=False)[1]['delivery_prices_uah'],{'nova_poshta':None,'pickup':0})
        for method,delivery,amount in [('nova_poshta','QA city / branch',None),('pickup','',0)]:
            data={**payload,'delivery_method':method,'delivery':delivery,'expected_total_uah':8400,'shipping_uah':1}
            status,res,_=self.request('/api/orders','POST',data,cookie=False)
            self.assertEqual(status,201)
            self.assertEqual(res['subtotal_uah'],8400)
            self.assertEqual(res['shipping_uah'],amount)
            self.assertEqual(res['total_uah'],8400)
            row=next(o for o in self.request('/api/admin/orders')[1] if o['id']==res['order_id'])
            self.assertEqual(row['shipping_uah'],amount)
            self.assertEqual(row['delivery_method'],method)
            self.assertEqual(row['payment_status'],'unpaid')
            self.assertEqual(row['total_uah'],8400)
            message=app.build_telegram_order_message(row,row['items'])
            if method=='nova_poshta':
                self.assertIn('при отриманні за тарифами перевізника',message)
                self.assertNotIn('300 грн',message)
            else:
                self.assertIn('Вартість доставки:</b> 0 грн',message)
        for invalid in ({'delivery_method':''},{'delivery_method':'bad'},{'delivery_method':'nova_poshta','delivery':''}):
            self.assertEqual(self.request('/api/orders','POST',{**payload,**invalid},cookie=False)[0],400)
        self.assertEqual(self.request('/api/orders','POST',{**payload,'delivery_method':'nova_poshta','delivery':'QA','expected_total_uah':8700},cookie=False)[0],409)
        old=next(o for o in self.request('/api/admin/orders')[1] if o['id']==1)
        self.assertIsNone(old['shipping_uah'])
        self.assertEqual(old['total_uah'],4200)
    def test_np_branch_checked_and_persisted(self):
        sku=self.first_product()['sku']
        data={'customer_name':'QA','phone':'0501234567','items':[{'sku':sku,'qty':1}],
              'delivery_method':'nova_poshta','delivery_mode':'branch','delivery_city_ref':'fake-city',
              'delivery_branch_ref':'fake-branch','delivery':'Untrusted text','expected_total_uah':4200}
        with patch.dict(os.environ,{'MAGELLE_NP_DIRECTORY':'1'}), patch.object(catalog.np_directory,'resolve',return_value=({'ref':'fake-city','name':'Дніпро'},{'ref':'fake-branch','label':'Відділення №1'})) as resolver:
            self.assertTrue(self.request('/api/order-policy',cookie=False)[1]['nova_poshta_directory'])
            status,result,_=self.request('/api/orders','POST',data,cookie=False)
            self.assertEqual(status,201)
            resolver.assert_called_once_with('fake-city','fake-branch')
            order=next(o for o in self.request('/api/admin/orders')[1] if o['id']==result['order_id'])
            self.assertEqual(order['delivery_city_ref'],'fake-city')
            self.assertEqual(order['delivery_branch_ref'],'fake-branch')
            self.assertEqual(order['delivery'],'Нова пошта: Дніпро, Відділення №1')
            self.assertEqual(order['payment_status'],'unpaid')
            self.assertEqual(order['total_uah'],4200)
            self.assertIsNone(order['shipping_uah'])
        with patch.dict(os.environ,{'MAGELLE_NP_DIRECTORY':'0'}):
            self.assertEqual(self.request('/api/orders','POST',data,cookie=False)[0],503)
        with patch.dict(os.environ,{'MAGELLE_NP_DIRECTORY':'1'}),patch.object(catalog.np_directory,'resolve',side_effect=catalog.np_directory.DirectoryError('branch_unavailable')):
            self.assertEqual(self.request('/api/orders','POST',data,cookie=False)[0],400)
        self.assertEqual(self.request('/api/orders','POST',{**data,'delivery_method':'pickup'},cookie=False)[0],400)

    def test_np_manual_and_pickup_preserved(self):
        sku=self.first_product()['sku']
        data={'customer_name':'QA','phone':'0501234567','items':[{'sku':sku,'qty':1}],
              'delivery_method':'nova_poshta','delivery_mode':'manual','delivery':'QA manual'}
        with patch.dict(os.environ,{'MAGELLE_NP_DIRECTORY':'1'}):
            status,res,_=self.request('/api/orders','POST',data,cookie=False)
            self.assertEqual(status,201)
            order=next(o for o in self.request('/api/admin/orders')[1] if o['id']==res['order_id'])
            self.assertIsNone(order['delivery_city_ref'])
            self.assertIsNone(order['delivery_branch_ref'])
            self.assertEqual(order['delivery'],'Нова пошта: QA manual')

    def test_liqpay_sandbox_ledger_no_paid_or_ga4(self):
        import base64, hashlib
        import liqpay_checkout as lp
        import liqpay_ledger as ledger
        sku=self.first_product()['sku']
        data={'customer_name':'QA','phone':'0501234567','items':[{'sku':sku,'qty':1}],
              'delivery_method':'pickup','payment_method':'liqpay_sandbox','expected_total_uah':4200}
        env={'MAGELLE_ENVIRONMENT':'staging','MAGELLE_LIQPAY_SANDBOX':'1',
             'MAGELLE_LIQPAY_PUBLIC_KEY':'sandbox_test','MAGELLE_LIQPAY_PRIVATE_KEY':'test_key',
             'MAGELLE_LIQPAY_CALLBACK_URL':'https://api-staging.magelle.com.ua/api/payments/liqpay/callback',
             'MAGELLE_LIQPAY_RETURN_URL':'https://staging.magelle.com.ua/checkout-result.html'}
        with patch.dict(os.environ,env):
            self.assertTrue(self.request('/api/order-policy',cookie=False)[1]['liqpay_sandbox'])
            status,result,_=self.request('/api/orders','POST',data,cookie=False)
            self.assertEqual(status,201)
            payment=result['payment']
            body=json.loads(base64.b64decode(payment['form']['data']))
            self.assertEqual(body['amount'],'4200.00')
            self.assertEqual(body['sandbox'],1)
            token=payment['status_token']
            self.assertEqual(self.request('/api/payments/liqpay/status','POST',{'token':token},cookie=False)[1]['state'],'created')
            cfg=ledger.sandbox_config()
            with self.db() as con:
                att=con.execute('SELECT * FROM liqpay_attempts WHERE order_id=?',(result['order_id'],)).fetchone()
                self.assertEqual(att['status_token_hash'],hashlib.sha256(token.encode()).hexdigest())
                payload={**body,'payment_id':123456,'status':'sandbox'}
                encoded=lp.b64(json.dumps(payload).encode())
                sig=lp.sign(cfg.private_key,encoded)
                self.assertEqual(ledger.callback(con,cfg,encoded,sig)['state'],'sandbox_success')
                self.assertEqual(ledger.callback(con,cfg,encoded,sig)['state'],'sandbox_success')
                with self.assertRaises(lp.PaymentError):
                    ledger.callback(con,cfg,encoded,'invalid')
                row=con.execute('SELECT * FROM orders WHERE id=?',(result['order_id'],)).fetchone()
                self.assertEqual(row['payment_status'],'unpaid')
                self.assertFalse(row['ga4_client_id'])
                self.assertIsNone(row['ga4_purchase_sent_at'])
            self.assertEqual(self.request('/api/payments/liqpay/status','POST',{'token':token},cookie=False)[1]['state'],'sandbox_success')
            self.assertEqual(self.request('/api/orders','POST',{**data,'expected_total_uah':1},cookie=False)[0],409)
            with self.db() as con:
                con.execute("UPDATE products SET status='preorder' WHERE sku=?",(sku,))
            self.assertEqual(self.request('/api/orders','POST',data,cookie=False)[0],409)
        with patch.dict(os.environ,{'MAGELLE_ENVIRONMENT':'production','MAGELLE_LIQPAY_SANDBOX':'1'}):
            self.assertFalse(self.request('/api/order-policy',cookie=False)[1]['liqpay_sandbox'])
            self.assertEqual(self.request('/api/orders','POST',data,cookie=False)[0],503)
        with patch.dict(os.environ,{**env,'MAGELLE_LIQPAY_PUBLIC_KEY':'live_key'}):
            self.assertFalse(self.request('/api/order-policy',cookie=False)[1]['liqpay_sandbox'])

    def test_order_contact_channel(self):
        sku=self.first_product()['sku']
        payload={'customer_name':'QA','phone':'0501234567','items':[{'sku':sku,'qty':1}]}
        self.assertEqual(self.request('/api/orders','POST',{**payload,'contact_channel':'invalid'},cookie=False)[0],400)
        for channel in ('viber','telegram','whatsapp','sms','phone',''):
            data={**payload,'contact_channel':channel} if channel else payload
            status,res,_=self.request('/api/orders','POST',data,cookie=False)
            self.assertEqual(status,201)
            row=next(o for o in self.request('/api/admin/orders')[1] if o['id']==res['order_id'])
            self.assertEqual(row['contact_channel'],channel)
            self.assertEqual(row['total_uah'],4200)
        existing=next(o for o in self.request('/api/admin/orders')[1] if o['id']==1)
        self.assertEqual(existing['contact_channel'],'')
    def test_collection_display_rename_preserves_identity_and_orders(self):
        self.import_data()
        with self.db() as con:
            did='design-OF-MED-VYR'
            con.execute("UPDATE designs SET series='Organic Flare',description_ua='Organic Flare test' WHERE id=?",(did,))
            con.execute("UPDATE products SET series='Organic Flare',title_ua='Organic Flare test' WHERE design_id=?",(did,))
            con.execute("UPDATE order_items SET snapshot_json=? WHERE order_id=1",(json.dumps({'title_ua':'Organic Flare historical'}),))
            con.commit()
            before=[dict(r) for r in con.execute('SELECT * FROM products WHERE design_id=? ORDER BY sku',(did,))]
            history=[dict(r) for r in con.execute('SELECT * FROM order_items')]
            catalog.migrate(con)
            after=[dict(r) for r in con.execute('SELECT * FROM products WHERE design_id=? ORDER BY sku',(did,))]
            self.assertTrue(before)
            self.assertEqual(len(before),len(after))
            for a,b in zip(before,after):
                self.assertEqual(b['series'],'Природна гармонія')
                self.assertEqual(b['title_ua'],'Природна гармонія test')
                for key in ('sku','product_id','design_id','price_uah','old_price_uah','status','lifecycle','photo_urls'):
                    self.assertEqual(a[key],b[key])
            self.assertEqual(con.execute('SELECT series FROM designs WHERE id=?',(did,)).fetchone()[0],'Природна гармонія')
            self.assertEqual(history,[dict(r) for r in con.execute('SELECT * FROM order_items')])
            version=con.execute('SELECT version FROM catalog_meta').fetchone()[0]
            catalog.migrate(con)
            self.assertEqual(version,con.execute('SELECT version FROM catalog_meta').fetchone()[0])
    def test_phone_validation_and_protected_edit(self):
        for raw in ('0501234567','+380 50 123 45 67','380501234567','00380501234567'):
            self.assertEqual(catalog.normalize_ua_phone(raw),'+380501234567')
        for raw in ('+30501234567','bad','050123456','+380501234567extra'):
            with self.assertRaises(catalog.ApiError):
                catalog.normalize_ua_phone(raw)
        sku=self.first_product()['sku']
        data={'customer_name':'QA','phone':'+30501234567','items':[{'sku':sku,'qty':1}]}
        self.assertEqual(self.request('/api/orders','POST',data,cookie=False)[0],400)
        data['phone']='0501234567'
        status,res,_=self.request('/api/orders','POST',data,cookie=False)
        self.assertEqual(status,201)
        oid=res['order_id']; path='/api/admin/orders/'+str(oid)+'/phone'
        change={'phone':'0671234567','expected':'+380501234567'}
        self.assertEqual(self.request(path,'PATCH',change,cookie=False)[0],401)
        self.assertEqual(self.request(path,'PATCH',change,csrf=False)[0],403)
        self.assertEqual(self.request(path,'PATCH',{**change,'phone':'bad'})[0],400)
        self.assertEqual(self.request(path,'PATCH',{**change,'expected':'wrong'})[0],409)
        self.assertEqual(self.request(path,'PATCH',change)[0],200)
        with self.db() as con:
            row=con.execute('SELECT * FROM orders WHERE id=?',(oid,)).fetchone()
            self.assertEqual(row['phone'],'+380671234567')
            self.assertEqual(row['total_uah'],res['total_uah'])
            self.assertEqual(row['payment_status'],'unpaid')
    def test_black_friday_discounted_catalog_and_server_orders(self):
        sku=self.first_product()['sku']
        with patch.object(catalog,'black_friday_active',return_value=True):
            status,model,_=self.request('/api/catalog')
            self.assertEqual(status,200)
            item=next(p for p in model['products'] if p['sku']==sku)
            self.assertEqual(item['price_uah'],3570)
            self.assertEqual(item['old_price_uah'],4200)
            self.assertTrue(item['bf_promo'])
            self.assertTrue(model['promotion']['active'])
            def order(qty):
                return self.request('/api/orders','POST',{
                    'customer_name':'QA', 'phone':'0501234567',
                    'items':[{'sku':sku,'qty':qty}]
                },cookie=False)
            single=order(1)
            self.assertEqual(single[0],201)
            self.assertEqual(single[1]['total_uah'],3570)
            pair=order(2)
            self.assertEqual(pair[0],201)
            self.assertEqual(pair[1]['total_uah'],6720)
            row=self.request('/api/admin/orders')[1]
            latest=next(x for x in row if x['id']==pair[1]['order_id'])
            self.assertEqual(latest['items'][0]['price_uah'],3360)
            self.assertEqual(latest['total_uah'],6720)
        regular=self.request('/api/catalog')[1]
        item=next(p for p in regular['products'] if p['sku']==sku)
        self.assertEqual(item['price_uah'],4200)
        self.assertNotIn('bf_promo',item)

    def test_black_friday_kyiv_midnight_boundaries(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo
        # Inspect the real function, not the usual mocked-out test baseline.
        original=self._baseline_promotion.temp_original
        k=ZoneInfo('Europe/Kyiv')
        self.assertFalse(original(datetime(2026,12,14,23,59,tzinfo=k)))
        self.assertTrue(original(datetime(2026,12,15,0,0,tzinfo=k)))
        self.assertTrue(original(datetime(2026,12,31,23,59,tzinfo=k)))
        self.assertFalse(original(datetime(2027,1,1,0,0,tzinfo=k)))

    def test_b2b_redirects_are_first_party_and_count_server_hits_not_human_clicks(self):
        links=link_tracking.list_links(self.db)
        self.assertEqual(len(links),17)
        self.assertEqual(len({l['slug'] for l in links}),len(links))
        row=next(x for x in links if x['message_tracking_id']=='MG-B2B-034' and x['link_key']=='catalog')
        url=row['destination_url']
        self.assertTrue(url.startswith('https://magelle.com.ua/catalog.html?'))
        self.assertIn('utm_content=MG-B2B-034',url)
        self.assertIn('utm_source=b2b_email',url)
        self.assertIn('utm_medium=email',url)
        self.assertNotIn('sicheslav',url)
        self.assertNotIn('@',url)
        self.assertEqual(link_tracking.redirect(self.db,row['slug'],method='HEAD'),url)
        self.assertEqual(link_tracking.redirect(self.db,row['slug'],user_agent='facebookexternalhit/1.1'),url)
        self.assertEqual(link_tracking.redirect(self.db,row['slug'],user_agent='MobileSafari/21'),url)
        new=next(x for x in link_tracking.list_links(self.db) if x['slug']==row['slug'])
        self.assertEqual(new['total_requests'],2)
        self.assertEqual(new['likely_bot_requests'],1)
        self.assertEqual(new['unclassified_requests'],1)
        self.assertNotIn('sicheslav',str(new).lower())
        self.assertNotIn('gmail.com',str(new).lower())
        with self.assertRaises(link_tracking.TrackingError):
            link_tracking.redirect(self.db,'http:example')
        self.assertEqual(len(link_tracking.list_links(self.db)),17)
        self.assertEqual(link_tracking.create_link(self.db,'email','MG-B2B-034','catalog')['slug'],row['slug'])
        with self.assertRaises(link_tracking.TrackingError):
            link_tracking.create_link(self.db,'email','MG-B2B-034','other')
        with self.assertRaises(link_tracking.TrackingError):
            link_tracking.create_link(self.db,'email','MG-B2B-034','__proto__')
        self.assertEqual(link_tracking.create_link(self.db,'instagram_direct','MG-B2B-010-IG2','catalog')['message_tracking_id'],'MG-B2B-010-IG2')

    def test_b2b_links_admin_auth_and_csrf(self):
        def call(method, cookie=True, csrf=True):
            body=json.dumps({'channel':'instagram_direct',
                             'message_tracking_id':'MG-B2B-044-IG2',
                             'link_key':'catalog'}).encode()
            environ={'REQUEST_METHOD':method,'PATH_INFO':'/api/admin/b2b-links',
                     'HTTP_HOST':'api.magelle.com.ua','HTTP_ORIGIN':'https://api.magelle.com.ua',
                     'CONTENT_LENGTH':str(len(body)),'wsgi.input':io.BytesIO(body)}
            if cookie:environ['HTTP_COOKIE']='magelle_admin='+self.cookie
            if csrf:environ['HTTP_X_CSRF_TOKEN']=self.csrf
            return link_tracking.route(environ,self.db,app.SECRET,app.ADMIN_PASSWORD,app.body_json,catalog)
        with self.assertRaises(link_tracking.TrackingError) as unauthorized:
            call('GET',cookie=False)
        self.assertEqual(unauthorized.exception.status,401)
        with self.assertRaises(catalog.ApiError) as invalid_csrf:
            call('POST',csrf=False)
        self.assertEqual(invalid_csrf.exception.status,403)
        response=call('POST')
        self.assertEqual(response[0],201)
        self.assertIn('/r/',response[1]['link']['public_url'])
        self.assertEqual(call('GET')[0],200)

    def test_public_order_numbers_keep_internal_ids_intact(self):
        self.assertEqual(catalog.public_order_number(6), 206)
        self.assertEqual(catalog.public_order_number(7), 207)
        p=self.first_product()
        result=self.request('/api/orders','POST',{
            'customer_name':'QA', 'phone':'0501234567',
            'items':[{'sku':p['sku'],'qty':1}]
        },cookie=False)
        self.assertEqual(result[0],201)
        order_id=result[1]['order_id']
        self.assertEqual(result[1]['order_number'],200+order_id)
        all_orders=self.request('/api/admin/orders')[1]
        latest=next(o for o in all_orders if o['id']==order_id)
        self.assertEqual(latest['order_number'],200+order_id)
        self.assertEqual(latest['items'][0]['qty'],1)
        text=app.build_telegram_order_message({
            'id':order_id,'total_uah':latest['total_uah'],
            'customer_name':'QA','phone':'0501234567'
        },[])
        self.assertIn('замовлення #'+str(200+order_id),text)

    def test_recovery_group_owner_receives_private_pin(self):
        secret=app.SECRET
        calls=[]
        def fake_api(token,method,payload):
            calls.append((method,payload))
            if method=='getUpdates':
                return {'ok':True,'result':[{'update_id':27,'message':{
                    'text':'/start mgreset_'+state['request_token'],
                    'date':int(time.time()),
                    'from':{'id':12345},
                    'chat':{'type':'private','id':12345}}}]}
            if method=='getChatAdministrators':
                return {'ok':True,'result':[{'status':'creator','user':{'id':12345,'is_bot':False}}]}
            return {'ok':True,'result':{}}
        with patch.dict(os.environ,{'TELEGRAM_BOT_TOKEN':'test-bot','TELEGRAM_CHAT_ID':'-100123456'},clear=False):
            with patch.object(admin_recovery,'_telegram',side_effect=fake_api):
                state=admin_recovery.request_link(self.db,secret)
                self.assertTrue(state['bot_link'].startswith('https://t.me/MaGelleOrdersBot?start=mgreset_'))
                received=admin_recovery.check_link(self.db,secret,state['request_token'])
                self.assertTrue(received['pin_sent'])
                self.assertEqual(admin_recovery.check_link(self.db,secret,state['request_token'])['pin_sent'],True)
                self.assertEqual([p['chat_id'] for m,p in calls if m=='sendMessage'],['12345'])
                with self.db() as con:
                    self.assertTrue(con.execute('SELECT code_hash FROM admin_recovery WHERE id=1').fetchone()[0])
                with self.assertRaises(admin_recovery.RecoveryError):
                    admin_recovery.complete_reset(self.db,secret,{'code':'00000000','new_password':'TestPasswordLongEnough1'})

    def test_recovery_rejects_unverified_group_member(self):
        with patch.dict(os.environ,{'TELEGRAM_BOT_TOKEN':'test-bot','TELEGRAM_CHAT_ID':'-100123456'},clear=False):
            state=admin_recovery.request_link(self.db,app.SECRET)
            message={'update_id':31,'message':{
                'text':'/start mgreset_'+state['request_token'],
                'date':int(time.time()),
                'from':{'id':99999},'chat':{'type':'private','id':99999}}}
            def fake_api(token,method,payload):
                if method=='getUpdates': return {'ok':True,'result':[message]}
                if method=='getChatAdministrators':
                    return {'ok':True,'result':[{'status':'creator','user':{'id':12345,'is_bot':False}}]}
                raise AssertionError('Unauthorized user must not receive a private PIN')
            with patch.object(admin_recovery,'_telegram',side_effect=fake_api):
                self.assertTrue(admin_recovery.check_link(self.db,app.SECRET,state['request_token'])['not_owner'])
    def test_additive_migration_idempotent(self):
        with self.db() as con:
            before=import_catalog.legacy_fingerprint(con);catalog.migrate(con);catalog.migrate(con)
            self.assertEqual(before,import_catalog.legacy_fingerprint(con))
    def test_import_preserves_orders_and_old_products(self):
        with self.db() as con: before=import_catalog.legacy_fingerprint(con)
        self.assertEqual(self.import_data()['variants_added'],64)
        self.assertEqual(self.import_data()['variants_added'],0)
        with self.db() as con:
            self.assertEqual(before,import_catalog.legacy_fingerprint(con));self.assertEqual(con.execute('SELECT count(*) FROM products').fetchone()[0],80)
    def test_source_gallery_not_mapped_to_other_color(self):
        self.import_data()
        with self.db() as con:
            gra=catalog.decoded(con.execute("SELECT * FROM products WHERE sku='MG-OF-MED-VYR-GRA'").fetchone())
            snd=catalog.decoded(con.execute("SELECT * FROM products WHERE sku='MG-OF-MED-VYR-SND'").fetchone())
        # MED now has a new, exact Graphite landing page. Its single hero
        # must not absorb the previously sourced Sand gallery; the Sand SKU
        # retains its own independently selected image.
        self.assertEqual(len(gra['photo_urls']),1)
        self.assertGreaterEqual(len(snd['photo_urls']),1)
        self.assertNotEqual(gra['photo_urls'][0], snd['photo_urls'][0])
    def test_csrf_and_auth_required(self):
        p=self.first_product(); path='/api/admin/products/'+p['product_id']
        self.assertEqual(self.request(path,'PUT',{'version':1,'price_uah':5000},csrf=False)[0],403)
        self.assertEqual(self.request(path,'PUT',{'version':1,'price_uah':5000},cookie=False)[0],401)
    def test_conflict_does_not_overwrite(self):
        p=self.first_product();path='/api/admin/products/'+p['product_id']
        self.assertEqual(self.request(path,'PUT',{'version':1,'price_uah':5000})[0],200)
        self.assertEqual(self.request(path,'PUT',{'version':1,'price_uah':6000})[0],409)
        self.assertEqual(self.first_product()['price_uah'],5000)
    def test_invalid_price_and_url_rejected(self):
        p=self.first_product();path='/api/admin/products/'+p['product_id']
        for payload in [{'price_uah':-1},{'price_uah':3.5},{'status':'garbage'},{'photo_urls':['javascript:alert(1)']},{'old_price_uah':1}]:
            self.assertEqual(self.request(path,'PUT',{'version':1,**payload})[0],400)
    def test_sku_alias_and_order_history_preserved(self):
        p=self.first_product();path='/api/admin/products/'+p['product_id']
        self.request(path,'PUT',{'version':1,'sku':'MG-AS-TEST-GRA'})
        with self.db() as con:
            self.assertEqual(catalog.resolve(con,p['sku'])['product_id'],p['product_id'])
            self.assertEqual(con.execute('SELECT sku FROM order_items WHERE id=1').fetchone()[0],'MG-OF-VYR-GRA')
        r=self.request('/api/orders','POST',{'customer_name':'QA','phone':'0501234567','items':[{'sku':p['sku'],'qty':2}]},cookie=False)
        self.assertEqual(r[1]['total_uah'],8400)
    def test_ordered_product_cannot_be_deleted(self):
        with self.db() as con:p=dict(con.execute("SELECT * FROM products WHERE sku='MG-OF-VYR-GRA'").fetchone())
        r=self.request('/api/admin/products/'+p['product_id'],'DELETE',{'version':1,'confirm':p['sku']})
        self.assertEqual(r[0],409)
        self.assertEqual(self.request('/api/admin/products/'+p['product_id'],'PUT',{'version':1,'lifecycle':'archived'})[0],200)
        with self.db() as con:self.assertEqual(con.execute('SELECT count(*) FROM order_items').fetchone()[0],1)
    def test_soft_delete_can_be_restored(self):
        p=self.first_product();path='/api/admin/products/'+p['product_id']
        self.assertEqual(self.request(path,'DELETE',{'version':1,'confirm':p['sku']})[0],200)
        self.assertEqual(self.request(path,'PUT',{'version':2,'lifecycle':'active','status':'stock'})[0],200)
    def test_order_snapshot_is_server_authoritative(self):
        self.import_data();p=self.first_product(True)
        r=self.request('/api/orders','POST',{'customer_name':'QA','phone':'0501234567','items':[{'sku':p['sku'],'qty':2,'price_uah':1,'vase_color':'FAKE','design':'FAKE'}]},cookie=False)
        self.assertEqual(r[0],201);self.assertEqual(r[1]['total_uah'],8400)
        with self.db() as con:
            item=dict(con.execute('SELECT * FROM order_items WHERE order_id=?',(r[1]['order_id'],)).fetchone())
            self.assertNotEqual(item['design'],'FAKE');self.assertNotEqual(item['vase_color'],'FAKE');self.assertEqual(item['price_uah'],4200)
        admin_item=self.request('/api/admin/orders')[1][0]['items'][0]
        self.assertEqual(admin_item['snapshot']['price_uah'],4200)
        self.assertNotIn('snapshot_json',admin_item)
    def test_ga4_purchase_only_after_merchant_confirmation_and_payment(self):
        import ga4_orders
        self.import_data()
        p=self.first_product(True)
        status,response,_=self.request('/api/orders','POST',{
            'customer_name':'QA','phone':'0501234567','analytics_client_id':'123456.789012',
            'items':[{'sku':p['sku'],'qty':2}]
        },cookie=False)
        self.assertEqual(status,201)
        order_id=response['order_id']
        sender_calls=[]
        fake=lambda measurement,secret,payload: sender_calls.append(payload)
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,order_id,sender=fake,api_secret='test'))
        self.assertEqual(sender_calls,[])
        with self.db() as con:
            row=con.execute('SELECT * FROM orders WHERE id=?',(order_id,)).fetchone()
            self.assertEqual(row['status'],'new')
            self.assertEqual(row['payment_status'],'unpaid')
            self.assertEqual(row['ga4_client_id'],'123456.789012')
        status,_,_=self.request('/api/admin/orders/'+str(order_id),'PUT',
            {'status':'confirmed','expected':{'status':'new'}})
        self.assertEqual(status,200)
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,order_id,sender=fake,api_secret='test'))
        status,_,_=self.request('/api/admin/orders/'+str(order_id),'PUT',
            {'payment_status':'paid','expected':{'payment_status':'unpaid'}})
        self.assertEqual(status,200)
        self.assertTrue(ga4_orders.sync_paid_purchase(self.db,order_id,sender=fake,api_secret='test'))
        self.assertEqual(len(sender_calls),1)
        event=sender_calls[0]
        self.assertEqual(event['client_id'],'123456.789012')
        self.assertEqual(event['events'][0]['name'],'purchase')
        details=event['events'][0]['params']
        self.assertEqual(details['transaction_id'],'MG-'+str(order_id))
        self.assertEqual(details['value'],response['total_uah'])
        self.assertEqual(details['currency'],'UAH')
        self.assertEqual(details['items'][0]['item_id'],p['sku'])
        self.assertEqual(details['items'][0]['quantity'],2)
        self.assertNotIn('customer_name',str(event))
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,order_id,sender=fake,api_secret='test'))
        self.assertEqual(len(sender_calls),1)

    def test_ga4_payment_failure_not_counted_as_sale(self):
        import ga4_orders
        self.import_data()
        p=self.first_product(True)
        _,result,_=self.request('/api/orders','POST',{
            'customer_name':'QA','phone':'0501234567','analytics_client_id':'221.443',
            'items':[{'sku':p['sku'],'qty':1}]
        },cookie=False)
        oid=result['order_id']
        self.request('/api/admin/orders/'+str(oid),'PUT',
            {'payment_status':'paid','expected':{'payment_status':'unpaid'}})
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,oid,sender=lambda *_:None,api_secret='test'))
        self.request('/api/admin/orders/'+str(oid),'PUT',
            {'status':'cancelled','expected':{'status':'new'}})
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,oid,sender=lambda *_:None,api_secret='test'))
        with self.db() as con:
            row=con.execute('SELECT * FROM orders WHERE id=?',(oid,)).fetchone()
            self.assertIsNone(row['ga4_purchase_sent_at'])

    def test_ga4_failed_delivery_can_retry_after_payment_confirmed(self):
        import ga4_orders
        self.import_data()
        p=self.first_product(True)
        _,r,_=self.request('/api/orders','POST',{
            'customer_name':'QA','phone':'0501234567','analytics_client_id':'221.443',
            'items':[{'sku':p['sku'],'qty':1}]
        },cookie=False)
        oid=r['order_id']
        self.request('/api/admin/orders/'+str(oid),'PUT',
            {'status':'confirmed','expected':{'status':'new'}})
        self.request('/api/admin/orders/'+str(oid),'PUT',
            {'payment_status':'paid','expected':{'payment_status':'unpaid'}})
        def fail(*_): raise RuntimeError('Test simulated HTTP failure')
        self.assertFalse(ga4_orders.sync_paid_purchase(self.db,oid,sender=fail,api_secret='test'))
        delivered=[]
        self.assertTrue(ga4_orders.sync_paid_purchase(self.db,oid,sender=lambda _,__,event:delivered.append(event),api_secret='test'))
        self.assertEqual(len(delivered),1)

    def test_arbitrary_virtual_sku_cannot_use_cheaper_base(self):
        self.assertEqual(self.request('/api/orders','POST',{'customer_name':'QA','phone':'0501234567','items':[{'sku':'MG-OF-FAKE-VYR-GRA','base_sku':'MG-OF-VYR-GRA','qty':1}]},cookie=False)[0],400)
    def test_hidden_design_blocks_api_and_order(self):
        self.import_data();p=self.first_product(True)
        with self.db() as con: d=dict(con.execute('SELECT * FROM designs WHERE id=?',(p['design_id'],)).fetchone())
        self.request('/api/admin/designs/'+d['id'],'PUT',{'version':d['version'],'lifecycle':'hidden'})
        public=self.request('/api/catalog',cookie=False)[1]
        self.assertFalse(any(x['id']==d['id'] for x in public['designs']))
        self.assertFalse(any(x['sku']==p['sku'] for x in public['products']))
        self.assertEqual(self.request('/api/orders','POST',{'customer_name':'QA','phone':'0501234567','items':[{'sku':p['sku'],'qty':1}]},cookie=False)[0],400)
    def test_reorder_atomic_and_rejects_partial_list(self):
        self.import_data();model=self.request('/api/admin/catalog')[1];ids=[d['id'] for d in model['designs']]
        self.assertEqual(self.request('/api/admin/reorder','PUT',{'version':model['version'],'ids':ids[:-1]})[0],400)
        self.assertEqual(self.request('/api/admin/reorder','PUT',{'version':model['version'],'ids':ids[::-1]})[0],200)
        self.assertEqual([d['id'] for d in self.request('/api/catalog',cookie=False)[1]['designs']],ids[::-1])
    def test_viewer_cannot_mutate(self):
        payload=__import__('base64').urlsafe_b64encode(catalog.dumps({'ts':int(time.time()),'user':'read','role':'viewer'}).encode()).decode().rstrip('=')
        os.environ['MAGELLE_ADMIN_USERS']=json.dumps({'read':{'role':'viewer'}})
        self.cookie=payload+'.'+catalog.secret_sign(app.SECRET,payload);self.csrf=catalog.secret_sign(app.SECRET,'csrf:'+self.cookie)
        p=self.first_product();self.assertEqual(self.request('/api/admin/products/'+p['product_id'],'PUT',{'version':1,'price_uah':5000})[0],403)
        self.assertEqual(self.request('/api/admin/catalog')[0],200)
        os.environ.pop('MAGELLE_ADMIN_USERS',None)
    def test_editor_cannot_delete(self):
        payload=__import__('base64').urlsafe_b64encode(catalog.dumps({'ts':int(time.time()),'user':'edit','role':'editor'}).encode()).decode().rstrip('=')
        os.environ['MAGELLE_ADMIN_USERS']=json.dumps({'edit':{'role':'editor'}})
        self.cookie=payload+'.'+catalog.secret_sign(app.SECRET,payload);self.csrf=catalog.secret_sign(app.SECRET,'csrf:'+self.cookie)
        p=self.first_product();self.assertEqual(self.request('/api/admin/products/'+p['product_id'],'DELETE',{'version':1,'confirm':p['sku']})[0],403)
        os.environ.pop('MAGELLE_ADMIN_USERS',None)
    def test_audit_records_before_after_and_actor(self):
        p=self.first_product();self.request('/api/admin/products/'+p['product_id'],'PUT',{'version':1,'price_uah':5000})
        entry=self.request('/api/admin/audit')[1][0]
        self.assertEqual(entry['actor'],'owner');self.assertEqual(json.loads(entry['before_json'])['price_uah'],4200);self.assertEqual(json.loads(entry['after_json'])['price_uah'],5000)

    def test_cached_original_keeps_source_links(self):
        p=self.first_product();source='https://drive.google.com/thumbnail?id=approved'
        self.request('/api/admin/products/'+p['product_id'],'PUT',{'version':1,'photo_urls':[source]})
        with self.db() as con: con.execute('INSERT INTO media_assets(source_url,public_url,sha256) VALUES(?,?,?)',(source,'https://api.magelle.com.ua/uploads/original.png','a'*64))
        admin=next(x for x in self.request('/api/admin/catalog')[1]['products'] if x['product_id']==p['product_id'])
        public=next(x for x in self.request('/api/catalog',cookie=False)[1]['products'] if x['product_id']==p['product_id'])
        self.assertEqual(admin['photo_urls'],[source]);self.assertEqual(public['photo_urls'],admin['display_photo_urls'])

    def test_upload_signature_and_digest(self):
        raw=b'\x89PNG\r\n\x1a\n'+b'test-image'
        environ={'PATH_INFO':'/api/admin/media','REQUEST_METHOD':'POST','CONTENT_LENGTH':str(len(raw)),
                 'CONTENT_TYPE':'image/png','wsgi.input':io.BytesIO(raw),'HTTP_HOST':'api.magelle.com.ua',
                 'HTTP_COOKIE':'magelle_admin='+self.cookie,'HTTP_X_CSRF_TOKEN':self.csrf}
        result=catalog.route(environ,self.db,app.SECRET,app.ADMIN_PASSWORD,app.body_json,lambda _:None)
        self.assertEqual(result[0],201)
        filename=result[1]['url'].rsplit('/',1)[1]
        self.assertEqual((self.path.parent/'media'/filename).read_bytes(),raw)
        environ['wsgi.input']=io.BytesIO(b'x'*len(raw))
        with self.assertRaises(catalog.ApiError): catalog.route(environ,self.db,app.SECRET,app.ADMIN_PASSWORD,app.body_json,lambda _:None)

if __name__=='__main__': unittest.main()
