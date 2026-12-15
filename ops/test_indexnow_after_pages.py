import unittest
from unittest.mock import patch
import indexnow_after_pages as mod

def sm(paths):
    return ("<urlset xmlns='http://www.sitemaps.org/schemas/sitemap/0.9'>" +
            "".join("<url><loc>https://" + mod.HOST + p + "</loc></url>" for p in paths) +
            "</urlset>").encode()

class PlanTests(unittest.TestCase):
    def test_canonical_changes_and_removals(self):
        old=sm(["/","/catalog/","/old.html","/unchanged.html"])
        new=sm(["/","/catalog/","/new.html","/unchanged.html"])
        with patch.object(mod,"blob",side_effect=[old,new]), patch.object(mod,"git",return_value=b"index.html\0catalog/index.html\0cart.html\0scripts/foo.py\0"):
            delta,_=mod.plan("a"*40,"b"*40)
        self.assertEqual(delta["added"],[mod.SITE+"/new.html"])
        self.assertEqual(delta["removed"],[mod.SITE+"/old.html"])
        self.assertEqual(delta["updated"],[mod.SITE+"/",mod.SITE+"/catalog/"])
    def test_non_page_change_not_submitted(self):
        old=sm(["/"])
        with patch.object(mod,"blob",side_effect=[old,old]),patch.object(mod,"git",return_value=b"ops/indexnow_after_pages.py\0"):
            delta,_=mod.plan("a"*40,"b"*40)
        self.assertFalse(any(delta.values()))
    def test_external_sitemap_rejected(self):
        with self.assertRaises(ValueError):
            mod.sitemap(b"<urlset><url><loc>https://example.org/</loc></url></urlset>")
    def test_accepted_202_is_not_indexing(self):
        r={"batches":[]}
        with patch.object(mod,"request",return_value=(202,b"")) as request:
            mod.submit([mod.SITE+"/"],"testkey",r)
        self.assertEqual(request.call_count,1)
        self.assertTrue(r["batches"][0]["accepted"])
        self.assertEqual(r["batches"][0]["http_status"],202)
    def test_403_not_retried(self):
        r={"batches":[]}
        with patch.object(mod,"request",return_value=(403,b"")) as request:
            with self.assertRaises(RuntimeError):
                mod.submit([mod.SITE+"/"],"testkey",r)
        self.assertEqual(request.call_count,1)
