import os, json, sqlite3, hmac, hashlib, time, urllib.request, urllib.parse
import catalog
import ga4_orders
import admin_recovery
import link_tracking
import logging
from pathlib import Path
from urllib.parse import parse_qs

BASE=Path(__file__).resolve().parent
DB=Path(os.getenv("MAGELLE_DB","/var/lib/magelle/admin.db"))
SECRET=os.getenv("MAGELLE_SESSION_SECRET","change-me")
ADMIN_PASSWORD=os.getenv("MAGELLE_ADMIN_PASSWORD","")
ALLOWED_ORIGIN=os.getenv("MAGELLE_ORIGIN","https://magelle.com.ua")
STATIC=BASE/"static"
MAIN_IMAGE_IDS={
  "MG-AS-DEL-CHO":"1P6t08BOG5VqOeI9hhcQ0RrJzs06STsX8",
  "MG-OF-DEL-CHO":"1yualdTQFowIzxZPf0LIGpK2NNsN8I72b",
  "MG-OF-VYR-MLK":"1iMPVYqOeReP-vWnoS7AEaV1-owVuB5ZZ",
  "MG-OF-VYR-SND":"19nfscVIyI4t-RxV0cLlxNX_4LAxBTnm9"
}

def db():
    DB.parent.mkdir(parents=True,exist_ok=True)
    con=sqlite3.connect(DB,timeout=15); con.row_factory=sqlite3.Row
    con.execute('PRAGMA foreign_keys=ON')
    con.execute('PRAGMA busy_timeout=15000')
    return con

def init_db():
    con=db()
    con.executescript("""
    CREATE TABLE IF NOT EXISTS products(
      sku TEXT PRIMARY KEY, series TEXT NOT NULL, size_name TEXT, size_code TEXT, color TEXT,
      title_ua TEXT, description_ua TEXT, composition TEXT, dimensions TEXT,
      price_uah INTEGER, old_price_uah INTEGER, status TEXT NOT NULL DEFAULT 'hidden',
      lead_time_days INTEGER, photo_urls TEXT NOT NULL DEFAULT '[]', sort_order INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS orders(
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      customer_name TEXT, phone TEXT, email TEXT, delivery TEXT, comment TEXT,
      total_uah INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'new',
      payment_status TEXT NOT NULL DEFAULT 'unpaid'
    );
    CREATE TABLE IF NOT EXISTS order_items(
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, sku TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1, price_uah INTEGER NOT NULL DEFAULT 0,
      family TEXT, design TEXT, size TEXT, vase_color TEXT, base_sku TEXT,
      FOREIGN KEY(order_id) REFERENCES orders(id)
    );
    """)
    cols={row["name"] for row in con.execute("PRAGMA table_info(order_items)").fetchall()}
    for name in ("family","design","size","vase_color","base_sku"):
        if name not in cols:
            con.execute(f"ALTER TABLE order_items ADD COLUMN {name} TEXT")
    count=con.execute("SELECT COUNT(*) n FROM products").fetchone()["n"]
    if count==0:
        seed=json.loads((BASE/"seed.json").read_text("utf-8"))
        for p in seed["products"]:
            con.execute("""INSERT INTO products
            (sku,series,size_name,size_code,color,title_ua,description_ua,composition,dimensions,price_uah,old_price_uah,status,lead_time_days,photo_urls,sort_order)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",(
              p["sku"],p["series"],p.get("size_name"),p.get("size_code"),p.get("color"),
              p.get("title_ua"),p.get("description_ua",""),p.get("composition",""),p.get("dimensions",""),
              p.get("price_uah"),p.get("old_price_uah"),p.get("status","hidden"),p.get("lead_time_days"),
              json.dumps(p.get("photo_urls",[]),ensure_ascii=False),p.get("sort_order",0)))
        con.commit()
    con.close()

init_db()
migration_connection=db()
try:
    catalog.migrate(migration_connection)
finally:
    migration_connection.close()
link_tracking.initialize(db)

def jdump(obj): return json.dumps(obj,ensure_ascii=False).encode("utf-8")
def headers(extra=None,ctype="application/json; charset=utf-8"):
    h=[("Content-Type",ctype),("Cache-Control","no-store")]
    if extra: h.extend(extra)
    return h
def body_json(environ):
    n=int(environ.get("CONTENT_LENGTH") or 0)
    if n<0 or n>262144: raise catalog.ApiError('request_too_large',413)
    raw=environ["wsgi.input"].read(n) if n else b"{}"
    result=json.loads(raw.decode("utf-8") or "{}")
    if not isinstance(result,dict): raise catalog.ApiError('invalid_json')
    return result

def sign(ts):
    return hmac.new(SECRET.encode(),str(ts).encode(),hashlib.sha256).hexdigest()
def auth_ok(environ):
    cookies={}
    for part in environ.get("HTTP_COOKIE","").split(";"):
        if "=" in part:
            k,v=part.strip().split("=",1); cookies[k]=v
    val=cookies.get("magelle_admin","")
    if "." not in val:return False
    ts_s,sig=val.split(".",1)
    try: ts=int(ts_s)
    except:return False
    if time.time()-ts>86400:return False
    return hmac.compare_digest(sig,sign(ts))

def cors(environ):
    origin=environ.get("HTTP_ORIGIN","")
    return [("Access-Control-Allow-Origin",origin if origin==ALLOWED_ORIGIN else ALLOWED_ORIGIN),
            ("Access-Control-Allow-Credentials","true"),
            ("Access-Control-Allow-Headers","Content-Type,X-CSRF-Token"),
            ("Access-Control-Allow-Methods","GET,POST,PUT,DELETE,OPTIONS"),("Vary","Origin")]

def product_dict(r):
    d=dict(r)
    try:d["photo_urls"]=json.loads(d.get("photo_urls") or "[]")
    except:d["photo_urls"]=[]
    return d

def build_telegram_order_message(order, items):
    from html import escape
    e=lambda value: escape(str(value if value is not None else '—'))
    lines=[f"🌿 <b>MaGelle · Нове замовлення · внутрішній ID сайту {int(order['id'])}</b>"] if order.get("payment_method") else [f"🌿 <b>MaGelle · Нове замовлення #{catalog.public_order_number(order['id'])}</b>"]
    lines += [f"👤 <b>Покупець:</b> {e(order.get('customer_name'))}",
              f"📞 <b>Телефон:</b> {e(order.get('phone'))}"]
    channel={'viber':'Viber','telegram':'Telegram','whatsapp':'WhatsApp','sms':'SMS','phone':'Телефонний дзвінок'}.get(order.get('contact_channel'))
    if channel: lines.append(f"💬 <b>Спосіб зв’язку:</b> {e(channel)}")
    payment={'bank_transfer_prepayment':'100% передоплата','cod':'Післяплата','pay_on_pickup':'Оплата під час самовивозу'}.get(order.get('payment_method'))
    if payment:lines.append(f"💳 <b>Спосіб оплати:</b> {e(payment)}")
    if order.get('email'): lines.append(f"✉️ <b>Email:</b> {e(order['email'])}")
    if order.get('delivery'): lines.append(f"🚚 <b>Доставка:</b> {e(order['delivery'])}")
    if order.get('comment'): lines.append(f"📝 <b>Коментар:</b> {e(order['comment'])}")
    lines.append('🛍 <b>Склад замовлення:</b>')
    for item in items:
        label=' '.join(str(item.get(k) or '') for k in ('family','design','size','vase_color')).strip()
        label=label or item.get('sku') or 'Товар'
        qty=int(item.get('qty') or 1)
        total=qty*int(item.get('price_uah') or 0)
        lines.append(f"• {e(label)} × {qty} — {total:,} грн".replace(',',' '))
    if order.get('delivery_method')=='nova_poshta' and order.get('shipping_uah') is None:
        lines.append('🚚 <b>Оплата доставки:</b> при отриманні за тарифами перевізника (окремо)')
    elif order.get('shipping_uah') is not None:
        lines.append(f"🚚 <b>Вартість доставки:</b> {int(order['shipping_uah'])} грн")
    lines.append(f"💰 <b>Разом: {int(order.get('total_uah') or 0):,} грн</b>".replace(',',' '))
    lines.append(f"📋 <a href='https://api.magelle.com.ua/admin/'>Відкрити замовлення в адмінці</a>")
    return '\n'.join(lines)

def notify_telegram(order_id):
    token=os.getenv('TELEGRAM_BOT_TOKEN','')
    chat=os.getenv('TELEGRAM_CHAT_ID','')
    if not token or not chat:
        logging.warning('Telegram order notification not configured')
        return
    try:
        con=db()
        try:
            row=con.execute('SELECT * FROM orders WHERE id=?',(order_id,)).fetchone()
            if row is None:
                logging.warning('Telegram order notification: order missing')
                return
            order=dict(row)
            items=[dict(x) for x in con.execute(
                'SELECT sku,qty,price_uah,family,design,size,vase_color FROM order_items WHERE order_id=?',
                (order_id,)).fetchall()]
        finally:
            con.close()
        message=build_telegram_order_message(order,items)
        data=urllib.parse.urlencode({'chat_id':chat,'text':message,
                                      'parse_mode':'HTML',
                                      'disable_web_page_preview':'true'}).encode()
        with urllib.request.urlopen(
            f'https://api.telegram.org/bot{token}/sendMessage',data=data,timeout=8
        ) as response:
            if response.status!=200: raise RuntimeError('Telegram non-200')
    except Exception:
        logging.exception('Telegram order notification failed (token and personal data omitted)')

def legacy_application(environ,start_response):
    method=environ["REQUEST_METHOD"]; path=environ.get("PATH_INFO","/")
    if method=="OPTIONS":
        start_response("204 No Content",headers(cors(environ))); return [b""]
    try:
      if path in ("/","/admin","/admin/"):
        data=(STATIC/"admin2.html").read_bytes()
        start_response("200 OK",headers(ctype="text/html; charset=utf-8")); return [data]
      if path=="/admin.css":
        start_response("200 OK",headers(ctype="text/css; charset=utf-8")); return [(STATIC/"admin2.css").read_bytes()]
      if path=="/admin.js":
        start_response("200 OK",headers(ctype="application/javascript; charset=utf-8")); return [(STATIC/"admin2.js").read_bytes()]
      if path=="/api/health":
        start_response("200 OK",headers(cors(environ))); return [jdump({"ok":True,"service":"magelle-admin","version":"0.1.0"})]
      if path.startswith("/media/") and (path.endswith(".jpg") or path.endswith(".png") or path.endswith(".webp")) and method=="GET":
        sku=path.rsplit("/",1)[-1].rsplit(".",1)[0]
        fid=MAIN_IMAGE_IDS.get(sku)
        if not fid:
            start_response("404 Not Found",headers()); return [jdump({"ok":False,"error":"not_found"})]
        req=urllib.request.Request(f"https://drive.google.com/thumbnail?id={fid}&sz=w1200",headers={"User-Agent":"Mozilla/5.0"})
        with urllib.request.urlopen(req,timeout=10) as resp:
            data=resp.read()
            ctype=resp.headers.get("Content-Type","image/jpeg")
        start_response("200 OK",[("Content-Type",ctype),("Cache-Control","public, max-age=86400, stale-while-revalidate=604800"),("X-Content-Type-Options","nosniff")])
        return [data]
      if path=="/api/admin/login" and method=="POST":
        data=body_json(environ)
        if not ADMIN_PASSWORD or not hmac.compare_digest(str(data.get("password","")),ADMIN_PASSWORD):
            start_response("401 Unauthorized",headers(cors(environ))); return [jdump({"ok":False,"error":"invalid_credentials"})]
        ts=int(time.time()); cookie=f"magelle_admin={ts}.{sign(ts)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=86400"
        start_response("200 OK",headers(cors(environ)+[("Set-Cookie",cookie)])); return [jdump({"ok":True})]
      if path=="/api/admin/logout" and method=="POST":
        start_response("200 OK",headers(cors(environ)+[("Set-Cookie","magelle_admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict")]))
        return [jdump({"ok":True})]
      if path=="/api/products" and method=="GET":
        con=db(); rows=con.execute("SELECT * FROM products WHERE status!='hidden' ORDER BY sort_order,sku").fetchall(); con.close()
        start_response("200 OK",headers(cors(environ))); return [jdump([product_dict(x) for x in rows])]
      if path=="/api/orders" and method=="POST":
        data=body_json(environ); items=data.get("items") or []
        customer_name=str(data.get("customer_name") or "").strip()
        phone=str(data.get("phone") or "").strip()
        if not customer_name: raise ValueError("customer_name_required")
        if not phone: raise ValueError("phone_required")
        if not items: raise ValueError("empty_order")
        if len(items)>20: raise ValueError("too_many_items")
        con=db(); total=0; clean=[]
        for it in items:
            item_sku=str(it.get("sku") or "").strip()
            base_sku=str(it.get("base_sku") or item_sku).strip()
            p=con.execute("SELECT sku,series,size_name,color,price_uah,status FROM products WHERE sku=?",(base_sku,)).fetchone()
            if not p or p["status"] not in ("stock","preorder") or p["price_uah"] is None: raise ValueError("unavailable_product")
            qty=int(it.get("qty",1))
            if qty<1 or qty>20: raise ValueError("invalid_quantity")
            price=int(p["price_uah"]); total+=qty*price
            family=str(it.get("family") or p["series"] or "").strip()
            design=str(it.get("design") or "").strip()
            size=str(it.get("size") or p["size_name"] or "").strip()
            vase_color=str(it.get("vase_color") or p["color"] or "").strip()
            clean.append((item_sku,qty,price,family,design,size,vase_color,p["sku"]))
        cur=con.execute("""INSERT INTO orders(customer_name,phone,email,delivery,comment,total_uah)
          VALUES(?,?,?,?,?,?)""",(customer_name,phone,str(data.get("email") or "").strip(),str(data.get("delivery") or "").strip(),str(data.get("comment") or "").strip(),total))
        oid=cur.lastrowid
        con.executemany("INSERT INTO order_items(order_id,sku,qty,price_uah,family,design,size,vase_color,base_sku) VALUES(?,?,?,?,?,?,?,?,?)",[(oid,*x) for x in clean])
        con.commit(); con.close(); notify_telegram(oid)
        start_response("201 Created",headers(cors(environ))); return [jdump({"ok":True,"order_id":oid,"order_number":catalog.public_order_number(oid),"total_uah":total})]
      if path.startswith("/api/admin/"):
        if not auth_ok(environ):
            start_response("401 Unauthorized",headers(cors(environ))); return [jdump({"ok":False,"error":"unauthorized"})]
        if path=="/api/admin/products" and method=="GET":
            con=db(); rows=con.execute("SELECT * FROM products ORDER BY sort_order,sku").fetchall(); con.close()
            start_response("200 OK",headers(cors(environ))); return [jdump([product_dict(x) for x in rows])]
        if path.startswith("/api/admin/products/") and method=="PUT":
            sku=path.rsplit("/",1)[-1]; data=body_json(environ)
            allowed=["title_ua","description_ua","composition","dimensions","price_uah","old_price_uah","status","lead_time_days","photo_urls","sort_order"]
            fields=[]; vals=[]
            for k in allowed:
                if k in data:
                    fields.append(f"{k}=?"); v=data[k]
                    if k=="photo_urls": v=json.dumps(v or [],ensure_ascii=False)
                    vals.append(v)
            if not fields: raise ValueError("no_fields")
            vals += [sku]
            con=db(); con.execute(f"UPDATE products SET {','.join(fields)},updated_at=CURRENT_TIMESTAMP WHERE sku=?",vals); con.commit(); con.close()
            start_response("200 OK",headers(cors(environ))); return [jdump({"ok":True})]
        if path=="/api/admin/orders" and method=="GET":
            con=db(); orders=[dict(x) for x in con.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()]
            for o in orders:o["items"]=[dict(x) for x in con.execute("SELECT sku,qty,price_uah,family,design,size,vase_color,base_sku FROM order_items WHERE order_id=?",(o["id"],)).fetchall()]
            con.close(); start_response("200 OK",headers(cors(environ))); return [jdump(orders)]
        if path.startswith("/api/admin/orders/") and method=="PUT":
            oid=int(path.rsplit("/",1)[-1]); data=body_json(environ)
            status=data.get("status"); payment=data.get("payment_status")
            fields=[]; vals=[]
            if status in ("new","confirmed","production","shipped","done","cancelled"): fields.append("status=?"); vals.append(status)
            if payment in ("unpaid","paid","refunded"): fields.append("payment_status=?"); vals.append(payment)
            if not fields: raise ValueError("no_fields")
            vals.append(oid); con=db(); con.execute(f"UPDATE orders SET {','.join(fields)} WHERE id=?",vals); con.commit(); con.close()
            start_response("200 OK",headers(cors(environ))); return [jdump({"ok":True})]
      start_response("404 Not Found",headers(cors(environ))); return [jdump({"ok":False,"error":"not_found"})]
    except ValueError as e:
      start_response("400 Bad Request",headers(cors(environ))); return [jdump({"ok":False,"error":str(e)})]
    except Exception as e:
      start_response("500 Internal Server Error",headers(cors(environ))); return [jdump({"ok":False,"error":"server_error"})]

def application(environ,start_response):
    if environ['REQUEST_METHOD']=='OPTIONS':
        start_response('204 No Content',headers(cors(environ))); return [b'']
    try:
        path=environ.get('PATH_INFO','')
        if path.startswith('/uploads/') and environ['REQUEST_METHOD']=='GET':
            import re
            filename=path.rsplit('/',1)[-1]
            if not re.fullmatch(r'[a-f0-9]{48}\.(png|jpg|webp)',filename):
                raise catalog.ApiError('not_found',404)
            file=DB.parent/'media'/filename
            if not file.is_file(): raise catalog.ApiError('not_found',404)
            mime={'png':'image/png','jpg':'image/jpeg','webp':'image/webp'}[file.suffix[1:]]
            start_response('200 OK',[('Content-Type',mime),('X-Content-Type-Options','nosniff'),('Cache-Control','public,max-age=31536000,immutable')])
            return [file.read_bytes()]
        if path in ('/admin/recover', '/admin/recover/') and environ['REQUEST_METHOD']=='GET':
            data=(STATIC/'recover.html').read_bytes()
            start_response('200 OK', [
                ('Content-Type','text/html; charset=utf-8'),
                ('Cache-Control','no-store'),
                ('X-Content-Type-Options','nosniff'),
                ('Referrer-Policy','no-referrer'),
                ('X-Frame-Options','DENY'),
            ])
            return [data]
        if path.startswith('/api/admin/recovery/'):
            result=admin_recovery.handle(environ,db,SECRET,body_json)
        else:
            result=link_tracking.route(environ,db,SECRET,ADMIN_PASSWORD,body_json,catalog)
            if result is None:
                result=catalog.route(environ,db,SECRET,ADMIN_PASSWORD,body_json,notify_telegram)
        if result is None:
            return legacy_application(environ,start_response)
        status,data,extra=result
        # The admin PUT has COMMITTED by this point. Trigger the purchase only
        # when the persisted order is both merchant-confirmed and paid; browser
        # checkout visits and newly accepted unpaid requests never reach here.
        if status == 200 and path.startswith('/api/admin/orders/') and environ['REQUEST_METHOD']=='PUT':
            try:
                ga4_orders.sync_paid_purchase(db,int(path.rsplit('/',1)[-1]))
            except Exception:
                logging.exception('GA4 confirmed purchase synchronization failed')
    except (catalog.ApiError, admin_recovery.RecoveryError, link_tracking.TrackingError) as error:
        status,data,extra=error.status,{'ok':False,'error':error.code},[]
    except sqlite3.IntegrityError:
        status,data,extra=409,{'ok':False,'error':'duplicate_sku_or_variant'},[]
    except (ValueError,TypeError,KeyError):
        status,data,extra=400,{'ok':False,'error':'invalid_request'},[]
    except Exception:
        status,data,extra=500,{'ok':False,'error':'server_error'},[]
    reason={200:'OK',201:'Created',302:'Found',400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',405:'Method Not Allowed',409:'Conflict',413:'Payload Too Large',429:'Too Many Requests',500:'Internal Server Error',503:'Service Unavailable'}[status]
    start_response(str(status)+' '+reason,headers(cors(environ)+extra+[('X-Content-Type-Options','nosniff')]))
    return [b''] if environ['REQUEST_METHOD']=='HEAD' or status==302 else [jdump(data)]
