import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import server
from http_support import request


class PublishHttpTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        audit_patch = patch.object(server, 'AUDIT_PATH', Path(folder.name) / 'audit.jsonl')
        audit_patch.start()
        self.addCleanup(audit_patch.stop)

    def test_exact_frontend_payload_and_tokens_for_all_scenarios(self):
        catalog = request('GET', '/api/scenarios')
        self.assertEqual(catalog['status'], 200)
        self.assertEqual([s['id'] for s in catalog['body']['scenarios']],
                         ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'])
        for sid, decision in [('S1', 'ALLOW'), ('S2', 'REVIEW'), ('S3', 'BLOCK'),
                              ('S4', 'BLOCK'), ('S5', 'BLOCK'), ('S6', 'BLOCK')]:
            with self.subTest(scenario=sid):
                token = 'demo-vendor' if sid == 'S4' else 'demo-publisher'
                response = request('POST', '/api/publish', {'scenario_id': sid}, token)
                self.assertEqual(response['status'], 200)
                self.assertEqual(response['body']['decision'], decision)
                self.assertEqual(response['body']['audit']['scenario_id'], sid)
        audit = request('GET', '/api/log-check')['body']
        self.assertTrue(audit['valid'])
        self.assertEqual(audit['entries'], 6)

    def test_unknown_scenario_is_not_a_block_decision(self):
        response = request('POST', '/api/publish', {'scenario_id': 'S99'}, 'demo-publisher')
        self.assertEqual(response['status'], 400)
        self.assertEqual(response['body'], {'error': 'Invalid scenario or JSON'})


if __name__ == '__main__':
    unittest.main()
