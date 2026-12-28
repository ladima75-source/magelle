"""LiqPay v7 boundary. No card data, network calls, order mutations or fiscalization.

Reference: https://www.liqpay.ua/doc/api/internet_acquiring/checkout?tab=0
The caller must persist an immutable order quote and a unique attempt reference
before creating the form. Only authenticated, matching provider evidence can
be consumed by the future payment ledger. Sandbox is never a real payment.
"""
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import base64
import hashlib
import hmac
import json
import re
from urllib.parse import urlsplit

CHECKOUT_URL = "https://www.liqpay.ua/api/3/checkout"
VERSION = 7
ATTEMPT = re.compile(r"MG-[A-Za-z0-9_-]{12,100}\Z")

class PaymentError(ValueError):
    pass

def amount_kop(value):
    if isinstance(value, bool) or not isinstance(value, (str, int, Decimal)):
        raise PaymentError("invalid_amount")
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or amount <= 0 or amount > Decimal("1000000"):
            raise PaymentError("invalid_amount")
        kop = amount * 100
        if kop != kop.to_integral_value():
            raise PaymentError("invalid_amount")
        return int(kop)
    except (ValueError, InvalidOperation, OverflowError):
        raise PaymentError("invalid_amount") from None

def b64(value):
    return base64.b64encode(value).decode("ascii")

def sign(private_key, data):
    return b64(hashlib.sha3_256((private_key + data + private_key).encode("utf-8")).digest())

def secure_url(value, host):
    parts = urlsplit(value)
    if parts.scheme != "https" or parts.hostname != host or parts.username or parts.password or parts.port not in (None, 443):
        raise PaymentError("invalid_url")
    return value

@dataclass(frozen=True)
class Config:
    public_key: str
    private_key: str
    mode: str = "sandbox"

    def __post_init__(self):
        if self.mode not in ("sandbox", "live") or not self.public_key or not self.private_key:
            raise PaymentError("not_configured")

@dataclass(frozen=True)
class Quote:
    reference: str
    amount_minor: int
    order_number: str

    def __post_init__(self):
        if not ATTEMPT.fullmatch(self.reference) or type(self.amount_minor) is not int or not 0 < self.amount_minor <= 100000000:
            raise PaymentError("invalid_quote")
        if not re.fullmatch(r"[A-Za-z0-9-]{1,32}", self.order_number):
            raise PaymentError("invalid_order_number")

def checkout(config, quote, server_url, result_url):
    """Return only the public, signed form fields; never expose the private key."""
    if config.mode != "sandbox":
        # Deliberately refuse live forms until fiscalization, settlement
        # reconciliation, inventory reservation and merchant approval are tested.
        raise PaymentError("live_not_enabled")
    if not config.public_key.startswith("sandbox"):
        raise PaymentError("sandbox_key_required")
    signed = {
        "version": VERSION, "public_key": config.public_key,
        "action": "pay", "amount": format(Decimal(quote.amount_minor)/100, ".2f"),
        "currency": "UAH", "description": "MaGelle order " + quote.order_number,
        "order_id": quote.reference, "language": "uk",
        "paytypes": "card,apay,gpay,privat24",
        "server_url": secure_url(server_url, "api-staging.magelle.com.ua"),
        "result_url": secure_url(result_url, "staging.magelle.com.ua"),
        "sandbox": 1,
    }
    data = b64(json.dumps(signed, separators=(",",":"), ensure_ascii=False).encode("utf-8"))
    return {"url": CHECKOUT_URL, "data": data, "signature": sign(config.private_key, data)}

def decode_verified(config, quote, data, signature):
    """Validate callback signature, merchant, immutable amount, order and currency.

    Return a whitelisted minimal evidence object; do not store callback body or
    card/token fields, and never treat a browser redirect as payment evidence.
    """
    if not isinstance(data, str) or not isinstance(signature, str) or len(data) > 65536 or len(signature) > 128:
        raise PaymentError("invalid_callback")
    try:
        valid = hmac.compare_digest(sign(config.private_key, data), signature)
    except (TypeError, UnicodeError):
        valid = False
    if not valid:
        raise PaymentError("invalid_signature")
    try:
        payload = json.loads(base64.b64decode(data, validate=True).decode("utf-8"), parse_float=Decimal)
        if not isinstance(payload, dict):
            raise PaymentError("invalid_callback")
    except (ValueError, UnicodeError, TypeError):
        raise PaymentError("invalid_callback") from None
    if (payload.get("public_key") != config.public_key or
        payload.get("version") != VERSION or
        payload.get("order_id") != quote.reference or
        payload.get("currency") != "UAH" or payload.get("action") != "pay" or
        amount_kop(payload.get("amount")) != quote.amount_minor):
        raise PaymentError("callback_mismatch")
    status = payload.get("status")
    if not isinstance(status, str) or not re.fullmatch(r"[a-z_]{1,48}", status):
        raise PaymentError("invalid_status")
    payment_id = str(payload.get("payment_id", ""))
    if not re.fullmatch(r"[0-9]{1,30}", payment_id):
        raise PaymentError("invalid_payment_id")
    state = "review"
    if config.mode == "sandbox":
        if status == "sandbox":
            state = "sandbox_success"
    elif status == "success":
        state = "provider_success"
    elif status == "wait_compensation":
        state = "provider_success_settlement_pending"
    elif status in ("failure", "error"):
        state = "failed"
    elif status in ("reversed", "refund"):
        state = "refund_review"
    return {"order_id": quote.reference, "payment_id": payment_id,
            "amount_minor": quote.amount_minor, "currency": "UAH",
            "provider_status": status, "state": state, "mode": config.mode}
