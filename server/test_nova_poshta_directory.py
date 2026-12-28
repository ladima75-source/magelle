import unittest
from unittest.mock import patch
import nova_poshta_directory as np

C="db5c88f0-391c-11dd-90d9-001a92567626"
B="0d545f59-e1c2-11e3-8c4a-0050568002cf"
CITY={"Ref":C,"Description":"Дніпро","AreaDescription":"Дніпропетровська","SettlementTypeDescription":"місто"}
BRANCH={"Ref":B,"CityRef":C,"Number":"1","Description":"Відділення №1",
 "CategoryOfWarehouse":"Branch","WarehouseStatus":"Working","PlaceMaxWeightAllowed":"1100",
 "ReceivingLimitationsOnDimensions":{"Width":220,"Height":220,"Length":600}}

class DirectoryTests(unittest.TestCase):
    def response(self, items, total=1):
        return {"success":True,"data":items,"info":{"totalCount":total}}

    def test_city_search(self):
        with patch.object(np,"request",return_value=self.response([CITY],100)) as m:
            self.assertEqual(np.cities("Дніпро")["items"][0]["ref"],C)
            self.assertTrue(np.cities("Дніпро")["has_more"])
            m.assert_called_with("getCities",{"FindByString":"Дніпро","Limit":"50","Page":"1"})

    def test_branch_number(self):
        with patch.object(np,"request",return_value=self.response([BRANCH])) as m:
            self.assertEqual(np.branches(C,"1")["items"][0]["number"],"1")
            m.assert_called_once_with("getWarehouses",{"CityRef":C,"Limit":"50","Page":"1","WarehouseId":"1"})

    def test_working_branch_only(self):
        with patch.object(np,"request",return_value=self.response([BRANCH,{**BRANCH,"CategoryOfWarehouse":"Postomat"},{**BRANCH,"WarehouseStatus":"Closed"}])):
            self.assertEqual(len(np.branches(C)["items"]),1)

    def test_exact_resolve(self):
        with patch.object(np,"request",side_effect=[self.response([CITY]),self.response([BRANCH])]):
            c,b=np.resolve(C,B)
            self.assertEqual(c["ref"],C)
            self.assertEqual(b["ref"],B)

    def test_wrong_city_ref(self):
        with patch.object(np,"request",side_effect=[self.response([CITY]),self.response([{**BRANCH,"CityRef":B}])]):
            with self.assertRaisesRegex(np.DirectoryError,"branch_unavailable"):
                np.resolve(C,B)

    def test_invalid_ref_query(self):
        for fn,args in ((np.cities,("Д",)),(np.branches,("not-a-ref",)),(np.branches,(C,"not-a-number")),(np.cities,("Дніпро","-1"))):
            with self.subTest(fn=fn),self.assertRaises(np.DirectoryError):
                fn(*args)
