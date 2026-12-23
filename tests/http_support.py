"""Exercise the real HTTP handler with in-memory connections and isolated logs."""
import io
import json
import sys
import tempfile
from http.client import HTTPResponse
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


class Connection:
    def __init__(self, data):
        self.data = data
        self.output = io.BytesIO()

    def makefile(self, *args):
        return io.BytesIO(self.data)

    def sendall(self, data):
        self.output.write(data)


class QuietHandler(server.Handler):
    def log_message(self, *args):
        pass


def request(method, path, payload=None, token=None):
    body = json.dumps(payload).encode() if payload is not None else b''
    headers = [f'{method} {path} HTTP/1.1', 'Host: localhost', 'Connection: close']
    if payload is not None:
        headers.extend(['Content-Type: application/json', f'Content-Length: {len(body)}'])
    if token:
        headers.append(f'Authorization: Bearer {token}')
    connection = Connection(('\r\n'.join(headers) + '\r\n\r\n').encode() + body)
    QuietHandler(connection, ('127.0.0.1', 12345), None)
    response = HTTPResponse(Connection(connection.output.getvalue()))
    response.begin()
    return {'status': response.status, 'body': json.loads(response.read())}


def frontend_fixtures():
    with tempfile.TemporaryDirectory() as folder:
        with patch.object(server, 'AUDIT_PATH', Path(folder) / 'audit.jsonl'):
            catalog = request('GET', '/api/scenarios')['body']
            responses = {
                sid: request('POST', '/api/publish', {'scenario_id': sid}, spec['token'])
                for sid, spec in server.SCENARIOS.items()
            }
            return {'catalog': catalog, 'responses': responses,
                    'audit': request('GET', '/api/log-check')['body']}


if __name__ == '__main__':
    print(json.dumps(frontend_fixtures()))
