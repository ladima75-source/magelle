"""Non-production LiqPay checkout ledger. Live payments remain disabled."""
import base64
import hashlib
import json
import os
import re
import secrets
from urllib.parse import parse_qs
import liqpay_checkout as lp

SCHEMA = """
CREATE TABLE IF NOT EXISTS liqpay_attempts(
    ref TEXT PRIMARY KEY,
    order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
    mode TEXT NOT NULL CHECK(mode='sandbox'),
    amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
    status_token_hash TEXT NOT NULL UNIQUE,
    provider_payment_id TEXT UNIQUE,
    provider_status TEXT,
    state TEXT NOT NULL DEFAULT 'created',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)
"""

def sandbox_config():
    if os.getenv("MAGELLE_ENVIRONMENT")!="staging" or os.getenv("MAGELLE_LIQPAY_SANDBOX")!="1":
        return None
    public=os.getenv("MAGELLE_LIQPAY_PUBLIC_KEY","")
    private=os.getenv("MAGELLE_LIQPAY_PRIVATE_KEY","")
    db_path=os.getenv("MAGELLE_DB","")
    # The normal production database must never receive test orders.
    if not db_path or os.path.normpath(db_path)==os.path.normpath("/var/lib/magelle/admin.db"):
        return None
    if not public.startswith("sandbox") or not private or not os.getenv("MAGELLE_LIQPAY_CALLBACK_URL") or not os.getenv("MAGELLE_LIQPAY_RETURN_URL"):
        return None
    return lp.Config(public,private,"sandbox")

def token_hash(token):
    if not isinstance(token,str) or not re.fullmatch(r"[A-Za-z0-9_-]{40,64}",token):
        raise lp.PaymentError("invalid_status_token")
    return hashlib.sha256(token.encode()).hexdigest()

def create(con, config, order_id, order_number, amount_minor):
    """Caller supplies immutable server-validated quote, within the order transaction."""
    ref="MG-"+secrets.token_urlsafe(24)
    token=secrets.token_urlsafe(32)
    quote=lp.Quote(ref,amount_minor,str(order_number))
    server_url=os.getenv("MAGELLE_LIQPAY_CALLBACK_URL","")
    return_url=os.getenv("MAGELLE_LIQPAY_RETURN_URL","")
    if not server_url or not return_url:
        raise lp.PaymentError("not_configured")
    if "?" in return_url or "#" in return_url:
        raise lp.PaymentError("invalid_url")
    form=lp.checkout(config,quote,server_url,return_url+"?token="+token)
    con.execute("INSERT INTO liqpay_attempts(ref,order_id,mode,amount_minor,status_token_hash) VALUES(?,?,?,?,?)",
                (ref,order_id,"sandbox",amount_minor,token_hash(token)))
    return {"form":form,"status_token":token,"mode":"sandbox"}

def parse_callback(environ):
    if not environ.get("CONTENT_TYPE","").startswith("application/x-www-form-urlencoded"):
        raise lp.PaymentError("invalid_callback")
    try:
        n=int(environ.get("CONTENT_LENGTH","0"))
        if not 0<n<=100000:
            raise lp.PaymentError("invalid_callback")
        q=parse_qs(environ["wsgi.input"].read(n).decode("ascii"),max_num_fields=2,strict_parsing=True)
        if set(q)!={"data","signature"} or any(len(x)!=1 for x in q.values()):
            raise lp.PaymentError("invalid_callback")
        return q["data"][0],q["signature"][0]
    except (ValueError,UnicodeError,KeyError):
        raise lp.PaymentError("invalid_callback") from None

def callback(con, config, data, signature):
    # Verify signature before consuming even the order reference. Never log payload.
    import hmac
    if not isinstance(data,str) or not isinstance(signature,str) or len(data)>65536 or len(signature)>128:
        raise lp.PaymentError("invalid_callback")
    try:
        if not hmac.compare_digest(lp.sign(config.private_key,data),signature):
            raise lp.PaymentError("invalid_signature")
        d=json.loads(base64.b64decode(data,validate=True))
        ref=d["order_id"]
        if not isinstance(ref,str) or not lp.ATTEMPT.fullmatch(ref):
            raise lp.PaymentError("invalid_callback")
    except (ValueError, KeyError, TypeError, UnicodeError):
        raise lp.PaymentError("invalid_callback") from None
    row=con.execute("SELECT * FROM liqpay_attempts WHERE ref=?",(ref,)).fetchone()
    if row is None or row["mode"]!="sandbox":
        raise lp.PaymentError("unknown_attempt")
    evidence=lp.decode_verified(config,lp.Quote(ref,row["amount_minor"],str(row["order_id"])),data,signature)
    if row["provider_payment_id"] is not None and row["provider_payment_id"]!=evidence["payment_id"]:
        raise lp.PaymentError("payment_id_conflict")
    if row["state"]=="sandbox_success":
        # Duplicate or out-of-order callback cannot downgrade the terminal test result.
        return {"ok":True,"state":"sandbox_success"}
    con.execute("""UPDATE liqpay_attempts SET provider_payment_id=?,provider_status=?,
                   state=?,updated_at=CURRENT_TIMESTAMP WHERE ref=?""",
                (evidence["payment_id"],evidence["provider_status"],evidence["state"],ref))
    # Intentionally never edits orders.payment_status, fiscal records, GA4 or CRM.
    return {"ok":True,"state":evidence["state"]}

def status(con, token):
    row=con.execute("SELECT state,mode,amount_minor FROM liqpay_attempts WHERE status_token_hash=?",
                    (token_hash(token),)).fetchone()
    if row is None:
        raise lp.PaymentError("unknown_attempt")
    return {"state":row["state"],"mode":row["mode"],"amount_minor":row["amount_minor"]}
