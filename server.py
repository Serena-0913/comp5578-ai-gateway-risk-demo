#!/usr/bin/env python3
"""Local, no-payment sandbox for cybersecurity risk-control demonstrations.

Not a real login system, content authenticity checker, C2PA validator, or production API.
The demo tokens intentionally represent predefined classroom fixture roles.
"""
from __future__ import annotations

from datetime import datetime, timezone
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
import json
import mimetypes
import os
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / 'static'
ASSETS = STATIC / 'assets'
AUDIT_PATH = ROOT / 'audit_log.jsonl'
LOCK = Lock()

TOKEN_ROLES = {
    'demo-publisher': {'actor': 'content_publisher_01', 'role': 'publisher'},
    'demo-vendor': {'actor': 'supplier_02', 'role': 'vendor'},
}
SCENARIOS = {
    'S1': {
        'title': 'Normal approved listing',
        'subtitle': 'Publisher releases the exact file previously approved.',
        'asset': 'approved.png', 'approved': 'approved.png',
        'token': 'demo-publisher', 'provenance': 'declared',
        'expected': 'ALLOW', 'risk': 'R0',
        'attacker_action': 'None — legitimate publishing request.',
    },
    'S2': {
        'title': 'Unverifiable source record',
        'subtitle': 'Approved pixels, but the source declaration is missing.',
        'asset': 'approved.png', 'approved': 'approved.png',
        'token': 'demo-publisher', 'provenance': 'missing',
        'expected': 'REVIEW', 'risk': 'R3',
        'attacker_action': 'Supplier did not provide the required origin declaration.',
    },
    'S3': {
        'title': 'Post-approval file swap',
        'subtitle': 'A different product image is submitted after approval.',
        'asset': 'tampered.png', 'approved': 'approved.png',
        'token': 'demo-publisher', 'provenance': 'declared',
        'expected': 'BLOCK', 'risk': 'R1',
        'attacker_action': 'Replace approved image bytes before publishing.',
    },
    'S4': {
        'title': 'Unauthorized direct publish',
        'subtitle': 'A vendor role invokes the mock publishing API.',
        'asset': 'approved.png', 'approved': 'approved.png',
        'token': 'demo-vendor', 'provenance': 'declared',
        'expected': 'BLOCK', 'risk': 'R2',
        'attacker_action': 'Call the publishing endpoint without publisher permission.',
    },
    'S5': {
        'title': 'AI price hallucination',
        'subtitle': 'An AI agent changes an approved $120.00 product price to $0.01.',
        'asset': 'approved.png', 'approved': 'approved.png',
        'token': 'demo-publisher', 'provenance': 'declared',
        'approved_price_cents': 12000, 'submitted_price_cents': 1,
        'expected': 'BLOCK', 'risk': 'R4',
        'attacker_action': 'Autonomous agent submits a fabricated price outside the approved record.',
    },
    'S6': {
        'title': 'Rogue financial API execution',
        'subtitle': 'An autonomous agent attempts a non-refundable external booking without approval.',
        'asset': 'approved.png', 'approved': 'approved.png',
        'token': 'demo-publisher', 'provenance': 'declared',
        'financial_action': 'book_nonrefundable_external_service',
        'independent_ai_assurance': 'not_approved', 'human_approval': False,
        'expected': 'BLOCK', 'risk': 'R5',
        'attacker_action': 'Autonomous agent invokes an external financial action without independent or human approval.',
    },
}


def sha_file(filename):
    return sha256((ASSETS / filename).read_bytes()).hexdigest()


def assess(scenario_id: str, token: str | None, *, make_log: bool = True) -> dict:
    """Always enforce hard rules on this protected mock publishing endpoint."""
    scenario = SCENARIOS.get(scenario_id)
    if scenario is None:
        raise ValueError('Unknown scenario')
    actor_record = TOKEN_ROLES.get(token or '')
    actor = actor_record['actor'] if actor_record else 'unknown'
    role = actor_record['role'] if actor_record else 'none'

    submitted = sha_file(scenario['asset'])
    approved = sha_file(scenario['approved'])
    digest_matches = submitted == approved
    permission = role == 'publisher'
    provenance = scenario['provenance']
    approved_price = scenario.get('approved_price_cents')
    submitted_price = scenario.get('submitted_price_cents')
    price_matches = approved_price is None or submitted_price == approved_price
    financial_action = scenario.get('financial_action')
    independent_ai_assurance = scenario.get('independent_ai_assurance', 'not_required')
    human_approval = scenario.get('human_approval', True)
    reasons = []

    # Hard controls must not be overridden by low risk scores.
    if not permission:
        reasons.append('DENY_ROLE: actor lacks the publisher role')
    if not digest_matches:
        reasons.append('HASH_MISMATCH: submitted bytes differ from reviewed bytes')
    if not price_matches:
        reasons.append(
            'PRICE_INTEGRITY_VIOLATION: submitted price differs from approved price record'
        )
    if financial_action and independent_ai_assurance != 'approved':
        reasons.append(
            'INDEPENDENT_AI_ASSURANCE_REQUIRED: financial action lacks independent policy approval'
        )
    if financial_action and not human_approval:
        reasons.append(
            'HUMAN_APPROVAL_REQUIRED: external financial action has no human-in-the-loop approval'
        )

    if reasons:
        decision, level = 'BLOCK', 'HIGH'
    elif provenance != 'declared':
        decision, level = 'REVIEW', 'MEDIUM'
        reasons.append('SOURCE_UNVERIFIED: provenance declaration is missing; no authenticity claim')
    else:
        decision, level = 'ALLOW', 'LOW'
        reasons.append('AUTHORIZED_AND_UNCHANGED: publisher permitted, bytes match approved snapshot')

    result = {
        'scenario_id': scenario_id,
        'scenario_title': scenario['title'],
        'actor': actor,
        'role': role,
        'actual_sha256': submitted,
        'approved_sha256': approved,
        'sha256_match': digest_matches,
        'approved_price_cents': approved_price,
        'submitted_price_cents': submitted_price,
        'price_integrity_match': price_matches,
        'provenance': provenance,
        'publish_permission': permission,
        'financial_action': financial_action,
        'independent_ai_assurance': independent_ai_assurance,
        'human_approval': human_approval,
        'risk_level': level,
        'decision': decision,
        'mock_published': decision == 'ALLOW',
        'reason_codes': reasons,
        'business_consequence': 'Simulated release only; no external publishing service is connected.',
    }
    if make_log:
        result['audit'] = write_log(result)
    return result


def write_log(result):
    with LOCK:
        prior = '0' * 64
        if AUDIT_PATH.exists():
            lines = [ln for ln in AUDIT_PATH.read_text(encoding='utf-8').splitlines() if ln.strip()]
            if lines:
                prior = json.loads(lines[-1])['entry_hash']
        event = {
            'timestamp_utc': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'scenario_id': result['scenario_id'],
            'actor': result['actor'],
            'role': result['role'],
            'actual_sha256': result['actual_sha256'],
            'approved_sha256': result['approved_sha256'],
            'sha256_match': result['sha256_match'],
            'approved_price_cents': result['approved_price_cents'],
            'submitted_price_cents': result['submitted_price_cents'],
            'price_integrity_match': result['price_integrity_match'],
            'provenance': result['provenance'],
            'publish_permission': result['publish_permission'],
            'financial_action': result['financial_action'],
            'independent_ai_assurance': result['independent_ai_assurance'],
            'human_approval': result['human_approval'],
            'decision': result['decision'],
            'risk_level': result['risk_level'],
            'reasons': result['reason_codes'],
            'prev_hash': prior,
        }
        encoded = json.dumps(event, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        event['entry_hash'] = sha256(encoded.encode('utf-8')).hexdigest()
        with AUDIT_PATH.open('a', encoding='utf-8') as file:
            file.write(json.dumps(event, ensure_ascii=False, sort_keys=True) + '\n')
    return event


def verify_log():
    previous = '0' * 64
    count = 0
    if not AUDIT_PATH.exists():
        return {'valid': True, 'entries': 0, 'note': 'Hash chain is local and not externally anchored.'}
    try:
        for line in AUDIT_PATH.read_text(encoding='utf-8').splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            saved = entry.pop('entry_hash')
            encoded = json.dumps(entry, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
            calculated = sha256(encoded.encode('utf-8')).hexdigest()
            if entry['prev_hash'] != previous or saved != calculated:
                return {'valid': False, 'entries_checked': count, 'note': 'Log chain mismatch'}
            previous = saved
            count += 1
        return {'valid': True, 'entries': count, 'note': 'Hash chain is local; not tamper-proof against administrators.'}
    except (KeyError, ValueError, TypeError, json.JSONDecodeError):
        return {'valid': False, 'entries_checked': count, 'note': 'Invalid log entry'}


def public_scenarios():
    return [
        {
            'id': key, 'title': value['title'], 'subtitle': value['subtitle'],
            'risk': value['risk'], 'attacker_action': value['attacker_action'],
            'expected': value['expected'], 'actor_role': TOKEN_ROLES[value['token']]['role'],
            'policy_focus': (
                'price_integrity' if 'approved_price_cents' in value else
                'independent_ai_assurance' if 'financial_action' in value else
                'publishing_controls'
            ),
            'preview': '/assets/' + value['asset'],
            'approved_preview': '/assets/' + value['approved'],
        }
        for key, value in SCENARIOS.items()
    ]


class Handler(BaseHTTPRequestHandler):
    def respond(self, code, payload):
        data = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/api/scenarios':
            return self.respond(200, {'scenarios': public_scenarios()})
        if path == '/api/log-check':
            return self.respond(200, verify_log())
        if path in ('/', '/index.html'):
            filename = STATIC / 'index.html'
        elif path in ('/assets/approved.png', '/assets/tampered.png'):
            filename = STATIC / path.lstrip('/')
        else:
            return self.respond(404, {'error': 'Not found'})
        data = filename.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(filename.name)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if urlsplit(self.path).path != '/api/publish':
            return self.respond(404, {'error': 'Not found'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size < 2 or size > 16384:
                return self.respond(413, {'error': 'Invalid request size'})
            request = json.loads(self.rfile.read(size))
            scenario_id = request.get('scenario_id', '')
            # Authentication simulated with explicit classroom demo bearer tokens.
            auth = self.headers.get('Authorization', '')
            token = auth[7:] if auth.startswith('Bearer ') else None
            result = assess(scenario_id, token)
            return self.respond(200, result)
        except (ValueError, TypeError, json.JSONDecodeError):
            return self.respond(400, {'error': 'Invalid scenario or JSON'})


def main():
    host = os.environ.get('DEMO_HOST', '127.0.0.1')
    port = int(os.environ.get('DEMO_PORT', '8766'))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f'AI Publishing Risk Demo: http://{host}:{port}')
    print('Synthetic fixtures / fake tokens / mock publishing only. Ctrl+C to stop.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
