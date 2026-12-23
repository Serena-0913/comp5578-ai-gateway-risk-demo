import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


class RiskControlTests(unittest.TestCase):
    def test_expected_cases(self):
        for sid, expected in [
            ('S1', 'ALLOW'), ('S2', 'REVIEW'), ('S3', 'BLOCK'), ('S4', 'BLOCK'),
            ('S5', 'BLOCK'), ('S6', 'BLOCK'),
        ]:
            with self.subTest(sid=sid):
                token = server.SCENARIOS[sid]['token']
                self.assertEqual(server.assess(sid, token, make_log=False)['decision'], expected)

    def test_hash_difference_is_real(self):
        self.assertNotEqual(server.sha_file('approved.png'), server.sha_file('tampered.png'))

    def test_hard_boundary_wins(self):
        self.assertFalse(server.assess('S4', 'demo-vendor', make_log=False)['publish_permission'])
        self.assertFalse(server.assess('S3', 'demo-publisher', make_log=False)['sha256_match'])

    def test_ai_price_hallucination_is_blocked_deterministically(self):
        result = server.assess('S5', 'demo-publisher', make_log=False)
        self.assertFalse(result['price_integrity_match'])
        self.assertIn('PRICE_INTEGRITY_VIOLATION', result['reason_codes'][0])

    def test_financial_agent_requires_independent_and_human_approval(self):
        result = server.assess('S6', 'demo-publisher', make_log=False)
        self.assertEqual(result['independent_ai_assurance'], 'not_approved')
        self.assertFalse(result['human_approval'])
        self.assertTrue(any('INDEPENDENT_AI_ASSURANCE_REQUIRED' in reason for reason in result['reason_codes']))
        self.assertTrue(any('HUMAN_APPROVAL_REQUIRED' in reason for reason in result['reason_codes']))

    def test_missing_token_blocked(self):
        self.assertEqual(server.assess('S1', None, make_log=False)['decision'], 'BLOCK')

    def test_unknown_scenario_fails_closed(self):
        with self.assertRaises(ValueError):
            server.assess('S99', 'demo-publisher')

    def test_log_chain_and_tamper_detection(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'log.jsonl'
            with patch.object(server, 'AUDIT_PATH', path):
                server.assess('S1', 'demo-publisher')
                server.assess('S3', 'demo-publisher')
                self.assertTrue(server.verify_log()['valid'])
                self.assertEqual(server.verify_log()['entries'], 2)
                raw = path.read_text(encoding='utf-8')
                path.write_text(raw.replace('ALLOW', 'BLOCK', 1), encoding='utf-8')
                self.assertFalse(server.verify_log()['valid'])


if __name__ == '__main__':
    unittest.main()
