import unittest
import checkbox_receipt as cb

class ReceiptTests(unittest.TestCase):
    evidence={"mode":"live","state":"provider_success","currency":"UAH","amount_minor":432000,"payment_id":"1010"}
    items=[{"sku":"MG-RUBIN","title_ua":"Композиція Рубін","price_uah":2160,"qty":2}]
    tax={"MG-RUBIN":[42]} # test-only tax mapping, never a production tax rate

    def test_one_stable_receipt_exact_amount(self):
        a=cb.receipt_payload(1,self.evidence,self.items,self.tax)
        b=cb.receipt_payload(1,self.evidence,self.items,self.tax)
        self.assertEqual(a,b)
        self.assertEqual(a["goods"][0]["quantity"],2000)
        self.assertEqual(a["payments"][0]["value"],432000)
        self.assertEqual(a["payments"][0]["type"],"CASHLESS")

    def test_wrong_amount_and_missing_tax_mapping(self):
        with self.assertRaises(cb.FiscalError):
            cb.receipt_payload(1,{**self.evidence,"amount_minor":431999},self.items,self.tax)
        with self.assertRaises(cb.FiscalError):
            cb.receipt_payload(1,self.evidence,self.items,{})

    def test_sandbox_never_fiscalized(self):
        with self.assertRaises(cb.FiscalError):
            cb.receipt_payload(1,{**self.evidence,"mode":"sandbox","state":"sandbox_success"},self.items,self.tax)
