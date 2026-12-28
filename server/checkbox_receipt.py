"""Prepare a Checkbox receipt command; no network or fiscal side effects.

Only a verified live capture and an immutable server order snapshot are accepted.
Actual merchant cash register, tax codes, authentication and retry workflow
must be verified separately before enabling the fiscalization worker.
https://wiki.checkbox.ua/api/receipts
"""
import re
import uuid

class FiscalError(ValueError):
    pass

def receipt_payload(order_id, evidence, items, tax_codes, email=None):
    if evidence.get("mode")!="live" or evidence.get("state") not in ("provider_success","provider_success_settlement_pending"):
        raise FiscalError("payment_not_captured")
    if evidence.get("currency")!="UAH" or type(evidence.get("amount_minor")) is not int:
        raise FiscalError("invalid_payment")
    payment_id=str(evidence.get("payment_id",""))
    if not re.fullmatch(r"[0-9]{1,30}",payment_id) or type(order_id) is not int or order_id<1:
        raise FiscalError("invalid_identity")
    goods=[];total=0
    for item in items:
        sku=item.get("sku")
        price=item.get("price_uah")
        qty=item.get("qty")
        title=item.get("title_ua")
        if not isinstance(sku,str) or not sku or not isinstance(title,str) or not title.strip() or type(price) is not int or price<=0 or type(qty) is not int or not 1<=qty<=20:
            raise FiscalError("invalid_item")
        tax=tax_codes.get(sku)
        if not isinstance(tax,list) or not tax or not all(type(x) is int and x>=0 for x in tax):
            raise FiscalError("tax_mapping_missing")
        goods.append({"good":{"code":sku,"name":title[:160],"price":price*100,"tax":tax},"quantity":qty*1000,"is_return":False})
        total+=price*qty*100
    if not goods or total!=evidence["amount_minor"]:
        raise FiscalError("amount_mismatch")
    ident=uuid.uuid5(uuid.NAMESPACE_URL,"magelle.com.ua/liqpay/"+str(order_id)+"/"+payment_id+"/sell")
    result={"id":str(ident),"goods":goods,"payments":[{"type":"CASHLESS","label":"Картка LiqPay","value":total}]}
    if isinstance(email,str) and re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+",email) and len(email)<=254:
        result["delivery"]={"email":email}
    return result
