"""Read-only, keyless Nova Poshta city and branch directory.

Live API contract verified with public data. No shipment creation, no key from
the CRM, and no customer details are sent to the carrier by these methods.
"""
import functools
import json
import re
import time
import urllib.error
import urllib.request
import uuid

URL = "https://api.novaposhta.ua/v2.0/json/"
LIMIT = 50

class DirectoryError(ValueError):
    pass

def ref(value):
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise DirectoryError("invalid_directory_ref") from None

def page_number(value):
    if not re.fullmatch(r"[1-9][0-9]{0,2}",str(value)) or int(value)>100:
        raise DirectoryError("invalid_directory_page")
    return int(value)

def clean(value, n=240):
    return str(value or "").strip()[:n]

@functools.lru_cache(maxsize=512)
def _request(method, props_tuple, cache_bucket):
    if method not in ("getCities", "getWarehouses"):
        raise DirectoryError("unsupported_method")
    payload = {"apiKey":"","modelName":"Address","calledMethod":method,
               "methodProperties":dict(props_tuple)}
    req = urllib.request.Request(URL,data=json.dumps(payload).encode(),
                                 headers={"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(req, timeout=6) as response:
            raw = response.read(2_000_001)
        if len(raw)>2_000_000:
            raise DirectoryError("directory_unavailable")
        result=json.loads(raw)
        if result.get("success") is not True or not isinstance(result.get("data"),list):
            raise DirectoryError("directory_unavailable")
        return result
    except (OSError, urllib.error.URLError, ValueError, AttributeError):
        raise DirectoryError("directory_unavailable") from None

def request(method, props):
    # Bounded cache and fixed method allow-list; no arbitrary carrier API proxy.
    return _request(method,tuple(sorted(props.items())),int(time.time()//300))

def city(row):
    return {"ref":ref(row["Ref"]), "name":clean(row.get("Description")),
            "region":clean(row.get("AreaDescription")),
            "type":clean(row.get("SettlementTypeDescription"))}

def branch(row, city_ref):
    if row.get("CategoryOfWarehouse")!="Branch" or row.get("WarehouseStatus")!="Working":
        return None
    if ref(row.get("CityRef"))!=city_ref:
        return None
    limits=row.get("ReceivingLimitationsOnDimensions")
    dims={}
    if isinstance(limits,dict):
        for k in ("Width","Height","Length"):
            try:
                v=int(limits[k])
                if 0<v<=10000:
                    dims[k.lower()]=v
            except (ValueError,TypeError,KeyError):
                pass
    weight=None
    try:
        v=float(row.get("PlaceMaxWeightAllowed"))
        if 0<v<=10000:
            weight=v
    except (ValueError,TypeError):
        pass
    return {"ref":ref(row["Ref"]),"city_ref":city_ref,"number":clean(row.get("Number"),20),
            "label":clean(row.get("Description")),"max_place_weight_kg":weight,
            "receiving_dimensions_cm":dims}

def has_more(result, page, limit):
    try:
        return int(result["info"]["totalCount"])>page*limit
    except (TypeError,KeyError,ValueError):
        return len(result["data"])==limit

def cities(query, page=1):
    q=clean(query,100)
    if len(q)<2 or len(q)>80:
        raise DirectoryError("invalid_city_search")
    page=page_number(page)
    result=request("getCities",{"FindByString":q,"Limit":str(LIMIT),"Page":str(page)})
    return {"items":[city(r) for r in result["data"]],"has_more":has_more(result,page,LIMIT)}

def branches(city_ref, number="", page=1):
    c=ref(city_ref)
    page=page_number(page)
    number=clean(number,20)
    props={"CityRef":c,"Limit":str(LIMIT),"Page":str(page)}
    if number:
        if not re.fullmatch(r"[0-9]{1,7}",number):
            raise DirectoryError("invalid_branch_number")
        props["WarehouseId"]=number
    result=request("getWarehouses",props)
    entries=[]
    for r in result["data"]:
        item=branch(r,c)
        if item and (not number or item["number"]==number):
            entries.append(item)
    return {"items":entries,"has_more":has_more(result,page,LIMIT)}

def resolve(city_ref, branch_ref):
    c,b=ref(city_ref),ref(branch_ref)
    city_result=request("getCities",{"Ref":c,"Limit":"1","Page":"1"})
    branch_result=request("getWarehouses",{"CityRef":c,"Ref":b,"Limit":"1","Page":"1"})
    cities=[city(r) for r in city_result["data"] if ref(r.get("Ref"))==c]
    branches=[branch(r,c) for r in branch_result["data"] if ref(r.get("Ref"))==b]
    valid=[x for x in branches if x]
    if len(cities)!=1 or len(valid)!=1:
        raise DirectoryError("branch_unavailable")
    return cities[0],valid[0]
