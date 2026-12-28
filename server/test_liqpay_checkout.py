"""Isolated contract tests. No live calls or genuine financial data."""
import base64
import json
import unittest
from decimal import Decimal
import liqpay_checkout as lp

class LiqPayContractTests(unittest.TestCase):
    def setUp(self):
        self.config = lp.Config("sandbox_test_merchant", "unit_test_key")
        self.quote = lp.Quote("MG-test1234567890", 229500, "MG-TEST-01")

    def callback(self, **overrides):
        body = {"public_key": self.config.public_key, "version": 7,
                "order_id": self.quote.reference, "currency": "UAH",
                "action": "pay", "amount": "2295.00", "status": "sandbox",
                "payment_id": 12345, "sender_card_mask2": "TEST",
                **overrides}
        data = lp.b64(json.dumps(body).encode())
        return data, lp.sign(self.config.private_key, data)

    def verify(self, **overrides):
        return lp.decode_verified(self.config, self.quote, *self.callback(**overrides))

    def test_form_v7_and_no_secret(self):
        fields = lp.checkout(self.config, self.quote,
            "https://api-staging.magelle.com.ua/api/payments/liqpay/callback",
            "https://staging.magelle.com.ua/checkout.html")
        body = json.loads(base64.b64decode(fields["data"]))
        self.assertEqual(body["version"], 7)
        self.assertEqual(body["amount"], "2295.00")
        self.assertEqual(body["currency"], "UAH")
        self.assertEqual(body["sandbox"], 1)
        self.assertNotIn("unit_test_key", str(fields)+str(body))
        self.assertEqual(fields["signature"], lp.sign(self.config.private_key,fields["data"]))
        self.assertEqual(fields["url"],lp.CHECKOUT_URL)

    def test_reference_signature_vector(self):
        # Documented public demonstration vector; not a real account key.
        data = "eyJwdWJsaWNfa2V5IjoiaTAwMDAwMDAwIiwidmVyc2lvbiI6NywiYWN0aW9uIjoicGF5IiwiYW1vdW50IjoiMyIsImN1cnJlbmN5IjoiVUFIIiwiZGVzY3JpcHRpb24iOiJ0ZXN0Iiwib3JkZXJfaWQiOiIwMDAwMDEifQ=="
        self.assertEqual(lp.sign("a4825234f4bae72a0be04eafe9e8e2bada209255",data),
                         "0adgJ8F2Ds5HCVkcz4AlmdLMRoIJf7IxsL3QmeFRz/s=")

    def test_invalid_signature(self):
        data,sig=self.callback()
        with self.assertRaises(lp.PaymentError):
            lp.decode_verified(self.config,self.quote,data,"bogus")

    def test_callback_mismatch(self):
        for changes in ({"amount":"2294.99"},{"currency":"USD"},{"action":"hold"},
                        {"order_id":"MG-other-order-1234"},{"public_key":"other"},{"version":3}):
            with self.subTest(changes=changes),self.assertRaises(lp.PaymentError):
                self.verify(**changes)

    def test_sandbox_success_not_real_payment(self):
        self.assertEqual(self.verify()["state"],"sandbox_success")
        self.assertEqual(self.verify(status="success")["state"],"review")
        self.assertNotIn("sender_card_mask2",self.verify())

    def test_live_form_disabled(self):
        live=lp.Config("sandbox_test_merchant","unit_test_key","live")
        with self.assertRaisesRegex(lp.PaymentError,"live_not_enabled"):
            lp.checkout(live,self.quote,"https://api-staging.magelle.com.ua/callback","https://staging.magelle.com.ua/checkout.html")

    def test_live_signed_evidence_not_settlement(self):
        live=lp.Config("sandbox_test_merchant","unit_test_key","live")
        for status,state in (("success","provider_success"),("wait_compensation","provider_success_settlement_pending"),
                ("processing","review"),("sandbox","review"),("reversed","refund_review"),("failure","failed")):
            self.assertEqual(lp.decode_verified(live,self.quote,*self.callback(status=status))["state"],state)

    def test_exact_decimal(self):
        self.assertEqual(lp.amount_kop(Decimal("2295.00")),229500)
        for bad in ("NaN","Infinity","0","-1","2295.001",True,2295.0):
            with self.subTest(bad=bad),self.assertRaises(lp.PaymentError):
                lp.amount_kop(bad)

    def test_untrusted_redirect(self):
        with self.assertRaises(lp.PaymentError):
            lp.checkout(self.config,self.quote,"https://example.org/callback","https://staging.magelle.com.ua/checkout.html")
