"""Real DOM fixture; no live checkout, Telegram or payment calls."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
ROOT=Path(__file__).resolve().parents[1]
stub="""window.MaGelleStore={API_BASE:'https://fixture.test',getCart:()=>[{sku:'TEST',qty:1}],getProducts:()=>new Map([['TEST',{}]]),productForItem:()=>({title_ua:'Test product',status:'stock',price_uah:2295}),cartUnitPrice:()=>2295,escapeHtml:s=>String(s),money:n=>n+' грн',trackBeginCheckout:()=>true,trackOrderRequest:()=>true,saveCart:()=>{},getAnalyticsClientId:()=>''};"""
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/tmp/chromium',headless=True,args=['--no-sandbox'])
 for method,payment in [('nova_poshta','cod'),('nova_poshta','bank_transfer_prepayment'),('pickup','pay_on_pickup')]:
  page=b.new_page(viewport={'width':390,'height':844})
  calls=[]
  def route(r):
   path=r.request.url.split('https://fixture.test')[-1]
   if path=='/checkout.html':r.fulfill(status=200,content_type='text/html',body=(ROOT/'checkout.html').read_text())
   elif path.startswith('/app.js'):r.fulfill(status=200,content_type='application/javascript',body=stub)
   elif path.startswith('/api/order-policy'):r.fulfill(status=200,json={'payment':'bank_transfer_prepayment','payment_methods':{'nova_poshta':['bank_transfer_prepayment','cod'],'pickup':['bank_transfer_prepayment','pay_on_pickup']},'delivery_prices_uah':{'nova_poshta':None,'pickup':0},'delivery_payment':{'nova_poshta':'carrier_on_receipt','pickup':'none'}})
   elif path=='/api/orders':
    data=r.request.post_data_json;calls.append(data);r.fulfill(status=201,json={'ok':True,'order_id':1,'order_number':201,'total_uah':2295,'delivery_method':data['delivery_method'],'payment_method':data['payment_method']})
   else:r.fulfill(status=200,body='')
  page.route('https://fixture.test/**',route);page.goto('https://fixture.test/checkout.html')
  page.locator('[name=customer_name]').fill('Test');page.locator('[name=phone]').fill('0501234567');page.locator('[name=contact_channel]').select_option('sms')
  page.locator('[name=delivery_method]').select_option(method)
  if method=='nova_poshta':page.locator('[name=delivery]').fill('Test branch')
  assert page.locator('#submit-order').is_disabled()
  page.locator(f'input[name=payment_method][value="{payment}"]').check()
  page.locator('input[type=checkbox]').check()
  page.locator('#submit-order').click()
  page.get_by_text('Замовлення прийнято',exact=True).wait_for()
  assert len(calls)==1 and calls[0]['payment_method']==payment
  if payment=='bank_transfer_prepayment':page.get_by_text('Ми зв’яжемося з Вами для підтвердження та надішлемо реквізити для оплати.',exact=True).wait_for()
  else:page.get_by_text('Попередня оплата не потрібна.',exact=False).wait_for()
  page.close()
 print('PASS: mobile checkout, explicit choice, COD / prepay / pickup, exact server payload and confirmation')
 b.close()
